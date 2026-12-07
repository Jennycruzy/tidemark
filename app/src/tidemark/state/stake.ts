import { PublicKey } from '@solana/web3.js'
import { readI64, readU16, readU32, readU64 } from '../bytes'

export const STAKE_TAG = 3
export const STAKE_OPEN = 0
export const STAKE_LINKED = 1
export const STAKE_CREDITED = 2

export const STAKE_AT = {
  tag: 0,
  status: 2,
  days: 4,
  n: 8,
  vault: 16,
  advanceLamports: 48,
  advanceQuoteLots: 56,
  indexPriceTicks: 64,
  created: 72,
  refillTarget: 80,
  mint: 88,
  market: 120,
  winnings: 152,
  amount: 160,
  size: 168,
} as const

export type StakeStatus = 'open' | 'linked' | 'credited'

export interface Stake {
  status: StakeStatus
  days: number
  n: number
  vault: PublicKey
  /** Advance paid to the owner, in lamports. */
  advanceLamports: bigint
  /** The same advance, in quote lots (millionths of a dollar). */
  advanceQuoteLots: bigint
  indexPriceTicks: bigint
  created: number
  /** Funding that has to be earned to refill the advance, quote lots. */
  refillTarget: bigint
  /** Empty (all zero) until a World position is attached. */
  mint: PublicKey
  market: PublicKey
  /** CASH credited when the market was decided, in CASH base units. */
  winnings: bigint
  /** Outcome tokens held when the position was attached. */
  amount: bigint
}

export function decodeStake(data: Uint8Array): Stake {
  if (data.length !== STAKE_AT.size || data[STAKE_AT.tag] !== STAKE_TAG) throw new Error('Not a Tidemark stake account')
  const s = data[STAKE_AT.status]
  return {
    status: s === STAKE_CREDITED ? 'credited' : s === STAKE_LINKED ? 'linked' : 'open',
    days: readU16(data, STAKE_AT.days),
    n: readU32(data, STAKE_AT.n),
    vault: new PublicKey(data.slice(STAKE_AT.vault, STAKE_AT.vault + 32)),
    advanceLamports: readU64(data, STAKE_AT.advanceLamports),
    advanceQuoteLots: readU64(data, STAKE_AT.advanceQuoteLots),
    indexPriceTicks: readU64(data, STAKE_AT.indexPriceTicks),
    created: Number(readI64(data, STAKE_AT.created)),
    refillTarget: readU64(data, STAKE_AT.refillTarget),
    mint: new PublicKey(data.slice(STAKE_AT.mint, STAKE_AT.mint + 32)),
    market: new PublicKey(data.slice(STAKE_AT.market, STAKE_AT.market + 32)),
    winnings: readU64(data, STAKE_AT.winnings),
    amount: readU64(data, STAKE_AT.amount),
  }
}
