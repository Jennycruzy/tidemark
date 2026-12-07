pub mod deposit;
pub mod hedge;
pub mod init_config;
pub mod observe;
pub mod open_vault;

use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, create_program_address};

use crate::cpi::require;
use crate::error::TidemarkError;
use crate::state::{Config, VAULT_SEED, VAULT_TAG, vault};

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

/// Check that `info` is a vault of this program whose address is the PDA of
/// its recorded owner. Returns the stored owner and bump.
pub fn check_vault(
    program_id: &Pubkey,
    info: &AccountInfo,
) -> Result<(Pubkey, u8), ProgramError> {
    require(info.is_owned_by(program_id), TidemarkError::VaultSeedMismatch)?;
    let data = info.try_borrow_data()?;
    require(
        data.len() == vault::SIZE && data[vault::TAG] == VAULT_TAG,
        TidemarkError::VaultSeedMismatch,
    )?;
    let owner: Pubkey = data[vault::OWNER..vault::OWNER + 32].try_into().unwrap();
    let bump = data[vault::BUMP];
    let expected = create_program_address(&[VAULT_SEED, owner.as_ref(), &[bump]], program_id)?;
    require(&expected == info.key(), TidemarkError::VaultSeedMismatch)?;
    Ok((owner, bump))
}

/// Check that `signer` signed and is the owner this vault belongs to.
pub fn check_owner(signer: &AccountInfo, vault_owner: &Pubkey) -> Result<(), ProgramError> {
    require(signer.is_signer(), TidemarkError::NotOwnerSigner)?;
    require(signer.key() == vault_owner, TidemarkError::VaultOwnerMismatch)
}
