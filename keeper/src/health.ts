// Reads a vault's margin from Phoenix through the Hawkeye view, the same call the program makes, so the keeper can tell
// whether a vault is weak or only owes a little. Nothing here is sent: it is simulated.

import { PublicKey, TransactionInstruction } from "@solana/web3.js";
import type { Config } from "./layout.ts";
import { PHOENIX_PROGRAM } from "./route.ts";
import { HAWKEYE_PROGRAM } from "./instructions.ts";

const MARGIN_DISCRIMINATOR = Buffer.from([178, 10, 124, 173, 236, 210, 117, 6]);
export const MARGIN_MAGIC = 10_763_422_365_346_899_263n;

export interface Margin {
  /** Dollar balance in quote lots (millionths of a dollar); negative when the vault owes. */
  collateral: bigint;
  effective: bigint;
  maintenance: bigint;
  liquidatable: boolean;
}

export function marginViewIx(cfg: Config, trader: PublicKey): TransactionInstruction {
  const p = cfg.phoenix;
  const keys = [new PublicKey(PHOENIX_PROGRAM), p.globalConfig, ...p.index, ...p.buffer, p.perpAssetMap, trader];
  return new TransactionInstruction({
    programId: new PublicKey(HAWKEYE_PROGRAM),
    keys: keys.map((pubkey) => ({ pubkey, isSigner: false, isWritable: false })),
    data: MARGIN_DISCRIMINATOR,
  });
}

export function decodeMargin(data: Uint8Array): Margin {
  const b = Buffer.from(data);
  if (b.length < 112 || b.readBigUInt64LE(0) !== MARGIN_MAGIC) throw new Error("not a Hawkeye margin answer");
  return { collateral: b.readBigInt64LE(16), effective: b.readBigInt64LE(24), maintenance: b.readBigUInt64LE(56), liquidatable: b[14] !== 0 };
}

/** Effective collateral over maintenance margin in basis points, as the program computes it. */
export function healthBps(m: Margin): bigint {
  if (m.maintenance === 0n) return BigInt(Number.MAX_SAFE_INTEGER);
  if (m.effective <= 0n) return 0n;
  return (m.effective * 10_000n) / m.maintenance;
}

export const isWeak = (m: Margin, minHealthBps: number): boolean => m.liquidatable || healthBps(m) < BigInt(minHealthBps);
