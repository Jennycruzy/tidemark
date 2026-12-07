//! `rebalance`: anyone may restore a vault's health when it has slipped.
//!
//! It runs only when the vault is unhealthy: effective collateral under the
//! configured multiple of maintenance margin, a negative quote balance, or
//! Phoenix already calling it liquidatable. Otherwise it fails. It never
//! takes a number from the caller. It reduces the short to the size that
//! restores the configured health, then clears any negative quote balance by
//! selling just enough SOL through the pinned route at the floor the program
//! computes from the oracle (the same routine withdraw uses). It can only
//! shrink the short and only sell for debt, so it cannot move value out.
//!
//! Accounts: `[vault state (writable), vault authority, config, the vault's
//! quote token account, ...Phoenix accounts, then, only when there is a debt to
//! clear, the swap route's accounts]`. Data: the packed swap route when there
//! is a debt, else nothing.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use super::withdraw::{check_quote_account, close_short_to, settle_for_staying};
use super::{check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::hawkeye;
use crate::math::{health_bps, lots_for, lots_for_health};
use crate::phoenix::Phx;
use crate::state::{Config, VAULT_SEED, Vault};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, config, vault_quote, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    let (owner, bump) = check_vault(program_id, state, authority)?;
    let trader_key = Vault(&mut state.try_borrow_mut_data()?[..]).trader();
    check_quote_account(vault_quote, &cfg, authority.key())?;
    let (phx, tail) = Phx::parse(rest, &cfg, &trader_key)?;

    let margin = hawkeye::view_margin(&phx)?;
    let health = health_bps(margin.effective_collateral_quote_lots, margin.maintenance_margin_quote_lots);
    let weak = health < cfg.min_health_bps() || margin.is_liquidatable;
    require(weak || margin.collateral_quote_lots < 0, TidemarkError::RebalanceNotNeeded)?;

    let sol = phx.collateral_lamports()?;
    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];
    let lot = cfg.lots_lamports();

    // Shrink the short to what restores health, never growing it.
    let asset = hawkeye::view_asset(&phx)?;
    if weak && asset.base_lots < 0 {
        let held = asset.base_lots.unsigned_abs();
        let target = lots_for_health(held, health, cfg.min_health_bps()).min(lots_for(sol, lot));
        close_short_to(&phx, authority, &cfg, &signers, target)?;
    }
    // Then clear any debt the closing realised, from the SOL that stays.
    settle_for_staying(&phx, authority, vault_quote, &cfg, &signers, sol, sol, tail, data)?;

    // What was sold is no longer collateral.
    let left = phx.collateral_lamports()?;
    Vault(&mut state.try_borrow_mut_data()?[..]).set_sol_lamports(left);
    let after = hawkeye::view_margin(&phx)?;
    require(after.collateral_quote_lots >= 0, TidemarkError::CollateralTooLowForDebt)?;
    let after_asset = hawkeye::view_asset(&phx)?;
    require(
        after_asset.base_lots >= 0 || after_asset.base_lots.unsigned_abs() <= lots_for(left, lot),
        TidemarkError::ShortExceedsCollateral,
    )?;
    // A weak vault comes out no weaker than it went in.
    let health_after = health_bps(after.effective_collateral_quote_lots, after.maintenance_margin_quote_lots);
    require(!weak || health_after >= health, TidemarkError::CollateralTooLowForDebt)?;
    Ok(())
}
