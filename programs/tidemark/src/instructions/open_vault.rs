//! `open_vault`: creates the owner's vault state and records their Phoenix
//! trader account.
//!
//! Accounts: `[owner (signer, writable), vault state pda (writable), vault
//! authority pda (writable), config, trader account, system program]`. The
//! trader account must already be registered with the vault authority PDA as
//! its authority. Four more accounts follow: the Phoenix program, its log
//! authority, its global config and the trader's conditional-orders address;
//! the owner pays for that account, which holds the vault's stop. The authority stays a plain system account holding only
//! the minimum balance.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::rent::Rent;
use pinocchio_system::instructions::Transfer;

use super::load_config;
use crate::cpi::{create_pda, require};
use crate::error::TidemarkError;
use crate::state::{STATE_SEED, VAULT_SEED, Vault, vault};
use crate::{PHOENIX_PROGRAM, SYSTEM_PROGRAM};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, state, authority, config, trader, system_program, phoenix, log_authority, global_config, conditional, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    require(owner.is_signer(), TidemarkError::NotOwnerSigner)?;
    require(system_program.key() == &SYSTEM_PROGRAM, ProgramError::IncorrectProgramId)?;
    {
        let config_data = load_config(program_id, config)?;
        let cfg = crate::state::Config::load(&config_data)?;
        require(
            phoenix.key() == &PHOENIX_PROGRAM
                && log_authority.key() == &cfg.key(crate::state::config::LOG_AUTHORITY)
                && global_config.key() == &cfg.key(crate::state::config::GLOBAL_CONFIG),
            TidemarkError::ConfigMismatch,
        )?;
    }

    let (expected_state, state_bump) = find_program_address(&[STATE_SEED, owner.key().as_ref()], program_id);
    require(state.key() == &expected_state, TidemarkError::VaultSeedMismatch)?;
    require(
        state.data_len() == 0 && state.is_owned_by(&SYSTEM_PROGRAM),
        TidemarkError::VaultAlreadyOpen,
    )?;
    let (expected_authority, authority_bump) =
        find_program_address(&[VAULT_SEED, owner.key().as_ref()], program_id);
    require(authority.key() == &expected_authority, TidemarkError::VaultSeedMismatch)?;
    require(
        authority.data_len() == 0 && authority.is_owned_by(&SYSTEM_PROGRAM),
        TidemarkError::VaultSeedMismatch,
    )?;

    let (expected_trader, _) =
        find_program_address(&[b"trader", authority.key().as_ref(), &[0, 0]], &PHOENIX_PROGRAM);
    require(
        trader.key() == &expected_trader && trader.is_owned_by(&PHOENIX_PROGRAM),
        TidemarkError::TraderAccountInvalid,
    )?;

    let (expected_conditional, _) = crate::phoenix::conditional_orders_address(trader.key());
    require(conditional.key() == &expected_conditional, TidemarkError::TraderAccountInvalid)?;

    let minimum = Rent::get()?.minimum_balance(0);
    if authority.lamports() < minimum {
        Transfer { from: owner, to: authority, lamports: minimum - authority.lamports() }.invoke()?;
    }

    let bump_seed = [state_bump];
    let seeds = [Seed::from(STATE_SEED), Seed::from(owner.key().as_ref()), Seed::from(&bump_seed)];
    create_pda(owner, state, vault::SIZE, program_id, &[Signer::from(&seeds)])?;

    // The stop's home, paid for by the owner.
    // Phoenix lets anyone create this account for a trader, so it may already
    // be there; then it only has to be Phoenix's and big enough for the stop.
    if conditional.data_is_empty() {
        crate::phoenix::create_conditional_orders(phoenix, log_authority, global_config, owner, authority, trader, conditional, system_program)?;
    }
    require(
        conditional.is_owned_by(&PHOENIX_PROGRAM) && conditional.data_len() >= crate::instructions::hedge::STOP_ROOM,
        TidemarkError::TraderAccountInvalid,
    )?;

    let mut out = state.try_borrow_mut_data()?;
    Vault::init(&mut out, state_bump, authority_bump, owner.key(), trader.key());
    Ok(())
}
