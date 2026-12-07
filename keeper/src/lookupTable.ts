// An address lookup table holding the accounts every Tidemark transaction
// repeats (Phoenix's pinned accounts, the router and Ember programs, the
// token programs), so a switch fits within 1,232 bytes.

import { AddressLookupTableProgram, PublicKey, type TransactionInstruction } from "@solana/web3.js";
import type { Config } from "./layout.ts";
import { HAWKEYE_PROGRAM, CASH_MINT, TOKEN_2022 } from "./instructions.ts";
import {
  ATA_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM, EMBER_STATE, EMBER_VAULT, JUPITER_PROGRAM, PHOENIX_PROGRAM, PHOENIX_USD_MINT, SYSTEM_PROGRAM,
  TITAN_PROGRAM, TOKEN_PROGRAM, USDC_MINT, WSOL_MINT,
} from "./route.ts";

/** Most addresses one extend instruction carries and still fits a transaction. */
export const EXTEND_CHUNK = 20;

/** Every account shared by all vaults, from the config and the fixed programs. */
export function sharedAddresses(cfg: Config): PublicKey[] {
  const p = cfg.phoenix;
  const all = [
    PHOENIX_PROGRAM, p.logAuthority.toBase58(), p.globalConfig.toBase58(), p.perpAssetMap.toBase58(), p.orderbook.toBase58(), p.spline.toBase58(),
    p.withdrawQueue.toBase58(), p.globalVault.toBase58(), p.nativeSolAuthority.toBase58(), ...p.index.map((k) => k.toBase58()), ...p.buffer.map((k) => k.toBase58()),
    HAWKEYE_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, TOKEN_2022, ATA_PROGRAM, JUPITER_PROGRAM, TITAN_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM,
    EMBER_STATE, EMBER_VAULT, USDC_MINT, WSOL_MINT, PHOENIX_USD_MINT, CASH_MINT, ...cfg.venues.map((k) => k.toBase58()),
  ];
  return [...new Set(all)].map((k) => new PublicKey(k));
}

/**
 * Instructions that create a lookup table owned by `authority` and fill it:
 * the create, then the extends in chunks, each to go in its own transaction.
 * Returns the table's address too.
 */
export function lookupTableInstructions(
  authority: PublicKey,
  payer: PublicKey,
  recentSlot: number,
  addresses: PublicKey[],
): { table: PublicKey; instructions: TransactionInstruction[][] } {
  const [create, table] = AddressLookupTableProgram.createLookupTable({ authority, payer, recentSlot });
  const extends_: TransactionInstruction[][] = [];
  for (let i = 0; i < addresses.length; i += EXTEND_CHUNK) {
    extends_.push([AddressLookupTableProgram.extendLookupTable({ lookupTable: table, authority, payer, addresses: addresses.slice(i, i + EXTEND_CHUNK) })]);
  }
  return { table, instructions: [[create], ...extends_] };
}
