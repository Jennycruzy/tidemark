// Builds the swap route that `switch` hands to Phoenix's SwapNative.
//
// Two halves:
//  - packRoute: the exact byte format Phoenix and Tidemark's `venue::check_route`
//    read (u32 count, then per instruction: u8 program index, u32 data length,
//    data, u32 meta count, one byte per meta: index << 2 | signer << 1 | writable),
//    plus the deduplicated account list the indexes point into.
//  - buildRoute: asks an aggregator (Jupiter's swap API) for a quote and swap
//    instruction and wraps it in the helper instructions Phoenix's own mainnet
//    swaps use (see docs/findings.md).
//
// No Node-only imports: the browser app can reuse this file.

import { PublicKey } from "@solana/web3.js";

export const SYSTEM_PROGRAM = "11111111111111111111111111111111";
export const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
export const ATA_PROGRAM = "ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL";
export const WSOL_MINT = "So11111111111111111111111111111111111111112";
export const USDC_MINT = "EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v";
/** Phoenix's quote token, issued 1:1 against USDC by Ember. */
export const PHOENIX_USD_MINT = "PhUsd11YkbjSaWjFncfAAmatntsjx3MgDR9B6g1ks3A";
export const PHOENIX_PROGRAM = "EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih";
export const EMBER_PROGRAM = "EMBERpYNE6ehWmXymZZS2skiFmCa9V5dp14e1iduM5qy";
/** Phoenix's helper that deposits a token account's whole USDC balance through Ember. */
export const DEPOSIT_ALL_PROGRAM = "PrtuqNtGg3ssmMP3mwj4cqzCm1yM69qdjexfgUQTqkL";
export const JUPITER_PROGRAM = "JUP6LkbZbjS1jKKwapdHNy74zcZ3tLUZoi5QNyVTaV4";
export const TITAN_PROGRAM = "T1TANpTeScyeqVzzgNViGDNrkQ6qHz9KrSBS4aNXvGT";
export const EMBER_STATE = "6ur7v6AXNpnHeEb6xuk7PyezvZ1i5GrgYyWZkNCpzbRz";
export const EMBER_VAULT = "FKcEb4TdPDTRuMnQDpSEPQBcrm15S73xiUD6Qf8ZLUkq";

/** Most distinct accounts Phoenix lets a route reference (6-bit index). */
export const MAX_ROUTE_ACCOUNTS = 64;

const EMBER_WITHDRAW = Uint8Array.from([0xb7, 0x12, 0x46, 0x9c, 0x94, 0x6d, 0xa1, 0x22]);
const DEPOSIT_ALL = Uint8Array.from([0xd6, 0x87, 0xfa, 0x49, 0x13, 0x9c, 0xa7, 0x01, 0x01]);

export type Direction = "sell" | "buy";

export interface Meta {
  pubkey: string;
  isSigner: boolean;
  isWritable: boolean;
}

export interface RouteIx {
  programId: string;
  accounts: Meta[];
  data: Uint8Array;
}

export interface PackedRoute {
  /** The data that follows the instruction's own fields. */
  bytes: Uint8Array;
  /** The accounts that follow the Phoenix block, in order. Never signers: the vault signs inside Phoenix. */
  accounts: Meta[];
}

/**
 * Pack venue instructions the way Phoenix's SDK does: accounts are deduplicated
 * by address with their flags unioned, and only `signer` may be a signer.
 */
