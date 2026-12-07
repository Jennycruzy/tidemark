import { PublicKey } from '@solana/web3.js'
import { readU16, readU64 } from '../bytes'
import { CASH_MINT, WORLD_AUTHORITY } from '../constants'

/** First eight bytes of a World market account. */
export const MARKET_DISCRIMINATOR = Uint8Array.from([219, 190, 213, 55, 0, 227, 198, 154])
export const MARKET_AT = {
  authority: 8,
  settlementMint: 40,
  yesMint: 72,
  noMint: 104,
  determinedAtSlot: 176,
  yesRedemptionBps: 184,
  len: 320,
} as const

export interface WorldMarketAccount {
  yesMint: PublicKey
  noMint: PublicKey
  /** Zero until World decides the market. */
  determinedAtSlot: bigint
  yesRedemptionBps: number
}

export function decodeMarketAccount(data: Uint8Array): WorldMarketAccount {
  if (data.length < MARKET_AT.len || MARKET_DISCRIMINATOR.some((b, i) => data[i] !== b)) {
    throw new Error('Not a World market account')
  }
  const same = (at: number, key: PublicKey) => new PublicKey(data.slice(at, at + 32)).equals(key)
  if (!same(MARKET_AT.authority, WORLD_AUTHORITY)) throw new Error('Market is not from World')
  if (!same(MARKET_AT.settlementMint, CASH_MINT)) throw new Error('Market does not settle in CASH')
  return {
    yesMint: new PublicKey(data.slice(MARKET_AT.yesMint, MARKET_AT.yesMint + 32)),
    noMint: new PublicKey(data.slice(MARKET_AT.noMint, MARKET_AT.noMint + 32)),
    determinedAtSlot: readU64(data, MARKET_AT.determinedAtSlot),
    yesRedemptionBps: readU16(data, MARKET_AT.yesRedemptionBps),
  }
}

export const isDetermined = (m: WorldMarketAccount, currentSlot: bigint) =>
  m.determinedAtSlot > 0n && m.determinedAtSlot <= currentSlot

/** What one outcome token of `mint` redeems for, in basis points of one CASH. */
export function redemptionBps(m: WorldMarketAccount, mint: PublicKey): number | null {
  const yes = Math.min(m.yesRedemptionBps, 10_000)
  if (mint.equals(m.yesMint)) return yes
  if (mint.equals(m.noMint)) return 10_000 - yes
  return null
}
