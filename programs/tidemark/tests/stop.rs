//! The stop that closes the short before liquidation risk (LiteSVM, real
//! Phoenix binaries, the program built from this repo).
mod common;

use common::LAMPORTS_PER_SOL as SOL;
use common::real::{self, Real, assert_error};
use tidemark::TidemarkError;

const ENTRY: usize = 96 + 112; // index 1

fn hedged(sol: u64) -> Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(sol * SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env
}

fn trigger(env: &Real) -> u64 {
    let d = env.ctx.account_data(&env.conditional_orders());
    u64::from_le_bytes(d[ENTRY + 64..ENTRY + 72].try_into().unwrap())
}

fn armed(env: &Real, index: usize) -> bool {
    let d = env.ctx.account_data(&env.conditional_orders());
    d[96 + 112 * index + 81] & 1 != 0
}

#[test]
fn hedging_arms_a_stop_at_the_configured_distance_above_the_mark() {
    let mut env = hedged(2);
    assert!(armed(&env, 1));
    let mark = env.ctx.position(&env.vault_actor, "SOL").unwrap().mark_price_ticks;
    let t = trigger(&env);
    println!("mark {mark} ticks, stop at {t} ticks (+{} bps)", (t - mark) * 10_000 / mark);
    assert_eq!(t, mark + mark * 2_500 / 10_000);
    let d = env.ctx.account_data(&env.conditional_orders());
    assert_eq!(d[ENTRY + 61], 100, "it closes the whole position, whatever its size");
}

#[test]
fn hedging_again_replaces_the_stop_and_never_stacks_them() {
    let mut env = hedged(2);
    // More SOL, a later price: the hedge grows and the stop moves with the mark.
    env.ctx.set_mark_price("SOL", 160.0).unwrap();
    let deposit = env.deposit_ix(env.owner, SOL);
    env.send(vec![deposit]).unwrap();
    let hedge = env.hedge_ix();
    env.ctx.refresh_all_prices().unwrap();
    env.send(vec![hedge]).unwrap();
    assert!(armed(&env, 1));
    assert!(!armed(&env, 2), "one stop only");
    let mark = env.ctx.position(&env.vault_actor, "SOL").unwrap().mark_price_ticks;
    assert_eq!(trigger(&env), mark + mark * 2_500 / 10_000);
}

#[test]
fn the_stop_closes_the_short_when_the_price_rises_to_it() {
    let mut env = hedged(2);
    assert_eq!(env.position_lots(), -200);
    env.ctx.set_mark_price("SOL", 195.0).unwrap();
    env.ctx.refresh_all_prices().unwrap();
    let vault_actor = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&vault_actor, "SOL").expect("the stop fires above its trigger");
    assert_eq!(env.position_lots(), 0, "the short is closed");
    assert_eq!(env.phoenix_sol(), 2 * SOL, "the SOL collateral is untouched");
}

#[test]
fn the_stop_does_not_fire_below_its_trigger() {
    let mut env = hedged(2);
    env.ctx.set_mark_price("SOL", 180.0).unwrap();
    env.ctx.refresh_all_prices().unwrap();
    let vault_actor = env.vault_actor.clone();
    assert!(env.ctx.execute_conditional_orders(&vault_actor, "SOL").is_err());
    assert_eq!(env.position_lots(), -200);
}

#[test]
fn switching_the_hedge_off_cancels_the_stop() {
    let mut env = hedged(2);
    env.observed_until_complete_days(7, 0.98);
    let ix = env.switch_ix();
    env.send(vec![ix]).expect("switch off");
    assert_eq!(env.position_lots(), 0);
    assert!(!armed(&env, 1));
}

#[test]
fn the_conditional_account_must_be_the_vaults_own() {
    let mut env = hedged(2);
    let mut hedge = env.hedge_ix();
    let last = hedge.accounts.len() - 1;
    hedge.accounts[last].pubkey = solana_pubkey::Pubkey::new_unique();
    assert_error(env.send(vec![hedge]), TidemarkError::TraderAccountInvalid);
    let mut hedge = env.hedge_ix();
    hedge.accounts.pop();
    assert!(env.send(vec![hedge]).is_err());
}

#[test]
fn a_short_reopened_within_the_hour_does_not_count_as_a_funding_loss() {
    let mut env = hedged(2);
    env.observed_hours(30, 1.02);
    let earned = |env: &Real| env.day_records().iter().map(|d| d.earned).sum::<i64>();
    let before = earned(&env);
    assert!(before > 0, "the short earned funding: {before}");

    // The stop fires and the hedge is put back before the next reading.
    env.ctx.set_mark_price("SOL", 195.0).unwrap();
    env.ctx.refresh_all_prices().unwrap();
    let vault_actor = env.vault_actor.clone();
    env.ctx.execute_conditional_orders(&vault_actor, "SOL").expect("the stop fires");
    assert_eq!(env.position_lots(), 0);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).expect("hedge again");
    assert_eq!(env.position_lots(), -200);

    // Phoenix's running total started again; the next reading must not book
    // that as a loss of everything earned so far.
    env.observed_hours_at(195.0, 1, 1.02);
    assert!(earned(&env) >= before, "earned fell from {before} to {}", earned(&env));
    assert!(env.day_records().iter().all(|d| d.earned >= 0), "{:?}", env.day_records());
}
