// Reads Phoenix's pinned addresses from mainnet: its public API for the
// exchange keys and the SOL market, then a read-only RPC check that each
// account exists and belongs to Phoenix.

import { Connection, PublicKey } from "@solana/web3.js";
import { PHOENIX_PROGRAM, PHOENIX_USD_MINT } from "./route.ts";
import type { Pins } from "./initConfig.ts";

export const PHOENIX_API = "https://perp-api.phoenix.trade";
export const PHOENIX_LOG_AUTHORITY = "GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS";
const SOL_PER_LOT_DECIMALS = 9;

interface Exchange {
  keys: {
    globalConfig: string; canonicalMint: string; globalVault: string; perpAssetMap: string;
    globalTraderIndex: string[]; activeTraderBuffer: string[]; withdrawQueue: string;
  };
  markets: { symbol: string; assetId: number; marketPubkey: string; splinePubkey: string; tickSize: number; baseLotsDecimals: number }[];
}

export interface PinReport {
  pins: Pins;
  /** Each pinned account with its on-chain owner and size, read from mainnet. */
  checked: { name: string; address: string; owner: string | null; bytes: number | null }[];
}

export async function readPins(conn: Connection, fetchFn: typeof fetch = fetch, apiUrl = PHOENIX_API): Promise<PinReport> {
  const res = await fetchFn(`${apiUrl}/exchange`);
  if (!res.ok) throw new Error(`the Phoenix API answered ${res.status}`);
  const ex = (await res.json()) as Exchange;
  const sol = ex.markets.find((m) => m.symbol === "SOL");
  if (!sol) throw new Error("the Phoenix API lists no SOL market");
  if (ex.keys.canonicalMint !== PHOENIX_USD_MINT) throw new Error(`unexpected quote mint ${ex.keys.canonicalMint}`);
  const phoenix = new PublicKey(PHOENIX_PROGRAM);
  const k = (s: string) => new PublicKey(s);
  const pins: Pins = {
    quoteMint: k(ex.keys.canonicalMint),
    perpAssetMap: k(ex.keys.perpAssetMap),
    orderbook: k(sol.marketPubkey),
    spline: k(sol.splinePubkey),
    withdrawQueue: k(ex.keys.withdrawQueue),
    globalConfig: k(ex.keys.globalConfig),
    logAuthority: k(PHOENIX_LOG_AUTHORITY),
    globalVault: PublicKey.findProgramAddressSync([Buffer.from("vault"), k(ex.keys.canonicalMint).toBytes()], phoenix)[0],
    nativeSolAuthority: PublicKey.findProgramAddressSync([Buffer.from("native_sol")], phoenix)[0],
    index: ex.keys.globalTraderIndex.map(k),
    buffer: ex.keys.activeTraderBuffer.map(k),
    tickSize: BigInt(sol.tickSize),
    lotsLamports: 10n ** BigInt(SOL_PER_LOT_DECIMALS - sol.baseLotsDecimals),
    assetId: sol.assetId,
  };
  if (ex.keys.globalVault !== pins.globalVault.toBase58()) throw new Error("the API's global vault is not the derived one");
  const named: [string, PublicKey][] = [
    ["global config", pins.globalConfig], ["perp asset map", pins.perpAssetMap], ["SOL orderbook", pins.orderbook], ["SOL spline", pins.spline],
    ["withdraw queue", pins.withdrawQueue], ["global vault", pins.globalVault], ["native SOL authority", pins.nativeSolAuthority],
    ["log authority", pins.logAuthority], ...pins.index.map((a, i): [string, PublicKey] => [`trader index ${i}`, a]),
    ...pins.buffer.map((a, i): [string, PublicKey] => [`trader buffer ${i}`, a]), ["quote mint", pins.quoteMint],
  ];
  const infos = await conn.getMultipleAccountsInfo(named.map((n) => n[1]), "confirmed");
  const checked = named.map(([name, a], i) => ({ name, address: a.toBase58(), owner: infos[i]?.owner.toBase58() ?? null, bytes: infos[i]?.data.length ?? null }));
  return { pins, checked };
}