export function packRoute(signer: string, ixs: RouteIx[]): PackedRoute {
  const accounts: Meta[] = [];
  const indexOf = (pubkey: string, isSigner: boolean, isWritable: boolean): number => {
    const at = accounts.findIndex((a) => a.pubkey === pubkey);
    if (at >= 0) {
      accounts[at].isSigner ||= isSigner;
      accounts[at].isWritable ||= isWritable;
      return at;
    }
    if (accounts.length >= MAX_ROUTE_ACCOUNTS) throw new Error("route references too many accounts");
    accounts.push({ pubkey, isSigner, isWritable });
    return accounts.length - 1;
  };
  const parts: Uint8Array[] = [u32(ixs.length)];
  for (const ix of ixs) {
    const program = indexOf(ix.programId, false, false);
    const metas: number[] = [];
    for (const m of ix.accounts) {
      if (m.isSigner && m.pubkey !== signer) throw new Error(`only ${signer} may sign inside a route`);
      const index = indexOf(m.pubkey, m.isSigner, m.isWritable);
      metas.push((index << 2) | (m.isSigner ? 0b10 : 0) | (m.isWritable ? 0b01 : 0));
    }
    parts.push(Uint8Array.of(program), u32(ix.data.length), ix.data, u32(metas.length), Uint8Array.from(metas));
  }
  return {
    bytes: concat(parts),
    accounts: accounts.map((a) => ({ pubkey: a.pubkey, isSigner: false, isWritable: a.isWritable })),
  };
}

function u32(n: number): Uint8Array {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, true);
  return b;
}
function u64(n: bigint): Uint8Array {
  const b = new Uint8Array(8);
  new DataView(b.buffer).setBigUint64(0, n, true);
  return b;
}
function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}
function fromBase64(s: string): Uint8Array {
  const bin = atob(s);
  return Uint8Array.from(bin, (c) => c.charCodeAt(0));
}

/** The associated token account of `owner` for `mint` (classic token program). */
export function ata(owner: string, mint: string): string {
  return PublicKey.findProgramAddressSync(
    [new PublicKey(owner).toBytes(), new PublicKey(TOKEN_PROGRAM).toBytes(), new PublicKey(mint).toBytes()],
    new PublicKey(ATA_PROGRAM),
  )[0].toBase58();
}

/** Create-if-missing instruction for an associated token account; `payer` signs and pays. */
export function createAtaIdempotent(payer: string, owner: string, mint: string): RouteIx {
  return {
    programId: ATA_PROGRAM,
    accounts: [
      { pubkey: payer, isSigner: true, isWritable: true },
      { pubkey: ata(owner, mint), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: false, isWritable: false },
      { pubkey: mint, isSigner: false, isWritable: false },
      { pubkey: SYSTEM_PROGRAM, isSigner: false, isWritable: false },
      { pubkey: TOKEN_PROGRAM, isSigner: false, isWritable: false },
    ],
    data: Uint8Array.of(1),
  };
}

const meta = (pubkey: string, isWritable: boolean, isSigner = false): Meta => ({ pubkey, isSigner, isWritable });

/** The vault's token accounts a route moves value through. */
export function vaultAccounts(vault: string) {
  return {
    wsol: ata(vault, WSOL_MINT),
    usdc: ata(vault, USDC_MINT),
    quote: ata(vault, PHOENIX_USD_MINT),
  };
}

interface JupiterIx {
  programId: string;
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[];
  data: string;
}
export interface JupiterQuote {
  inAmount: string;
  outAmount: string;
  otherAmountThreshold: string;
  [k: string]: unknown;
}
export interface JupiterSwap {
  swapInstruction: JupiterIx;
  addressLookupTableAddresses?: string[];
}

function jupiterIx(ix: JupiterIx): RouteIx {
  return {
    programId: ix.programId,
    accounts: ix.accounts.map((a) => ({ pubkey: a.pubkey, isSigner: a.isSigner, isWritable: a.isWritable })),
    data: fromBase64(ix.data),
  };
}

/**
 * The venue instructions of a sale of `lamports` of SOL: wrap the SOL Phoenix
 * hands the vault, swap it for USDC, deposit all the USDC through Ember so it
 * lands in the vault's quote token account.
 */
