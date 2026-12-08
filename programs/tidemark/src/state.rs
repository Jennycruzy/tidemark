//! Account layouts. Both accounts are plain byte arrays with fixed offsets.

use pinocchio::program_error::ProgramError;
use pinocchio::pubkey::Pubkey;

use crate::error::TidemarkError;

pub const CONFIG_SEED: &[u8] = b"config";
/// The vault PDA: authority of the owner's Phoenix trader account. It holds no
/// data, because Phoenix hands it lamports during a swap and the swap route
/// then spends them as a plain system account.
pub const VAULT_SEED: &[u8] = b"vault";
/// The PDA holding the vault's recorded state.
pub const STATE_SEED: &[u8] = b"state";

pub const CONFIG_TAG: u8 = 1;
pub const VAULT_TAG: u8 = 2;

/// Most router and helper programs a config can pin. A real mainnet sale calls
/// five to seven (token accounts, system, token, router, deposit helper, Ember).
pub const MAX_VENUES: usize = 8;
pub const MAX_INDEX_ACCOUNTS: usize = 4;

/// Smallest deposit `init_config` will accept as a minimum: 0.05 SOL.
pub const MIN_DEPOSIT_FLOOR: u64 = 50_000_000;
/// One hedge lot is 0.01 SOL.
pub const LAMPORTS_PER_LOT: u64 = 10_000_000;

/// Hourly readings kept per vault (one week).
/// Hedge state byte: never hedged, hedge on, hedge switched off.
pub const HEDGE_ON: u8 = 1;
pub const HEDGE_OFF: u8 = 2;

pub const RING_CAPACITY: usize = 168;
pub const READING_SIZE: usize = 40;

/// Days of funding the switch looks back over. Changing it changes the size of
/// the vault account.
pub const LOOKBACK_DAYS: usize = 30;
/// Fewest complete days the switch needs before it will turn the hedge off.
pub const MIN_OFF_DAYS: usize = 7;
/// Daily records kept: the lookback plus the day in progress.
pub const DAY_SLOTS: usize = LOOKBACK_DAYS + 1;
/// Bytes of one daily record.
pub const DAY_SIZE: usize = 24;
/// Longest gap between two readings that still counts as continuous: one
/// missed hour and a half.
pub const MAX_READING_GAP_SECS: u32 = 5_400;
/// Seconds in a day number.
pub const DAY_SECS: u32 = 86_400;
/// Day record flags.
pub const DAY_PRESENT: u8 = 1;
/// Readings are missing or too far apart somewhere in the day.
pub const DAY_INCOMPLETE: u8 = 2;
/// The market's funding index had stopped updating during part of the day.
pub const DAY_MARKET_STALE: u8 = 4;

/// One day's totals, as recorded by `observe`.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct DayRecord {
    /// Unix time divided by 86,400.
    pub day: u32,
    pub flags: u8,
    /// Funding the vault earned during the day, in quote lots.
    pub earned: i64,
    /// What the market's cumulative funding index moved during the day.
    pub market: i64,
}

impl DayRecord {
    pub fn complete(&self) -> bool {
        self.flags & DAY_PRESENT != 0 && self.flags & DAY_INCOMPLETE == 0
    }
}

fn read_u16(data: &[u8], at: usize) -> u16 {
    u16::from_le_bytes(data[at..at + 2].try_into().unwrap())
}
fn read_u32(data: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(data[at..at + 4].try_into().unwrap())
}
fn read_u64(data: &[u8], at: usize) -> u64 {
    u64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}
fn read_i64(data: &[u8], at: usize) -> i64 {
    i64::from_le_bytes(data[at..at + 8].try_into().unwrap())
}
fn read_key(data: &[u8], at: usize) -> Pubkey {
    data[at..at + 32].try_into().unwrap()
}

/// Settings fixed when the program is set up. Nothing can change them
/// afterwards: there is no instruction that writes the config again.
pub mod config {
    use super::*;

