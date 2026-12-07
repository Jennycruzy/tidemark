//! `withdraw_winnings`: pays CASH winnings that were credited to stakes out
//! to the owner. Only the owner can take them, and only to a CASH account the
//! owner holds. Winnings are never put back into a bet.
//!
//! Accounts: `[owner (signer), vault state (writable), vault authority, the
//! vault's CASH token account (writable), the owner's CASH token account
//! (writable), CASH mint, Token-2022 program]`. Data: `amount u64`, with
//! `u64::MAX` meaning every credited winning.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use super::{check_owner, check_vault};
use crate::cpi::{Call, require};
use crate::error::TidemarkError;
use crate::state::{VAULT_SEED, Vault};
use crate::world::{CASH_MINT, TOKEN_2022, token_2022_ata, token_balance};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, state, authority, cash_account, owner_cash, cash_mint, token_program] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.len() == 8, TidemarkError::InvalidInstruction)?;
    let requested = u64::from_le_bytes(data.try_into().unwrap());
    require(token_program.key() == &TOKEN_2022 && cash_mint.key() == &CASH_MINT, TidemarkError::TokenAccountInvalid)?;
    let (vault_owner, bump) = check_vault(program_id, state, authority)?;
    check_owner(owner, &vault_owner)?;
    require(cash_account.key() == &token_2022_ata(authority.key(), &CASH_MINT), TidemarkError::TokenAccountInvalid)?;
    // Payable only to a CASH account of the owner's own.
    token_balance(owner_cash, &CASH_MINT, owner.key())?;
    let held = token_balance(cash_account, &CASH_MINT, authority.key())?;

    let pending = Vault(&mut state.try_borrow_mut_data()?[..]).cash_pending();
    let amount = if requested == u64::MAX { pending } else { requested };
    require(amount > 0, TidemarkError::ZeroAmount)?;
    require(amount <= pending && amount <= held, TidemarkError::WithdrawTooLarge)?;
    // Record first; the transfer below fails the whole instruction if it fails.
    Vault(&mut state.try_borrow_mut_data()?[..]).set_cash_pending(pending - amount);

    let decimals = cash_mint.try_borrow_data()?.get(44).copied().ok_or(TidemarkError::TokenAccountInvalid)?;
    let mut ix = [0u8; 10];
    ix[0] = 12; // transfer_checked
    ix[1..9].copy_from_slice(&amount.to_le_bytes());
    ix[9] = decimals;
    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(vault_owner.as_ref()), Seed::from(&bump_seed)];
    let mut call = Call::with_capacity(4);
    call.add(cash_account, true, false);
    call.add(cash_mint, false, false);
    call.add(owner_cash, true, false);
    call.add(authority, false, true);
    call.invoke(token_program.key(), &ix, &[Signer::from(&seeds)])
}
