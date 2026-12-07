//! The hedge switch (LiteSVM, real Phoenix binaries, the program built from
//! this repo).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error};
use tidemark::TidemarkError;

/// Send a switch with the route its direction needs.
fn switch(env: &mut Real) -> Result<phoenix_rise_litesvm_test::SentTransaction, phoenix_rise_litesvm_test::LocalnetTransactionError> {
    let ix = env.switch_ix();
    env.send(vec![ix])
}

/// After a round trip through dollars the hedge is back on and equals the SOL
/// bought back, which is a little under the original two SOL: the closing
/// trade and the two sales cost fees and slippage.
fn assert_hedge_restored(env: &mut Real) {
    let lots = env.position_lots();
    assert!((-200..=-180).contains(&lots), "the short is back, under 200 lots by the fees and the funding paid while it was on: {lots}");
    assert_eq!(env.phoenix_sol() / 10_000_000, lots.unsigned_abs(), "and equals the SOL held, in whole lots");
}

/// Hedged, then hourly observations until the daily records hold `days`
/// complete days ending yesterday.
fn hedged_days(days: usize, perp_over_spot: f64) -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(2 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_until_complete_days(days, perp_over_spot);
    env
}

fn hedged(hours: usize, perp_over_spot: f64) -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(2 * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env.observed_hours(hours, perp_over_spot);
    env
}

#[test]
fn a_negative_stretch_of_funding_turns_the_hedge_off_and_it_stays_off() {
    let mut env = hedged_days(7, 0.98);
    assert_eq!(env.position_lots(), -200);
    env.dump_decision("off_after_seven_days_of_losses", "off", "turn off");
    let ix = env.switch_ix();
    env.send_as("tidemark-stranger", vec![ix.clone()]).expect("anyone can switch");
    assert_eq!(env.position_lots(), 0, "the short is closed");

    // Called again: with the hedge off, switching back on needs thirty
    // complete days, and there are only a few.
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
    // And the hedge instruction no longer opens a short.
    let hedge = env.hedge_ix();
    assert_error(env.send(vec![hedge]), TidemarkError::HedgeSwitchedOff);
    assert_eq!(env.position_lots(), 0);
}

#[test]
fn positive_funding_leaves_the_hedge_alone() {
    let mut env = hedged_days(7, 1.02);
    env.dump_decision("positive_funding", "none", "not needed");
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), -200);
}

#[test]
fn switch_takes_no_numbers() {
    // The only data is the swap route; anything after it, or numbers in its
    // place, is refused and nothing changes.
    let mut env = hedged_days(7, 0.98);
    for extra in [vec![1u8], 1u64.to_le_bytes().to_vec()] {
        let mut ix = env.switch_ix();
        ix.data.extend_from_slice(&extra);
        assert_error(env.send(vec![ix]), TidemarkError::VenueDataInvalid);
    }
    let mut numbers_only = env.switch_ix();
    numbers_only.data.truncate(1);
    numbers_only.data.extend_from_slice(&5u64.to_le_bytes());
    assert_error(env.send(vec![numbers_only]), TidemarkError::VenueDataInvalid);
    assert_eq!(env.position_lots(), -200, "nothing changed");
}

#[test]
fn switch_needs_enough_readings() {
    let mut env = hedged(2, 0.98);
    env.dump_decision("few_readings", "wait", "too few readings");
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
}

#[test]
fn the_hedge_comes_back_once_a_month_of_market_funding_is_not_negative() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // Market funding turns positive and stays so until the last thirty days add up to more than nothing.
    env.observed_until_complete_days(30, 1.02);
    while env.lookback_now().market.is_none_or(|m| m < 0) {
        env.observed_hours(24, 1.02);
    }
    env.dump_decision("on_after_a_month", "on", "turn on");
    switch(&mut env).expect("the switch turns the hedge back on");
    assert_hedge_restored(&mut env);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).expect("and the hedge instruction works again");
}

#[test]
fn switching_on_at_exactly_zero_market_funding_is_allowed() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // Thirty complete days after the switch with the market at parity: the
    // index does not move, and the days the short paid have left the window.
    env.observed_hours(24 * 40, 1.0);
    let seen = env.lookback_now();
    assert_eq!(seen.market, Some(0), "the index did not move over the thirty days");
    switch(&mut env).expect("zero is not negative");
    assert_hedge_restored(&mut env);
}

