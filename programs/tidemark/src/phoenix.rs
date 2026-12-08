//! Calls into Phoenix. The program builds every instruction itself; callers
//! only supply the accounts, which are checked against the pinned config.

use alloc::vec::Vec;

use pinocchio::ProgramResult;
use pinocchio::account_info::AccountInfo;
use pinocchio::program_error::ProgramError;

use pinocchio::instruction::Signer;

use crate::cpi::{Call, require};
use crate::error::TidemarkError;
use crate::state::{Config, config};
use crate::{HAWKEYE_PROGRAM, PHOENIX_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM};

pub const REALLOC_TRADER: [u8; 8] = [174, 248, 63, 35, 225, 236, 19, 204];
pub const SYNC_NATIVE: [u8; 8] = [155, 219, 36, 36, 239, 128, 21, 65];
pub const WITHDRAW_NATIVE_SOL: [u8; 8] = [201, 104, 187, 105, 80, 204, 84, 138];
pub const SWAP_NATIVE: [u8; 8] = [88, 147, 177, 186, 129, 234, 239, 231];
pub const WITHDRAW_FUNDS: [u8; 8] = [241, 36, 29, 111, 208, 31, 104, 217];
pub const CREATE_CONDITIONAL_ORDERS: [u8; 8] = [201, 6, 112, 61, 231, 15, 57, 248];
pub const PLACE_POSITION_CONDITIONAL_ORDER: [u8; 8] = [65, 108, 83, 129, 76, 193, 92, 143];
pub const CANCEL_CONDITIONAL_ORDER: [u8; 8] = [82, 104, 25, 51, 248, 54, 66, 184];
/// Orders the vault's conditional-orders account has room for.
pub const CONDITIONAL_CAPACITY: u8 = 16;
/// Highest tick price Phoenix accepts; a buy that must execute at any price.
pub const TICKS_UPPER_BOUND: u64 = u32::MAX as u64;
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
    /// The index price, read from Hawkeye the first time it is asked for (see `index_price`).
    index_price: core::cell::Cell<Option<u64>>,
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
                index_price: core::cell::Cell::new(None),
            },
            rest,
        ))
    }

    /// Phoenix's index price in ticks, read once per instruction. Reading it means Hawkeye walks the whole
    /// order book, about 240,000 compute units against the real SOL market, so an instruction that wants it
    /// in several places (a stake that clears a debt wants it four times) would not fit in one transaction.
    /// The index price comes from the oracle, which does not move within an instruction.
    pub fn index_price(&self) -> Result<u64, ProgramError> {
        if let Some(price) = self.index_price.get() {
            return Ok(price);
        }
        let price = crate::hawkeye::view_bbo(self)?.index_price_ticks;
        self.index_price.set(Some(price));
        Ok(price)
    }

    /// Native SOL collateral Phoenix holds for the vault right now.
    pub fn collateral_lamports(&self) -> Result<u64, ProgramError> {
        native_sol_from_trader(&self.trader.try_borrow_data()?)
    }

    /// The market's cumulative funding index, whether or not the vault holds a position.
    pub fn market_funding(&self) -> Result<(i64, u64), ProgramError> {
        market_funding_from_map(&self.perp_asset_map.try_borrow_data()?, self.orderbook.key())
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

    /// Move accounted native SOL out of the trader account to `destination`.
    /// The vault authority signs.
    pub fn withdraw_native(
        &self,
        authority: &'a AccountInfo,
        destination: &'a AccountInfo,
        lamports: u64,
        signers: &[Signer],
    ) -> ProgramResult {
        let mut data = [0u8; 17];
        data[..8].copy_from_slice(&WITHDRAW_NATIVE_SOL);
        data[8] = 2; // accounted collateral only, leave any excess in place
        data[9..17].copy_from_slice(&lamports.to_le_bytes());
        let mut call = Call::with_capacity(8 + self.index.len() + self.buffer.len());
        self.add_logs(&mut call);
        call.add(self.global_config, true, false);
        call.add(authority, false, true);
        call.add(self.trader, true, false);
        call.add(self.perp_asset_map, true, false);
        call.add(destination, true, false);
        call.add(self.withdraw_queue, true, false);
        self.add_index_accounts(&mut call, true);
        call.invoke(self.program.key(), &data, signers)
    }

    /// Move quote balance out of the trader account to the vault's quote
    /// token account (Phoenix only pays the trader's own authority). The
    /// vault authority signs.
    pub fn withdraw_quote(
        &self,
        authority: &'a AccountInfo,
        destination: &'a AccountInfo,
        amount: u64,
        signers: &[Signer],
    ) -> ProgramResult {
        let mut data = [0u8; 16];
        data[..8].copy_from_slice(&WITHDRAW_FUNDS);
        data[8..].copy_from_slice(&amount.to_le_bytes());
        let mut call = Call::with_capacity(11 + self.index.len() + self.buffer.len());
        self.add_logs(&mut call);
        call.add(self.global_config, true, false);
        call.add(authority, false, true);
        call.add(self.trader, true, false);
        call.add(self.perp_asset_map, true, false);
        call.add(self.global_vault, true, false);
        call.add(destination, true, false);
        call.add(self.token_program, false, false);
        self.add_index_accounts(&mut call, true);
        call.add(self.withdraw_queue, true, false);
        call.invoke(self.program.key(), &data, signers)
    }

    /// Plain SPL token transfer signed by the vault authority.
    pub fn token_transfer(
        &self,
        authority: &'a AccountInfo,
        from: &'a AccountInfo,
        to: &'a AccountInfo,
        amount: u64,
        signers: &[Signer],
    ) -> ProgramResult {
        let mut data = [0u8; 9];
        data[0] = 3; // transfer
        data[1..].copy_from_slice(&amount.to_le_bytes());
        let mut call = Call::with_capacity(3);
        call.add(from, true, false);
        call.add(to, true, false);
        call.add(authority, false, true);
        call.invoke(self.token_program.key(), &data, signers)
    }

    /// Sell SOL collateral for quote tokens through the route in `venue_bytes`
    /// (the packed venue instructions) whose accounts are `venue_accounts`.
    /// Phoenix checks `min_amount_out` against what the quote balance gains.
    pub fn swap_native_sell(
        &self,
        authority: &'a AccountInfo,
        quote_token_account: &'a AccountInfo,
        amount_in: u64,
        min_amount_out: u64,
        venue_bytes: &[u8],
        venue_accounts: &'a [AccountInfo],
        signers: &[Signer],
    ) -> ProgramResult {
        self.swap_native(0, authority, quote_token_account, amount_in, min_amount_out, venue_bytes, venue_accounts, signers)
    }

    /// Buy SOL collateral with quote collateral through the route in
    /// `venue_bytes`. `amount_in` is in quote lots and `min_amount_out` in
    /// lamports. Phoenix checks `min_amount_out` against what the SOL
    /// collateral gains.
    pub fn swap_native_buy(
        &self,
        authority: &'a AccountInfo,
        quote_token_account: &'a AccountInfo,
        amount_in: u64,
        min_amount_out: u64,
        venue_bytes: &[u8],
        venue_accounts: &'a [AccountInfo],
        signers: &[Signer],
    ) -> ProgramResult {
        self.swap_native(1, authority, quote_token_account, amount_in, min_amount_out, venue_bytes, venue_accounts, signers)
    }

    #[allow(clippy::too_many_arguments)]
    fn swap_native(
        &self,
        direction: u8,
        authority: &'a AccountInfo,
        quote_token_account: &'a AccountInfo,
        amount_in: u64,
        min_amount_out: u64,
        venue_bytes: &[u8],
        venue_accounts: &'a [AccountInfo],
        signers: &[Signer],
    ) -> ProgramResult {
        let mut data = Vec::with_capacity(25 + venue_bytes.len());
        data.extend_from_slice(&SWAP_NATIVE);
        data.push(direction); // 0 sell: native SOL in, quote out; 1 buy: quote in, native SOL out
        data.extend_from_slice(&amount_in.to_le_bytes());
        data.extend_from_slice(&min_amount_out.to_le_bytes());
        data.extend_from_slice(venue_bytes);
        let mut call = Call::with_capacity(11 + self.index.len() + self.buffer.len() + venue_accounts.len());
        self.add_logs(&mut call);
        call.add(self.global_config, true, false);
        call.add(self.perp_asset_map, true, false);
        call.add(self.global_vault, true, false);
        call.add(self.token_program, false, false);
        call.add(self.system_program, false, false);
        call.add(self.native_sol_authority, false, false);
        call.add(authority, true, true);
        call.add(quote_token_account, true, false);
        call.add(self.trader, true, false);
        call.add(self.withdraw_queue, true, false);
        self.add_index_accounts(&mut call, true);
        for info in venue_accounts {
            call.add(info, info.is_writable(), info.key() == authority.key());
        }
        call.invoke(self.program.key(), &data, signers)?;
        // The route ran with the vault authority's signature. Whatever it did,
        // the authority must still be what every later swap needs: a plain
        // system account with no data.
        require(
            authority.is_owned_by(&SYSTEM_PROGRAM) && authority.data_is_empty(),
            TidemarkError::AuthorityChanged,
        )
    }

    /// Market order (immediate-or-cancel) from the vault's trader account.
    /// `ask` sells; `limit_ticks` is the worst price the order may fill at.
    /// Place a stop that buys back the whole short once the mark reaches
    /// `trigger_ticks`, at any price.
    pub fn place_stop(
        &self,
        authority: &'a AccountInfo,
        conditional: &'a AccountInfo,
        trigger_ticks: u64,
        signers: &[Signer],
    ) -> ProgramResult {
        let data = stop_order_data(self.asset_id, trigger_ticks);
        let mut call = Call::with_capacity(12 + self.index.len() + self.buffer.len());
        self.add_logs(&mut call);
        call.add(self.global_config, false, false);
        call.add(authority, true, true);
        call.add(self.trader, true, false);
        call.add(self.perp_asset_map, true, false);
        self.add_index_accounts(&mut call, true);
        call.add(self.orderbook, true, false);
        call.add(self.spline, true, false);
        call.add(authority, false, true);
        call.add(conditional, true, false);
        call.add(self.system_program, false, false);
        call.invoke(self.program.key(), &data, signers)
    }

    /// Disable both legs of the conditional order at `index`.
    pub fn cancel_stop(
        &self,
        authority: &'a AccountInfo,
        conditional: &'a AccountInfo,
        index: u8,
        signers: &[Signer],
    ) -> ProgramResult {
        let mut data = [0u8; 11];
        data[..8].copy_from_slice(&CANCEL_CONDITIONAL_ORDER);
        data[8] = index;
        data[9] = 1;
        data[10] = 1;
        let mut call = Call::with_capacity(7);
        self.add_logs(&mut call);
        call.add(self.global_config, false, false);
        call.add(self.trader, true, false);
        call.add(authority, false, true);
        call.add(self.orderbook, true, false);
        call.add(conditional, true, false);
        call.invoke(self.program.key(), &data, signers)
    }

    pub fn place_market_order(
        &self,
        vault: &'a AccountInfo,
        ask: bool,
        limit_ticks: u64,
        lots: u64,
        reduce_only: bool,
        signers: &[Signer],
    ) -> ProgramResult {
        let mut data = [0u8; MARKET_ORDER_LEN];
        market_order_data(&mut data, ask, limit_ticks, lots, reduce_only);
        let mut call = Call::with_capacity(10 + self.index.len() + self.buffer.len());
        self.add_logs(&mut call);
        call.add(self.global_config, true, false);
        call.add(vault, false, true);
        call.add(self.trader, true, false);
        call.add(self.perp_asset_map, true, false);
        self.add_index_accounts(&mut call, true);
        call.add(self.orderbook, true, false);
        call.add(self.spline, true, false);
        call.invoke(self.program.key(), &data, signers)
    }
}

