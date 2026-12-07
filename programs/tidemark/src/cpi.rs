//! Helpers for building cross-program calls and creating PDA accounts.

use alloc::vec::Vec;

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::cpi::slice_invoke_signed;
use pinocchio::instruction::{AccountMeta, Instruction, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;
use pinocchio::sysvars::Sysvar;
use pinocchio::sysvars::rent::Rent;
use pinocchio_system::instructions::{Allocate, Assign, Transfer};

/// An instruction under construction: its account metas plus the account
/// infos the runtime needs to run it.
pub struct Call<'a> {
    metas: Vec<AccountMeta<'a>>,
    infos: Vec<&'a AccountInfo>,
}

impl<'a> Call<'a> {
    pub fn with_capacity(n: usize) -> Self {
        Self { metas: Vec::with_capacity(n), infos: Vec::with_capacity(n) }
    }

    pub fn add(&mut self, info: &'a AccountInfo, writable: bool, signer: bool) {
        self.metas.push(AccountMeta { pubkey: info.key(), is_writable: writable, is_signer: signer });
        self.infos.push(info);
    }

    pub fn invoke(&self, program: &Pubkey, data: &[u8], signers: &[Signer]) -> ProgramResult {
        let instruction = Instruction { program_id: program, accounts: &self.metas, data };
        slice_invoke_signed(&instruction, &self.infos, signers)
    }
}

/// Create a program-owned PDA account of `space` bytes, funded by `payer`.
/// Works whether or not the address already holds lamports, so nobody can
/// block creation by sending it a few lamports first.
pub fn create_pda(
    payer: &AccountInfo,
    pda: &AccountInfo,
    space: usize,
    owner: &Pubkey,
    signers: &[Signer],
) -> ProgramResult {
    let needed = Rent::get()?.minimum_balance(space);
    let have = pda.lamports();
    if have < needed {
        Transfer { from: payer, to: pda, lamports: needed - have }.invoke()?;
    }
    Allocate { account: pda, space: space as u64 }.invoke_signed(signers)?;
    Assign { account: pda, owner }.invoke_signed(signers)
}

pub fn require(condition: bool, error: impl Into<ProgramError>) -> ProgramResult {
    if condition { Ok(()) } else { Err(error.into()) }
}
