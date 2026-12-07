//! `attach`: links a World outcome position to one of the vault's stakes.
//!
//! The owner first moves outcome tokens (Token-2022) into the vault
//! authority's associated token account for that mint. `attach` then checks,
//! from the account bytes alone, that the market is a World market that
//! settles in CASH and is not yet determined, that the mint is one of its two
//! outcome mints, and that the stake is the vault's and has no position yet.
//! It records the mint, the market and the amount on the stake, and creates
//! the vault's CASH account if it does not exist so redemption has somewhere
//! to pay.
//!
//! Accounts: `[owner (signer, writable), vault state, vault authority, stake
//! (writable), market, outcome mint, the vault's outcome token account, CASH
//! mint, the vault's CASH token account (writable), Token-2022 program,
//! associated token program, system program, the link marker (writable, at
//! `["link", vault state, mint]`)]`. No data.
//!
//! The marker is created here and stays: a mint can be linked to one stake
//! of a vault only, so one outcome balance never backs two stakes.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;

use super::{check_owner, check_vault};
use crate::SYSTEM_PROGRAM;
use crate::cpi::{Call, create_pda, require};
use crate::error::TidemarkError;
use crate::state::{LINK_SEED, stake};
use crate::world::{ATA_PROGRAM, CASH_MINT, Market, TOKEN_2022, check_stake, token_2022_ata, token_balance};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, state, authority, stake_account, market_info, mint, outcome, cash_mint, cash_account, token_program, ata_program, system_program, link] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    require(
        token_program.key() == &TOKEN_2022
            && ata_program.key() == &ATA_PROGRAM
            && system_program.key() == &SYSTEM_PROGRAM
            && cash_mint.key() == &CASH_MINT,
        TidemarkError::MarketNotWorld,
    )?;
    let (vault_owner, _) = check_vault(program_id, state, authority)?;
    check_owner(owner, &vault_owner)?;
    check_stake(program_id, stake_account, state.key())?;
    {
        let d = stake_account.try_borrow_data()?;
        require(d[stake::STATUS] == stake::OPEN, TidemarkError::StakeAlreadyLinked)?;
    }

    let market = Market::load(market_info)?;
    require(mint.is_owned_by(&TOKEN_2022), TidemarkError::MintNotInMarket)?;
    require(market.redemption_bps(mint.key()).is_some(), TidemarkError::MintNotInMarket)?;
    require(!market.is_determined(Clock::get()?.slot), TidemarkError::MarketAlreadyDetermined)?;

    require(outcome.key() == &token_2022_ata(authority.key(), mint.key()), TidemarkError::TokenAccountInvalid)?;
    let amount = token_balance(outcome, mint.key(), authority.key())?;
    require(amount > 0, TidemarkError::TokenAccountInvalid)?;

    // One stake per mint: the marker's address is the claim.
    let (expected, link_bump) = find_program_address(&[LINK_SEED, state.key().as_ref(), mint.key().as_ref()], program_id);
    require(link.key() == &expected, TidemarkError::MintAlreadyLinked)?;
    require(link.data_len() == 0 && link.is_owned_by(&SYSTEM_PROGRAM), TidemarkError::MintAlreadyLinked)?;
    let bump_seed = [link_bump];
    let seeds = [Seed::from(LINK_SEED), Seed::from(state.key().as_ref()), Seed::from(mint.key().as_ref()), Seed::from(&bump_seed)];
    create_pda(owner, link, 1, program_id, &[Signer::from(&seeds)])?;

    // The vault's CASH account: made here if it is not there yet.
    require(cash_account.key() == &token_2022_ata(authority.key(), &CASH_MINT), TidemarkError::TokenAccountInvalid)?;
    let mut call = Call::with_capacity(6);
    call.add(owner, true, true);
    call.add(cash_account, true, false);
    call.add(authority, false, false);
    call.add(cash_mint, false, false);
    call.add(system_program, false, false);
    call.add(token_program, false, false);
    call.invoke(ata_program.key(), &[1], &[])?;

    let mut d = stake_account.try_borrow_mut_data()?;
    d[stake::STATUS] = stake::LINKED;
    d[stake::MINT..stake::MINT + 32].copy_from_slice(mint.key());
    d[stake::MARKET..stake::MARKET + 32].copy_from_slice(market_info.key());
    d[stake::AMOUNT..stake::AMOUNT + 8].copy_from_slice(&amount.to_le_bytes());
    Ok(())
}
