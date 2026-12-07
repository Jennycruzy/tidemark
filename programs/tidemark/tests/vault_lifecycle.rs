//! Opening a vault and depositing into it (LiteSVM, real Phoenix binaries,
//! the program built from this repo).
mod common;

use common::LAMPORTS_PER_SOL;
use common::real::{self, MIN_DEPOSIT, assert_error};
use tidemark::TidemarkError;
use tidemark::state::{Vault, vault};

#[test]
fn open_vault_creates_the_owners_vault_even_if_its_address_was_pre_funded() {
    let mut env = real::setup();
    env.init_config().unwrap();
    let ix = env.open_vault_ix(env.owner);
    env.send(vec![ix]).expect("open_vault succeeds");

    let account = env.ctx.svm.get_account(&env.vault).expect("vault exists");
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
    wrong.accounts[3].pubkey = env.trader;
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
