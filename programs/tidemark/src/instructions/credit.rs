//! `credit`: counts the CASH a determined market paid the vault as winnings
//! of the stake whose position it was. Anyone may call it, once per stake.
//!
//! World redeems outcome tokens by itself once a market is determined: it
//! burns them and pays CASH into the holder's account. So `credit` only
//! moves a number on the vault's own record. What it credits is capped three
//! ways: by the CASH that actually arrived and was not yet credited, by what
//! the stake's tokens redeem for under the market's own redemption value, and
//! by nothing else. It never pays anyone and never bets again; only the owner
//! can take the winnings out.
//!
//! Accounts: `[vault state (writable), vault authority, stake (writable),
//! market, the vault's outcome token account for the stake's mint (it may
//! have been closed), the vault's CASH token account]`. No data.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;

use super::check_vault;
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::math::winnings_credit;
use crate::state::{Vault, stake};
use crate::world::{CASH_MINT, Market, check_stake, token_2022_ata, token_balance};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, stake_account, market_info, outcome, cash_account] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    check_vault(program_id, state, authority)?;
    check_stake(program_id, stake_account, state.key())?;
    let (mint, market_key, amount) = {
        let d = stake_account.try_borrow_data()?;
        require(d[stake::STATUS] != stake::CREDITED, TidemarkError::AlreadyCredited)?;
        require(d[stake::STATUS] == stake::LINKED, TidemarkError::StakeNotLinked)?;
        let mint: Pubkey = d[stake::MINT..stake::MINT + 32].try_into().unwrap();
        let market: Pubkey = d[stake::MARKET..stake::MARKET + 32].try_into().unwrap();
        (mint, market, u64::from_le_bytes(d[stake::AMOUNT..stake::AMOUNT + 8].try_into().unwrap()))
    };
    require(market_info.key() == &market_key, TidemarkError::StakeNotLinked)?;
    let market = Market::load(market_info)?;
    require(market.is_determined(Clock::get()?.slot), TidemarkError::MarketNotDetermined)?;
    let bps = market.redemption_bps(&mint).ok_or(TidemarkError::MintNotInMarket)?;

    // Tokens that redeem for something must have been burned: the balance is
    // below what was linked (or the account is closed). A few tokens someone
    // sends in afterwards cannot hold credit back. Tokens that redeem for
    // nothing need not be burned at all.
    require(outcome.key() == &token_2022_ata(authority.key(), &mint), TidemarkError::TokenAccountInvalid)?;
    if bps > 0 && !outcome.data_is_empty() {
        require(token_balance(outcome, &mint, authority.key())? < amount, TidemarkError::NotRedeemed)?;
    }

    require(cash_account.key() == &token_2022_ata(authority.key(), &CASH_MINT), TidemarkError::TokenAccountInvalid)?;
    let balance = token_balance(cash_account, &CASH_MINT, authority.key())?;

    let mut vault_data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut vault_data[..]);
    let pending = vault.cash_pending();
    let (credited, expected) = winnings_credit(balance, pending, amount, bps).ok_or(TidemarkError::MathOverflow)?;
    // Redeemable tokens that were burned must have paid something.
    require(expected == 0 || credited > 0, TidemarkError::NothingToCredit)?;
    vault.set_cash_pending(pending.checked_add(credited).ok_or(TidemarkError::MathOverflow)?);

    let mut d = stake_account.try_borrow_mut_data()?;
    d[stake::WINNINGS..stake::WINNINGS + 8].copy_from_slice(&credited.to_le_bytes());
    d[stake::STATUS] = stake::CREDITED;
    Ok(())
}
