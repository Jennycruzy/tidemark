//! Tidemark vault program.
//!
//! Each owner has one vault PDA derived from `["vault", owner]`. The vault
//! PDA is the authority of the owner's Phoenix trader account, so every
//! Phoenix action on the deposit is signed by this program and only for the
//! vault whose seeds match the owner who signed the transaction.

use pinocchio::account_info::AccountInfo;
use pinocchio::cpi::slice_invoke_signed;
use pinocchio::instruction::{AccountMeta, Instruction, Seed, Signer};
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, create_program_address};
use pinocchio::{ProgramResult, entrypoint};
use pinocchio_pubkey::{declare_id, pubkey};

declare_id!("9Ws9mZcsWci5dCsCMY7pbYTmsYwGnVdmoZNhuxb1Q6ya");

entrypoint!(process_instruction);

pub const VAULT_SEED: &[u8] = b"vault";

/// Phoenix perpetuals program.
pub const PHOENIX_PROGRAM: Pubkey = pubkey!("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
/// Ember (USDC proxy) program.
pub const EMBER_PROGRAM: Pubkey = pubkey!("EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy");
/// Hawkeye read-only views of trader state.
pub const HAWKEYE_PROGRAM: Pubkey = pubkey!("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
/// System program.
pub const SYSTEM_PROGRAM: Pubkey = pubkey!("11111111111111111111111111111111");

const MAX_FORWARDED_ACCOUNTS: usize = 64;

fn is_allowed_target(program: &Pubkey) -> bool {
    program == &PHOENIX_PROGRAM
        || program == &EMBER_PROGRAM
        || program == &HAWKEYE_PROGRAM
        || program == &SYSTEM_PROGRAM
}

/// Instruction 0, `act_as_vault`.
///
/// Accounts: `[owner (signer), vault pda, target program, ...target accounts]`.
/// Data: `[bump, ...target instruction data]`.
///
/// Calls an allow-listed program with the vault PDA signing. The vault must
/// be the PDA of the signing owner, so a caller can only act for a vault they
/// own.
pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    data: &[u8],
) -> ProgramResult {
    if program_id != &ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    let [owner, vault, target, rest @ ..] = accounts else {
        return Err(ProgramError::NotEnoughAccountKeys);
    };
    let Some((bump, target_data)) = data.split_first() else {
        return Err(ProgramError::InvalidInstructionData);
    };
    if !owner.is_signer() {
        return Err(ProgramError::MissingRequiredSignature);
    }
    let bump_seed = [*bump];
    let expected = create_program_address(
        &[VAULT_SEED, owner.key().as_ref(), &bump_seed],
        program_id,
    )?;
    if &expected != vault.key() {
        return Err(ProgramError::InvalidSeeds);
    }
    if !is_allowed_target(target.key()) {
        return Err(ProgramError::IncorrectProgramId);
    }
    if rest.len() > MAX_FORWARDED_ACCOUNTS {
        return Err(ProgramError::InvalidArgument);
    }

    let mut metas: [core::mem::MaybeUninit<AccountMeta>; MAX_FORWARDED_ACCOUNTS] =
        [const { core::mem::MaybeUninit::uninit() }; MAX_FORWARDED_ACCOUNTS];
    let mut infos: [core::mem::MaybeUninit<&AccountInfo>; MAX_FORWARDED_ACCOUNTS] =
        [const { core::mem::MaybeUninit::uninit() }; MAX_FORWARDED_ACCOUNTS];
    for (i, info) in rest.iter().enumerate() {
        let is_vault = info.key() == vault.key();
        metas[i].write(AccountMeta {
            pubkey: info.key(),
            is_writable: info.is_writable(),
            is_signer: info.is_signer() || is_vault,
        });
        infos[i].write(info);
    }
    let n = rest.len();
    // SAFETY: the first `n` entries of both arrays were initialised above.
    let metas = unsafe { core::slice::from_raw_parts(metas.as_ptr() as *const AccountMeta, n) };
    let infos = unsafe { core::slice::from_raw_parts(infos.as_ptr() as *const &AccountInfo, n) };

    let instruction = Instruction {
        program_id: target.key(),
        accounts: metas,
        data: target_data,
    };
    let seeds = [
        Seed::from(VAULT_SEED),
        Seed::from(owner.key().as_ref()),
        Seed::from(&bump_seed),
    ];
    slice_invoke_signed(&instruction, infos, &[Signer::from(&seeds)])
}
