// The `init_config` instruction and the settings proposed for mainnet.
// Building it sends nothing: scripts/init-config.ts prints it.

import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import { MAX_INDEX_ACCOUNTS, MAX_VENUES } from "./layout.ts";
import { DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM, JUPITER_PROGRAM, SYSTEM_PROGRAM, TITAN_PROGRAM, TOKEN_PROGRAM } from "./route.ts";

export const UPGRADEABLE_LOADER = "BPFLoaderUpgradeab1e11111111111111111111111";
export const MAX_RESERVE_BPS = 200;

export interface Settings {
  toleranceBps: number;
  bandBps: number;
  minDeposit: bigint;
  haircutBps: number;
  maxStakeBps: number;
  minDays: number;
  maxDays: number;
  minReadings: number;
  fundingAgeMinutes: number;
  stopBps: number;
  minHealthBps: number;
  reserveBps: number;
}

/** The value, and one line of why, for each setting proposed for mainnet. */
export const MAINNET: { [K in keyof Settings]: { value: Settings[K]; why: string } } = {
  toleranceBps: { value: 50, why: "Caps what a hostile swap route can cost at 0.5% of the amount swapped, while a one-hop SOL/USDC route fills within a few basis points." },
  bandBps: { value: 200, why: "The widest gap from the oracle at which the close order may fill; SOL-PERP trades within a few tenths of a percent of it, so a 2% band only refuses a broken market." },
  minDeposit: { value: 500_000_000n, why: "0.5 SOL: the vault and stop accounts cost about 0.05 SOL of rent (the trader account adds to it), which must stay a small share of what is deposited." },
  haircutBps: { value: 5_000, why: "An advance is priced on half the funding rate the vault recorded, so funding can halve and still repay it." },
  maxStakeBps: { value: 500, why: "Advances outstanding never exceed 5% of the deposit's value, small beside the 25% stop distance and the SOL held." },
  minDays: { value: 1, why: "A one-day stake is the shortest the funding history can price." },
  maxDays: { value: 30, why: "No longer than the thirty days of funding the switch itself looks back over." },
  minReadings: { value: 6, why: "Six hourly readings, so the first stake comes about six hours after the deposit. Each vault belongs to one owner and an advance is paid only to that owner, out of that vault's own future earnings, so an overpriced advance puts nobody else's money at risk; the 5% cap on advances bounds it." },
  fundingAgeMinutes: { value: 120, why: "Phoenix updates its funding index hourly; a reading two intervals old is the oldest still believed." },
  stopBps: { value: 2_500, why: "The stop sits 25% above the mark: far enough to survive a violent wick, near enough to bind well before liquidation at 1x." },
  minHealthBps: { value: 15_000, why: "Rebalance runs when effective collateral falls under 1.5 times maintenance margin, long before Phoenix would liquidate." },
  reserveBps: { value: 0, why: "No cost reserve is held back from funding, so a stake does not wait for one to fill and the first stake is possible about six hours after the deposit. The exit fees (about 7 basis points of the deposit) are then paid from the deposit itself; the vault is the owner's own and the 5% cap on advances still applies." },
};

export interface Pins {
  quoteMint: PublicKey;
  perpAssetMap: PublicKey;
  orderbook: PublicKey;
  spline: PublicKey;
  withdrawQueue: PublicKey;
  globalConfig: PublicKey;
  logAuthority: PublicKey;
  globalVault: PublicKey;
  nativeSolAuthority: PublicKey;
  index: PublicKey[];
  buffer: PublicKey[];
  tickSize: bigint;
  lotsLamports: bigint;
  assetId: number;
}

/** Programs a swap route may call: every one pinned by address. */
export const MAINNET_VENUES = [SYSTEM_PROGRAM, TOKEN_PROGRAM, JUPITER_PROGRAM, TITAN_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM].map((k) => new PublicKey(k));

export interface InitConfigInput {
  programId: PublicKey;
  /** Must be the program's upgrade authority. */
  deployer: PublicKey;
  pauseKey: PublicKey;
  pins: Pins;
  venues: PublicKey[];
  settings: Settings;
}

const le = (n: number | bigint, bytes: number) => {
  const b = Buffer.alloc(bytes);
  if (bytes === 8) b.writeBigUInt64LE(BigInt(n));
  else if (bytes === 4) b.writeUInt32LE(Number(n));
  else b.writeUInt16LE(Number(n));
  return b;
};

export function initConfigIx(i: InitConfigInput): TransactionInstruction {
  const { pins: p, settings: s } = i;
  if (i.venues.length < 1 || i.venues.length > MAX_VENUES) throw new Error(`between 1 and ${MAX_VENUES} route programs`);
  if (p.index.length < 1 || p.index.length > MAX_INDEX_ACCOUNTS || p.buffer.length < 1 || p.buffer.length > MAX_INDEX_ACCOUNTS) throw new Error("trader index and buffer accounts out of range");
  if (s.reserveBps > MAX_RESERVE_BPS) throw new Error("reserve_bps is at most 200");
  const data = Buffer.concat([
    Buffer.from([0, p.index.length, p.buffer.length, i.venues.length, 0]),
    le(s.toleranceBps, 2), le(s.bandBps, 2), le(s.minDeposit, 8), le(p.tickSize, 8), le(p.lotsLamports, 8), le(p.assetId, 4),
    ...[s.haircutBps, s.maxStakeBps, s.minDays, s.maxDays, s.minReadings, s.fundingAgeMinutes, s.stopBps, s.minHealthBps, s.reserveBps].map((v) => le(v, 2)),
    ...[i.pauseKey, p.quoteMint, p.perpAssetMap, p.orderbook, p.spline, p.withdrawQueue, p.globalConfig, p.logAuthority, p.globalVault, p.nativeSolAuthority, ...i.venues, ...p.index, ...p.buffer].map((k) => k.toBuffer()),
  ]);
  const loader = new PublicKey(UPGRADEABLE_LOADER);
  const [config] = PublicKey.findProgramAddressSync([Buffer.from("config")], i.programId);
  const [programData] = PublicKey.findProgramAddressSync([i.programId.toBytes()], loader);
  return new TransactionInstruction({
    programId: i.programId,
    keys: [
      { pubkey: i.deployer, isSigner: true, isWritable: true },
      { pubkey: config, isSigner: false, isWritable: true },
      { pubkey: new PublicKey(SYSTEM_PROGRAM), isSigner: false, isWritable: false },
      { pubkey: programData, isSigner: false, isWritable: false },
    ],
    data,
  });
}

export const settingsFrom = (m: typeof MAINNET): Settings =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.value])) as unknown as Settings;