    pub const TAG: usize = 0;
    pub const BUMP: usize = 1;
    pub const N_INDEX: usize = 2;
    pub const N_BUFFER: usize = 3;
    pub const N_VENUES: usize = 4;
    pub const TOLERANCE_BPS: usize = 6;
    pub const BAND_BPS: usize = 8;
    pub const MIN_DEPOSIT: usize = 16;
    pub const TICK_SIZE: usize = 24;
    pub const LOTS_LAMPORTS: usize = 32;
    pub const DEPLOYER: usize = 40;
    pub const QUOTE_MINT: usize = 72;
    pub const PERP_ASSET_MAP: usize = 104;
    pub const ORDERBOOK: usize = 136;
    pub const SPLINE: usize = 168;
    pub const WITHDRAW_QUEUE: usize = 200;
    pub const GLOBAL_CONFIG: usize = 232;
    pub const LOG_AUTHORITY: usize = 264;
    pub const GLOBAL_VAULT: usize = 296;
    pub const NATIVE_SOL_AUTHORITY: usize = 328;
    pub const VENUES: usize = 360;
    pub const INDEX: usize = VENUES + 32 * MAX_VENUES;
    pub const BUFFER: usize = INDEX + 32 * MAX_INDEX_ACCOUNTS;
    pub const ASSET_ID: usize = BUFFER + 32 * MAX_INDEX_ACCOUNTS;
    /// Share of the observed funding rate the advance is priced on.
    pub const HAIRCUT_BPS: usize = ASSET_ID + 8;
    /// Most the outstanding advances may be, as a share of the deposit's value.
    pub const MAX_STAKE_BPS: usize = HAIRCUT_BPS + 2;
    pub const MIN_DAYS: usize = MAX_STAKE_BPS + 2;
    pub const MAX_DAYS: usize = MIN_DAYS + 2;
    /// Readings a vault needs before it can stake.
    pub const MIN_READINGS: usize = MAX_DAYS + 2;
    /// 1 while new stakes are paused.
    pub const PAUSED: usize = MIN_READINGS + 2;
    /// The key allowed to pause and resume new stakes. It can do nothing else.
    /// Minutes a market funding reading may lag before it is not trusted.
    pub const FUNDING_AGE_MINUTES: usize = PAUSED + 2;
    /// How far above the mark, in basis points, the stop on a short sits.
    pub const STOP_BPS: usize = PAUSED + 4;
    /// Effective collateral over maintenance margin, in basis points, below which a rebalance may run.
    pub const MIN_HEALTH_BPS: usize = PAUSED + 6;
    /// Share of the deposit's dollar value, in basis points, that the first
    /// funding a vault earns is held back as a cost reserve.
    pub const RESERVE_BPS: usize = PAUSED + 8;
    pub const PAUSE_KEY: usize = PAUSED + 10;
    pub const SIZE: usize = PAUSE_KEY + 32;
}

/// Read access to a config account's bytes.
pub struct Config<'a>(pub &'a [u8]);

