// Byte layouts of Tidemark's accounts, read the way programs/tidemark/src/state.rs
// writes them. Browser-safe: DataView and Uint8Array only.

import { PublicKey } from "@solana/web3.js";

export const CONFIG_TAG = 1;
export const VAULT_TAG = 2;
export const HEDGE_ON = 1;
export const HEDGE_OFF = 2;

export const RING_CAPACITY = 168;
export const READING_SIZE = 40;
export const LOOKBACK_DAYS = 30;
export const MIN_OFF_DAYS = 7;
export const DAY_SLOTS = LOOKBACK_DAYS + 1;
export const DAY_SIZE = 24;
export const DAY_SECS = 86_400;
export const DAY_PRESENT = 1;
export const DAY_INCOMPLETE = 2;
export const DAY_MARKET_STALE = 4;
export const DWELL_SECS = 7 * 86_400;
export const OBSERVE_INTERVAL = 3_600;
export const MAX_VENUES = 8;
export const MAX_INDEX_ACCOUNTS = 4;

export const vault = {
  TAG: 0, BUMP: 1, HEDGE: 2, AUTHORITY_BUMP: 3, RING_LEN: 4, RING_HEAD: 6, OWNER: 8, TRADER: 40,
  SOL_LAMPORTS: 72, EARNED: 80, ADVANCE_OUTSTANDING: 88, LAST_OBSERVED: 96, STAKE_COUNT: 104,
  REFILL_MARK: 112, CASH_PENDING: 120, LAST_SWITCH: 128, RESERVE: 136, RING: 144,
  DAYS: 144 + RING_CAPACITY * READING_SIZE,
  SIZE: 144 + RING_CAPACITY * READING_SIZE + DAY_SLOTS * DAY_SIZE,
} as const;

export const config = (() => {
  const VENUES = 360;
  const INDEX = VENUES + 32 * MAX_VENUES;
  const BUFFER = INDEX + 32 * MAX_INDEX_ACCOUNTS;
  const ASSET_ID = BUFFER + 32 * MAX_INDEX_ACCOUNTS;
  const PAUSED = ASSET_ID + 18;
  return {
    TAG: 0, N_INDEX: 2, N_BUFFER: 3, N_VENUES: 4, TOLERANCE_BPS: 6, BAND_BPS: 8, MIN_DEPOSIT: 16,
    TICK_SIZE: 24, LOTS_LAMPORTS: 32, DEPLOYER: 40, QUOTE_MINT: 72, PERP_ASSET_MAP: 104, ORDERBOOK: 136,
    SPLINE: 168, WITHDRAW_QUEUE: 200, GLOBAL_CONFIG: 232, LOG_AUTHORITY: 264, GLOBAL_VAULT: 296,
    NATIVE_SOL_AUTHORITY: 328, VENUES, INDEX, BUFFER, ASSET_ID,
    HAIRCUT_BPS: ASSET_ID + 8, MAX_STAKE_BPS: ASSET_ID + 10, MIN_DAYS: ASSET_ID + 12, MAX_DAYS: ASSET_ID + 14,
    MIN_READINGS: ASSET_ID + 16, PAUSED, FUNDING_AGE_MINUTES: PAUSED + 2, STOP_BPS: PAUSED + 4,
    MIN_HEALTH_BPS: PAUSED + 6, RESERVE_BPS: PAUSED + 8, PAUSE_KEY: PAUSED + 10, SIZE: PAUSED + 10 + 32,
  } as const;
})();

export const stake = { TAG: 0, STATUS: 2, N: 8, VAULT: 16, MINT: 88, MARKET: 120, WINNINGS: 152, AMOUNT: 160, SIZE: 168, LINKED: 1, CREDITED: 2 } as const;

const key = (b: Uint8Array, at: number) => new PublicKey(b.slice(at, at + 32));
const view = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);

export interface Reading {
  timestamp: number;
  baseLots: number;
  quoteLots: bigint;
  funding: bigint;
  marketFunding: bigint;
  marketUpdated: number;
}
export interface DayRecord {
  day: number;
  flags: number;
  earned: bigint;
  market: bigint;
}
export interface VaultState {
  hedge: number;
  owner: PublicKey;
  trader: PublicKey;
  solLamports: bigint;
  lastObserved: bigint;
  stakeCount: number;
  lastSwitch: bigint;
  readings: Reading[];
  days: DayRecord[];
}

