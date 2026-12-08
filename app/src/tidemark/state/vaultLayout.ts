// The vault account's layout. A change to the program's vault is a change to this file only.
/** Hourly readings the vault keeps, and the bytes one takes. */
export const RING_CAPACITY = 168
export const READING_SIZE = 40
/** Days of funding the switch looks back over; the vault keeps one record per day for these and the day in progress. */
export const LOOKBACK_DAYS = 30
export const DAY_SLOTS = LOOKBACK_DAYS + 1
/** Bytes of one daily record: day u32, flags u8, earned i64 at +8, market i64 at +16. */
export const DAY_SIZE = 24
export const DAY_PRESENT = 1
export const DAY_INCOMPLETE = 2
export const DAY_MARKET_STALE = 4

export const VAULT_TAG = 2
export const HEDGE_NEVER = 0
export const HEDGE_ON = 1
export const HEDGE_OFF = 2

export const VAULT_AT = {
  tag: 0,
  hedge: 2,
  ringLen: 4,
  ringHead: 6,
  owner: 8,
  trader: 40,
  solLamports: 72,
  earned: 80,
  advanceOutstanding: 88,
  lastObserved: 96,
  stakeCount: 104,
  refillMark: 112,
  cashPending: 120,
  lastSwitch: 128,
  reserve: 136,
  ring: 144,
  days: 144 + RING_CAPACITY * READING_SIZE,
  size: 144 + RING_CAPACITY * READING_SIZE + DAY_SLOTS * DAY_SIZE,
} as const

