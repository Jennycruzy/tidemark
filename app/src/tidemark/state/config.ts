import { PublicKey } from '@solana/web3.js'
import { readU16, readU32, readU64 } from '../bytes'

export const CONFIG_TAG = 1
const MAX_VENUES = 4
const MAX_INDEX = 4

/** Byte offsets inside the config account. */
export const CONFIG_AT = {
  tag: 0,
  nIndex: 2,
  nBuffer: 3,
  nVenues: 4,
  toleranceBps: 6,
  bandBps: 8,
  minDeposit: 16,
  tickSize: 24,
  lotsLamports: 32,
  deployer: 40,
  quoteMint: 72,
  perpAssetMap: 104,
  orderbook: 136,
  spline: 168,
  withdrawQueue: 200,
  globalConfig: 232,
  logAuthority: 264,
  globalVault: 296,
  nativeSolAuthority: 328,
  venues: 360,
  index: 360 + 32 * MAX_VENUES,
  buffer: 360 + 32 * MAX_VENUES + 32 * MAX_INDEX,
  assetId: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX,
  haircutBps: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 8,
  maxStakeBps: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 10,
  minDays: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 12,
  maxDays: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 14,
  minReadings: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 16,
  paused: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 18,
  fundingAgeMinutes: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 20,
  stopBps: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 22,
  minHealthBps: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 24,
  reserveBps: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 26,
  pauseKey: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 28,
  size: 360 + 32 * MAX_VENUES + 64 * MAX_INDEX + 28 + 32,
} as const

export interface Config {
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
