//! The hedge: the program shorts SOL-PERP to match the SOL collateral, in
//! whole lots, with nothing supplied by the caller (LiteSVM, real Phoenix
//! binaries, the program built from this repo).
mod common;

use common::real::{self, assert_error};
use tidemark::TidemarkError;
use tidemark::state::Vault;

const SOL: u64 = 1_000_000_000;

fn hedged_env(deposit: u64) -> real::Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(deposit);
    env
}

#[test]
fn hedge_shorts_whole_lots_of_the_collateral_rounded_down() {
    // 0.057 SOL is five whole 0.01 SOL lots and a remainder that stays unhedged.
    let mut env = hedged_env(57_000_000);
    let ix = env.hedge_ix();
    env.send(vec![ix]).expect("hedge succeeds");
    assert_eq!(env.position_lots(), -5);
    let mut data = env.vault_data();
    assert!(Vault::load(&mut data).unwrap().hedge_on());
}

#[test]
fn hedge_matches_a_larger_deposit_and_is_idempotent() {
    let mut env = hedged_env(3 * SOL);
    let ix = env.hedge_ix();
    env.send(vec![ix.clone()]).unwrap();
    assert_eq!(env.position_lots(), -300);
    env.send(vec![ix]).unwrap();
    assert_eq!(env.position_lots(), -300, "a second hedge changes nothing");
}

#[test]
fn hedge_grows_with_a_later_deposit() {
    let mut env = hedged_env(real::MIN_DEPOSIT);
    let ix = env.hedge_ix();
    env.send(vec![ix.clone()]).unwrap();
    assert_eq!(env.position_lots(), -5);
    let deposit = env.deposit_ix(env.owner, SOL);
    env.send(vec![deposit]).unwrap();
    env.send(vec![ix]).unwrap();
    assert_eq!(env.position_lots(), -105);
}

#[test]
fn anyone_can_hedge_and_only_to_the_collateral() {
    let mut env = hedged_env(SOL);
    let ix = env.hedge_ix();
    env.send_as("tidemark-stranger", vec![ix]).expect("a stranger can crank the hedge");
    assert_eq!(env.position_lots(), -100);
}

#[test]
fn hedge_takes_no_numbers_from_the_caller() {
    let mut env = hedged_env(SOL);
    for extra in [vec![1u8], 500u64.to_le_bytes().to_vec(), vec![0u8; 16]] {
        let mut ix = env.hedge_ix();
        ix.data.extend_from_slice(&extra);
        assert_error(env.send(vec![ix]), TidemarkError::InvalidInstruction);
    }
    assert_eq!(env.position_lots(), 0, "no short was opened by a malformed call");
}

#[test]
fn the_program_trusts_phoenixs_collateral_over_its_own_record() {
    let mut env = hedged_env(SOL);
    let ix = env.hedge_ix();
    env.send(vec![ix.clone()]).unwrap();
    assert_eq!(env.position_lots(), -100);

    // A record that is wrong in either direction changes nothing: the short
    // is sized from the SOL Phoenix holds, and the record is corrected.
    for wrong in [400_000_000u64, 50 * SOL, 0] {
        env.set_recorded_sol(wrong);
        env.send(vec![ix.clone()]).unwrap();
        assert_eq!(env.position_lots(), -100);
        let mut data = env.vault_data();
        assert_eq!(Vault::load(&mut data).unwrap().sol_lamports(), SOL);
    }
}

#[test]
fn hedge_refuses_accounts_the_config_does_not_pin() {
    let mut env = hedged_env(SOL);
    let mut ix = env.hedge_ix();
    // Replace the orderbook (account index: vault, config, then the block).
    let orderbook = env.pins.orderbook;
    let slot = ix.accounts.iter().position(|m| m.pubkey == orderbook).unwrap();
    ix.accounts[slot].pubkey = env.stranger;
    assert_error(env.send(vec![ix]), TidemarkError::ConfigMismatch);
    assert_eq!(env.position_lots(), 0);
}
