//! `observe`: records an hourly reading of the vault's Phoenix state. Anyone
//! may call it, at most once an hour per vault, and it takes no numbers: the
//! quote balance, position and funding all come from Hawkeye.
//!
//! Accounts: `[vault state (writable), vault authority, config, ...Phoenix
//! accounts]`. No data.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;

use super::{check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::hawkeye;
use crate::math::apply_refill;
use crate::phoenix::Phx;
use crate::state::{Config, Reading, Vault};

/// Seconds that must pass between two readings of one vault.
pub const OBSERVE_INTERVAL: i64 = 3_600;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, config, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    check_vault(program_id, state, authority)?;
    let (trader_key, last, kept) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.last_observed(), vault.ring_len())
    };
    let now = Clock::get()?.unix_timestamp;
    require(kept == 0 || now.saturating_sub(last) >= OBSERVE_INTERVAL, TidemarkError::ObserveTooSoon)?;
    let (phx, _) = Phx::parse(rest, &cfg, &trader_key)?;

    let margin = hawkeye::view_margin(&phx)?;
    let asset = hawkeye::view_asset(&phx)?;
    let funding = hawkeye::view_funding(&phx)?;
    let accumulated = funding.earned_quote_lots();

    let (market_funding, market_updated) = phx.market_funding()?;
    let reading = Reading {
        timestamp: u32::try_from(now).map_err(|_| TidemarkError::MathOverflow)?,
        base_lots: i32::try_from(asset.base_lots).unwrap_or(if asset.base_lots < 0 { i32::MIN } else { i32::MAX }),
        quote_lots: margin.collateral_quote_lots,
        funding_accumulated: accumulated,
        market_funding,
        market_updated: u32::try_from(market_updated).unwrap_or(0),
    };
    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    vault.push_reading(now, reading);
    vault.set_earned(accumulated);
    // Funding earned beyond what was already counted refills advances.
    let (outstanding, mark) = apply_refill(vault.advance_outstanding(), vault.refill_mark(), accumulated);
    vault.set_advance_outstanding(outstanding);
    vault.set_refill_mark(mark);
    Ok(())
}
