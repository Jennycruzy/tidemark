// Helpers for the mainnet-fork rehearsal: a guarded RPC client, the Surfpool
// cheat calls it uses, a transaction sender that records every transaction,
// and the Phoenix oracle update that moves the market's funding forward.

import { createHash } from "node:crypto";
import {
  AddressLookupTableAccount, ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from "@solana/web3.js";
import { readFileSync } from "node:fs";

export const PHOENIX = new PublicKey("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
export const MARKET_AUTHORITY = new PublicKey("8wTcJdg4Xw3wnvmBu7Sokn3c2UnnHUhuB5g9sfeCMidR");
export const SYSTEM = "11111111111111111111111111111111";

export interface Row {
  step: string;
  what: string;
  signature: string;
  computeUnits: number | null;
  bytes: number | null;
  tables: number;
  outcome: string;
}
export interface Cheat {
  step: string;
  method: string;
  target: string;
  what: string;
}
export const rows: Row[] = [];
export const cheats: Cheat[] = [];
export const notes: { step: string; text: string }[] = [];
export const note = (step: string, text: string) => {
  notes.push({ step, text });
  console.log(`  note: ${text}`);
};

export class Fork {
  readonly conn: Connection;
  private counter = 0;
  constructor(readonly url: string) {
    this.conn = new Connection(url, "confirmed");
  }

  async rpc<T = any>(method: string, params: unknown[] = []): Promise<T> {
    const r = await fetch(this.url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
    const j: any = await r.json();
    if (j.error) throw new Error(`${method}: ${JSON.stringify(j.error).slice(0, 600)}`);
    return j.result;
  }

  /** Refuses to run unless the RPC is a Surfpool fork on this machine. */
  async assertFork(): Promise<{ version: string; genesis: string }> {
    const host = new URL(this.url).hostname;
    if (!["127.0.0.1", "localhost", "::1", "[::1]"].includes(host)) throw new Error(`${this.url} is not a local address; this script only talks to a local fork`);
    const v = await this.rpc("getVersion");
    if (!v["surfnet-version"]) throw new Error("getVersion has no surfnet-version: this is not a Surfpool fork");
    const info = await this.rpc("surfnet_getSurfnetInfo").catch(() => null);
    if (!info) throw new Error("surfnet_getSurfnetInfo failed: this is not a Surfpool fork");
    return { version: v["surfnet-version"], genesis: await this.rpc("getGenesisHash") };
  }

  async setAccount(step: string, target: PublicKey, what: string, a: { lamports?: number; data?: Uint8Array | Buffer; owner?: string }) {
    cheats.push({ step, method: "surfnet_setAccount", target: target.toBase58(), what });
    await this.rpc("surfnet_setAccount", [target.toBase58(), {
      ...(a.lamports !== undefined ? { lamports: a.lamports } : {}),
      ...(a.data !== undefined ? { data: Buffer.from(a.data).toString("hex") } : {}),
      ...(a.owner !== undefined ? { owner: a.owner } : {}),
      executable: false, rent_epoch: 0,
    }]);
  }

  async fundWallet(step: string, k: PublicKey, sol: number, what: string) {
    await this.setAccount(step, k, what, { lamports: Math.round(sol * 1e9), data: new Uint8Array(), owner: SYSTEM });
  }

  async setToken(step: string, owner: PublicKey, mint: string, amount: bigint, what: string, program?: string) {
    cheats.push({ step, method: "surfnet_setTokenAccount", target: `${owner.toBase58()} / ${mint}`, what });
    await this.rpc("surfnet_setTokenAccount", [owner.toBase58(), mint, { amount: Number(amount), state: "initialized" }, ...(program ? [program] : [])]);
  }

  async account(k: PublicKey): Promise<Buffer | null> {
    const i = await this.conn.getAccountInfo(k, "confirmed");
    return i ? Buffer.from(i.data) : null;
  }

  /** What programs see: the Clock sysvar. */
  async clock(): Promise<{ unix: number; slot: number }> {
    const info = await this.conn.getAccountInfo(new PublicKey("SysvarC1ock11111111111111111111111111111111"), "confirmed");
    if (!info) throw new Error("no Clock sysvar");
    const d = Buffer.from(info.data);
    return { slot: Number(d.readBigUInt64LE(0)), unix: Number(d.readBigInt64LE(32)) };
  }

  /**
   * Moves the fork's unix time forward by whole seconds and leaves the slot where it is. A fork copies
   * Phoenix's order book and spline from mainnet as they are now, and Phoenix refuses prices whose slot
   * is old; jumping the slot as well would make every copied account look hours stale.
   */
  async advance(seconds: number) {
    const before = await this.clock();
    for (const extra of [1, 5, 50]) {
      const slot = before.slot + extra;
      try {
        await this.rpc("surfnet_timeTravel", [{ absoluteSlotAt: { slot, timestamp: (before.unix + seconds) * 1000 } }]);
      } catch (e) {
        if (!String(e).includes("past slot")) throw e;
        continue;
      }
      for (let i = 0; i < 80; i++) {
        const c = await this.clock();
        if (c.unix >= before.unix + seconds) return c;
        await new Promise((r) => setTimeout(r, 250));
      }
      break;
    }
    throw new Error(`the fork's clock did not move forward ${seconds} seconds from ${before.unix} (slot ${before.slot})`);
  }

  /** Sends one transaction, waits for it, and records it. Never throws on a program error. */
  /** Adds a row for a transaction somebody else sent (the keeper service). */
  async record(step: string, what: string, signature: string) {
    let tx: any = null;
    for (let i = 0; i < 60 && !tx; i++) {
      tx = await this.conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (!tx) await new Promise((r) => setTimeout(r, 250));
    }
    const meta = tx?.meta;
    const logs: string[] = meta?.logMessages ?? [];
    const bytes = tx ? Buffer.from(tx.transaction.message.serialize()).length + 1 + 64 * tx.transaction.message.header.numRequiredSignatures : null;
    const tables = tx?.transaction.message.addressTableLookups?.length ?? 0;
    const row: Row = { step, what, signature, computeUnits: meta?.computeUnitsConsumed ?? null, bytes, tables, outcome: !meta ? "no result" : meta.err ? describe(meta.err, logs) : "success" };
    rows.push(row);
    return row;
  }

  async send(step: string, what: string, ixs: TransactionInstruction[], signers: Keypair[], opts: { tables?: AddressLookupTableAccount[]; units?: number; payer?: Keypair } = {}) {
    const payer = opts.payer ?? signers[0];
    // with the clock paused two identical transactions would share a blockhash; the limit differs by one unit each time
    const all = [ComputeBudgetProgram.setComputeUnitLimit({ units: (opts.units ?? 1_400_000) - (this.counter++ % 5000) }), ...ixs];
    const bh = await this.conn.getLatestBlockhash("confirmed");
    const msg = new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: bh.blockhash, instructions: all }).compileToV0Message(opts.tables ?? []);
    const tx = new VersionedTransaction(msg);
    const required = new Set(msg.staticAccountKeys.slice(0, msg.header.numRequiredSignatures).map((k) => k.toBase58()));
    tx.sign([...new Set([payer, ...signers])].filter((k) => required.has(k.publicKey.toBase58())));
    let bytes: number | null = null;
    const used = (opts.tables ?? []).filter((t) => msg.addressTableLookups.some((l) => l.accountKey.equals(t.key))).length;
    try {
      bytes = tx.serialize().length;
    } catch (e) {
      const row: Row = { step, what, signature: "(not sent)", computeUnits: null, bytes: null, tables: used, outcome: `transaction too large to serialise: ${String(e).slice(0, 80)}` };
      rows.push(row);
      return { ok: false as const, row, logs: [] as string[], err: "too large" as unknown, signature: "" };
    }
    let signature = "";
    try {
      signature = await this.conn.sendRawTransaction(tx.serialize(), { skipPreflight: true, maxRetries: 0 });
    } catch (e) {
      const row: Row = { step, what, signature: "(rejected)", computeUnits: null, bytes, tables: used, outcome: `rejected: ${String(e).slice(0, 160)}` };
      rows.push(row);
      return { ok: false as const, row, logs: [] as string[], err: String(e), signature: "" };
    }
    let meta: any = null;
    for (let i = 0; i < 60 && !meta; i++) {
      const t = await this.conn.getTransaction(signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 });
      if (t) meta = t.meta;
      else await new Promise((r) => setTimeout(r, 250));
    }
    const logs: string[] = meta?.logMessages ?? [];
    const err = meta?.err ?? (meta ? null : "no result");
    const row: Row = { step, what, signature, computeUnits: meta?.computeUnitsConsumed ?? null, bytes, tables: used, outcome: err ? describe(err, logs) : "success" };
    rows.push(row);
    return { ok: !err, row, logs, err, signature };
  }
}

