//! Reading Phoenix state through Hawkeye. Each view is a call whose result
//! comes back as return data; the program never trusts a number a caller
//! supplies for anything Hawkeye can tell it.

use pinocchio::cpi::get_return_data;
use pinocchio::program_error::ProgramError;

use crate::cpi::{Call, require};
use crate::error::TidemarkError;
use crate::phoenix::Phx;
use crate::HAWKEYE_PROGRAM;

pub const VIEW_MARGIN: [u8; 8] = [178, 10, 124, 173, 236, 210, 117, 6];
pub const VIEW_ASSET: [u8; 8] = [32, 18, 175, 254, 161, 237, 77, 155];
pub const VIEW_FUNDING: [u8; 8] = [194, 19, 142, 73, 250, 88, 167, 191];
pub const VIEW_BBO: [u8; 8] = [55, 95, 35, 45, 83, 175, 18, 82];

pub const MARGIN_MAGIC: u64 = 10_763_422_365_346_899_263;
pub const ASSET_MAGIC: u64 = 15_805_664_333_550_984_633;
pub const FUNDING_MAGIC: u64 = 3_650_558_849_534_319_640;
pub const BBO_MAGIC: u64 = 17_278_657_705_831_514_481;

const FUNDING_HAS_ACCUMULATED: u8 = 1;
const FUNDING_HAS_UNSETTLED: u8 = 2;
const MAX_RETURN: usize = 128;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Margin {
    /// Quote (USD) balance, in quote lots. Negative when the vault owes.
    pub collateral_quote_lots: i64,
    pub unsettled_funding_quote_lots: i64,
    /// Most of the quote balance Phoenix will let out right now.
    pub withdrawable_quote_lots: u64,
    /// Collateral after Phoenix's discounts and the position's unrealized result.
    pub effective_collateral_quote_lots: i64,
    pub maintenance_margin_quote_lots: u64,
    pub is_liquidatable: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Asset {
    /// Signed position in base lots; negative is short.
    pub base_lots: i64,
    pub mark_price_ticks: u64,
    /// Unrealized profit or loss on the position, in quote lots.
    pub unrealized_pnl_quote_lots: i64,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Funding {
    /// Funding already settled into the quote balance over the position's life.
    pub accumulated_quote_lots: Option<i64>,
    /// Funding owed or due that no order has settled yet.
    pub unsettled_quote_lots: Option<i64>,
}

impl Funding {
    /// Everything the position has earned from funding, settled or not.
    pub fn earned_quote_lots(&self) -> i64 {
        self.accumulated_quote_lots.unwrap_or(0).saturating_add(self.unsettled_quote_lots.unwrap_or(0))
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Bbo {
    pub index_price_ticks: u64,
}

fn u64_at(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}
fn i64_at(data: &[u8], at: usize) -> i64 {
    i64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}

fn expect(data: &[u8], magic: u64, min_len: usize) -> Result<(), ProgramError> {
    require(data.len() >= min_len && u64_at(data, 0) == magic, TidemarkError::HawkeyeDataInvalid)
}

pub fn decode_margin(data: &[u8]) -> Result<Margin, ProgramError> {
    expect(data, MARGIN_MAGIC, 112)?;
    Ok(Margin {
        collateral_quote_lots: i64_at(data, 16),
        unsettled_funding_quote_lots: i64_at(data, 104),
        withdrawable_quote_lots: u64_at(data, 40),
        effective_collateral_quote_lots: i64_at(data, 24),
        maintenance_margin_quote_lots: u64_at(data, 56),
        is_liquidatable: data[14] != 0,
    })
}

pub fn decode_asset(data: &[u8]) -> Result<Asset, ProgramError> {
    expect(data, ASSET_MAGIC, 72)?;
    Ok(Asset {
        base_lots: i64_at(data, 24),
        mark_price_ticks: u64_at(data, 40),
        unrealized_pnl_quote_lots: i64_at(data, 64),
    })
}

pub fn decode_funding(data: &[u8]) -> Result<Funding, ProgramError> {
    expect(data, FUNDING_MAGIC, 32)?;
    let accumulated = (data[14] & FUNDING_HAS_ACCUMULATED != 0).then(|| i64_at(data, 16));
    let unsettled = (data[14] & FUNDING_HAS_UNSETTLED != 0).then(|| i64_at(data, 24));
    Ok(Funding { accumulated_quote_lots: accumulated, unsettled_quote_lots: unsettled })
}

pub fn decode_bbo(data: &[u8]) -> Result<Bbo, ProgramError> {
    expect(data, BBO_MAGIC, 48)?;
    Ok(Bbo { index_price_ticks: u64_at(data, 40) })
}

/// Run one Hawkeye view and return its result bytes.
fn view(phx: &Phx, discriminant: [u8; 8], asset_id: Option<u32>, book: bool) -> Result<([u8; MAX_RETURN], usize), ProgramError> {
    let mut call = Call::with_capacity(8 + phx.index.len() + phx.buffer.len());
    call.add(phx.program, false, false);
    call.add(phx.global_config, false, false);
    for info in phx.index.iter().chain(phx.buffer.iter()) {
        call.add(info, false, false);
    }
    call.add(phx.perp_asset_map, false, false);
    if book {
        call.add(phx.orderbook, false, false);
        call.add(phx.spline, false, false);
    } else {
        call.add(phx.trader, false, false);
    }
    let mut data = [0u8; 16];
    data[..8].copy_from_slice(&discriminant);
    let len = match asset_id {
        Some(id) => {
            data[8..12].copy_from_slice(&id.to_le_bytes());
            16
        }
        None => 8,
    };
    call.invoke(phx.hawkeye.key(), &data[..len], &[])?;

    let returned = get_return_data().ok_or(TidemarkError::HawkeyeDataInvalid)?;
    require(returned.program_id() == &HAWKEYE_PROGRAM, TidemarkError::HawkeyeDataInvalid)?;
    let bytes = returned.as_slice();
    require(bytes.len() <= MAX_RETURN, TidemarkError::HawkeyeDataInvalid)?;
    let mut out = [0u8; MAX_RETURN];
    out[..bytes.len()].copy_from_slice(bytes);
    Ok((out, bytes.len()))
}

pub fn view_margin(phx: &Phx) -> Result<Margin, ProgramError> {
    let (data, len) = view(phx, VIEW_MARGIN, None, false)?;
    decode_margin(&data[..len])
}

pub fn view_asset(phx: &Phx) -> Result<Asset, ProgramError> {
    let (data, len) = view(phx, VIEW_ASSET, Some(phx.asset_id), false)?;
    decode_asset(&data[..len])
}

pub fn view_funding(phx: &Phx) -> Result<Funding, ProgramError> {
    let (data, len) = view(phx, VIEW_FUNDING, Some(phx.asset_id), false)?;
    decode_funding(&data[..len])
}

pub fn view_bbo(phx: &Phx) -> Result<Bbo, ProgramError> {
    let (data, len) = view(phx, VIEW_BBO, None, true)?;
    decode_bbo(&data[..len])
}
