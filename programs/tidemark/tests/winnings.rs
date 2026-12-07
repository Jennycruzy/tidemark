//! Paying credited winnings out to the owner (LiteSVM, real Token-2022).
mod common;

use common::real::{Real, assert_error};
use common::world::{self, ATA_PROGRAM, AMOUNT, CASH, LATER, TOKEN_2022, linked};
use solana_instruction::{AccountMeta, Instruction};
use solana_pubkey::Pubkey;
use tidemark::TidemarkError;

/// A credited stake, and a CASH account made for `holder` through the ATA program.
fn credited() -> (Real, Pubkey, Pubkey) {
    let (mut env, stake, set, mint) = linked(world::YES_WINS, true, 0, None);
    env.determine_market(&set, world::YES_WINS.0, LATER);
    env.world_redeems(&mint, AMOUNT, AMOUNT);
    let ix = env.credit_ix(stake, &set, mint);
    env.send(vec![ix]).expect("credit");
    let owner = env.owner;
    let to = cash_account_for(&mut env, owner);
    (env, stake, to)
}

fn cash_account_for(env: &mut Real, holder: Pubkey) -> Pubkey {
    let ata = env.ata(&holder, &CASH);
    let ix = Instruction {
        program_id: ATA_PROGRAM,
        accounts: vec![
            AccountMeta::new(env.owner, true),
            AccountMeta::new(ata, false),
            AccountMeta::new_readonly(holder, false),
            AccountMeta::new_readonly(CASH, false),
            AccountMeta::new_readonly(common::real::SYSTEM, false),
            AccountMeta::new_readonly(TOKEN_2022, false),
        ],
        data: vec![1],
    };
    env.send(vec![ix]).expect("create a CASH account");
    ata
}

#[test]
fn the_owner_takes_credited_winnings_out_in_cash() {
    let (mut env, _stake, to) = credited();
    let vault_cash = env.ata(&env.vault, &CASH);
    let ix = env.withdraw_winnings_ix(env.owner, to, 10_000_000);
    env.send(vec![ix]).expect("withdraw part");
    assert_eq!(env.cash_of(&to), 10_000_000);
    assert_eq!(env.cash_pending(), AMOUNT - 10_000_000);
    assert_eq!(env.cash_of(&vault_cash), AMOUNT - 10_000_000);
    let ix = env.withdraw_winnings_ix(env.owner, to, u64::MAX);
    env.send(vec![ix]).expect("withdraw the rest");
    assert_eq!(env.cash_of(&to), AMOUNT);
    assert_eq!(env.cash_pending(), 0);
}

#[test]
fn nobody_else_can_take_winnings() {
    let (mut env, _stake, to) = credited();
    let stranger = env.stranger;
    let theirs = cash_account_for(&mut env, stranger);
    // Signing as themselves, naming their own account.
    let ix = env.withdraw_winnings_ix(stranger, theirs, AMOUNT);
    assert_error(env.send_as("tidemark-stranger", vec![ix]), TidemarkError::VaultOwnerMismatch);
    // Naming the owner's key without the owner's signature.
    let mut ix = env.withdraw_winnings_ix(env.owner, theirs, AMOUNT);
    ix.accounts[0].is_signer = false;
    assert!(env.send_as("tidemark-stranger", vec![ix]).is_err());
    // The owner cannot be made to pay a stranger's account either.
    let ix = env.withdraw_winnings_ix(env.owner, theirs, AMOUNT);
    assert_error(env.send(vec![ix]), TidemarkError::TokenAccountInvalid);
    assert_eq!(env.cash_of(&theirs), 0);
    assert_eq!(env.cash_of(&to), 0);
    assert_eq!(env.cash_pending(), AMOUNT);
}

#[test]
fn only_credited_winnings_can_leave() {
    let (mut env, _stake, to) = credited();
    // More CASH than was credited sits in the vault's account (not yet credited to any stake).
    let vault_cash = env.ata(&env.vault, &CASH);
    let mut a = env.ctx.svm.get_account(&vault_cash).unwrap();
    let held = u64::from_le_bytes(a.data[64..72].try_into().unwrap());
    a.data[64..72].copy_from_slice(&(held + 5_000_000).to_le_bytes());
    env.ctx.svm.set_account(vault_cash, a).unwrap();
    let ix = env.withdraw_winnings_ix(env.owner, to, AMOUNT + 1);
    assert_error(env.send(vec![ix]), TidemarkError::WithdrawTooLarge);
    let ix = env.withdraw_winnings_ix(env.owner, to, 0);
    assert_error(env.send(vec![ix]), TidemarkError::ZeroAmount);
    let ix = env.withdraw_winnings_ix(env.owner, to, u64::MAX);
    env.send(vec![ix]).unwrap();
    assert_eq!(env.cash_of(&to), AMOUNT, "exactly the credited winnings");
    assert_eq!(env.cash_of(&vault_cash), 5_000_000);
    // Nothing is left to take.
    let ix = env.withdraw_winnings_ix(env.owner, to, u64::MAX);
    assert_error(env.send(vec![ix]), TidemarkError::ZeroAmount);
}
