//! `open_vault`: creates the owner's vault PDA and records their Phoenix
//! trader account.
//!
//! Accounts: `[owner (signer, writable), vault pda (writable), config,
//! trader account, system program]`. The trader account must already be
//! registered with the vault PDA as its authority.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::instruction::{Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};

use super::load_config;
use crate::cpi::{create_pda, require};
use crate::error::TidemarkError;
use crate::state::{VAULT_SEED, Vault, vault};
use crate::{PHOENIX_PROGRAM, SYSTEM_PROGRAM};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, vault_account, config, trader, system_program, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.is_empty(), TidemarkError::InvalidInstruction)?;
    require(owner.is_signer(), TidemarkError::NotOwnerSigner)?;
    require(system_program.key() == &SYSTEM_PROGRAM, ProgramError::IncorrectProgramId)?;
    drop(load_config(program_id, config)?);

    let (expected, bump) = find_program_address(&[VAULT_SEED, owner.key().as_ref()], program_id);
    require(vault_account.key() == &expected, TidemarkError::VaultSeedMismatch)?;
    require(
        vault_account.data_len() == 0 && vault_account.is_owned_by(&SYSTEM_PROGRAM),
        TidemarkError::VaultAlreadyOpen,
    )?;

    let (expected_trader, _) =
        find_program_address(&[b"trader", vault_account.key().as_ref(), &[0, 0]], &PHOENIX_PROGRAM);
    require(
        trader.key() == &expected_trader && trader.is_owned_by(&PHOENIX_PROGRAM),
        TidemarkError::TraderAccountInvalid,
    )?;

    let bump_seed = [bump];
    let seeds = [Seed::from(VAULT_SEED), Seed::from(owner.key().as_ref()), Seed::from(&bump_seed)];
    create_pda(owner, vault_account, vault::SIZE, program_id, &[Signer::from(&seeds)])?;

    let mut out = vault_account.try_borrow_mut_data()?;
    Vault::init(&mut out, bump, owner.key(), trader.key());
    Ok(())
}
