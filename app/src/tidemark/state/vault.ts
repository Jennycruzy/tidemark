import { PublicKey } from '@solana/web3.js'
import { RING_CAPACITY, READING_SIZE } from '../constants'
import { readI32, readI64, readU16, readU32, readU64 } from '../bytes'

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
  }
}
