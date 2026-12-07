//! The thirty-day lookback: the daily records `observe` keeps and what `switch`
//! reads from them (LiteSVM, real Phoenix binaries, the program built from
//! this repo). The arithmetic cases in `fixtures/lookback/cases.json` are also
//! run by the keeper's tests.
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error};
use serde_json::Value;
use tidemark::TidemarkError;
use tidemark::math::lookback;
use tidemark::state::{DAY_INCOMPLETE, DAY_MARKET_STALE, DAY_SECS, DayRecord, LOOKBACK_DAYS, MIN_OFF_DAYS};

#[test]
fn the_lookback_arithmetic_matches_every_shared_case() {
    let path = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("tests/fixtures/lookback/cases.json");
    let cases: Vec<Value> = serde_json::from_slice(&std::fs::read(path).unwrap()).unwrap();
    assert!(cases.len() >= 10);
    for c in cases {
        let days: Vec<DayRecord> = c["days"]
            .as_array()
            .unwrap()
            .iter()
            .filter(|d| d["flags"].as_u64().unwrap() & 1 != 0)
            .map(|d| DayRecord {
                day: d["day"].as_u64().unwrap() as u32,
                flags: d["flags"].as_u64().unwrap() as u8,
                earned: d["earned"].as_i64().unwrap(),
                market: d["market"].as_i64().unwrap(),
            })
            .collect();
        let got = lookback(&days, c["today"].as_u64().unwrap() as u32);
        let want = &c["expect"];
        let name = c["name"].as_str().unwrap();
        assert_eq!(got.run as u64, want["run"].as_u64().unwrap(), "{name}: run");
        assert_eq!(got.earned, want["earned"].as_i64().unwrap(), "{name}: earned");
        assert_eq!(got.market, want["market"].as_i64(), "{name}: market");
    }
}

fn hedged() -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(2 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env
}

fn switch(env: &mut Real) -> Result<(), String> {
    let ix = env.switch_ix();
    env.send(vec![ix]).map(|_| ()).map_err(|e| format!("{e:?}"))
}

#[test]
fn daily_totals_match_the_hourly_ring_over_the_same_span() {
    let mut env = hedged();
    env.observed_hours(100, 0.99);
    let mut data = env.vault_data();
    let vault = tidemark::state::Vault(&mut data[..]);
    let funding = vault.funding_points();
    let market = vault.market_points();
    let days = vault.days();
    // The first reading has nothing before it to measure from, so the days
    // cover everything after it.
    let earned: i64 = days.iter().map(|d| d.earned).sum();
    let moved: i64 = days.iter().map(|d| d.market).sum();
    assert_eq!(earned, funding.last().unwrap().1 - funding.first().unwrap().1);
    assert_eq!(moved, market.last().unwrap().1 - market.first().unwrap().1);
    assert!(days.len() >= 4 && days.len() <= 6, "100 hours touch four or five days: {}", days.len());
    assert_ne!(earned, 0, "the short was paying");
}

#[test]
fn the_first_day_and_a_day_with_missing_hours_are_marked_incomplete_not_zero() {
    let mut env = hedged();
    env.observed_until_complete_days(3, 0.99);
    let before = env.lookback_now();
    assert_eq!(before.run, 3, "the first day is incomplete, the next three are whole");
    let first = env.day_records().into_iter().min_by_key(|d| d.day).unwrap();
    assert!(first.flags & DAY_INCOMPLETE != 0, "nothing came before the very first reading");
    // Miss four hours: the gap is visible, and the day it falls in is marked.
    let _ = env.ctx.advance_time(4 * 3600);
    env.observed_hours(1, 0.99);
    let today = env.market_funding_points().last().unwrap().0 / DAY_SECS;
    assert!(
        env.day_records().iter().any(|d| d.day >= today - 1 && d.flags & DAY_INCOMPLETE != 0),
        "the day with the gap is marked incomplete"
    );
    assert_eq!(env.lookback_now().run, if today == env.day_records().iter().map(|d| d.day).max().unwrap() { 3 } else { 0 });
    // Once the day is over, the run ending yesterday cannot count through it.
    while env.market_funding_points().last().unwrap().0 / DAY_SECS == today {
        env.observed_hours(1, 0.99);
    }
    assert_eq!(env.lookback_now().run, 0, "a day with a gap is not counted, and neither is anything before it");
}

#[test]
fn off_needs_seven_complete_days_and_then_uses_what_exists() {
    let mut env = hedged();
    env.observed_until_complete_days(MIN_OFF_DAYS - 1, 0.98);
    env.dump_decision("six_days", "wait", "too few days");
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
    env.observed_until_complete_days(MIN_OFF_DAYS, 0.98);
    assert!(env.lookback_now().run >= MIN_OFF_DAYS && env.lookback_now().run < LOOKBACK_DAYS);
    assert!(env.lookback_now().earned < 0);
    switch(&mut env).expect("seven complete negative days turn the hedge off");
    assert_eq!(env.position_lots(), 0);
    // Closing the short restarts Phoenix's running funding total; the day it happens must not read as a gain.
    env.observed_hours(30, 0.98);
    let gains: Vec<_> = env.day_records().into_iter().filter(|d| d.earned > 0).collect();
    assert!(gains.is_empty(), "no day shows a gain from the close: {gains:?}");
}

#[test]
fn a_month_of_good_funding_is_not_undone_by_one_terrible_day() {
    let mut env = hedged();
    // Fourteen good days, one terrible one, then good days again.
    env.observed_until_complete_days(14, 1.02);
    env.observed_hours(24, 0.90);
    env.observed_until_complete_days(20, 1.02);
    let seen = env.lookback_now();
    let worst = env.day_records().into_iter().map(|d| d.earned).min().unwrap();
    assert!(worst < 0, "one day was a loss: {worst}");
    assert!(seen.earned > 0, "the month is still ahead: {}", seen.earned);
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), -200, "the short stays");
}

#[test]
fn a_stale_market_index_marks_its_days_and_blocks_switching_on() {
    let mut env = hedged();
    env.observed_until_complete_days(MIN_OFF_DAYS, 0.98);
    switch(&mut env).expect("off");
    // The index stops updating for a day.
    for _ in 0..30 {
        let _ = env.ctx.advance_time(3600);
        let obs = env.observe_ix();
        env.send(vec![obs]).unwrap();
        env.ctx.svm.expire_blockhash();
    }
    assert!(env.day_records().iter().any(|d| d.flags & DAY_MARKET_STALE != 0), "the stale days are marked");
    env.observed_until_complete_days(LOOKBACK_DAYS, 1.02);
    assert!(env.lookback_now().market.is_none(), "a stale day keeps the market side of the lookback closed");
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
}