/// Header of a trader account is 224 bytes, then a 16-byte position map header
/// (entry count, capacity), then 40-byte entries (asset index, balance, ...).
const TRADER_MAP_HEADER: usize = 224;
const TRADER_ENTRIES: usize = 240;
const TRADER_ENTRY_LEN: usize = 40;
const NATIVE_SOL_ASSET_INDEX: u32 = 0xFFFF_0000;

/// Layout of the perp asset map: a 48-byte header, then slots of 1,584 bytes.
const MAP_HEADER: usize = 48;
const MAP_SLOT: usize = 1_584;
/// Inside a slot: the market account a slot belongs to, and the market's
/// cumulative funding index.
const MAP_SLOT_MARKET: usize = 920;
const MAP_SLOT_CUMULATIVE_FUNDING: usize = 1_328;
/// When the funding accumulator was last updated, unix seconds.
const MAP_SLOT_FUNDING_UPDATED: usize = 1_344;

/// The market's cumulative funding index, read from the perp asset map slot
/// that belongs to the pinned orderbook. It moves for every position alike:
/// up when shorts earn, down when they pay. Also returns when Phoenix last updated it.
pub fn market_funding_from_map(data: &[u8], market: &[u8; 32]) -> Result<(i64, u64), ProgramError> {
    require(data.len() >= MAP_HEADER + MAP_SLOT, TidemarkError::HawkeyeDataInvalid)?;
    let used = u32::from_le_bytes(data[32..36].try_into().unwrap()) as usize;
    require(used <= (data.len() - MAP_HEADER) / MAP_SLOT, TidemarkError::HawkeyeDataInvalid)?;
    for i in 0..used {
        let at = MAP_HEADER + i * MAP_SLOT;
        if &data[at + MAP_SLOT_MARKET..at + MAP_SLOT_MARKET + 32] == market {
            let o = at + MAP_SLOT_CUMULATIVE_FUNDING;
            let u = at + MAP_SLOT_FUNDING_UPDATED;
            return Ok((i64::from_le_bytes(data[o..o + 8].try_into().unwrap()), u64::from_le_bytes(data[u..u + 8].try_into().unwrap())));
        }
    }
    Err(TidemarkError::HawkeyeDataInvalid.into())
}

