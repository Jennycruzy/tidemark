//! `pause_new_stakes`: the pause key blocks or allows new stakes. That is all
//! it can do: withdraw, deposit, hedge and observe never look at the flag.
//!
//! Accounts: `[pause key (signer), config (writable)]`. Data: `1` to pause, `0` to resume.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use crate::cpi::require;
use crate::error::TidemarkError;
use crate::state::{Config, config};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [signer, config_account, ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.len() == 1 && data[0] <= 1, TidemarkError::InvalidInstruction)?;
    require(config_account.is_owned_by(program_id), TidemarkError::ConfigMismatch)?;
    let mut out = config_account.try_borrow_mut_data()?;
    let pause_key = Config::load(&out)?.key(config::PAUSE_KEY);
    require(signer.is_signer() && signer.key() == &pause_key, TidemarkError::NotPauseKey)?;
    out[config::PAUSED] = data[0];
    Ok(())
}