#[test]
fn the_hedge_stays_off_while_the_market_keeps_paying_shorts_nothing() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // A month with no position, while the market funding stays negative.
    // The vault earns nothing meanwhile; that must not count.
    env.observed_until_complete_days(30, 0.98);
    env.dump_decision("market_still_negative", "none", "not needed");
    assert_error(switch(&mut env), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), 0);
    // Market funding turns positive until the month adds up to more than nothing.
    while env.lookback_now().market.is_none_or(|m| m < 0) {
        env.observed_hours(24, 1.02);
    }
    switch(&mut env).expect("market funding is non-negative over the thirty days");
    assert_hedge_restored(&mut env);
}

#[test]
fn a_positive_last_stretch_does_not_outweigh_a_negative_month() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // Most of the month is negative; the last few days are positive.
    env.observed_until_complete_days(24, 0.98);
    env.observed_until_complete_days(30, 1.02);
    assert!(env.lookback_now().market.is_some_and(|m| m < 0), "the month is still behind");
    assert_error(switch(&mut env), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), 0);
}

#[test]
fn switching_on_needs_thirty_complete_days_of_market_readings() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    env.observed_until_complete_days(20, 1.02);
    env.dump_decision("on_needs_thirty_days", "wait", "too few days");
    assert_error(switch(&mut env), TidemarkError::TooFewReadings);
    assert_eq!(env.position_lots(), 0);
}

#[test]
fn a_switch_right_after_switching_on_is_refused_until_the_dwell_has_passed() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    env.observed_until_complete_days(30, 1.02);
    while env.lookback_now().market.is_none_or(|m| m < 0) {
        env.observed_hours(24, 1.02);
    }
    switch(&mut env).expect("back on");
    // The short pays heavily for two days, so the rule wants the hedge off
    // again at once; the dwell says wait.
    env.observed_hours(60, 0.90);
    assert!(env.lookback_now().earned < 0, "the new losses are in the month: {:?}", env.lookback_now());
    env.dump_decision("dwell_after_switching_on", "wait", "dwell");
    assert_error(switch(&mut env), TidemarkError::SwitchTooSoon);
    assert_hedge_restored(&mut env);
}

#[test]
fn market_funding_is_recorded_while_the_hedge_is_off() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix]).unwrap();
    let before = env.market_funding_points();
    env.observed_hours(3, 0.98);
    let after = env.market_funding_points();
    assert!(after.last().unwrap().1 < before.last().unwrap().1, "the index keeps falling");
    env.observed_hours(3, 1.02);
    let up = env.market_funding_points();
    assert!(up.last().unwrap().1 > after.last().unwrap().1, "and rises when shorts earn");
}

#[test]
fn a_stalled_market_index_never_switches_the_hedge_on() {
    let mut env = hedged_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // Four days pass and the index is never updated: it is flat, which would
    // read as non-negative funding if it were believed.
    for _ in 0..80 {
        let _ = env.ctx.advance_time(3600);
        let obs = env.observe_ix();
        env.send(vec![obs]).expect("observe still records");
        env.ctx.svm.expire_blockhash();
    }
    env.dump_decision("stalled_index", "wait", "stale funding");
    assert_error(switch(&mut env), TidemarkError::StaleFunding);
    assert_eq!(env.position_lots(), 0);
    // Once the index is live again and positive, the stalled days are still in
    // the month: it waits until they have left it.
    env.observed_until_complete_days(30, 1.02);
    assert_error(switch(&mut env), TidemarkError::TooFewReadings);
    while env.lookback_now().market.is_none() {
        env.observed_hours(24, 1.02);
    }
    switch(&mut env).expect("a live index is believed");
    assert_hedge_restored(&mut env);
}

#[test]
fn a_stake_is_not_priced_on_a_stalled_index() {
    let mut env = hedged(8, 1.02);
    for _ in 0..4 {
        let _ = env.ctx.advance_time(3600);
        let obs = env.observe_ix();
        env.send(vec![obs]).unwrap();
        env.ctx.svm.expire_blockhash();
    }
    let ix = env.stake_ix(env.owner, 3);
    assert_error(env.send(vec![ix]), TidemarkError::StaleFunding);
}
