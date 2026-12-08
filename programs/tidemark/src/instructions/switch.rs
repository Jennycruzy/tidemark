//! `switch`: turns the hedge off when the funding the vault earned over the
//! last thirty complete days was negative (with at least seven complete days to
//! judge by), and back on when the market funding over the last thirty complete
//! days was not negative. After a switch the vault stays put for seven days,
//! so a choppy market cannot make it pay the taker fee over and over. Anyone
//! may call it, and it only ever applies this rule to the stored readings of
//! the vault.
//!
//! Hedge off means Phoenix dollars (PhUsd, redeemable for USDC through Ember): the short is closed and all the SOL collateral is
//! sold for quote collateral, so the deposit keeps its dollar value while the
//! hedge is off. Switching back on spends the quote collateral on SOL
//! collateral and opens the equal short again. Both sales go through the
//! pinned routers; the amount and the least accepted back come from Phoenix's
//! oracle price and the configured tolerance, never from the caller.
//!
//! Accounts: `[vault state (writable), vault authority, config, the vault's
//! quote token account, ...Phoenix accounts, the vault's conditional-orders
//! account, then the swap route's accounts]`. Data: the packed swap route.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;
use pinocchio::pubkey::Pubkey;

use super::hedge::hedge_to;
use super::withdraw::{check_quote_account, close_short_to};
use super::{check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::hawkeye;
use crate::math::{lookback, lots_for, purchase_floor, sale_floor};
use crate::phoenix::Phx;
use crate::state::{Config, DAY_SECS, MIN_OFF_DAYS, VAULT_SEED, Vault};
use crate::venue;

/// Seconds a vault must wait after a switch before it may switch again.
const DWELL_SECS: i64 = 7 * 86_400;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, config, vault_quote, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    let (owner, bump) = check_vault(program_id, state, authority)?;
    let now = Clock::get()?.unix_timestamp;
    let (trader_key, on, off, readings, days, fresh, last_switch) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.hedge_on(), vault.hedge_off(), vault.ring_len(), vault.days(), vault.latest_market_fresh(cfg.max_funding_age_secs()), vault.last_switch())
    };
    require(readings >= cfg.min_readings(), TidemarkError::TooFewReadings)?;
    let seen = lookback(&days, u32::try_from(now.max(0) / DAY_SECS as i64).unwrap_or(0));
    // Turning off judges what this vault earned. With fewer than thirty complete
    // days it uses what there is, once there are seven.
    if on {
        require(seen.run >= MIN_OFF_DAYS, TidemarkError::TooFewReadings)?;
    }
    let turn_off = on && seen.earned < 0;
    // A market index that has stopped updating says nothing about what the market pays.
    require(turn_off || !off || fresh, TidemarkError::StaleFunding)?;
    let turn_on = if off && !turn_off {
        // Switching back on asks what the market paid, not what this vault
        // earned (with the hedge off it holds no position), and needs every
        // one of the thirty days complete with a live index.
        let market = seen.market.ok_or(TidemarkError::TooFewReadings)?;
        market >= 0
    } else {
        false
    };
    require(turn_off || turn_on, TidemarkError::SwitchNotNeeded)?;
    require(last_switch == 0 || now >= last_switch.saturating_add(DWELL_SECS), TidemarkError::SwitchTooSoon)?;

    check_quote_account(vault_quote, &cfg, authority.key())?;
    let (phx, tail) = Phx::parse(rest, &cfg, &trader_key)?;
    let (conditional, route_accounts) = tail.split_first().ok_or(ProgramError::NotEnoughAccountKeys)?;
    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];
    let lot = cfg.lots_lamports();
    let mut opened = false;
    if turn_off {
        close_short_to(&phx, authority, &cfg, &signers, 0)?;
        // The order is immediate-or-cancel inside a price band: if the market
        // would not fill all of it, the SOL must stay as it is, because
        // selling it would leave a short with nothing behind it.
        require(hawkeye::view_asset(&phx)?.base_lots >= 0, TidemarkError::SwapIncomplete)?;
        // All the SOL becomes dollars, at no less than the oracle price less the tolerance.
        let sol = phx.collateral_lamports()?;
        if sol > 0 {
            let index = phx.index_price()?;
            require(index > 0, TidemarkError::PriceUnavailable)?;
            let floor = sale_floor(sol, index, cfg.tick_size(), lot, cfg.tolerance_bps()).ok_or(TidemarkError::MathOverflow)?;
            require(!route_accounts.is_empty(), TidemarkError::VenueDataInvalid)?;
            venue::check_route(data, route_accounts, &cfg, authority.key())?;
            phx.swap_native_sell(authority, vault_quote, sol, floor, data, route_accounts, &signers)?;
        } else {
            require(data.is_empty(), TidemarkError::InvalidInstruction)?;
        }
        // Nothing may be left that moves with the price: no short, no SOL.
        require(phx.collateral_lamports()? == 0, TidemarkError::SwapIncomplete)?;
    } else {
        // The dollars become SOL again, then the equal short is opened.
        let margin = hawkeye::view_margin(&phx)?;
        let spend = (margin.collateral_quote_lots.max(0) as u64).min(margin.withdrawable_quote_lots);
        if spend > 0 {
            let index = phx.index_price()?;
            require(index > 0, TidemarkError::PriceUnavailable)?;
            let floor = purchase_floor(spend, index, cfg.tick_size(), lot, cfg.tolerance_bps()).ok_or(TidemarkError::MathOverflow)?;
            require(!route_accounts.is_empty(), TidemarkError::VenueDataInvalid)?;
            venue::check_route(data, route_accounts, &cfg, authority.key())?;
            phx.swap_native_buy(authority, vault_quote, spend, floor, data, route_accounts, &signers)?;
        } else {
            require(data.is_empty(), TidemarkError::InvalidInstruction)?;
        }
        let sol = phx.collateral_lamports()?;
        opened = hedge_to(&phx, authority, &cfg, &signers, lots_for(sol, lot))?;
    }
    super::hedge::refresh_stop(&phx, authority, Some(conditional), &cfg, &signers)?;
    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    if opened {
        vault.position_reopened();
    }
    vault.set_hedge_on(turn_on);
    vault.set_last_switch(now);
    vault.set_sol_lamports(phx.collateral_lamports()?);
    Ok(())
}