impl<'a> Config<'a> {
    pub fn load(data: &'a [u8]) -> Result<Self, ProgramError> {
        if data.len() != config::SIZE || data[config::TAG] != CONFIG_TAG {
            return Err(TidemarkError::ConfigMismatch.into());
        }
        Ok(Self(data))
    }
    pub fn n_index(&self) -> usize {
        self.0[config::N_INDEX] as usize
    }
    pub fn n_buffer(&self) -> usize {
        self.0[config::N_BUFFER] as usize
    }
    pub fn n_venues(&self) -> usize {
        self.0[config::N_VENUES] as usize
    }
    pub fn tolerance_bps(&self) -> u64 {
        read_u16(self.0, config::TOLERANCE_BPS) as u64
    }
    pub fn band_bps(&self) -> u64 {
        read_u16(self.0, config::BAND_BPS) as u64
    }
    pub fn min_deposit(&self) -> u64 {
        read_u64(self.0, config::MIN_DEPOSIT)
    }
    pub fn tick_size(&self) -> u64 {
        read_u64(self.0, config::TICK_SIZE)
    }
    pub fn lots_lamports(&self) -> u64 {
        read_u64(self.0, config::LOTS_LAMPORTS)
    }
    pub fn haircut_bps(&self) -> u64 {
        read_u16(self.0, config::HAIRCUT_BPS) as u64
    }
    pub fn max_stake_bps(&self) -> u64 {
        read_u16(self.0, config::MAX_STAKE_BPS) as u64
    }
    pub fn min_days(&self) -> u64 {
        read_u16(self.0, config::MIN_DAYS) as u64
    }
    pub fn max_days(&self) -> u64 {
        read_u16(self.0, config::MAX_DAYS) as u64
    }
    pub fn min_readings(&self) -> usize {
        read_u16(self.0, config::MIN_READINGS) as usize
    }
    pub fn max_funding_age_secs(&self) -> u64 {
        read_u16(self.0, config::FUNDING_AGE_MINUTES) as u64 * 60
    }
    pub fn stop_bps(&self) -> u64 {
        read_u16(self.0, config::STOP_BPS) as u64
    }
    pub fn min_health_bps(&self) -> u64 {
        read_u16(self.0, config::MIN_HEALTH_BPS) as u64
    }
    pub fn reserve_bps(&self) -> u64 {
        read_u16(self.0, config::RESERVE_BPS) as u64
    }
    pub fn paused(&self) -> bool {
        self.0[config::PAUSED] != 0
    }
    pub fn asset_id(&self) -> u32 {
        read_u32(self.0, config::ASSET_ID)
    }
    pub fn key(&self, at: usize) -> Pubkey {
        read_key(self.0, at)
    }
    pub fn venue(&self, i: usize) -> Pubkey {
        read_key(self.0, config::VENUES + 32 * i)
    }
    pub fn index(&self, i: usize) -> Pubkey {
        read_key(self.0, config::INDEX + 32 * i)
    }
    pub fn buffer(&self, i: usize) -> Pubkey {
        read_key(self.0, config::BUFFER + 32 * i)
    }
    pub fn allows_venue(&self, program: &Pubkey) -> bool {
        (0..self.n_venues()).any(|i| &self.venue(i) == program)
    }
}

/// The recorded state of one owner's vault, at the PDA `["state", owner]`.
pub mod vault {
    pub const TAG: usize = 0;
    /// Bump of this state account's own address.
    pub const BUMP: usize = 1;
    pub const HEDGE_ON: usize = 2;
    /// Bump of the vault authority address `["vault", owner]`.
    pub const AUTHORITY_BUMP: usize = 3;
    pub const RING_LEN: usize = 4;
    pub const RING_HEAD: usize = 6;
    pub const OWNER: usize = 8;
    pub const TRADER: usize = 40;
    /// SOL collateral Phoenix is holding for this vault, in lamports.
    pub const SOL_LAMPORTS: usize = 72;
    /// Funding earned in quote lots, as of the last observation.
    pub const EARNED: usize = 80;
    /// Advances paid out and not yet refilled by funding, in quote lots.
    pub const ADVANCE_OUTSTANDING: usize = 88;
    pub const LAST_OBSERVED: usize = 96;
    /// Number of stakes made so far; the next stake's index.
    pub const STAKE_COUNT: usize = 104;
    /// Highest funding total already counted toward refilling advances.
    pub const REFILL_MARK: usize = 112;
    /// CASH winnings credited to stakes and not yet paid out.
    pub const CASH_PENDING: usize = 120;
    /// Unix time of the last hedge switch; 0 until the first one.
    pub const LAST_SWITCH: usize = 128;
    /// Funding the vault must have earned before it can stake, in quote lots:
    /// the cost reserve. It only ever rises, and it stays in the vault.
    pub const RESERVE: usize = 136;
    pub const RING: usize = 144;
    /// Thirty-one daily records follow the ring (thirty days and the one in
    /// progress): `day u32`, flags, `earned i64`, `market i64`, at slot `day % 31`.
    pub const DAYS: usize = RING + super::RING_CAPACITY * super::READING_SIZE;
    pub const SIZE: usize = DAYS + super::DAY_SLOTS * super::DAY_SIZE;
}

