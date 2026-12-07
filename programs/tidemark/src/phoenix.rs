//! Calls into Phoenix. The program builds every instruction itself; callers
//! only supply the accounts, which are checked against the pinned config.

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;

use crate::cpi::{Call, require};
use crate::error::TidemarkError;
use crate::state::{Config, config};
use crate::{HAWKEYE_PROGRAM, PHOENIX_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM};

pub const REALLOC_TRADER: [u8; 8] = [174, 248, 63, 35, 225, 236, 19, 204];
pub const SYNC_NATIVE: [u8; 8] = [155, 219, 36, 36, 239, 128, 21, 65];
pub const WITHDRAW_NATIVE_SOL: [u8; 8] = [201, 104, 187, 105, 80, 204, 84, 138];
pub const SWAP_NATIVE: [u8; 8] = [88, 147, 177, 186, 129, 234, 239, 231];
pub const PLACE_MARKET_ORDER: [u8; 8] = [90, 118, 192, 252, 192, 99, 39, 145];

/// Accounts of the Phoenix exchange, as passed to every instruction that
/// talks to it, already checked against the config.
///
/// Order: Phoenix program, log authority, global config, perp asset map,
/// the vault's trader account, orderbook, spline collection, withdraw queue,
/// global vault, native SOL authority, token program, system program,
/// Hawkeye program, then the global trader index accounts and the active
/// trader buffer accounts.
pub struct Phx<'a> {
    pub program: &'a AccountInfo,
    pub log_authority: &'a AccountInfo,
    pub global_config: &'a AccountInfo,
    pub perp_asset_map: &'a AccountInfo,
    pub trader: &'a AccountInfo,
    pub orderbook: &'a AccountInfo,
    pub spline: &'a AccountInfo,
    pub withdraw_queue: &'a AccountInfo,
    pub global_vault: &'a AccountInfo,
    pub native_sol_authority: &'a AccountInfo,
    pub token_program: &'a AccountInfo,
    pub system_program: &'a AccountInfo,
    pub hawkeye: &'a AccountInfo,
    pub index: &'a [AccountInfo],
    pub buffer: &'a [AccountInfo],
    pub asset_id: u32,
}

const FIXED_ACCOUNTS: usize = 13;

impl<'a> Phx<'a> {
    /// Check the accounts against the config and the vault's trader. Returns
    /// the block and whatever accounts follow it.
    pub fn parse(
        accounts: &'a [AccountInfo],
        cfg: &Config,
        vault_trader: &[u8; 32],
    ) -> Result<(Self, &'a [AccountInfo]), ProgramError> {
        let n_index = cfg.n_index();
        let n_buffer = cfg.n_buffer();
        let total = FIXED_ACCOUNTS + n_index + n_buffer;
        require(accounts.len() >= total, ProgramError::NotEnoughAccountKeys)?;
        let (block, rest) = accounts.split_at(total);
        let (fixed, lists) = block.split_at(FIXED_ACCOUNTS);
        let (index, buffer) = lists.split_at(n_index);

        let pinned = |info: &AccountInfo, key: [u8; 32]| require(info.key() == &key, TidemarkError::ConfigMismatch);
        require(fixed[0].key() == &PHOENIX_PROGRAM, TidemarkError::ConfigMismatch)?;
        pinned(&fixed[1], cfg.key(config::LOG_AUTHORITY))?;
        pinned(&fixed[2], cfg.key(config::GLOBAL_CONFIG))?;
        pinned(&fixed[3], cfg.key(config::PERP_ASSET_MAP))?;
        require(fixed[4].key() == vault_trader, TidemarkError::TraderAccountInvalid)?;
        pinned(&fixed[5], cfg.key(config::ORDERBOOK))?;
        pinned(&fixed[6], cfg.key(config::SPLINE))?;
        pinned(&fixed[7], cfg.key(config::WITHDRAW_QUEUE))?;
        pinned(&fixed[8], cfg.key(config::GLOBAL_VAULT))?;
        pinned(&fixed[9], cfg.key(config::NATIVE_SOL_AUTHORITY))?;
        require(fixed[10].key() == &TOKEN_PROGRAM, TidemarkError::ConfigMismatch)?;
        require(fixed[11].key() == &SYSTEM_PROGRAM, TidemarkError::ConfigMismatch)?;
        require(fixed[12].key() == &HAWKEYE_PROGRAM, TidemarkError::ConfigMismatch)?;
        for (i, info) in index.iter().enumerate() {
            pinned(info, cfg.index(i))?;
        }
        for (i, info) in buffer.iter().enumerate() {
            pinned(info, cfg.buffer(i))?;
        }
        Ok((
            Self {
                program: &fixed[0],
                log_authority: &fixed[1],
                global_config: &fixed[2],
                perp_asset_map: &fixed[3],
                trader: &fixed[4],
                orderbook: &fixed[5],
                spline: &fixed[6],
                withdraw_queue: &fixed[7],
                global_vault: &fixed[8],
                native_sol_authority: &fixed[9],
                token_program: &fixed[10],
                system_program: &fixed[11],
                hawkeye: &fixed[12],
                index,
                buffer,
                asset_id: cfg.asset_id(),
            },
            rest,
        ))
    }

    pub fn add_logs(&self, call: &mut Call<'a>) {
        call.add(self.program, false, false);
        call.add(self.log_authority, false, false);
    }

    pub fn add_index_accounts(&self, call: &mut Call<'a>, writable: bool) {
        for info in self.index.iter().chain(self.buffer.iter()) {
            call.add(info, writable, false);
        }
    }

    /// Reserve room in the trader account for a collateral entry. `payer`
    /// signs and pays any extra rent.
    pub fn realloc_trader(&self, payer: &'a AccountInfo, vault: &'a AccountInfo) -> ProgramResult {
        let mut call = Call::with_capacity(7);
        self.add_logs(&mut call);
        call.add(self.global_config, false, false);
        call.add(payer, true, true);
        call.add(vault, false, false);
        call.add(self.trader, true, false);
        call.add(self.system_program, false, false);
        call.invoke(self.program.key(), &REALLOC_TRADER, &[])
    }

    /// Count lamports sitting in the trader account as SOL collateral.
    pub fn sync_native(&self) -> ProgramResult {
        let mut call = Call::with_capacity(4 + self.index.len() + self.buffer.len());
        self.add_logs(&mut call);
        call.add(self.global_config, true, false);
        call.add(self.trader, true, false);
        self.add_index_accounts(&mut call, true);
        call.invoke(self.program.key(), &SYNC_NATIVE, &[])
    }
}
