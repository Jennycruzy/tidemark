// Builders for the instructions the keeper sends, in the account order the
// program expects (each file in programs/tidemark/src/instructions/ opens with it).

import { PublicKey, TransactionInstruction, type AccountMeta } from "@solana/web3.js";
import type { Config } from "./layout.ts";
import { ATA_PROGRAM, PHOENIX_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, type Meta } from "./route.ts";

export const HAWKEYE_PROGRAM = "RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj";
export const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
export const CASH_MINT = "CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH";

export const TAG = { hedge: 3, observe: 4, switch: 7, credit: 10, rebalance: 12 } as const;

const enc = new TextEncoder();
const pda = (seeds: (Uint8Array | PublicKey)[], program: PublicKey) =>
  PublicKey.findProgramAddressSync(seeds.map((s) => (s instanceof PublicKey ? s.toBytes() : s)), program)[0];

export function addresses(programId: PublicKey, owner: PublicKey) {
  return {
    config: pda([enc.encode("config")], programId),
    state: pda([enc.encode("state"), owner], programId),
    authority: pda([enc.encode("vault"), owner], programId),
  };
}

export function stakeAddress(programId: PublicKey, state: PublicKey, n: number): PublicKey {
  const le = new Uint8Array(4);
  new DataView(le.buffer).setUint32(0, n, true);
  return pda([enc.encode("stake"), state, le], programId);
}

export function conditionalOrders(trader: PublicKey): PublicKey {
  return pda([enc.encode("conditional_orders"), trader], new PublicKey(PHOENIX_PROGRAM));
}

export function associated(owner: PublicKey, mint: PublicKey, tokenProgram: string = TOKEN_PROGRAM): PublicKey {
  return pda([owner, new PublicKey(tokenProgram), mint], new PublicKey(ATA_PROGRAM));
}

const w = (k: PublicKey | string): AccountMeta => ({ pubkey: new PublicKey(k), isSigner: false, isWritable: true });
const r = (k: PublicKey | string): AccountMeta => ({ pubkey: new PublicKey(k), isSigner: false, isWritable: false });

/** The accounts every Phoenix-facing instruction takes after its own. */
export function phoenixBlock(cfg: Config, trader: PublicKey): AccountMeta[] {
  const p = cfg.phoenix;
  return [
    r(PHOENIX_PROGRAM), r(p.logAuthority), w(p.globalConfig), w(p.perpAssetMap), w(trader), w(p.orderbook), w(p.spline),
    w(p.withdrawQueue), w(p.globalVault), r(p.nativeSolAuthority), r(TOKEN_PROGRAM), r(SYSTEM_PROGRAM), r(HAWKEYE_PROGRAM),
    ...p.index.map(w), ...p.buffer.map(w),
  ];
}

interface Ctx {
  programId: PublicKey;
  owner: PublicKey;
  cfg: Config;
  trader: PublicKey;
}

function head(c: Ctx) {
  const a = addresses(c.programId, c.owner);
  return { a, base: [w(a.state), w(a.authority), r(a.config)] };
}

export function observeIx(c: Ctx): TransactionInstruction {
  const { base } = head(c);
  return new TransactionInstruction({ programId: c.programId, keys: [...base, ...phoenixBlock(c.cfg, c.trader)], data: Buffer.from([TAG.observe]) });
}

export function vaultQuoteAccount(c: Ctx): PublicKey {
  return associated(head(c).a.authority, c.cfg.quoteMint);
}

export function switchIx(c: Ctx, routeBytes: Uint8Array, routeAccounts: Meta[]): TransactionInstruction {
  const { base } = head(c);
  const keys = [
    ...base, w(vaultQuoteAccount(c)), ...phoenixBlock(c.cfg, c.trader), w(conditionalOrders(c.trader)),
    ...routeAccounts.map((m) => (m.isWritable ? w(m.pubkey) : r(m.pubkey))),
  ];
  return new TransactionInstruction({ programId: c.programId, keys, data: Buffer.concat([Buffer.from([TAG.switch]), routeBytes]) });
}

/** hedge: anyone may send it; it brings the short to the SOL the vault holds, in whole lots. */
export function hedgeIx(c: Ctx): TransactionInstruction {
  const { base } = head(c);
  return new TransactionInstruction({ programId: c.programId, keys: [...base, ...phoenixBlock(c.cfg, c.trader), w(conditionalOrders(c.trader))], data: Buffer.from([TAG.hedge]) });
}

export function rebalanceIx(c: Ctx, routeBytes?: Uint8Array, routeAccounts: Meta[] = []): TransactionInstruction {
  const { base } = head(c);
  const keys = [...base, w(vaultQuoteAccount(c)), ...phoenixBlock(c.cfg, c.trader), ...routeAccounts.map((m) => (m.isWritable ? w(m.pubkey) : r(m.pubkey)))];
  return new TransactionInstruction({ programId: c.programId, keys, data: Buffer.concat([Buffer.from([TAG.rebalance]), routeBytes ?? new Uint8Array()]) });
}

export function creditIx(c: Ctx, stake: PublicKey, market: PublicKey, mint: PublicKey): TransactionInstruction {
  const { a } = head(c);
  const keys = [
    w(a.state), r(a.authority), w(stake), r(market),
    r(associated(a.authority, mint, TOKEN_2022)), r(associated(a.authority, new PublicKey(CASH_MINT), TOKEN_2022)),
  ];
  return new TransactionInstruction({ programId: c.programId, keys, data: Buffer.from([TAG.credit]) });
}
