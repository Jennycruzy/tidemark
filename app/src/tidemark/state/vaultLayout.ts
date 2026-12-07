// The vault account's layout. A change to the program's vault is a change to this file only.
/** Hourly readings the vault keeps, and the bytes one takes. */
export const RING_CAPACITY = 168
export const READING_SIZE = 40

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
  size: 144 + RING_CAPACITY * READING_SIZE,
} as const

