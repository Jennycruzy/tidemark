//! World prediction-market accounts, read from their bytes. Nothing here
//! trusts a number from the caller: the market, its mints and its outcome
//! all come from accounts the World program owns.

use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::{Pubkey, find_program_address};
use pinocchio_pubkey::pubkey;

use crate::cpi::require;
use crate::error::TidemarkError;
use crate::state::{STAKE_TAG, stake};

/// World's prediction-market program.
pub const WORLD_PROGRAM: Pubkey = pubkey!("prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM");
/// The only authority whose markets count.
pub const WORLD_AUTHORITY: Pubkey = pubkey!("DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg");
/// World's settlement mint.
pub const CASH_MINT: Pubkey = pubkey!("CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH");
/// Token-2022, the program of the outcome mints and of CASH.
pub const TOKEN_2022: Pubkey = pubkey!("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
/// Associated token account program.
pub const ATA_PROGRAM: Pubkey = pubkey!("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

pub mod market {
    pub const DISCRIMINATOR: [u8; 8] = [219, 190, 213, 55, 0, 227, 198, 154];
    pub const AUTHORITY: usize = 8;
    pub const SETTLEMENT_MINT: usize = 40;
    pub const YES_MINT: usize = 72;
    pub const NO_MINT: usize = 104;
    pub const DETERMINED_AT_SLOT: usize = 176;
    pub const YES_REDEMPTION_BPS: usize = 184;
    pub const LEN: usize = 320;
}

/// The fields of a World market the program uses.
#[derive(Clone, Copy, Debug)]
pub struct Market {
    pub yes_mint: Pubkey,
    pub no_mint: Pubkey,
    pub determined_at_slot: u64,
    pub yes_redemption_bps: u16,
}

impl Market {
    /// Read a market account: owned by World, a market, from World's
    /// authority, and settling in CASH.
    pub fn load(info: &AccountInfo) -> Result<Self, ProgramError> {
        require(info.is_owned_by(&WORLD_PROGRAM), TidemarkError::MarketNotWorld)?;
        let d = info.try_borrow_data()?;
        require(d.len() >= market::LEN && d[..8] == market::DISCRIMINATOR, TidemarkError::MarketNotWorld)?;
        require(d[market::AUTHORITY..market::AUTHORITY + 32] == WORLD_AUTHORITY, TidemarkError::MarketNotWorld)?;
        require(d[market::SETTLEMENT_MINT..market::SETTLEMENT_MINT + 32] == CASH_MINT, TidemarkError::WrongSettlementMint)?;
        Ok(Self {
            yes_mint: d[market::YES_MINT..market::YES_MINT + 32].try_into().unwrap(),
            no_mint: d[market::NO_MINT..market::NO_MINT + 32].try_into().unwrap(),
            determined_at_slot: u64::from_le_bytes(d[market::DETERMINED_AT_SLOT..market::DETERMINED_AT_SLOT + 8].try_into().unwrap()),
            yes_redemption_bps: u16::from_le_bytes(d[market::YES_REDEMPTION_BPS..market::YES_REDEMPTION_BPS + 2].try_into().unwrap()),
        })
    }

    /// Zero means not resolved; a slot in the future is treated the same.
    pub fn is_determined(&self, current_slot: u64) -> bool {
        self.determined_at_slot > 0 && self.determined_at_slot <= current_slot
    }

    /// What one outcome token of `mint` redeems for, in basis points of a CASH.
    pub fn redemption_bps(&self, mint: &Pubkey) -> Option<u64> {
        let yes = self.yes_redemption_bps.min(10_000) as u64;
        if mint == &self.yes_mint {
            Some(yes)
        } else if mint == &self.no_mint {
            Some(10_000 - yes)
        } else {
            None
        }
    }
}

/// The associated Token-2022 account of `wallet` for `mint`.
pub fn token_2022_ata(wallet: &Pubkey, mint: &Pubkey) -> Pubkey {
    find_program_address(&[wallet.as_ref(), TOKEN_2022.as_ref(), mint.as_ref()], &ATA_PROGRAM).0
}

/// The balance of a Token-2022 account for `mint` held by `holder`.
pub fn token_balance(info: &AccountInfo, mint: &Pubkey, holder: &Pubkey) -> Result<u64, ProgramError> {
    require(info.is_owned_by(&TOKEN_2022), TidemarkError::TokenAccountInvalid)?;
    let d = info.try_borrow_data()?;
    require(d.len() >= 165, TidemarkError::TokenAccountInvalid)?;
    require(d[..32] == *mint && d[32..64] == *holder, TidemarkError::TokenAccountInvalid)?;
    // Initialised, not frozen.
    require(d[108] == 1, TidemarkError::TokenAccountInvalid)?;
    Ok(u64::from_le_bytes(d[64..72].try_into().unwrap()))
}

/// A stake of this vault, program-owned and shaped like one.
pub fn check_stake(program_id: &Pubkey, info: &AccountInfo, vault_state: &Pubkey) -> Result<(), ProgramError> {
    require(info.is_owned_by(program_id), TidemarkError::StakeNotLinked)?;
    let d = info.try_borrow_data()?;
    require(d.len() == stake::SIZE && d[stake::TAG] == STAKE_TAG, TidemarkError::StakeNotLinked)?;
    require(d[stake::VAULT..stake::VAULT + 32] == *vault_state, TidemarkError::StakeNotLinked)
}
