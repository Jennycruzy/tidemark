//! `deposit`: moves SOL from the owner into the vault's Phoenix collateral.
//!
//! Accounts: `[owner (signer, writable), vault state (writable), vault
//! authority, config, ...Phoenix accounts]` (see `Phx`). Data: `lamports u64`.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;
use pinocchio_system::instructions::Transfer;

use super::{check_owner, check_vault, load_config};
use crate::cpi::require;
use crate::error::TidemarkError;
use crate::phoenix::Phx;
use crate::state::{Config, Vault};

pub fn process(program_id: &Pubkey, accounts: &[AccountInfo], data: &[u8]) -> ProgramResult {
    let [owner, state, authority, config, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    require(data.len() == 8, TidemarkError::InvalidInstruction)?;
    let lamports = u64::from_le_bytes(data.try_into().unwrap());

    let config_data = load_config(program_id, config)?;
    let cfg = Config::load(&config_data)?;
    require(lamports >= cfg.min_deposit(), TidemarkError::DepositBelowMinimum)?;

    let (vault_owner, _) = check_vault(program_id, state, authority)?;
    check_owner(owner, &vault_owner)?;
    let (trader_key, off) = {
        let mut data = state.try_borrow_mut_data()?;
        let vault = Vault(&mut data[..]);
        (vault.trader(), vault.hedge_off())
    };
    // While the hedge is off the deposit is held in dollars. SOL added now
    // would ride the price with nothing against it, so it is refused; the
    // owner can deposit once the hedge is back on.
    require(!off, TidemarkError::DepositWhileHedgeOff)?;
    let (phx, _) = Phx::parse(rest, &cfg, &trader_key)?;

    phx.realloc_trader(owner, authority)?;
    Transfer { from: owner, to: phx.trader, lamports }.invoke()?;
    phx.sync_native()?;

    // Record what Phoenix actually counted, which can be less than was sent
    // if a cap clamped the sync.
    let counted = phx.collateral_lamports()?;
    Vault(&mut state.try_borrow_mut_data()?[..]).set_sol_lamports(counted);
    Ok(())
}