export function sellInstructions(vault: string, lamports: bigint, swap: JupiterSwap): RouteIx[] {
  const a = vaultAccounts(vault);
  return [
    {
      programId: SYSTEM_PROGRAM,
      accounts: [meta(vault, true, true), meta(a.wsol, true)],
      data: concat([u32(2), u64(lamports)]),
    },
    { programId: TOKEN_PROGRAM, accounts: [meta(a.wsol, true)], data: Uint8Array.of(17) },
    jupiterIx(swap.swapInstruction),
    {
      programId: DEPOSIT_ALL_PROGRAM,
      accounts: [
        meta(vault, true, true),
        meta(EMBER_STATE, false),
        meta(USDC_MINT, false),
        meta(PHOENIX_USD_MINT, true),
        meta(a.usdc, true),
        meta(a.quote, true),
        meta(EMBER_VAULT, true),
        meta(TOKEN_PROGRAM, false),
        meta(EMBER_PROGRAM, false),
      ],
      data: DEPOSIT_ALL,
    },
  ];
}

/**
 * Ember's withdraw: burns `amount` of the holder's PhUsd and pays the same
 * number of USDC base units from Ember's vault into the holder's USDC account.
 * With no amount it redeems the holder's whole PhUsd balance.
 */
export function emberWithdraw(holder: string, amount?: bigint): RouteIx {
  const a = vaultAccounts(holder);
  return {
    programId: EMBER_PROGRAM,
    accounts: [
      meta(holder, false, true),
      meta(EMBER_STATE, false),
      meta(USDC_MINT, false),
      meta(PHOENIX_USD_MINT, true),
      meta(a.usdc, true),
      meta(a.quote, true),
      meta(EMBER_VAULT, true),
      meta(TOKEN_PROGRAM, false),
    ],
    data: concat(amount === undefined ? [EMBER_WITHDRAW, Uint8Array.of(0)] : [EMBER_WITHDRAW, Uint8Array.of(1), u64(amount)]),
  };
}

/**
 * What the owner appends to a `withdraw` that paid PhUsd (a vault whose hedge
 * is off): create the owner's USDC account if missing (the owner pays), then
 * redeem PhUsd for USDC through Ember, one for one. The owner signs the whole
 * transaction, so this is ordinary instructions, not a route.
 */
export function redeemToUsdc(owner: string, amount?: bigint): RouteIx[] {
  return [createAtaIdempotent(owner, owner, USDC_MINT), createAtaIdempotent(owner, owner, PHOENIX_USD_MINT), emberWithdraw(owner, amount)];
}

/**
 * The venue instructions of a purchase with `quoteLots` of quote collateral:
 * turn the quote tokens Phoenix hands the vault into USDC through Ember, swap
 * them for wrapped SOL, and close the wrapped account so the lamports land in
 * the vault, where Phoenix counts them.
 */
export function buyInstructions(vault: string, quoteLots: bigint, swap: JupiterSwap): RouteIx[] {
  const a = vaultAccounts(vault);
  return [
    emberWithdraw(vault, quoteLots),
    jupiterIx(swap.swapInstruction),
    {
      programId: TOKEN_PROGRAM,
      accounts: [meta(a.wsol, true), meta(vault, true), meta(vault, false, true)],
      data: Uint8Array.of(9),
    },
  ];
}

export interface BuildRouteInput {
  direction: Direction;
  /** Lamports of SOL to sell, or quote lots (USDC base units) to spend. */
  amount: bigint;
  /** The vault authority PDA: the swap's signer. */
  vault: string;
  /** Pays for the token accounts the route needs (the keeper's fee payer). */
  payer: string;
  /** Router programs the config pins. Every program the route calls must be one of them. */
  pinned: string[];
  /** Slippage the aggregator is asked to protect, in basis points. */
  slippageBps?: number;
  /** Venue names the aggregator may use, comma separated; unset lets it choose any. */
  dexes?: string;
  apiUrl?: string;
  fetchFn?: typeof fetch;
}

export interface BuiltRoute extends PackedRoute {
  /** Accounts to create (idempotently) in the same transaction before `switch`. */
  setup: RouteIx[];
  /** Distinct programs the route calls. */
  programs: string[];
  quote: JupiterQuote;
  lookupTables: string[];
}

