//! `switch`: turns the hedge off when the funding the vault earned over the
//! last week was negative, and back on when the market funding over the last
//! week was not negative. After a switch the vault stays put for seven days,
//! so a choppy market cannot make it pay the taker fee over and over. Anyone
//! may call it; it takes no data, and it only ever applies this rule to the
//! stored readings of the vault.
//!
//! Accounts: `[vault state (writable), vault authority, config, ...Phoenix
//! accounts]`. No data.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;
use pinocchio::pubkey::Pubkey;

use super::hedge::hedge_to;
use super::withdraw::close_short_to;
use super::{check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::math::{funding_per_day, lots_for};
use crate::phoenix::Phx;
use crate::state::{Config, RING_CAPACITY, VAULT_SEED, Vault};

/// Seconds a vault must wait after a switch before it may switch again.
const DWELL_SECS: i64 = 7 * 86_400;
/// Time the readings must cover before the market's week can be judged: a
/// full ring of hourly readings.
const WEEK_SPAN_SECS: u64 = (RING_CAPACITY as u64 - 1) * 3_600;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, config, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    let (owner, bump) = check_vault(program_id, state, authority)?;
    let (trader_key, on, off, points, market, fresh, last_switch) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.hedge_on(), vault.hedge_off(), vault.funding_points(), vault.fresh_market_points(cfg.max_funding_age_secs()), vault.latest_market_fresh(cfg.max_funding_age_secs()), vault.last_switch())
    };
    require(points.len() >= cfg.min_readings(), TidemarkError::TooFewReadings)?;
    let week = funding_per_day(&points, 168).ok_or(TidemarkError::TooFewReadings)?;
    // Switching back on asks what the market paid, not what this vault
    // earned: with the hedge off the vault holds no position and earns nothing.
    let turn_off = on && week < 0;
    // A market index that has stopped updating says nothing about what the market pays.
    require(turn_off || !off || fresh, TidemarkError::StaleFunding)?;
    let turn_on = if off && !turn_off {
        // Switching back on needs a full week of fresh market readings.
        let span = match (market.first(), market.last()) {
            (Some(first), Some(last)) => (last.0 as u64).saturating_sub(first.0 as u64),
            _ => 0,
        };
        require(span >= WEEK_SPAN_SECS, TidemarkError::TooFewReadings)?;
        funding_per_day(&market, 168).is_some_and(|d| d >= 0)
    } else {
        false
    };
    require(turn_off || turn_on, TidemarkError::SwitchNotNeeded)?;
    let now = Clock::get()?.unix_timestamp;
    require(last_switch == 0 || now >= last_switch.saturating_add(DWELL_SECS), TidemarkError::SwitchTooSoon)?;

    let (phx, tail) = Phx::parse(rest, &cfg, &trader_key)?;
    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];
    if turn_off {
        close_short_to(&phx, authority, &cfg, &signers, 0)?;
    } else {
        let sol = phx.collateral_lamports()?;
        hedge_to(&phx, authority, &cfg, &signers, lots_for(sol, cfg.lots_lamports()))?;
    }
    super::hedge::refresh_stop(&phx, authority, tail.first(), &cfg, &signers)?;
    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    vault.set_hedge_on(turn_on);
    vault.set_last_switch(now);
    Ok(())
}