/// One hourly observation.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct Reading {
    pub timestamp: u32,
    pub base_lots: i32,
    pub quote_lots: i64,
    pub funding_accumulated: i64,
    /// The market's cumulative funding index when the reading was taken: the
    /// rate every position pays or earns, whether or not this vault holds one.
    pub market_funding: i64,
    /// When Phoenix last updated that index (unix seconds).
    pub market_updated: u32,
}

impl Reading {
    pub fn is_fresh(&self, max_age: u64) -> bool {
        self.timestamp >= self.market_updated && (self.timestamp - self.market_updated) as u64 <= max_age
    }
}

pub struct Vault<'a>(pub &'a mut [u8]);

impl<'a> Vault<'a> {
    pub fn load(data: &'a mut [u8]) -> Result<Self, ProgramError> {
        if data.len() != vault::SIZE || data[vault::TAG] != VAULT_TAG {
            return Err(TidemarkError::VaultSeedMismatch.into());
        }
        Ok(Self(data))
    }
    pub fn init(data: &'a mut [u8], bump: u8, authority_bump: u8, owner: &Pubkey, trader: &Pubkey) -> Self {
        data[vault::TAG] = VAULT_TAG;
        data[vault::BUMP] = bump;
        data[vault::AUTHORITY_BUMP] = authority_bump;
        data[vault::OWNER..vault::OWNER + 32].copy_from_slice(owner);
        data[vault::TRADER..vault::TRADER + 32].copy_from_slice(trader);
        Self(data)
    }
    pub fn bump(&self) -> u8 {
        self.0[vault::BUMP]
    }
    pub fn hedge_on(&self) -> bool {
        self.0[vault::HEDGE_ON] == HEDGE_ON
    }
    /// True once the switch has turned the hedge off.
    pub fn hedge_off(&self) -> bool {
        self.0[vault::HEDGE_ON] == HEDGE_OFF
    }
    pub fn set_hedge_on(&mut self, on: bool) {
        self.0[vault::HEDGE_ON] = if on { HEDGE_ON } else { HEDGE_OFF };
    }
    pub fn stake_count(&self) -> u32 {
        read_u32(self.0, vault::STAKE_COUNT)
    }
    pub fn set_stake_count(&mut self, value: u32) {
        self.0[vault::STAKE_COUNT..vault::STAKE_COUNT + 4].copy_from_slice(&value.to_le_bytes());
    }
    pub fn set_advance_outstanding(&mut self, value: u64) {
        self.0[vault::ADVANCE_OUTSTANDING..vault::ADVANCE_OUTSTANDING + 8].copy_from_slice(&value.to_le_bytes());
    }
    pub fn refill_mark(&self) -> i64 {
        read_i64(self.0, vault::REFILL_MARK)
    }
    pub fn cash_pending(&self) -> u64 {
        read_u64(self.0, vault::CASH_PENDING)
    }
    pub fn set_cash_pending(&mut self, value: u64) {
        self.0[vault::CASH_PENDING..vault::CASH_PENDING + 8].copy_from_slice(&value.to_le_bytes());
    }
    pub fn reserve(&self) -> u64 {
        read_u64(self.0, vault::RESERVE)
    }
    pub fn set_reserve(&mut self, value: u64) {
        self.0[vault::RESERVE..vault::RESERVE + 8].copy_from_slice(&value.to_le_bytes());
    }
    pub fn last_switch(&self) -> i64 {
        read_i64(self.0, vault::LAST_SWITCH)
    }
    pub fn set_last_switch(&mut self, value: i64) {
        self.0[vault::LAST_SWITCH..vault::LAST_SWITCH + 8].copy_from_slice(&value.to_le_bytes());
    }
    pub fn set_refill_mark(&mut self, value: i64) {
        self.0[vault::REFILL_MARK..vault::REFILL_MARK + 8].copy_from_slice(&value.to_le_bytes());
    }
    /// Every reading, oldest first, as (timestamp, funding earned so far).
    pub fn funding_points(&self) -> alloc::vec::Vec<(u32, i64)> {
        (0..self.ring_len())
            .filter_map(|i| self.reading(i))
            .map(|r| (r.timestamp, r.funding_accumulated))
            .collect()
    }
    /// Every reading, oldest first, as (timestamp, market funding index).
    pub fn market_points(&self) -> alloc::vec::Vec<(u32, i64)> {
        (0..self.ring_len())
            .filter_map(|i| self.reading(i))
            .map(|r| (r.timestamp, r.market_funding))
            .collect()
    }
    /// Market funding points whose index had been updated within `max_age`
    /// seconds of the reading.
    pub fn fresh_market_points(&self, max_age: u64) -> alloc::vec::Vec<(u32, i64)> {
        (0..self.ring_len())
            .filter_map(|i| self.reading(i))
            .filter(|r| r.is_fresh(max_age))
            .map(|r| (r.timestamp, r.market_funding))
            .collect()
    }
    /// Whether the newest reading saw a market index updated within `max_age` seconds.
    pub fn latest_market_fresh(&self, max_age: u64) -> bool {
        self.ring_len() > 0 && self.reading(self.ring_len() - 1).is_some_and(|r| r.is_fresh(max_age))
    }
    pub fn owner(&self) -> Pubkey {
        read_key(self.0, vault::OWNER)
    }
    pub fn trader(&self) -> Pubkey {
        read_key(self.0, vault::TRADER)
    }
    pub fn sol_lamports(&self) -> u64 {
        read_u64(self.0, vault::SOL_LAMPORTS)
    }
    pub fn set_sol_lamports(&mut self, value: u64) {
        self.0[vault::SOL_LAMPORTS..vault::SOL_LAMPORTS + 8].copy_from_slice(&value.to_le_bytes());
    }
    pub fn earned(&self) -> i64 {
        read_i64(self.0, vault::EARNED)
    }
    pub fn set_earned(&mut self, value: i64) {
        self.0[vault::EARNED..vault::EARNED + 8].copy_from_slice(&value.to_le_bytes());
    }
    pub fn advance_outstanding(&self) -> u64 {
        read_u64(self.0, vault::ADVANCE_OUTSTANDING)
    }
    pub fn last_observed(&self) -> i64 {
        read_i64(self.0, vault::LAST_OBSERVED)
    }
    pub fn ring_len(&self) -> usize {
        read_u16(self.0, vault::RING_LEN) as usize
    }
    fn ring_head(&self) -> usize {
        read_u16(self.0, vault::RING_HEAD) as usize
    }
    /// Append a reading, overwriting the oldest once the ring is full.
    pub fn push_reading(&mut self, now: i64, reading: Reading) {
        let head = self.ring_head();
        let at = vault::RING + head * READING_SIZE;
        self.0[at..at + 4].copy_from_slice(&reading.timestamp.to_le_bytes());
        self.0[at + 4..at + 8].copy_from_slice(&reading.base_lots.to_le_bytes());
        self.0[at + 8..at + 16].copy_from_slice(&reading.quote_lots.to_le_bytes());
        self.0[at + 16..at + 24].copy_from_slice(&reading.funding_accumulated.to_le_bytes());
        self.0[at + 24..at + 32].copy_from_slice(&reading.market_funding.to_le_bytes());
        self.0[at + 32..at + 36].copy_from_slice(&reading.market_updated.to_le_bytes());
        let len = (self.ring_len() + 1).min(RING_CAPACITY);
        self.0[vault::RING_LEN..vault::RING_LEN + 2].copy_from_slice(&(len as u16).to_le_bytes());
        let next = (head + 1) % RING_CAPACITY;
        self.0[vault::RING_HEAD..vault::RING_HEAD + 2].copy_from_slice(&(next as u16).to_le_bytes());
        self.0[vault::LAST_OBSERVED..vault::LAST_OBSERVED + 8].copy_from_slice(&now.to_le_bytes());
    }
    /// A short was just opened where none was held, so Phoenix's running
    /// funding total started again. The newest reading is marked as taken with
    /// no position: the interval up to the next reading then counts as zero,
    /// rather than as the loss of everything the closed position had earned.
    pub fn position_reopened(&mut self) {
        if self.ring_len() == 0 {
            return;
        }
        let newest = (self.ring_head() + RING_CAPACITY - 1) % RING_CAPACITY;
        let at = vault::RING + newest * READING_SIZE;
        self.0[at + 4..at + 8].copy_from_slice(&0i32.to_le_bytes());
    }
    /// Every daily record that has been written.
    pub fn days(&self) -> alloc::vec::Vec<DayRecord> {
        (0..DAY_SLOTS).filter_map(|slot| self.day_at(slot)).filter(|d| d.flags & DAY_PRESENT != 0).collect()
    }
    fn day_at(&self, slot: usize) -> Option<DayRecord> {
        let at = vault::DAYS + slot * DAY_SIZE;
        Some(DayRecord {
            day: read_u32(self.0, at),
            flags: self.0[at + 4],
            earned: read_i64(self.0, at + 8),
            market: read_i64(self.0, at + 16),
        })
    }
    fn write_day(&mut self, slot: usize, d: &DayRecord) {
        let at = vault::DAYS + slot * DAY_SIZE;
        self.0[at..at + 4].copy_from_slice(&d.day.to_le_bytes());
        self.0[at + 4] = d.flags;
        self.0[at + 8..at + 16].copy_from_slice(&d.earned.to_le_bytes());
        self.0[at + 16..at + 24].copy_from_slice(&d.market.to_le_bytes());
    }
    fn flag_day(&mut self, day: u32, flag: u8) {
        let slot = day as usize % DAY_SLOTS;
        if let Some(mut d) = self.day_at(slot) {
            if d.flags & DAY_PRESENT != 0 && d.day == day {
                d.flags |= flag;
                self.write_day(slot, &d);
            }
        }
    }
    /// Add the interval from `prev` to `cur` to the day `cur` falls in. Call it
    /// before the reading is pushed. An interval longer than the allowed gap, or
    /// a first reading, marks the days it leaves uncovered as incomplete.
    pub fn record_day(&mut self, prev: Option<Reading>, cur: &Reading, market_fresh: bool) {
        let day = cur.timestamp / DAY_SECS;
        let slot = day as usize % DAY_SLOTS;
        let mut rec = match self.day_at(slot) {
            Some(d) if d.flags & DAY_PRESENT != 0 && d.day == day => d,
            _ => DayRecord { day, flags: DAY_PRESENT, earned: 0, market: 0 },
        };
        match prev {
            Some(p) if cur.timestamp > p.timestamp => {
                if cur.timestamp - p.timestamp > MAX_READING_GAP_SECS {
                    rec.flags |= DAY_INCOMPLETE;
                    self.flag_day(p.timestamp / DAY_SECS, DAY_INCOMPLETE);
                }
                // Phoenix's running funding total restarts when a position closes or opens,
                // so across such an interval the difference measures nothing; it counts as zero.
                if p.base_lots != 0 && cur.base_lots != 0 {
                    rec.earned = rec.earned.saturating_add(cur.funding_accumulated.saturating_sub(p.funding_accumulated));
                }
                rec.market = rec.market.saturating_add(cur.market_funding.saturating_sub(p.market_funding));
            }
            _ => rec.flags |= DAY_INCOMPLETE,
        }
        if !market_fresh {
            rec.flags |= DAY_MARKET_STALE;
        }
        // Writing the slot may have replaced an older day; flag_day above ran first on the old record.
        self.write_day(slot, &rec);
    }
    /// Reading `i` counted from the oldest kept one.
    pub fn reading(&self, i: usize) -> Option<Reading> {
        let len = self.ring_len();
        if i >= len {
            return None;
        }
        let start = (self.ring_head() + RING_CAPACITY - len) % RING_CAPACITY;
        let at = vault::RING + ((start + i) % RING_CAPACITY) * READING_SIZE;
        Some(Reading {
            timestamp: read_u32(self.0, at),
            base_lots: i32::from_le_bytes(self.0[at + 4..at + 8].try_into().unwrap()),
            quote_lots: read_i64(self.0, at + 8),
            funding_accumulated: read_i64(self.0, at + 16),
            market_funding: read_i64(self.0, at + 24),
            market_updated: read_u32(self.0, at + 32),
        })
    }
}

