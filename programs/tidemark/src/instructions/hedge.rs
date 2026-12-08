//! `hedge`: brings the short to the SOL collateral, in whole lots. Anyone may
//! call it and it takes no numbers: the size comes from the vault's recorded
//! collateral and Phoenix's own position, and the price limit from Phoenix's
//! mark price and the pinned band.
//!
//! Accounts: `[vault state (writable), vault authority, config, ...Phoenix
//! accounts, the vault's conditional-orders account]`. No data. The stop is re-armed on every hedge.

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
/// needed, and check it did not end above the collateral. Returns whether a
/// short was opened where none was held.
pub fn hedge_to(
    phx: &Phx,
    authority: &AccountInfo,
    cfg: &Config,
    signers: &[Signer],
    collateral_lots: u64,
) -> Result<bool, pinocchio::program_error::ProgramError> {
    let asset = hawkeye::view_asset(phx)?;
    require(asset.mark_price_ticks > 0, TidemarkError::PriceUnavailable)?;
    let was_flat = asset.base_lots >= 0;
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
    )?;
    Ok(was_flat && after.base_lots < 0)
}

/// Index Phoenix gives the vault's stop: the first free slot of its
/// conditional-orders account, which only this program ever fills.
const STOP_INDEX: u8 = 1;
const COND_HEADER: usize = 96;
const COND_ENTRY: usize = 112;
/// Bytes a conditional-orders account needs to hold the stop's slot.
pub const STOP_ROOM: usize = COND_HEADER + COND_ENTRY * (STOP_INDEX as usize + 1);
/// Where an entry's greater-than leg keeps its flags; bit 0 is "active".
const COND_GREATER_FLAGS: usize = 81;

/// Whether the vault's stop is armed.
pub fn stop_is_active(conditional: &AccountInfo) -> Result<bool, ProgramError> {
    let d = conditional.try_borrow_data()?;
    let at = COND_HEADER + COND_ENTRY * STOP_INDEX as usize + COND_GREATER_FLAGS;
    Ok(d.get(at).is_some_and(|f| f & 1 != 0))
}

/// Re-arm the vault's stop for the short it holds: cancel the old one, then
/// place a stop that buys the whole short back once the mark has risen by the
/// configured distance. With no short, the old stop is only cancelled. The
/// trigger comes from the oracle and the config; the caller supplies only the
/// account the stop lives in.
pub fn refresh_stop<'a>(
    phx: &Phx<'a>,
    authority: &'a AccountInfo,
    conditional: Option<&'a AccountInfo>,
    cfg: &Config,
    signers: &[Signer],
) -> ProgramResult {
    let conditional = conditional.ok_or(ProgramError::NotEnoughAccountKeys)?;
    let (expected, _) = crate::phoenix::conditional_orders_address(phx.trader.key());
    require(conditional.key() == &expected, TidemarkError::TraderAccountInvalid)?;
    if stop_is_active(conditional)? {
        phx.cancel_stop(authority, conditional, STOP_INDEX, signers)?;
    }
    let asset = hawkeye::view_asset(phx)?;
    if asset.base_lots < 0 {
        require(asset.mark_price_ticks > 0, TidemarkError::PriceUnavailable)?;
        let trigger = asset.mark_price_ticks.saturating_add(asset.mark_price_ticks.saturating_mul(cfg.stop_bps()) / 10_000);
        phx.place_stop(authority, conditional, trigger, signers)?;
    }
    Ok(())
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
    let (phx, tail) = Phx::parse(rest, &cfg, &trader_key)?;
    // Size from what Phoenix holds, not from the record.
    let sol_lamports = phx.collateral_lamports()?;
    let collateral_lots = lots_for(sol_lamports, cfg.lots_lamports());

    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];
    let opened = hedge_to(&phx, authority, &cfg, &signers, collateral_lots)?;
    refresh_stop(&phx, authority, tail.first(), &cfg, &signers)?;

    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    if opened {
        vault.position_reopened();
    }
    vault.set_sol_lamports(sol_lamports);
    vault.set_hedge_on(true);
    Ok(())
}
