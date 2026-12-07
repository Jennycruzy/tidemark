//! A stand-in swap venue for local tests only.
//!
//! One instruction: take `lamports` of SOL from the signer and pay `quote_out`
//! tokens from a pool token account owned by this program's `["pool"]` PDA to a
//! destination token account. `hops` makes the program call itself that many
//! times before swapping, which reproduces the call depth of an aggregator that
//! routes through an AMM.
//!
//! Accounts: `[signer, sol_sink, pool_token, destination_token, pool_authority,
//! token_program, system_program, this_program]`.
//! Data: `[hops: u8, lamports: u64 le, quote_out: u64 le]`. If `lamports` is
//! `u64::MAX` the venue takes every lamport the signer holds above the
//! rent-exempt minimum of a plain account, and `quote_out` is then a price in
//! quote lots per SOL.

use pinocchio::account_info::AccountInfo;
use pinocchio::cpi::{slice_invoke_signed};
use pinocchio::instruction::{AccountMeta, Instruction, Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio::{ProgramResult, entrypoint};

entrypoint!(process_instruction);

pub const POOL_SEED: &[u8] = b"pool";
/// Rent-exempt minimum of an account with no data.
const RENT_EXEMPT_EMPTY: u64 = 890_880;

pub fn process_instruction(
    _program_id: &Pubkey,
    accounts: &[AccountInfo],
    data: &[u8],
) -> ProgramResult {
    let [signer, sink, pool_token, destination, pool_authority, token_program, system_program, this_program] =
        accounts
    else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    if data.len() != 17 {
        return Err(ProgramError::InvalidInstructionData);
    }
    let hops = data[0];
    let lamports = u64::from_le_bytes(data[1..9].try_into().unwrap());
    let quote_out = u64::from_le_bytes(data[9..17].try_into().unwrap());

    if hops > 0 {
        let mut next = data.to_vec();
        next[0] = hops - 1;
        let metas = [
            AccountMeta::new(signer.key(), true, true),
            AccountMeta::writable(sink.key()),
            AccountMeta::writable(pool_token.key()),
            AccountMeta::writable(destination.key()),
            AccountMeta::readonly(pool_authority.key()),
            AccountMeta::readonly(token_program.key()),
            AccountMeta::readonly(system_program.key()),
            AccountMeta::readonly(this_program.key()),
        ];
        let ix = Instruction { program_id: this_program.key(), accounts: &metas, data: &next };
        return slice_invoke_signed(
            &ix,
            &[signer, sink, pool_token, destination, pool_authority, token_program, system_program, this_program],
            &[],
        );
    }

    let (lamports, quote_out) = if lamports == u64::MAX {
        let take = signer.lamports().saturating_sub(RENT_EXEMPT_EMPTY);
        (take, (take as u128 * quote_out as u128 / 1_000_000_000) as u64)
    } else {
        (lamports, quote_out)
    };

    // SOL from the signer to the sink.
    let mut transfer = [0u8; 12];
    transfer[..4].copy_from_slice(&2u32.to_le_bytes());
    transfer[4..].copy_from_slice(&lamports.to_le_bytes());
    let metas = [AccountMeta::new(signer.key(), true, true), AccountMeta::writable(sink.key())];
    let ix = Instruction { program_id: system_program.key(), accounts: &metas, data: &transfer };
    slice_invoke_signed(&ix, &[signer, sink], &[])?;

    // Quote tokens from the pool to the destination.
    let (expected, bump) = find_program_address(&[POOL_SEED], this_program.key());
    if &expected != pool_authority.key() {
        return Err(ProgramError::InvalidSeeds);
    }
    let mut spl = [0u8; 9];
    spl[0] = 3; // Transfer
    spl[1..].copy_from_slice(&quote_out.to_le_bytes());
    let metas = [
        AccountMeta::writable(pool_token.key()),
        AccountMeta::writable(destination.key()),
        AccountMeta::readonly_signer(pool_authority.key()),
    ];
    let ix = Instruction { program_id: token_program.key(), accounts: &metas, data: &spl };
    let bump = [bump];
    let seeds = [Seed::from(POOL_SEED), Seed::from(&bump)];
    slice_invoke_signed(&ix, &[pool_token, destination, pool_authority], &[Signer::from(&seeds)])
}
