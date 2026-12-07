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
    assert!((-200..=-195).contains(&lots), "the short is back, a little under 200 lots: {lots}");
    assert_eq!(env.phoenix_sol() / 10_000_000, lots.unsigned_abs(), "and equals the SOL held, in whole lots");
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
fn a_negative_week_of_funding_turns_the_hedge_off_and_it_stays_off() {
    let mut env = hedged(8, 0.98);
    assert_eq!(env.position_lots(), -200);
    let ix = env.switch_ix();
    env.send_as("tidemark-stranger", vec![ix.clone()]).expect("anyone can switch");
    assert_eq!(env.position_lots(), 0, "the short is closed");

    // Called again: with the hedge off, switching back on needs a full week
    // of market readings, and there are only a few hours.
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
    // And the hedge instruction no longer opens a short.
    let hedge = env.hedge_ix();
    assert_error(env.send(vec![hedge]), TidemarkError::HedgeSwitchedOff);
    assert_eq!(env.position_lots(), 0);
}

#[test]
fn positive_funding_leaves_the_hedge_alone() {
    let mut env = hedged(8, 1.02);
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), -200);
}

#[test]
fn switch_takes_no_numbers() {
    // The only data is the swap route; anything after it, or numbers in its
    // place, is refused and nothing changes.
    let mut env = hedged(8, 0.98);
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
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
}

#[test]
fn the_hedge_comes_back_once_a_week_of_market_funding_is_not_negative() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // The market pays nothing either way for a week: not negative.
    env.observed_hours(168, 1.0);
    switch(&mut env).expect("the switch turns the hedge back on");
    assert_hedge_restored(&mut env);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).expect("and the hedge instruction works again");
}

#[test]
fn switching_on_at_exactly_zero_market_funding_is_allowed() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    env.observed_hours(168, 1.0);
    let points = env.market_funding_points();
    assert_eq!(points.first().unwrap().1, points.last().unwrap().1, "the index did not move over the week");
    switch(&mut env).expect("zero is not negative");
    assert_hedge_restored(&mut env);
}

#[test]
fn the_hedge_stays_off_while_the_market_keeps_paying_shorts_nothing() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // A full week with no position, while the market funding stays negative.
    // The vault earns nothing meanwhile; that must not count.
    env.observed_hours(168, 0.98);
    assert_error(switch(&mut env), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), 0);
    // Market funding turns positive and stays so for a week.
    env.observed_hours(168, 1.02);
    switch(&mut env).expect("market funding is non-negative over the week");
    assert_hedge_restored(&mut env);
}

#[test]
fn a_positive_last_three_days_do_not_outweigh_a_negative_week() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // Four days of negative funding, then three days of positive: the last
    // 72 hours are positive but the week is negative.
    env.observed_hours(96, 0.98);
    env.observed_hours(72, 1.02);
    assert_error(switch(&mut env), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), 0);
}

#[test]
fn switching_on_needs_a_full_week_of_market_readings() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    env.observed_hours(100, 1.02);
    assert_error(switch(&mut env), TidemarkError::TooFewReadings);
    assert_eq!(env.position_lots(), 0);
}

#[test]
fn a_second_switch_within_seven_days_is_refused_and_allowed_after() {
    let mut env = hedged(60, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // The market week turns positive well inside the seven days.
    env.observed_hours(108, 1.02);
    assert_error(switch(&mut env), TidemarkError::SwitchTooSoon);
    assert_eq!(env.position_lots(), 0, "nothing changed");
    // Seven days after the first switch it is allowed.
    env.observed_hours(60, 1.02);
    switch(&mut env).expect("the dwell has passed");
    assert_hedge_restored(&mut env);
}

#[test]
fn market_funding_is_recorded_while_the_hedge_is_off() {
    let mut env = hedged(8, 0.98);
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
    let mut env = hedged(8, 0.98);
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
    assert_error(switch(&mut env), TidemarkError::StaleFunding);
    assert_eq!(env.position_lots(), 0);
    // Once the index is live again and positive for a week, it switches.
    env.observed_hours(168, 1.02);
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
