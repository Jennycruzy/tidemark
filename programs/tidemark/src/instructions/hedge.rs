//! `hedge`: brings the short to the SOL collateral, in whole lots. Anyone may
//! call it and it takes no numbers: the size comes from the vault's recorded
//! collateral and Phoenix's own position, and the price limit from Phoenix's
//! mark price and the pinned band.
//!
//! Accounts: `[vault state (writable), vault authority, config, ...Phoenix
//! accounts]`. No data.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use super::{check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::hawkeye;
use crate::math::{Adjust, hedge_adjust, lots_for, price_ceiling, price_floor};
use crate::phoenix::Phx;
use crate::state::{Config, VAULT_SEED, Vault};

/// Bring the short to `collateral_lots`, selling or buying back whatever is
/// needed, and check it did not end above the collateral.
pub fn hedge_to(
    phx: &Phx,
    authority: &AccountInfo,
    cfg: &Config,
    signers: &[Signer],
    collateral_lots: u64,
) -> ProgramResult {
    let asset = hawkeye::view_asset(phx)?;
    require(asset.mark_price_ticks > 0, TidemarkError::PriceUnavailable)?;
    match hedge_adjust(asset.base_lots, collateral_lots) {
        Adjust::Nothing => {}
        Adjust::Sell(lots) => {
            let limit = price_floor(asset.mark_price_ticks, cfg.band_bps());
            phx.place_market_order(authority, true, limit, lots, false, signers)?;
        }
        Adjust::Buy(lots) => {
            let limit = price_ceiling(asset.mark_price_ticks, cfg.band_bps());
            phx.place_market_order(authority, false, limit, lots, true, signers)?;
        }
    }
    // The short must never exceed the collateral, whatever happened above.
    let after = hawkeye::view_asset(phx)?;
    require(
        after.base_lots >= 0 || after.base_lots.unsigned_abs() <= collateral_lots,
        TidemarkError::ShortExceedsCollateral,
    )
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [state, authority, config, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    let (owner, bump) = check_vault(program_id, state, authority)?;
    let (trader_key, switched_off) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.hedge_off())
    };
    require(!switched_off, TidemarkError::HedgeSwitchedOff)?;
    let (phx, _) = Phx::parse(rest, &cfg, &trader_key)?;
    // Size from what Phoenix holds, not from the record.
    let sol_lamports = phx.collateral_lamports()?;
    let collateral_lots = lots_for(sol_lamports, cfg.lots_lamports());

    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.as_ref()), Seed::from(&bump_seed)];
    hedge_to(&phx, authority, &cfg, &[Signer::from(&seeds)], collateral_lots)?;

    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    vault.set_sol_lamports(sol_lamports);
    vault.set_hedge_on(true);
    Ok(())
}