const NAMES = new Map<number, string>(
  [...readFileSync(new URL("../../../programs/tidemark/src/error.rs", import.meta.url), "utf8").matchAll(/^\s+(\w+) = (\d+),/gm)].map((m) => [Number(m[2]), m[1]]),
);
export function describe(err: any, logs: string[]): string {
  const ie = err?.InstructionError;
  if (ie && typeof ie[1] === "object" && "Custom" in ie[1]) {
    const code = ie[1].Custom as number;
    const failed = [...logs].reverse().find((l) => l.includes("failed:"))?.replace(/^Program \S+ /, "") ?? "";
    return `error ${code}${NAMES.get(code) ? ` (${NAMES.get(code)})` : ""} in instruction ${ie[0]}${failed ? `, ${failed}` : ""}`;
  }
  return `error ${JSON.stringify(err).slice(0, 120)}${logs.length ? `; last log: ${logs[logs.length - 1].slice(0, 100)}` : ""}`;
}

// ---- Phoenix oracle update -------------------------------------------------

const disc = (name: string) => createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);

export interface OraclePrice {
  symbol: string;
  perpUsd: number | null;
  spotUsd: number;
}

/** The data of Phoenix's update_oracle_prices_with_ordering for one or more prices (three decimals). */
export function oracleUpdateData(timestamp: number, updates: OraclePrice[]): Buffer {
  const parts: Buffer[] = [disc("update_oracle_prices_with_ordering")];
  const u64 = (n: bigint | number) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
  const price = (usd: number) => Buffer.concat([u64(Math.round(usd * 1000)), Buffer.from([3])]);
  parts.push(u64(timestamp));
  const n = Buffer.alloc(4); n.writeUInt32LE(updates.length); parts.push(n);
  for (const u of updates) {
    const sym = Buffer.alloc(16); sym.write(u.symbol);
    parts.push(sym, u.perpUsd === null ? Buffer.from([0]) : Buffer.concat([Buffer.from([1]), price(u.perpUsd)]), price(u.spotUsd));
  }
  parts.push(Buffer.from([0])); // flags
  return Buffer.concat(parts);
}

