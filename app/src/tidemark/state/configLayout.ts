// The config account's layout. A change to the program's config is a change to this file only.
export const CONFIG_TAG = 1
export const MAX_VENUES = 4
export const MAX_INDEX = 4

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

