import { PublicKey } from '@solana/web3.js'
import { TOKEN_PROGRAM } from '../constants'
import { readU16, readU32, readU64 } from '../bytes'

export { CONFIG_AT, CONFIG_TAG } from './configLayout'
import { CONFIG_AT, CONFIG_TAG, MAX_INDEX, MAX_VENUES } from './configLayout'

export interface Config {
  /** The token program that owns the quote mint. Decoded as the classic program; the live data source replaces it with what the chain says. */
  quoteTokenProgram: PublicKey
  toleranceBps: number
  bandBps: number
  /** Smallest deposit, in lamports. */
  minDeposit: bigint
  /** Quote lots per tick per lot. */
  tickSize: bigint
  /** Lamports in one hedge lot. */
  lotsLamports: bigint
  quoteMint: PublicKey
  perpAssetMap: PublicKey
  orderbook: PublicKey
  spline: PublicKey
  withdrawQueue: PublicKey
  globalConfig: PublicKey
  logAuthority: PublicKey
  globalVault: PublicKey
  nativeSolAuthority: PublicKey
  venues: PublicKey[]
  index: PublicKey[]
  buffer: PublicKey[]
  assetId: number
  haircutBps: number
  maxStakeBps: number
  minDays: number
  maxDays: number
  minReadings: number
  paused: boolean
  fundingAgeMinutes: number
  stopBps: number
  minHealthBps: number
  /** Share of the deposit's value, in basis points, that the first funding fills as a cost reserve. */
  reserveBps: number
  pauseKey: PublicKey
}

export function decodeConfig(data: Uint8Array): Config {
  if (data.length !== CONFIG_AT.size || data[CONFIG_AT.tag] !== CONFIG_TAG) {
    throw new Error('Not a Tidemark settings account')
  }
  const key = (at: number) => new PublicKey(data.slice(at, at + 32))
  const keys = (at: number, n: number) => Array.from({ length: n }, (_, i) => key(at + 32 * i))
  return {
    toleranceBps: readU16(data, CONFIG_AT.toleranceBps),
    bandBps: readU16(data, CONFIG_AT.bandBps),
    minDeposit: readU64(data, CONFIG_AT.minDeposit),
    tickSize: readU64(data, CONFIG_AT.tickSize),
    lotsLamports: readU64(data, CONFIG_AT.lotsLamports),
    quoteMint: key(CONFIG_AT.quoteMint),
    perpAssetMap: key(CONFIG_AT.perpAssetMap),
    orderbook: key(CONFIG_AT.orderbook),
    spline: key(CONFIG_AT.spline),
    withdrawQueue: key(CONFIG_AT.withdrawQueue),
    globalConfig: key(CONFIG_AT.globalConfig),
    logAuthority: key(CONFIG_AT.logAuthority),
    globalVault: key(CONFIG_AT.globalVault),
    nativeSolAuthority: key(CONFIG_AT.nativeSolAuthority),
    quoteTokenProgram: TOKEN_PROGRAM,
    venues: keys(CONFIG_AT.venues, data[CONFIG_AT.nVenues]),
    index: keys(CONFIG_AT.index, data[CONFIG_AT.nIndex]),
    buffer: keys(CONFIG_AT.buffer, data[CONFIG_AT.nBuffer]),
    assetId: readU32(data, CONFIG_AT.assetId),
    haircutBps: readU16(data, CONFIG_AT.haircutBps),
    maxStakeBps: readU16(data, CONFIG_AT.maxStakeBps),
    minDays: readU16(data, CONFIG_AT.minDays),
    maxDays: readU16(data, CONFIG_AT.maxDays),
    minReadings: readU16(data, CONFIG_AT.minReadings),
    paused: data[CONFIG_AT.paused] !== 0,
    fundingAgeMinutes: readU16(data, CONFIG_AT.fundingAgeMinutes),
    stopBps: readU16(data, CONFIG_AT.stopBps),
    minHealthBps: readU16(data, CONFIG_AT.minHealthBps),
    reserveBps: readU16(data, CONFIG_AT.reserveBps),
    pauseKey: key(CONFIG_AT.pauseKey),
  }
}
