//! Opening a vault and depositing into it (LiteSVM, real Phoenix binaries,
//! the program built from this repo).
mod common;

use common::LAMPORTS_PER_SOL;
use common::real::{self, MIN_DEPOSIT, assert_error};
use tidemark::TidemarkError;
use tidemark::state::{Vault, vault};

#[test]
fn open_vault_creates_the_owners_vault_even_if_its_address_was_pre_funded() {
    open_and_check(real::setup());
}

#[test]
fn open_vault_tops_up_an_unfunded_authority_to_the_rent_minimum() {
    open_and_check(real::setup_with_prefund(0));
}

fn open_and_check(mut env: real::Real) {
    env.init_config().unwrap();
    let ix = env.open_vault_ix(env.owner);
    env.send(vec![ix]).expect("open_vault succeeds");

    let authority = env.ctx.svm.get_account(&env.vault).expect("vault authority exists");
    assert_eq!(authority.owner, common::real::SYSTEM, "the authority stays a plain system account");
    assert!(authority.data.is_empty());
    assert!(authority.lamports >= env.ctx.svm.minimum_balance_for_rent_exemption(0));

    let account = env.ctx.svm.get_account(&env.state).expect("vault state exists");
    assert_eq!(account.owner, env.program);
    assert_eq!(account.data.len(), vault::SIZE);
    let mut data = account.data.clone();
    let vault = Vault::load(&mut data).unwrap();
    assert_eq!(vault.owner(), env.owner.to_bytes());
    assert_eq!(vault.trader(), env.trader.to_bytes());
    assert_eq!(vault.sol_lamports(), 0);
    assert!(!vault.hedge_on());
    assert!(account.lamports >= env.ctx.svm.minimum_balance_for_rent_exemption(vault::SIZE));
}

#[test]
fn open_vault_cannot_run_twice_and_needs_the_vaults_own_trader() {
    let mut env = real::setup();
    env.init_config().unwrap();
    let ix = env.open_vault_ix(env.owner);
    env.send(vec![ix.clone()]).unwrap();
    assert_error(env.send(vec![ix]), TidemarkError::VaultAlreadyOpen);

    // A stranger's vault with the owner's trader account is refused.
    let mut wrong = env.open_vault_ix(env.stranger);
    wrong.accounts[4].pubkey = env.trader;
    assert_error(env.send_as("tidemark-stranger", vec![wrong]), TidemarkError::TraderAccountInvalid);
}

#[test]
fn deposit_puts_the_sol_into_phoenix_collateral() {
    let mut env = real::setup();
    env.open_and_deposit(2 * LAMPORTS_PER_SOL);
    assert_eq!(env.phoenix_sol(), 2 * LAMPORTS_PER_SOL);
    let mut data = env.vault_data();
    assert_eq!(Vault::load(&mut data).unwrap().sol_lamports(), 2 * LAMPORTS_PER_SOL);

    let ix = env.deposit_ix(env.owner, MIN_DEPOSIT);
    env.send(vec![ix]).unwrap();
    assert_eq!(env.phoenix_sol(), 2 * LAMPORTS_PER_SOL + MIN_DEPOSIT);
}

#[test]
fn deposit_below_the_minimum_is_refused() {
    let mut env = real::setup();
    env.open_and_deposit(MIN_DEPOSIT);
    let ix = env.deposit_ix(env.owner, MIN_DEPOSIT - 1);
    assert_error(env.send(vec![ix]), TidemarkError::DepositBelowMinimum);
    assert_eq!(env.phoenix_sol(), MIN_DEPOSIT);
}

#[test]
fn only_the_owner_can_deposit_into_a_vault() {
    let mut env = real::setup();
    env.open_and_deposit(MIN_DEPOSIT);
    let ix = env.deposit_ix(env.stranger, MIN_DEPOSIT);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);
    assert_eq!(env.phoenix_sol(), MIN_DEPOSIT);
}

#[test]
fn opening_a_vault_creates_its_conditional_orders_account_paid_by_the_owner() {
    let mut env = real::setup();
    env.init_config().expect("config");
    let before = env.lamports_of(&env.owner);
    let ix = env.open_vault_ix(env.owner);
    let sent = env.send(vec![ix]).expect("open vault");
    let account = env.ctx.svm.get_account(&env.conditional_orders()).expect("the stop's home exists");
    assert_eq!(account.owner, *phoenix_rise_ix::constants::PHOENIX_PROGRAM_ID);
    assert_eq!(account.data.len(), 96 + 112 * 16);
    let state_rent = env.ctx.svm.minimum_balance_for_rent_exemption(tidemark::state::vault::SIZE);
    let paid = before - env.lamports_of(&env.owner) - sent.metadata.fee;
    println!("conditional orders account: {} bytes, {} lamports rent", account.data.len(), account.lamports);
    assert_eq!(paid, state_rent + account.lamports, "the owner paid the state rent and the stop account's rent (the authority was pre-funded)");
}
