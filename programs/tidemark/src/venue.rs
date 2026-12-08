//! The swap route. The caller supplies the venue instructions in Phoenix's
//! packed encoding (that is what the router needs), but the program refuses
//! any route that calls a program the config does not allow, and it computes
//! the amounts that matter (what is sold, the least accepted back) itself.

use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use crate::cpi::require;
use crate::error::TidemarkError;
use crate::state::Config;
use crate::world::TOKEN_2022;
use crate::{SYSTEM_PROGRAM, TOKEN_PROGRAM};

/// System program `Transfer`: a four-byte tag of 2, then the lamports.
const SYSTEM_TRANSFER: [u8; 4] = [2, 0, 0, 0];
/// Token program `CloseAccount` and `SyncNative`.
const TOKEN_CLOSE_ACCOUNT: u8 = 9;
const TOKEN_SYNC_NATIVE: u8 = 17;

/// A Token-2022 account whose holder is the vault authority.
fn is_vault_token_2022_account(account: &AccountInfo, authority: &Pubkey) -> bool {
    if !account.is_owned_by(&TOKEN_2022) {
        return false;
    }
    match account.try_borrow_data() {
        Ok(data) => data.len() >= 64 && &data[32..64] == authority.as_ref(),
        // An account that cannot be read is not let through.
        Err(_) => true,
    }
}

/// The only System program step a route may take: a plain transfer of
/// lamports (wrapping SOL on the way into a swap).
pub fn system_step_allowed(data: &[u8]) -> bool {
    data.len() == 12 && data[..4] == SYSTEM_TRANSFER
}

/// The only Token program steps a route may take directly: `SyncNative`, and
/// `CloseAccount` when the lamports go back to the vault authority and the
/// vault authority is the account's owner (unwrapping SOL after a swap).
pub fn token_step_allowed(data: &[u8], states: &[u8], accounts: &[AccountInfo], authority: &Pubkey) -> bool {
    match data {
        [TOKEN_SYNC_NATIVE] => true,
        [TOKEN_CLOSE_ACCOUNT] => {
            let key_at = |i: usize| states.get(i).and_then(|s| accounts.get((s >> 2) as usize)).map(|a| a.key());
            states.len() == 3 && key_at(1) == Some(authority) && key_at(2) == Some(authority)
        }
        _ => false,
    }
}

/// Most venue instructions one swap may carry.
const MAX_INSTRUCTIONS: u32 = 8;

fn take<'a>(bytes: &mut &'a [u8], n: usize) -> Result<&'a [u8], ProgramError> {
    require(bytes.len() >= n, TidemarkError::VenueDataInvalid)?;
    let (head, tail) = bytes.split_at(n);
    *bytes = tail;
    Ok(head)
}

fn take_u32(bytes: &mut &[u8]) -> Result<u32, ProgramError> {
    Ok(u32::from_le_bytes(take(bytes, 4)?.try_into().unwrap()))
}

/// Check the packed venue instructions against the accounts they index into.
///
/// Layout: `u32 count`, then per instruction `u8 program index, u32 data
/// length, data, u32 account count, one byte per account (index in the high
/// six bits, then a signer bit and a writable bit)`.
pub fn check_route(
    bytes: &[u8],
    accounts: &[AccountInfo],
    cfg: &Config,
    authority: &Pubkey,
) -> Result<(), ProgramError> {
    // A router acts for whoever signs, so it could be asked to move any token
    // account of the vault it is handed. The vault's World positions and its
    // CASH winnings are Token-2022 accounts and no swap needs them: a route
    // that lists one is refused.
    for account in accounts {
        require(!is_vault_token_2022_account(account, authority), TidemarkError::VenueStepNotAllowed)?;
    }
    let mut rest = bytes;
    let count = take_u32(&mut rest)?;
    require((1..=MAX_INSTRUCTIONS).contains(&count), TidemarkError::VenueDataInvalid)?;
    for _ in 0..count {
        let program = take(&mut rest, 1)?[0] as usize;
        require(program < accounts.len(), TidemarkError::VenueDataInvalid)?;
        require(cfg.allows_venue(accounts[program].key()), TidemarkError::VenueNotAllowed)?;
        let data_len = take_u32(&mut rest)? as usize;
        let data = take(&mut rest, data_len)?;
        let metas = take_u32(&mut rest)? as usize;
        let states = take(&mut rest, metas)?;
        for state in states {
            let index = (state >> 2) as usize;
            require(index < accounts.len(), TidemarkError::VenueDataInvalid)?;
            let signer = state & 0b10 != 0;
            require(!signer || accounts[index].key() == authority, TidemarkError::VenueDataInvalid)?;
        }
        // The System and Token programs act on whatever account signs, so a
        // route may use them only for the plain steps a swap needs. Anything
        // else (assign, allocate, approve, set-authority and so on) could
        // change the vault's own accounts for good, and is refused.
        let key = accounts[program].key();
        if key == &SYSTEM_PROGRAM {
            require(system_step_allowed(data), TidemarkError::VenueStepNotAllowed)?;
        } else if key == &TOKEN_PROGRAM {
            require(token_step_allowed(data, states, accounts, authority), TidemarkError::VenueStepNotAllowed)?;
        }
    }
    require(rest.is_empty(), TidemarkError::VenueDataInvalid)
}
