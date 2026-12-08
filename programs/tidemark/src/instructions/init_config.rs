//! `init_config`: one-time setup of the pinned settings.
//!
//! Accounts: `[deployer (signer, writable), config pda (writable), system
//! program, program data]`. The deployer must be the program's upgrade
//! authority, read from its program-data account.
//! Data (after the tag): `n_index u8, n_buffer u8, n_venues u8, pad u8,
//! tolerance_bps u16, band_bps u16, min_deposit u64, tick_size u64,
//! lots_lamports u64, asset_id u32, haircut_bps u16, max_stake_bps u16,
//! min_days u16, max_days u16, min_readings u16, max_funding_age_minutes u16, stop_bps u16, min_health_bps u16, reserve_bps u16`, then the pinned
//! keys in this order: pause key, quote mint, perp asset map, orderbook, spline collection, withdraw queue,
//! global config, log authority, global vault, native SOL authority, the
//! allowed swap programs, the global trader index accounts, the active
//! trader buffer accounts.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};

use crate::cpi::{create_pda, require};
use crate::error::TidemarkError;
use crate::state::{
    CONFIG_SEED, CONFIG_TAG, MAX_INDEX_ACCOUNTS, MAX_VENUES, MIN_DEPOSIT_FLOOR, RING_CAPACITY, config,
};
use crate::world::TOKEN_2022;
use crate::{HAWKEYE_PROGRAM, ID, PHOENIX_PROGRAM, SYSTEM_PROGRAM, UPGRADEABLE_LOADER};

/// Largest cost reserve the config may ask for: 2 percent of the deposit.
pub const MAX_RESERVE_BPS: u16 = 200;

