//! `withdraw`: takes SOL back to the owner and nobody else.
//!
//! It shrinks the short in proportion to the SOL that leaves, and if the
//! quote balance is negative (the short lost money) it first sells just
//! enough SOL to clear it, at an amount and a floor price the program
//! computes from Phoenix's oracle. Then it withdraws native SOL to the owner,
//! and when everything is withdrawn, any quote balance left (funding earned)
//! to the owner's quote token account (through the vault's own, which is the
//! only place Phoenix pays quote to).
//!
//! While the hedge is off the deposit is held as quote collateral, so what
//! leaves is Phoenix dollars (PhUsd, redeemable for USDC through Ember), paid into
//! the owner's quote token account: `u64::MAX`
//! takes everything (any stray SOL too), and any other amount is in quote lots
//! (millionths of a dollar).
//!
//! Accounts: `[owner (signer, writable), vault state (writable), vault
//! authority (writable), config, the owner's quote token account, the
//! vault's quote token account, ...Phoenix accounts, then, only when there is
//! a debt to clear, the swap route's accounts]`. Data: `lamports u64` (`u64::MAX` means everything that is
//! left after the debt), then the packed swap route when there is a debt.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use super::{check_owner, check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::hawkeye;
use crate::math::{Adjust, extra_lots_to_close, hedge_adjust, lots_for, price_ceiling, swap_amounts};
use crate::phoenix::Phx;
use crate::state::{Config, VAULT_SEED, Vault, config};
use crate::{TOKEN_PROGRAM, venue};

/// Bring the short down to `target_lots` with a reduce-only buy. Never opens
/// or grows a short.
pub fn close_short_to(phx: &Phx, authority: &AccountInfo, cfg: &Config, signers: &[Signer], target_lots: u64) -> ProgramResult {
    let asset = hawkeye::view_asset(phx)?;
    if let Adjust::Buy(lots) = hedge_adjust(asset.base_lots, target_lots) {
        require(asset.mark_price_ticks > 0, TidemarkError::PriceUnavailable)?;
        let limit = price_ceiling(asset.mark_price_ticks, cfg.band_bps());
        phx.place_market_order(authority, false, limit, lots, true, signers)?;
    }
    Ok(())
}

/// A quote token account for the quote mint that belongs to `holder`.
pub(super) fn check_quote_account(info: &AccountInfo, cfg: &Config, holder: &Pubkey) -> ProgramResult {
    require(info.is_owned_by(&TOKEN_PROGRAM), TidemarkError::ConfigMismatch)?;
    let data = info.try_borrow_data()?;
    require(data.len() >= 64, TidemarkError::ConfigMismatch)?;
    require(data[..32] == cfg.key(config::QUOTE_MINT), TidemarkError::ConfigMismatch)?;
    require(&data[32..64] == holder.as_ref(), TidemarkError::ConfigMismatch)
}

