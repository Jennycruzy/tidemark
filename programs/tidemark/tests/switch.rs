//! The hedge switch (LiteSVM, real Phoenix binaries, the program built from
//! this repo).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error};
use tidemark::TidemarkError;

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

    // Called twice: the rule asks for no change.
    assert_error(env.send(vec![ix]), TidemarkError::SwitchNotNeeded);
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
    let mut env = hedged(8, 0.98);
    for extra in [vec![1u8], 1u64.to_le_bytes().to_vec()] {
        let mut ix = env.switch_ix();
        ix.data.extend_from_slice(&extra);
        assert_error(env.send(vec![ix]), TidemarkError::InvalidInstruction);
    }
    assert_eq!(env.position_lots(), -200, "nothing changed");
}

#[test]
fn switch_needs_enough_readings() {
    let mut env = hedged(2, 0.98);
    let ix = env.switch_ix();
    assert_error(env.send(vec![ix]), TidemarkError::TooFewReadings);
}

#[test]
fn the_hedge_comes_back_once_three_days_are_no_longer_negative() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // The market pays nothing either way for three days: not negative.
    env.observed_hours(80, 1.0);
    env.send(vec![ix]).expect("the switch turns the hedge back on");
    assert_eq!(env.position_lots(), -200);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).expect("and the hedge instruction works again");
}

#[test]
fn the_hedge_stays_off_while_the_market_keeps_paying_shorts_nothing() {
    let mut env = hedged(8, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix.clone()]).unwrap();
    // More than three days with no position, while the market funding stays
    // negative. The vault earns nothing meanwhile; that must not count.
    env.observed_hours(80, 0.98);
    assert_error(env.send(vec![ix.clone()]), TidemarkError::SwitchNotNeeded);
    assert_eq!(env.position_lots(), 0);
    // Market funding turns positive and stays so for three days.
    env.observed_hours(75, 1.02);
    env.send(vec![ix]).expect("market funding is non-negative over 72 hours");
    assert_eq!(env.position_lots(), -200);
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
    assert_error(env.send(vec![ix.clone()]), TidemarkError::StaleFunding);
    assert_eq!(env.position_lots(), 0);
    // Once the index is live again and positive for three days, it switches.
    env.observed_hours(75, 1.02);
    env.send(vec![ix]).expect("a live index is believed");
    assert_eq!(env.position_lots(), -200);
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