export const DEFAULT_SWAP_API = "https://lite-api.jup.ag/swap/v1";

export async function buildRoute(input: BuildRouteInput): Promise<BuiltRoute> {
  const f = input.fetchFn ?? fetch;
  const base = input.apiUrl ?? DEFAULT_SWAP_API;
  const [inMint, outMint] = input.direction === "sell" ? [WSOL_MINT, USDC_MINT] : [USDC_MINT, WSOL_MINT];
  const slippage = input.slippageBps ?? 25;
  // One hop keeps the call depth within Solana's limit of five behind Tidemark and Phoenix.
  const q = new URLSearchParams({
    inputMint: inMint,
    outputMint: outMint,
    amount: input.amount.toString(),
    slippageBps: String(slippage),
    onlyDirectRoutes: "true",
    maxAccounts: "30",
    swapMode: "ExactIn",
    ...(input.dexes ? { dexes: input.dexes } : {}),
  });
  const quoteRes = await f(`${base}/quote?${q}`);
  if (!quoteRes.ok) throw new Error(`quote failed: ${quoteRes.status}`);
  const quote = (await quoteRes.json()) as JupiterQuote;
  if (BigInt(quote.inAmount) !== input.amount) throw new Error("the quote is not for the amount asked");
  const swapRes = await f(`${base}/swap-instructions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      quoteResponse: quote,
      userPublicKey: input.vault,
      wrapAndUnwrapSol: false,
      useSharedAccounts: true,
      skipUserAccountsRpcCalls: true,
    }),
  });
  if (!swapRes.ok) throw new Error(`swap-instructions failed: ${swapRes.status}`);
  const swap = (await swapRes.json()) as JupiterSwap;
  return assembleRoute(input, swap, quote);
}

/** The pure half of buildRoute: wrap a swap instruction and pack it. */
export function assembleRoute(
  input: Pick<BuildRouteInput, "direction" | "amount" | "vault" | "pinned" | "payer">,
  swap: JupiterSwap,
  quote: JupiterQuote,
): BuiltRoute {
  const ixs =
    input.direction === "sell"
      ? sellInstructions(input.vault, input.amount, swap)
      : buyInstructions(input.vault, input.amount, swap);
  const programs = [...new Set(ixs.map((i) => i.programId))];
  const refused = programs.filter((p) => !input.pinned.includes(p));
  if (refused.length) throw new Error(`the route calls programs the config does not pin: ${refused.join(", ")}`);
  const setup = [
    createAtaIdempotent(input.payer, input.vault, WSOL_MINT),
    createAtaIdempotent(input.payer, input.vault, USDC_MINT),
  ];
  return {
    ...packRoute(input.vault, ixs),
    setup,
    programs,
    quote,
    lookupTables: swap.addressLookupTableAddresses ?? [],
  };
}

/** Read packed route bytes back against the account list they index into. */
export function decodeRoute(bytes: Uint8Array, accounts: { pubkey: string }[]): { programId: string; data: Uint8Array; metas: { pubkey: string; isSigner: boolean; isWritable: boolean }[] }[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let at = 0;
  const count = view.getUint32(at, true);
  at += 4;
  const out = [];
  for (let i = 0; i < count; i++) {
    const program = bytes[at++];
    const len = view.getUint32(at, true);
    at += 4;
    const data = bytes.slice(at, at + len);
    at += len;
    const n = view.getUint32(at, true);
    at += 4;
    const metas = [];
    for (let k = 0; k < n; k++) {
      const b = bytes[at++];
      metas.push({ pubkey: accounts[b >> 2].pubkey, isSigner: (b & 2) !== 0, isWritable: (b & 1) !== 0 });
    }
    out.push({ programId: accounts[program].pubkey, data, metas });
  }
  if (at !== bytes.length) throw new Error("bytes left over after the last instruction");
  return out;
}
