//! Hourly observations (LiteSVM, real Phoenix binaries, the program built
//! from this repo).
mod common;

use common::real::{self, assert_error};
use tidemark::TidemarkError;
use tidemark::state::{RING_CAPACITY, Vault};

const SOL: u64 = 1_000_000_000;

fn hedged_env() -> real::Real {
    let mut env = real::setup();
    env.ctx.set_mark_price("SOL", 150.0).unwrap();
    env.open_and_deposit(SOL);
    let hedge = env.hedge_ix();
    env.send(vec![hedge]).unwrap();
    env
}

#[test]
fn observe_records_position_quote_balance_and_funding() {
    let mut env = hedged_env();
    for _ in 0..3 {
        env.accrue_funding_hour();
    }
    let ix = env.observe_ix();
    env.send(vec![ix]).expect("observe succeeds");

    let mut data = env.vault_data();
    let vault = Vault::load(&mut data).unwrap();
    assert_eq!(vault.ring_len(), 1);
    let reading = vault.reading(0).unwrap();
    println!("reading {reading:?} earned {}", vault.earned());
    assert_eq!(reading.base_lots, -100);
    assert!(reading.timestamp > 0);
    assert_eq!(vault.earned(), reading.funding_accumulated);
    assert!(vault.earned() > 0, "a short is paid funding while the perp trades over spot");
}

#[test]
fn a_second_observe_within_the_hour_is_refused() {
    let mut env = hedged_env();
    let ix = env.observe_ix();
    env.send(vec![ix.clone()]).unwrap();
    let _ = env.ctx.advance_time(1_800);
    assert_error(env.send(vec![ix.clone()]), TidemarkError::ObserveTooSoon);
    let _ = env.ctx.advance_time(1_800);
    env.send(vec![ix]).expect("an hour later it works");
    let mut data = env.vault_data();
    assert_eq!(Vault::load(&mut data).unwrap().ring_len(), 2);
}

#[test]
fn anyone_can_observe_and_nobody_can_pass_numbers() {
    let mut env = hedged_env();
    let mut ix = env.observe_ix();
    ix.data.extend_from_slice(&1_000_000u64.to_le_bytes());
    assert_error(env.send(vec![ix]), TidemarkError::InvalidInstruction);
    let ix = env.observe_ix();
    env.send_as("tidemark-stranger", vec![ix]).expect("a stranger can observe");
}

#[test]
fn the_reading_ring_keeps_the_latest_week() {
    let mut env = hedged_env();
    let ix = env.observe_ix();
    let total = RING_CAPACITY + 5;
    for _ in 0..total {
        env.send(vec![ix.clone()]).unwrap();
        let _ = env.ctx.advance_time(3_600);
    }
    let mut data = env.vault_data();
    let vault = Vault::load(&mut data).unwrap();
    assert_eq!(vault.ring_len(), RING_CAPACITY);
    let oldest = vault.reading(0).unwrap().timestamp;
    let newest = vault.reading(RING_CAPACITY - 1).unwrap().timestamp;
    assert_eq!(newest - oldest, 3_600 * (RING_CAPACITY as u32 - 1), "readings stay in order across the wrap");
}
