//! `switch`: turns the hedge off when funding has been negative for a week
//! and back on when the last three days were not negative. Anyone may call
//! it; it takes no data, and it only ever applies this rule to the vault's
//! own stored readings.
//!
//! Accounts: `[vault state (writable), vault authority, config, ...Phoenix
//! accounts]`. No data.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use super::hedge::hedge_to;
use super::withdraw::close_short_to;
use super::{check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::math::{funding_per_day, lots_for};
use crate::phoenix::Phx;
use crate::state::{Config, VAULT_SEED, Vault};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, config, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    let (owner, bump) = check_vault(program_id, state, authority)?;
    let (trader_key, on, off, points, market) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.hedge_on(), vault.hedge_off(), vault.funding_points(), vault.market_points())
    };
    require(points.len() >= cfg.min_readings(), TidemarkError::TooFewReadings)?;
    let week = funding_per_day(&points, 168).ok_or(TidemarkError::TooFewReadings)?;
    // Switching back on asks what the market paid, not what this vault
    // earned: with the hedge off the vault holds no position and earns nothing.
    let three_days = funding_per_day(&market, 72).ok_or(TidemarkError::TooFewReadings)?;
    let turn_off = on && week < 0;
    let turn_on = off && three_days >= 0;
    require(turn_off || turn_on, TidemarkError::SwitchNotNeeded)?;

    let (phx, _) = Phx::parse(rest, &cfg, &trader_key)?;
    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];
    if turn_off {
        close_short_to(&phx, authority, &cfg, &signers, 0)?;
    } else {
        let sol = phx.collateral_lamports()?;
        hedge_to(&phx, authority, &cfg, &signers, lots_for(sol, cfg.lots_lamports()))?;
    }
    Vault(&mut state.try_borrow_mut_data()?[..]).set_hedge_on(turn_on);
    Ok(())
}
