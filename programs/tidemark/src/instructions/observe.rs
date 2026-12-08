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
use crate::math::{apply_refill, funding_above_reserve, quote_lots_for, reserve_target};
use crate::phoenix::Phx;
use crate::state::{Config, Reading, Vault};

/// Seconds that must pass between two readings of one vault.
pub const OBSERVE_INTERVAL: i64 = 3_600;

/// The cost reserve a vault must have earned before it can stake: the
/// configured share of what the deposit is worth, counting its SOL at the
/// oracle price, its quote balance and the short's unrealised result.
pub fn reserve_for(
    phx: &Phx,
    cfg: &Config,
    margin: &hawkeye::Margin,
    asset: &hawkeye::Asset,
    index: u64,
) -> Result<u64, ProgramError> {
    let sol = phx.collateral_lamports()?;
    require(index > 0, TidemarkError::PriceUnavailable)?;
    let sol_value = quote_lots_for(sol, index, cfg.tick_size(), cfg.lots_lamports()).ok_or(TidemarkError::MathOverflow)?;
    let value = sol_value as i128 + margin.collateral_quote_lots as i128 + asset.unrealized_pnl_quote_lots as i128;
    Ok(reserve_target(value, cfg.reserve_bps()))
}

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
    // The reserve is a cost estimate in basis points of the deposit, so Phoenix's mark price (already in `asset`) is
    // close enough; reading the index price instead walks the whole order book, up to 465,000 compute units.
    let reserve = reserve_for(&phx, &cfg, &margin, &asset, asset.mark_price_ticks)?;
    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    let previous = vault.ring_len().checked_sub(1).and_then(|i| vault.reading(i));
    vault.record_day(previous, &reading, reading.is_fresh(cfg.max_funding_age_secs()));
    vault.push_reading(now, reading);
    vault.set_earned(accumulated);
    // The reserve only rises; the first funding earned fills it.
    let reserve = reserve.max(vault.reserve());
    vault.set_reserve(reserve);
    // Funding earned beyond the reserve and beyond what was already counted refills advances.
    let (outstanding, mark) = apply_refill(vault.advance_outstanding(), vault.refill_mark(), funding_above_reserve(accumulated, reserve));
    vault.set_advance_outstanding(outstanding);
    vault.set_refill_mark(mark);
    Ok(())
}
