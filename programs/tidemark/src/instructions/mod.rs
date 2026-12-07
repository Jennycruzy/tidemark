pub mod attach;
pub mod credit;
pub mod deposit;
pub mod hedge;
pub mod init_config;
pub mod observe;
pub mod open_vault;
pub mod pause_new_stakes;
pub mod rebalance;
pub mod stake;
pub mod switch;
pub mod withdraw;
pub mod withdraw_winnings;

use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, create_program_address};

use crate::cpi::require;
use crate::error::TidemarkError;
use crate::state::{Config, STATE_SEED, VAULT_SEED, VAULT_TAG, vault};

/// The config account: owned by this program and shaped like a config. Only
/// `init_config` can create such an account.
pub fn load_config<'a>(
    program_id: &Pubkey,
    config: &'a AccountInfo,
) -> Result<pinocchio::account_info::Ref<'a, [u8]>, ProgramError> {
    require(config.is_owned_by(program_id), TidemarkError::ConfigMismatch)?;
    let data = config.try_borrow_data()?;
    Config::load(&data)?;
    Ok(data)
}

/// Check that `state` is a vault state of this program at the PDA of its
/// recorded owner, and that `authority` is that owner's vault authority PDA.
/// Returns the owner and the authority's bump.
pub fn check_vault(
    program_id: &Pubkey,
    state: &AccountInfo,
    authority: &AccountInfo,
) -> Result<(Pubkey, u8), ProgramError> {
    require(state.is_owned_by(program_id), TidemarkError::VaultSeedMismatch)?;
    let data = state.try_borrow_data()?;
    require(
        data.len() == vault::SIZE && data[vault::TAG] == VAULT_TAG,
        TidemarkError::VaultSeedMismatch,
    )?;
    let owner: Pubkey = data[vault::OWNER..vault::OWNER + 32].try_into().unwrap();
    let state_address = create_program_address(&[STATE_SEED, owner.as_ref(), &[data[vault::BUMP]]], program_id)?;
    require(&state_address == state.key(), TidemarkError::VaultSeedMismatch)?;
    let authority_bump = data[vault::AUTHORITY_BUMP];
    let authority_address = create_program_address(&[VAULT_SEED, owner.as_ref(), &[authority_bump]], program_id)?;
    require(&authority_address == authority.key(), TidemarkError::VaultSeedMismatch)?;
    Ok((owner, authority_bump))
}

/// Check that `signer` signed and is the owner this vault belongs to.
pub fn check_owner(signer: &AccountInfo, vault_owner: &Pubkey) -> Result<(), ProgramError> {
    require(signer.is_signer(), TidemarkError::NotOwnerSigner)?;
    require(signer.key() == vault_owner, TidemarkError::VaultOwnerMismatch)
}
