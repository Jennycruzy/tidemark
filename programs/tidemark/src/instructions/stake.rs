//! `stake`: pays an advance of future funding, in SOL, to the owner.
//!
//! The size comes from the vault's own readings (the lower of the trailing
//! week and trailing three days of funding, times the haircut, times the
//! days chosen) and is refused if outstanding advances would pass the share
//! of the deposit the config allows. The SOL that leaves is taken out of the
//! short in the same instruction, so the short never exceeds the collateral.
//!
//! Accounts: `[owner (signer, writable), vault state (writable), vault
//! authority (writable), config, stake pda (writable), the vault's quote
//! token account, ...Phoenix accounts, then, only when closing the short
//! realises a loss, the swap route's accounts]`. Data: `days u16`, the only
//! number the caller chooses, within the config's bounds, then the packed
//! swap route when there is a loss to clear.
//!
//! Closing part of a short that lost money leaves a negative quote balance.
//! The same instruction sells just enough of the SOL that stays to clear it,
//! as withdraw does, so a stake never leaves the vault in debt.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::clock::Clock;

use super::withdraw::{check_quote_account, settle_for_staying};
use super::{check_owner, check_vault, load_config};
use crate::cpi::{create_pda, require};
use crate::error::TidemarkError;
use crate::hawkeye;
use crate::math::{
    advance_for, apply_refill, funding_above_reserve, lamports_for_quote, lots_for, pricing_rate, quote_lots_for,
    stake_room,
};
use super::observe::reserve_for;
use crate::phoenix::Phx;
use crate::state::{Config, STAKE_SEED, StakeRecord, VAULT_SEED, Vault, stake};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, state, authority, config, stake_account, vault_quote, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.len() >= 2, TidemarkError::InvalidInstruction)?;
    let days = u16::from_le_bytes([data[0], data[1]]);
    let route = &data[2..];

    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    require(!cfg.paused(), TidemarkError::StakesPaused)?;
    require(
        (cfg.min_days()..=cfg.max_days()).contains(&(days as u64)),
        TidemarkError::DaysOutOfRange,
    )?;
    let (vault_owner, authority_bump) = check_vault(program_id, state, authority)?;
    check_owner(owner, &vault_owner)?;

    let (trader_key, n, outstanding, mark, points, fresh, off, reserve_stored) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.stake_count(), vault.advance_outstanding(), vault.refill_mark(), vault.funding_points(), vault.latest_market_fresh(cfg.max_funding_age_secs()), vault.hedge_off(), vault.reserve())
    };
    // With the hedge off the deposit is dollars and earns no funding to advance against.
    require(!off, TidemarkError::HedgeSwitchedOff)?;
    require(points.len() >= cfg.min_readings(), TidemarkError::TooFewReadings)?;
    require(fresh, TidemarkError::StaleFunding)?;
    let rate = pricing_rate(&points).filter(|r| *r > 0).ok_or(TidemarkError::NoFundingToStake)?;
    let advance_quote = advance_for(rate, days as u64, cfg.haircut_bps()).ok_or(TidemarkError::NoFundingToStake)?;
    require(advance_quote > 0, TidemarkError::NoFundingToStake)?;

    check_quote_account(vault_quote, &cfg, authority.key())?;
    let (phx, tail) = Phx::parse(rest, &cfg, &trader_key)?;
    let sol = phx.collateral_lamports()?;
    let index = hawkeye::view_bbo(&phx)?.index_price_ticks;
    require(index > 0, TidemarkError::PriceUnavailable)?;
    let lot = cfg.lots_lamports();
    let margin = hawkeye::view_margin(&phx)?;
    let sol_value = quote_lots_for(sol, index, cfg.tick_size(), lot).ok_or(TidemarkError::MathOverflow)?;
    let deposit_value = (sol_value as i128 + margin.collateral_quote_lots as i128).max(0) as u64;
    let earned_now = hawkeye::view_funding(&phx)?.earned_quote_lots();
    // No stake until the vault's first funding has filled its cost reserve;
    // after that only funding above the reserve refills advances.
    let reserve = reserve_for(&phx, &cfg, &margin, &hawkeye::view_asset(&phx)?)?.max(reserve_stored);
    require(earned_now >= 0 && earned_now as u64 >= reserve, TidemarkError::ReserveNotFull)?;
    let (outstanding, mark) = apply_refill(outstanding, mark, funding_above_reserve(earned_now, reserve));

    require(
        advance_quote <= stake_room(deposit_value, cfg.max_stake_bps(), outstanding),
        TidemarkError::StakeOverLimit,
    )?;
    let advance_lamports = lamports_for_quote(advance_quote, index, cfg.tick_size(), lot)
        .ok_or(TidemarkError::MathOverflow)?;
    require(advance_lamports > 0, TidemarkError::ZeroAmount)?;
    require(advance_lamports <= sol, TidemarkError::WithdrawTooLarge)?;

    let n_bytes = n.to_le_bytes();
    let (expected, stake_bump) = find_program_address(&[STAKE_SEED, state.key().as_ref(), &n_bytes], program_id);
    require(stake_account.key() == &expected, TidemarkError::VaultSeedMismatch)?;

    let bump_seed = [authority_bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(vault_owner.as_ref()), Seed::from(&bump_seed)];
    let signers = [Signer::from(&seeds)];
    let left = sol - advance_lamports;
    // The short shrinks by the SOL that leaves, in this same instruction, and
    // any loss that realises is paid from the SOL that stays.
    let sold = settle_for_staying(&phx, authority, vault_quote, &cfg, &signers, left, left, tail, route)?;
    let left = left - sold;
    phx.withdraw_native(authority, owner, advance_lamports, &signers)?;
    let after = hawkeye::view_asset(&phx)?;
    require(
        after.base_lots >= 0 || after.base_lots.unsigned_abs() <= lots_for(left, lot),
        TidemarkError::ShortExceedsCollateral,
    )?;
    // A stake never leaves a quote debt behind.
    require(hawkeye::view_margin(&phx)?.collateral_quote_lots >= 0, TidemarkError::CollateralTooLowForDebt)?;

    let now = Clock::get()?.unix_timestamp;
    let stake_seeds = [Seed::from(STAKE_SEED), Seed::from(state.key().as_ref()), Seed::from(&n_bytes), Seed::from(core::slice::from_ref(&stake_bump))];
    create_pda(owner, stake_account, stake::SIZE, program_id, &[Signer::from(&stake_seeds)])?;
    StakeRecord::init(
        &mut stake_account.try_borrow_mut_data()?,
        stake_bump,
        n,
        state.key(),
        days,
        advance_lamports,
        advance_quote,
        index,
        now,
    );

    let mut data = state.try_borrow_mut_data()?;
    let mut vault = Vault(&mut data[..]);
    vault.set_stake_count(n + 1);
    vault.set_advance_outstanding(outstanding.checked_add(advance_quote).ok_or(TidemarkError::MathOverflow)?);
    vault.set_refill_mark(mark);
    vault.set_reserve(reserve);
    vault.set_sol_lamports(left);
    Ok(())
}