export function decodeVault(b: Uint8Array): VaultState {
  if (b.length !== vault.SIZE || b[vault.TAG] !== VAULT_TAG) throw new Error("not a Tidemark vault state");
  const v = view(b);
  const len = v.getUint16(vault.RING_LEN, true);
  const head = v.getUint16(vault.RING_HEAD, true);
  const readings: Reading[] = [];
  const start = (head + RING_CAPACITY - len) % RING_CAPACITY;
  for (let i = 0; i < len; i++) {
    const at = vault.RING + ((start + i) % RING_CAPACITY) * READING_SIZE;
    readings.push({
      timestamp: v.getUint32(at, true),
      baseLots: v.getInt32(at + 4, true),
      quoteLots: v.getBigInt64(at + 8, true),
      funding: v.getBigInt64(at + 16, true),
      marketFunding: v.getBigInt64(at + 24, true),
      marketUpdated: v.getUint32(at + 32, true),
    });
  }
  const days: DayRecord[] = [];
  for (let s = 0; s < DAY_SLOTS; s++) {
    const at = vault.DAYS + s * DAY_SIZE;
    const flags = b[at + 4];
    if (flags & DAY_PRESENT) days.push({ day: v.getUint32(at, true), flags, earned: v.getBigInt64(at + 8, true), market: v.getBigInt64(at + 16, true) });
  }
  return {
    hedge: b[vault.HEDGE], owner: key(b, vault.OWNER), trader: key(b, vault.TRADER),
    solLamports: v.getBigUint64(vault.SOL_LAMPORTS, true), lastObserved: v.getBigInt64(vault.LAST_OBSERVED, true),
    stakeCount: v.getUint32(vault.STAKE_COUNT, true), lastSwitch: v.getBigInt64(vault.LAST_SWITCH, true), readings, days,
  };
}

export interface Config {
  tolerance: number;
  minReadings: number;
  /** Rebalance runs when effective collateral falls under this many basis points of maintenance margin. */
  minHealthBps: number;
  maxFundingAgeSecs: number;
  paused: boolean;
  venues: PublicKey[];
  quoteMint: PublicKey;
  /** Lamports in one hedge lot. */
  lotsLamports: bigint;
  /** Phoenix accounts in the order every Phoenix-facing instruction takes them after its own. */
  phoenix: { logAuthority: PublicKey; globalConfig: PublicKey; perpAssetMap: PublicKey; orderbook: PublicKey; spline: PublicKey; withdrawQueue: PublicKey; globalVault: PublicKey; nativeSolAuthority: PublicKey; index: PublicKey[]; buffer: PublicKey[] };
}

export function decodeConfig(b: Uint8Array): Config {
  if (b.length !== config.SIZE || b[config.TAG] !== CONFIG_TAG) throw new Error("not a Tidemark config");
  const v = view(b);
  const nVenues = b[config.N_VENUES];
  const nIndex = b[config.N_INDEX];
  const nBuffer = b[config.N_BUFFER];
  const list = (at: number, n: number) => Array.from({ length: n }, (_, i) => key(b, at + 32 * i));
  return {
    tolerance: v.getUint16(config.TOLERANCE_BPS, true),
    minReadings: v.getUint16(config.MIN_READINGS, true),
    minHealthBps: v.getUint16(config.MIN_HEALTH_BPS, true),
    maxFundingAgeSecs: v.getUint16(config.FUNDING_AGE_MINUTES, true) * 60,
    paused: b[config.PAUSED] !== 0,
    venues: list(config.VENUES, nVenues),
    quoteMint: key(b, config.QUOTE_MINT),
    lotsLamports: v.getBigUint64(config.LOTS_LAMPORTS, true),
    phoenix: {
      logAuthority: key(b, config.LOG_AUTHORITY), globalConfig: key(b, config.GLOBAL_CONFIG), perpAssetMap: key(b, config.PERP_ASSET_MAP),
      orderbook: key(b, config.ORDERBOOK), spline: key(b, config.SPLINE), withdrawQueue: key(b, config.WITHDRAW_QUEUE),
      globalVault: key(b, config.GLOBAL_VAULT), nativeSolAuthority: key(b, config.NATIVE_SOL_AUTHORITY),
      index: list(config.INDEX, nIndex), buffer: list(config.BUFFER, nBuffer),
    },
  };
}

export interface StakeState { status: number; market: PublicKey; mint: PublicKey; n: bigint }
export function decodeStake(b: Uint8Array): StakeState {
  if (b.length !== stake.SIZE) throw new Error("not a stake");
  return { status: b[stake.STATUS], market: key(b, stake.MARKET), mint: key(b, stake.MINT), n: view(b).getBigUint64(stake.N, true) };
}

/** A World market's decision slot: zero while the market is open. */
export function marketDeterminedAt(b: Uint8Array): bigint {
  if (b.length < 320) throw new Error("not a World market");
  return view(b).getBigUint64(176, true);
}