/// Native SOL collateral Phoenix has accounted for a trader, read from the
/// trader account bytes. Lamports sitting in the account beyond this amount
/// (rent, or excess a cap refused) are not collateral.
pub fn native_sol_from_trader(data: &[u8]) -> Result<u64, ProgramError> {
    require(data.len() >= TRADER_ENTRIES, TidemarkError::TraderAccountInvalid)?;
    let count = u64::from_le_bytes(data[TRADER_MAP_HEADER..TRADER_MAP_HEADER + 8].try_into().unwrap()) as usize;
    require(count <= (data.len() - TRADER_ENTRIES) / TRADER_ENTRY_LEN, TidemarkError::TraderAccountInvalid)?;
    for i in 0..count {
        let at = TRADER_ENTRIES + i * TRADER_ENTRY_LEN;
        let asset = u64::from_le_bytes(data[at..at + 8].try_into().unwrap());
        if asset as u32 == NATIVE_SOL_ASSET_INDEX {
            return Ok(u64::from_le_bytes(data[at + 8..at + 16].try_into().unwrap()));
        }
    }
    Ok(0)
}

pub const MARKET_ORDER_LEN: usize = 65;

/// Create a trader's conditional-orders account, paid for by `payer`. The
/// accounts are in the order Phoenix expects.
#[allow(clippy::too_many_arguments)]
pub fn create_conditional_orders<'a>(
    program: &'a AccountInfo,
    log_authority: &'a AccountInfo,
    global_config: &'a AccountInfo,
    payer: &'a AccountInfo,
    wallet: &'a AccountInfo,
    trader: &'a AccountInfo,
    conditional: &'a AccountInfo,
    system_program: &'a AccountInfo,
) -> ProgramResult {
    let mut data = [0u8; 9];
    data[..8].copy_from_slice(&CREATE_CONDITIONAL_ORDERS);
    data[8] = CONDITIONAL_CAPACITY;
    let mut call = Call::with_capacity(8);
    call.add(program, false, false);
    call.add(log_authority, false, false);
    call.add(global_config, false, false);
    call.add(payer, true, true);
    call.add(wallet, false, false);
    call.add(trader, false, false);
    call.add(conditional, true, false);
    call.add(system_program, false, false);
    call.invoke(program.key(), &data, &[])
}

