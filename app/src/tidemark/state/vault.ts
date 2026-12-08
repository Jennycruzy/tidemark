import { PublicKey } from '@solana/web3.js'
import { DAY_PRESENT, DAY_SIZE, DAY_SLOTS, RING_CAPACITY, READING_SIZE } from './vaultLayout'
import { readI32, readI64, readU16, readU32, readU64 } from '../bytes'

export { VAULT_TAG, HEDGE_NEVER, HEDGE_ON, HEDGE_OFF, VAULT_AT } from './vaultLayout'
import { VAULT_AT, VAULT_TAG, HEDGE_NEVER, HEDGE_ON, HEDGE_OFF } from './vaultLayout'

/** One day's totals as `observe` recorded them. Money is in quote lots. */
export interface DayRecord {
  /** Unix time divided by 86,400. */
  day: number
  flags: number
  /** Funding the vault earned during the day. */
  earned: bigint
  /** What the market's cumulative funding index moved during the day. */
  market: bigint
}

export function decodeDays(data: Uint8Array): DayRecord[] {
  const out: DayRecord[] = []
  for (let slot = 0; slot < DAY_SLOTS; slot++) {
    const at = VAULT_AT.days + slot * DAY_SIZE
    const flags = data[at + 4]
    if (flags & DAY_PRESENT) out.push({ day: readU32(data, at), flags, earned: readI64(data, at + 8), market: readI64(data, at + 16) })
  }
  return out.sort((a, b) => a.day - b.day)
}

/** One hourly reading the vault recorded. Money is in quote lots (millionths of a dollar). */
export interface Reading {
  timestamp: number
  baseLots: number
  quoteLots: bigint
  fundingAccumulated: bigint
  marketFunding: bigint
  marketUpdated: number
}

export type HedgeState = 'never' | 'on' | 'off'

export interface Vault {
  owner: PublicKey
  trader: PublicKey
  hedge: HedgeState
  /** SOL collateral Phoenix holds for the vault, in lamports. */
  solLamports: bigint
  /** Funding earned as of the last reading, quote lots. */
  earned: bigint
  /** Advances not yet refilled, quote lots. */
  advanceOutstanding: bigint
  lastObserved: number
  stakeCount: number
  refillMark: bigint
  /** CASH credited to stakes and not yet withdrawn, in CASH base units. */
  cashPending: bigint
  lastSwitch: number
  /** Funding the vault must earn before it can stake, in quote lots. */
  reserve: bigint
  /** Readings, oldest first. */
  readings: Reading[]
  /** Daily records, oldest first: the last 30 days and the day in progress. */
  days: DayRecord[]
}

export function decodeReading(data: Uint8Array, at: number): Reading {
  return {
    timestamp: readU32(data, at),
    baseLots: readI32(data, at + 4),
    quoteLots: readI64(data, at + 8),
    fundingAccumulated: readI64(data, at + 16),
    marketFunding: readI64(data, at + 24),
    marketUpdated: readU32(data, at + 32),
  }
}

export function decodeVault(data: Uint8Array): Vault {
  if (data.length !== VAULT_AT.size || data[VAULT_AT.tag] !== VAULT_TAG) {
    throw new Error('Not a Tidemark vault account')
  }
  const len = readU16(data, VAULT_AT.ringLen)
  const head = readU16(data, VAULT_AT.ringHead)
  const start = (head + RING_CAPACITY - len) % RING_CAPACITY
  const readings: Reading[] = []
  for (let i = 0; i < len; i++) {
    readings.push(decodeReading(data, VAULT_AT.ring + ((start + i) % RING_CAPACITY) * READING_SIZE))
  }
  const h = data[VAULT_AT.hedge]
  return {
    owner: new PublicKey(data.slice(VAULT_AT.owner, VAULT_AT.owner + 32)),
    trader: new PublicKey(data.slice(VAULT_AT.trader, VAULT_AT.trader + 32)),
    hedge: h === HEDGE_ON ? 'on' : h === HEDGE_OFF ? 'off' : 'never',
    solLamports: readU64(data, VAULT_AT.solLamports),
    earned: readI64(data, VAULT_AT.earned),
    advanceOutstanding: readU64(data, VAULT_AT.advanceOutstanding),
    lastObserved: Number(readI64(data, VAULT_AT.lastObserved)),
    stakeCount: readU32(data, VAULT_AT.stakeCount),
    refillMark: readI64(data, VAULT_AT.refillMark),
    cashPending: readU64(data, VAULT_AT.cashPending),
    lastSwitch: Number(readI64(data, VAULT_AT.lastSwitch)),
    reserve: readU64(data, VAULT_AT.reserve),
    readings,
    days: decodeDays(data),
  }
}