/// Shrink the short to fit the SOL that stays, and if that realises a loss
/// (a negative quote balance) sell just enough of the SOL, at an amount and
/// floor price computed from Phoenix's oracle, to clear it. `available` is
/// the most SOL the sale may use. Returns the lamports sold.
#[allow(clippy::too_many_arguments)]
pub fn settle_for_staying<'a>(
    phx: &Phx<'a>,
    authority: &'a AccountInfo,
    vault_quote: &'a AccountInfo,
    cfg: &Config,
    signers: &[Signer],
    staying: u64,
    available: u64,
    tail: &'a [AccountInfo],
    route: &[u8],
) -> Result<u64, ProgramError> {
    let lot = cfg.lots_lamports();
    // One close, sized from what is known before it. Closing realises a share of the short's unrealised loss, which
    // (with any debt already there) is paid by selling SOL; selling SOL lowers what the short may be sized to, so the
    // lots that sale will free are closed now, in the same order, while the loss per lot is known. Doing it in two
    // orders cost a second Phoenix market order, about 280,000 compute units.
    let target = lots_for(staying, lot);
    let asset = hawkeye::view_asset(phx)?;
    let margin0 = hawkeye::view_margin(phx)?;
    let short = if asset.base_lots < 0 { asset.base_lots.unsigned_abs() } else { 0 };
    let closing = short.saturating_sub(target);
    let kept = short - closing;
    let loss_all = asset.unrealized_pnl_quote_lots.min(0).unsigned_abs();
    let realised = if short == 0 { 0 } else { (loss_all as u128 * closing as u128).div_ceil(short as u128) as u64 };
    let debt_before = (realised as i128 - margin0.collateral_quote_lots as i128).max(0).min(u64::MAX as i128) as u64;
    let mut close_to = kept;
    if debt_before > 0 && kept > 0 {
        let index = phx.index_price()?;
        require(index > 0, TidemarkError::PriceUnavailable)?;
        let per_lot = index.saturating_mul(cfg.tick_size());
        if let Some(extra) = extra_lots_to_close(debt_before, kept, loss_all.saturating_sub(realised), per_lot, cfg.tolerance_bps()) {
            close_to = kept - extra;
        }
    }
    close_short_to(phx, authority, cfg, signers, close_to)?;
    let margin = hawkeye::view_margin(phx)?;
    let mut sold = 0u64;
    if margin.collateral_quote_lots < 0 {
        let debt = margin.collateral_quote_lots.unsigned_abs();
        let index = phx.index_price()?;
        let amounts = swap_amounts(debt, index, cfg.tick_size(), lot, cfg.tolerance_bps())
            .ok_or(TidemarkError::MathOverflow)?;
        require(amounts.amount_in <= available, TidemarkError::CollateralTooLowForDebt)?;
        if tail.is_empty() {
            // The route has to sell what the debt is after the close, which only the program knows exactly. Saying so lets
            // the caller size the route from a simulation instead of guessing from the last reading.
            pinocchio::log::sol_log(&alloc::format!("tidemark: debt sale needs {} lamports", amounts.amount_in));
            return Err(TidemarkError::VenueDataInvalid.into());
        }
        let venue_accounts = tail;
        venue::check_route(route, venue_accounts, cfg, authority.key())?;
        phx.swap_native_sell(
            authority,
            vault_quote,
            amounts.amount_in,
            amounts.min_amount_out,
            route,
            venue_accounts,
            signers,
        )?;
        sold = amounts.amount_in;
        // Less SOL stays than planned, so the short may need to shrink again.
        close_short_to(phx, authority, cfg, signers, lots_for(staying.saturating_sub(sold), lot))?;
    }
    Ok(sold)
}

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, state, authority, config, owner_quote, vault_quote, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.len() >= 8, TidemarkError::InvalidInstruction)?;
    let requested = u64::from_le_bytes(data[..8].try_into().unwrap());
    let route = &data[8..];
    require(requested > 0, TidemarkError::ZeroAmount)?;

    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    let (vault_owner, authority_bump) = check_vault(program_id, state, authority)?;
    check_owner(owner, &vault_owner)?;
    let (trader_key, off) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.hedge_off())
    };
    check_quote_account(owner_quote, &cfg, owner.key())?;
    check_quote_account(vault_quote, &cfg, authority.key())?;
    let (phx, tail) = Phx::parse(rest, &cfg, &trader_key)?;
    // What can leave is what Phoenix holds, not what the record says.
    let sol = phx.collateral_lamports()?;
    let everything = requested == u64::MAX;

    let bump_seed = [authority_bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(vault_owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];

    if off && !everything {
        // The deposit is dollars: pay the amount from the quote balance.
        let margin = hawkeye::view_margin(&phx)?;
        require(
            requested <= margin.collateral_quote_lots.max(0) as u64 && requested <= margin.withdrawable_quote_lots,
            TidemarkError::WithdrawTooLarge,
        )?;
        phx.withdraw_quote(authority, vault_quote, requested, &signers)?;
        phx.token_transfer(authority, vault_quote, owner_quote, requested, &signers)?;
        return Ok(());
    }
    require(everything || requested <= sol, TidemarkError::WithdrawTooLarge)?;
    let lot = cfg.lots_lamports();

    let staying = if everything { 0 } else { sol - requested };
    let available = if everything { sol } else { staying };
    let sold = settle_for_staying(&phx, authority, vault_quote, &cfg, &signers, staying, available, tail, route)?;

    let payout = if everything { sol - sold } else { requested };
    // With the hedge off there may be no SOL at all: the dollars are the deposit.
    require(payout > 0 || off, TidemarkError::ZeroAmount)?;
    if payout > 0 {
        phx.withdraw_native(authority, owner, payout, &signers)?;
    }

    let left = sol - payout - sold;
    Vault(&mut state.try_borrow_mut_data()?[..]).set_sol_lamports(left);

    // Leaving for good: funding earned sits in the quote balance, and it is
    // the owner's too.
    if everything {
        let margin = hawkeye::view_margin(&phx)?;
        let out = (margin.collateral_quote_lots.max(0) as u64).min(margin.withdrawable_quote_lots);
        if out > 0 {
            phx.withdraw_quote(authority, vault_quote, out, &signers)?;
            phx.token_transfer(authority, vault_quote, owner_quote, out, &signers)?;
        }
    }

    // The short never exceeds the collateral that is left.
    let after = hawkeye::view_asset(&phx)?;
    require(after.base_lots >= 0 || after.base_lots.unsigned_abs() <= lots_for(left, lot), TidemarkError::ShortExceedsCollateral)?;
    Ok(())
}