/// Where Phoenix keeps a trader's conditional orders.
pub fn conditional_orders_address(trader: &[u8; 32]) -> ([u8; 32], u8) {
    pinocchio::pubkey::find_program_address(&[b"conditional_orders", trader.as_ref()], &PHOENIX_PROGRAM)
}

/// Data of a place-position-conditional-order that fires when the mark rises
/// to `trigger_ticks`, then buys back 100 percent of the position, immediate
/// or cancel, at any price. Sizing by percent means the stop follows the
/// short as it is resized.
pub fn stop_order_data(asset_id: u32, trigger_ticks: u64) -> [u8; 36] {
    let mut out = [0u8; 36];
    out[..8].copy_from_slice(&PLACE_POSITION_CONDITIONAL_ORDER);
    out[8..12].copy_from_slice(&asset_id.to_le_bytes());
    out[12] = 1; // a greater-than leg follows
    out[13] = 0; // trigger when the price rises above
    out[14] = 0; // buy
    out[15] = 0; // immediate or cancel
    out[16..24].copy_from_slice(&trigger_ticks.to_le_bytes());
    out[24..32].copy_from_slice(&TICKS_UPPER_BOUND.to_le_bytes());
    out[32] = 0; // no less-than leg
    out[33] = 0; // no size in lots
    out[34] = 1; // size by percent
    out[35] = 100;
    out
}

/// Instruction data for an immediate-or-cancel order that may fill partly:
/// no quote-size cap, no minimum fill, abort on self-trade, no client id.
pub fn market_order_data(out: &mut [u8; MARKET_ORDER_LEN], ask: bool, limit_ticks: u64, lots: u64, reduce_only: bool) {
    *out = [0u8; MARKET_ORDER_LEN];
    out[..8].copy_from_slice(&PLACE_MARKET_ORDER);
    out[8] = 2; // immediate-or-cancel
    out[9] = ask as u8;
    out[10] = 1; // price present
    out[11..19].copy_from_slice(&limit_ticks.to_le_bytes());
    out[19..27].copy_from_slice(&lots.to_le_bytes());
    // 27: no quote lot cap; 28..44: minimum fills of zero; 44: abort on
    // self-trade; 45: no match limit; 46..62: client id of zero; 62: no
    // expiry slot; 63: order flags; 64: do not cancel existing orders.
    out[63] = if reduce_only { 128 } else { 0 };
}