/// One stake: an advance paid in SOL against expected funding.
pub mod stake {
    pub const TAG: usize = 0;
    pub const BUMP: usize = 1;
    /// 0 open, 1 a World position is linked, 2 winnings credited.
    pub const STATUS: usize = 2;
    pub const OPEN: u8 = 0;
    pub const LINKED: u8 = 1;
    pub const CREDITED: u8 = 2;
    pub const DAYS: usize = 4;
    pub const N: usize = 8;
    pub const VAULT: usize = 16;
    pub const ADVANCE_LAMPORTS: usize = 48;
    /// The advance in quote lots (millionths of a dollar).
    pub const ADVANCE_QUOTE_LOTS: usize = 56;
    /// Phoenix index price, in ticks, the advance was converted at.
    pub const INDEX_PRICE_TICKS: usize = 64;
    pub const CREATED: usize = 72;
    /// Funding that has to be earned to refill the advance, in quote lots.
    pub const REFILL_TARGET: usize = 80;
    /// The World outcome mint linked to this stake.
    pub const MINT: usize = 88;
    /// The World market that mint belongs to.
    pub const MARKET: usize = 120;
    /// CASH credited to this stake once its market was determined and redeemed.
    pub const WINNINGS: usize = 152;
    /// Outcome tokens held when the position was linked.
    pub const AMOUNT: usize = 160;
    pub const SIZE: usize = 168;
}

