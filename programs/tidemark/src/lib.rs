//! Tidemark vault program.
//!
//! Each owner has one vault PDA derived from `["vault", owner]`. The vault is
//! the authority of the owner's Phoenix trader account, so every Phoenix
//! action on the deposit is signed by this program, and only for the owner who
//! signed the transaction. No other key can move, freeze or redirect funds.

extern crate alloc;

use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;
use pinocchio::{ProgramResult, entrypoint};
use pinocchio_pubkey::{declare_id, pubkey};

pub mod cpi;
pub mod error;
pub mod hawkeye;
pub mod instructions;
pub mod math;
pub mod phoenix;
pub mod state;
pub mod venue;
pub mod world;

pub use error::TidemarkError;
pub use state::{CONFIG_SEED, VAULT_SEED};

declare_id!("9Ws9mZcsWci5dCsCMY7pbYTmsYwGnVdmoZNhuxb1Q6ya");

entrypoint!(process_instruction);

/// Phoenix perpetuals program.
pub const PHOENIX_PROGRAM: Pubkey = pubkey!("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
/// Hawkeye read-only views of trader state.
pub const HAWKEYE_PROGRAM: Pubkey = pubkey!("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
/// System program.
pub const SYSTEM_PROGRAM: Pubkey = pubkey!("11111111111111111111111111111111");
/// Loader that owns upgradeable programs and their program-data accounts.
pub const UPGRADEABLE_LOADER: Pubkey = pubkey!("BPFLoaderUpgradeab1e11111111111111111111111");
/// SPL token program.
pub const TOKEN_PROGRAM: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");

/// First byte of the instruction data.
#[repr(u8)]
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Instruction {
    InitConfig = 0,
    OpenVault = 1,
    Deposit = 2,
    Hedge = 3,
    Observe = 4,
    Withdraw = 5,
    Stake = 6,
    Switch = 7,
    PauseNewStakes = 8,
    Attach = 9,
    Credit = 10,
    WithdrawWinnings = 11,
    Rebalance = 12,
}

pub fn process_instruction(
    program_id: &Pubkey,
    accounts: &[AccountInfo],
    data: &[u8],
) -> ProgramResult {
    if program_id != &ID {
        return Err(ProgramError::IncorrectProgramId);
    }
    let Some((tag, rest)) = data.split_first() else {
        return Err(TidemarkError::InvalidInstruction.into());
    };
    match *tag {
        t if t == Instruction::InitConfig as u8 => {
            instructions::init_config::process(program_id, accounts, rest)
        }
        t if t == Instruction::OpenVault as u8 => {
            instructions::open_vault::process(program_id, accounts, rest)
        }
        t if t == Instruction::Deposit as u8 => {
            instructions::deposit::process(program_id, accounts, rest)
        }
        t if t == Instruction::Hedge as u8 => {
            instructions::hedge::process(program_id, accounts, rest)
        }
        t if t == Instruction::Observe as u8 => {
            instructions::observe::process(program_id, accounts, rest)
        }
        t if t == Instruction::Withdraw as u8 => {
            instructions::withdraw::process(program_id, accounts, rest)
        }
        t if t == Instruction::Stake as u8 => {
            instructions::stake::process(program_id, accounts, rest)
        }
        t if t == Instruction::Switch as u8 => {
            instructions::switch::process(program_id, accounts, rest)
        }
        t if t == Instruction::PauseNewStakes as u8 => {
            instructions::pause_new_stakes::process(program_id, accounts, rest)
        }
        t if t == Instruction::Attach as u8 => {
            instructions::attach::process(program_id, accounts, rest)
        }
        t if t == Instruction::Credit as u8 => {
            instructions::credit::process(program_id, accounts, rest)
        }
        t if t == Instruction::WithdrawWinnings as u8 => {
            instructions::withdraw_winnings::process(program_id, accounts, rest)
        }
        t if t == Instruction::Rebalance as u8 => {
            instructions::rebalance::process(program_id, accounts, rest)
        }
        _ => Err(TidemarkError::InvalidInstruction.into()),
    }
}