export function oracleUpdateIx(signer: PublicKey, globalConfig: PublicKey, logAuthority: PublicKey, perpAssetMap: PublicKey, timestamp: number, updates: OraclePrice[]) {
  const permission = PublicKey.findProgramAddressSync([Buffer.from("permission"), MARKET_AUTHORITY.toBytes(), signer.toBytes()], PHOENIX)[0];
  return new TransactionInstruction({
    programId: PHOENIX,
    keys: [
      { pubkey: PHOENIX, isSigner: false, isWritable: false },
      { pubkey: logAuthority, isSigner: false, isWritable: false },
      { pubkey: globalConfig, isSigner: false, isWritable: false },
      { pubkey: signer, isSigner: true, isWritable: false },
      { pubkey: permission, isSigner: false, isWritable: true },
      { pubkey: perpAssetMap, isSigner: false, isWritable: true },
    ],
    data: oracleUpdateData(timestamp, updates),
  });
}

/** Writes a Phoenix permission account for `user`, copied from a real one and giving the bits given. */
export async function grantPermission(fork: Fork, step: string, user: PublicKey, copyFrom: PublicKey, bits: bigint, what: string) {
  const [pda, bump] = PublicKey.findProgramAddressSync([Buffer.from("permission"), MARKET_AUTHORITY.toBytes(), user.toBytes()], PHOENIX);
  const src = await fork.conn.getAccountInfo(copyFrom, "confirmed");
  if (!src) throw new Error(`permission account ${copyFrom.toBase58()} not found`);
  const d = Buffer.from(src.data);
  user.toBuffer().copy(d, 40);
  d[72] = bump;
  d.writeBigUInt64LE(bits, 80);
  d.writeBigInt64LE(-1n, 96); // unlimited actions
  await fork.setAccount(step, pda, what, { lamports: src.lamports, data: d, owner: PHOENIX.toBase58() });
  return pda;
}

const sv = (n: number) => (n < 0x80 ? 1 : n < 0x4000 ? 2 : 3);
/** The serialised size of a version 0 transaction with these instructions, counted from the compiled message (web3.js refuses to serialise past 1,232). */
export function txBytes(payer: PublicKey, ixs: TransactionInstruction[], tables: AddressLookupTableAccount[]): number {
  const m = new TransactionMessage({ payerKey: payer, recentBlockhash: "11111111111111111111111111111111", instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs] }).compileToV0Message(tables);
  const keys = m.staticAccountKeys.length;
  let bytes = 1 + 3 + sv(keys) + 32 * keys + 32 + sv(m.compiledInstructions.length);
  for (const ix of m.compiledInstructions) bytes += 1 + sv(ix.accountKeyIndexes.length) + ix.accountKeyIndexes.length + sv(ix.data.length) + ix.data.length;
  bytes += sv(m.addressTableLookups.length);
  for (const l of m.addressTableLookups) bytes += 32 + sv(l.writableIndexes.length) + l.writableIndexes.length + sv(l.readonlyIndexes.length) + l.readonlyIndexes.length;
  return 1 + 64 * m.header.numRequiredSignatures + bytes;
}