pub const STAKE_SEED: &[u8] = b"stake";
/// Marks a mint as linked to one of a vault's stakes.
pub const LINK_SEED: &[u8] = b"link";
pub const STAKE_TAG: u8 = 3;

pub struct StakeRecord<'a>(pub &'a mut [u8]);

impl<'a> StakeRecord<'a> {
    #[allow(clippy::too_many_arguments)]
    pub fn init(
        data: &'a mut [u8],
        bump: u8,
        n: u32,
        vault_state: &Pubkey,
        days: u16,
        advance_lamports: u64,
        advance_quote_lots: u64,
        index_price_ticks: u64,
        created: i64,
    ) {
        data[stake::TAG] = STAKE_TAG;
        data[stake::BUMP] = bump;
        data[stake::DAYS..stake::DAYS + 2].copy_from_slice(&days.to_le_bytes());
        data[stake::N..stake::N + 4].copy_from_slice(&n.to_le_bytes());
        data[stake::VAULT..stake::VAULT + 32].copy_from_slice(vault_state);
        data[stake::ADVANCE_LAMPORTS..stake::ADVANCE_LAMPORTS + 8].copy_from_slice(&advance_lamports.to_le_bytes());
        data[stake::ADVANCE_QUOTE_LOTS..stake::ADVANCE_QUOTE_LOTS + 8].copy_from_slice(&advance_quote_lots.to_le_bytes());
        data[stake::INDEX_PRICE_TICKS..stake::INDEX_PRICE_TICKS + 8].copy_from_slice(&index_price_ticks.to_le_bytes());
        data[stake::CREATED..stake::CREATED + 8].copy_from_slice(&created.to_le_bytes());
        data[stake::REFILL_TARGET..stake::REFILL_TARGET + 8].copy_from_slice(&advance_quote_lots.to_le_bytes());
    }
}