const FIXED: usize = 4 + 2 + 2 + 8 + 8 + 8 + 4 + 10 + 2 + 4 + 2;

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [deployer, config_account, system_program, program_data, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(deployer.is_signer(), TidemarkError::NotOwnerSigner)?;
    require(system_program.key() == &SYSTEM_PROGRAM, ProgramError::IncorrectProgramId)?;

    let (expected_data, _) = find_program_address(&[program_id.as_ref()], &UPGRADEABLE_LOADER);
    require(program_data.key() == &expected_data, TidemarkError::NotUpgradeAuthority)?;
    require(program_data.is_owned_by(&UPGRADEABLE_LOADER), TidemarkError::NotUpgradeAuthority)?;
    {
        // Program-data layout: u32 kind (3), u64 slot, option flag, authority.
        let pd = program_data.try_borrow_data()?;
        require(
            pd.len() >= 45 && pd[0..4] == [3, 0, 0, 0] && pd[12] == 1 && &pd[13..45] == deployer.key().as_ref(),
            TidemarkError::NotUpgradeAuthority,
        )?;
    }

    let (expected, bump) = find_program_address(&[CONFIG_SEED], program_id);
    require(config_account.key() == &expected, TidemarkError::ConfigMismatch)?;
    require(
        config_account.data_len() == 0 && config_account.is_owned_by(&SYSTEM_PROGRAM),
        TidemarkError::ConfigAlreadyInitialized,
    )?;

    require(data.len() >= FIXED, TidemarkError::InvalidInstruction)?;
    let n_index = data[0] as usize;
    let n_buffer = data[1] as usize;
    let n_venues = data[2] as usize;
    let tolerance = u16::from_le_bytes([data[4], data[5]]);
    let band = u16::from_le_bytes([data[6], data[7]]);
    let min_deposit = u64::from_le_bytes(data[8..16].try_into().unwrap());
    let tick_size = u64::from_le_bytes(data[16..24].try_into().unwrap());
    let lots_lamports = u64::from_le_bytes(data[24..32].try_into().unwrap());
    let u16_at = |at: usize| u16::from_le_bytes([data[at], data[at + 1]]);
    let (haircut, max_stake, min_days, max_days, min_readings, funding_age) =
        (u16_at(36), u16_at(38), u16_at(40), u16_at(42), u16_at(44), u16_at(46));
    let (stop_bps, min_health, reserve) = (u16_at(48), u16_at(50), u16_at(52));
    let valid = (1..=1_440).contains(&funding_age)
        && (100..=9_000).contains(&stop_bps)
        && (10_001..=60_000).contains(&min_health)
        && reserve <= MAX_RESERVE_BPS
        && (1..=10_000).contains(&haircut)
        && (1..=2_000).contains(&max_stake)
        && min_days >= 1
        && max_days >= min_days
        && max_days <= 365
        && (1..=RING_CAPACITY).contains(&(min_readings as usize))
        && (1..=MAX_INDEX_ACCOUNTS).contains(&n_index)
        && (1..=MAX_INDEX_ACCOUNTS).contains(&n_buffer)
        && (1..=MAX_VENUES).contains(&n_venues)
        && (1..=1_000).contains(&tolerance)
        && (1..=2_000).contains(&band)
        && min_deposit >= MIN_DEPOSIT_FLOOR
        && tick_size > 0
        && lots_lamports > 0;
    require(valid, TidemarkError::ConfigInvalid)?;
    let keys = &data[FIXED..];
    require(keys.len() == 32 * (10 + n_venues + n_index + n_buffer), TidemarkError::InvalidInstruction)?;

    // A route runs with the vault's signature, so these can never be route
    // programs: Phoenix and this program hold the deposit, and Token-2022
    // holds the World positions and winnings.
    let venues = &keys[32 * 10..32 * (10 + n_venues)];
    for venue in venues.chunks_exact(32) {
        require(
            venue != PHOENIX_PROGRAM.as_ref() && venue != ID.as_ref() && venue != TOKEN_2022.as_ref() && venue != HAWKEYE_PROGRAM.as_ref(),
            TidemarkError::ConfigInvalid,
        )?;
    }

    let bump_seed = [bump];
    let seeds = [Seed::from(CONFIG_SEED), Seed::from(&bump_seed)];
    create_pda(deployer, config_account, config::SIZE, &ID, &[Signer::from(&seeds)])?;

    let mut out = config_account.try_borrow_mut_data()?;
    out[config::TAG] = CONFIG_TAG;
    out[config::BUMP] = bump;
    out[config::N_INDEX] = n_index as u8;
    out[config::N_BUFFER] = n_buffer as u8;
    out[config::N_VENUES] = n_venues as u8;
    out[config::TOLERANCE_BPS..config::TOLERANCE_BPS + 2].copy_from_slice(&tolerance.to_le_bytes());
    out[config::BAND_BPS..config::BAND_BPS + 2].copy_from_slice(&band.to_le_bytes());
    out[config::MIN_DEPOSIT..config::MIN_DEPOSIT + 8].copy_from_slice(&min_deposit.to_le_bytes());
    out[config::TICK_SIZE..config::TICK_SIZE + 8].copy_from_slice(&tick_size.to_le_bytes());
    out[config::LOTS_LAMPORTS..config::LOTS_LAMPORTS + 8].copy_from_slice(&lots_lamports.to_le_bytes());
    out[config::DEPLOYER..config::DEPLOYER + 32].copy_from_slice(deployer.key());
    out[config::ASSET_ID..config::ASSET_ID + 4].copy_from_slice(&data[32..36]);

    for (at, value) in [
        (config::HAIRCUT_BPS, haircut),
        (config::MAX_STAKE_BPS, max_stake),
        (config::MIN_DAYS, min_days),
        (config::MAX_DAYS, max_days),
        (config::MIN_READINGS, min_readings),
        (config::FUNDING_AGE_MINUTES, funding_age),
        (config::STOP_BPS, stop_bps),
        (config::MIN_HEALTH_BPS, min_health),
        (config::RESERVE_BPS, reserve),
    ] {
        out[at..at + 2].copy_from_slice(&value.to_le_bytes());
    }

    let singles = [
        config::PAUSE_KEY,
        config::QUOTE_MINT,
        config::PERP_ASSET_MAP,
        config::ORDERBOOK,
        config::SPLINE,
        config::WITHDRAW_QUEUE,
        config::GLOBAL_CONFIG,
        config::LOG_AUTHORITY,
        config::GLOBAL_VAULT,
        config::NATIVE_SOL_AUTHORITY,
    ];
    let mut cursor = 0;
    for at in singles {
        out[at..at + 32].copy_from_slice(&keys[cursor..cursor + 32]);
        cursor += 32;
    }
    for (base, count) in [(config::VENUES, n_venues), (config::INDEX, n_index), (config::BUFFER, n_buffer)] {
        out[base..base + 32 * count].copy_from_slice(&keys[cursor..cursor + 32 * count]);
        cursor += 32 * count;
    }
    Ok(())
}
