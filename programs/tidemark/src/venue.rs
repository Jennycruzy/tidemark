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
    let mut rest = bytes;
    let count = take_u32(&mut rest)?;
    require((1..=MAX_INSTRUCTIONS).contains(&count), TidemarkError::VenueDataInvalid)?;
    for _ in 0..count {
        let program = take(&mut rest, 1)?[0] as usize;
        require(program < accounts.len(), TidemarkError::VenueDataInvalid)?;
        require(cfg.allows_venue(accounts[program].key()), TidemarkError::VenueNotAllowed)?;
        let data_len = take_u32(&mut rest)? as usize;
        take(&mut rest, data_len)?;
        let metas = take_u32(&mut rest)? as usize;
        for state in take(&mut rest, metas)? {
            let index = (state >> 2) as usize;
            require(index < accounts.len(), TidemarkError::VenueDataInvalid)?;
            let signer = state & 0b10 != 0;
            require(!signer || accounts[index].key() == authority, TidemarkError::VenueDataInvalid)?;
        }
    }
    require(rest.is_empty(), TidemarkError::VenueDataInvalid)
}
