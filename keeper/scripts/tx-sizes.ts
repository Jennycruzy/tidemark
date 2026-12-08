// Serialises each instruction the keeper sends, in a transaction with real
// mainnet addresses (Phoenix's pinned accounts read from mainnet, the real
// Jupiter route in test/fixtures), and prints its size against 1,232 bytes,
// with and without an address lookup table. Nothing is sent.
//
//   node --experimental-strip-types keeper/scripts/tx-sizes.ts

import { readFileSync } from "node:fs";
import { AddressLookupTableAccount, ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { creditIx, observeIx, rebalanceIx, stakeAddress, switchIx, addresses, conditionalOrders } from "../src/instructions.ts";
import { MAINNET_VENUES } from "../src/initConfig.ts";
import { readPins } from "../src/pins.ts";
import { lookupTableInstructions, sharedAddresses } from "../src/lookupTable.ts";
import { assembleRoute, PHOENIX_PROGRAM, type RouteIx } from "../src/route.ts";
import type { Config } from "../src/layout.ts";

const LIMIT = 1232;
const fixture = (n: string) => JSON.parse(readFileSync(new URL(`../test/fixtures/${n}`, import.meta.url), "utf8"));
const conn = new Connection(process.env.TIDEMARK_RPC_URL ?? "https://api.mainnet-beta.solana.com", "confirmed");
const { pins } = await readPins(conn);
const programId = new PublicKey("xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57");
const owner = Keypair.generate().publicKey;
const payer = Keypair.generate().publicKey;
const a = addresses(programId, owner);
const trader = PublicKey.findProgramAddressSync([Buffer.from("trader"), a.authority.toBytes(), Buffer.from([0, 0])], new PublicKey(PHOENIX_PROGRAM))[0];
const cfg: Config = {
  tolerance: 50, minReadings: 24, minHealthBps: 15_000, maxFundingAgeSecs: 7200, paused: false, venues: MAINNET_VENUES, quoteMint: pins.quoteMint, lotsLamports: 10_000_000n,
  phoenix: { logAuthority: pins.logAuthority, globalConfig: pins.globalConfig, perpAssetMap: pins.perpAssetMap, orderbook: pins.orderbook, spline: pins.spline, withdrawQueue: pins.withdrawQueue, globalVault: pins.globalVault, nativeSolAuthority: pins.nativeSolAuthority, index: pins.index, buffer: pins.buffer },
};
const ctx = { programId, owner, cfg, trader };
const pinned = MAINNET_VENUES.map((k) => k.toBase58());
const sell = fixture("jupiter-sell.json");
const buy = fixture("jupiter-buy.json");
// The captured Jupiter responses were built for this user; the sizes do not depend on which address it is.
const vault: string = sell.user;
const sellRoute = assembleRoute({ direction: "sell", amount: 2_000_000_000n, vault, pinned, payer: payer.toBase58() }, sell.instructions, sell.quote);
const buyRoute = assembleRoute({ direction: "buy", amount: 100_000_000n, vault, pinned, payer: payer.toBase58() }, buy.instructions, buy.quote);
const setup = (r: { setup: RouteIx[] }) => r.setup.map((s) => new TransactionInstruction({ programId: new PublicKey(s.programId), keys: s.accounts.map((m) => ({ pubkey: new PublicKey(m.pubkey), isSigner: m.isSigner, isWritable: m.isWritable })), data: Buffer.from(s.data) }));

// A real World market and the outcome mint it settles, read from mainnet.
const world = new PublicKey("prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM");
const markets = await conn.getProgramAccounts(world, { filters: [{ dataSize: 320 }], dataSlice: { offset: 72, length: 32 } });
const market = markets[0];
const yes = new PublicKey(market.account.data);
const stake = stakeAddress(programId, a.state, 0);

// Jupiter's own lookup table for the route, read from mainnet.
const jupTables: AddressLookupTableAccount[] = [];
for (const t of sell.instructions.addressLookupTableAddresses ?? []) {
  const r = await conn.getAddressLookupTable(new PublicKey(t));
  if (r.value) jupTables.push(r.value);
}
const ours = new AddressLookupTableAccount({ key: Keypair.generate().publicKey, state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: sharedAddresses(cfg) } });

const cases: [string, TransactionInstruction[], AddressLookupTableAccount[]][] = [
  ["observe", [observeIx(ctx)], []],
  ["switch off (sale), token accounts created in the same transaction", [...setup(sellRoute), switchIx(ctx, sellRoute.bytes, sellRoute.accounts)], jupTables],
  ["switch on (purchase), token accounts exist", [switchIx(ctx, buyRoute.bytes, buyRoute.accounts)], jupTables],
  ["credit", [creditIx(ctx, stake, market.pubkey, yes)], []],
  ["rebalance, no debt (no route)", [rebalanceIx(ctx)], []],
  ["rebalance, with a sale route", [rebalanceIx(ctx, sellRoute.bytes, sellRoute.accounts)], jupTables],
];

const sv = (n: number) => (n < 0x80 ? 1 : n < 0x4000 ? 2 : 3);

// web3.js refuses to serialise past 1,232 bytes, so the size is counted from the compiled message.
function size(ixs: TransactionInstruction[], tables: AddressLookupTableAccount[], legacy: boolean): number {
  const msgIxs = [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs];
  const m = new TransactionMessage({ payerKey: payer, recentBlockhash: "11111111111111111111111111111111", instructions: msgIxs });
  const message = legacy ? m.compileToLegacyMessage() : m.compileToV0Message(tables);
  const keys = message.staticAccountKeys.length;
  let bytes = (legacy ? 0 : 1) + 3 + sv(keys) + 32 * keys + 32 + sv(message.compiledInstructions.length);
  for (const ix of message.compiledInstructions) bytes += 1 + sv(ix.accountKeyIndexes.length) + ix.accountKeyIndexes.length + sv(ix.data.length) + ix.data.length;
  if (!legacy) {
    const lookups = (message as { addressTableLookups: { writableIndexes: number[]; readonlyIndexes: number[] }[] }).addressTableLookups;
    bytes += sv(lookups.length);
    for (const l of lookups) bytes += 32 + sv(l.writableIndexes.length) + l.writableIndexes.length + sv(l.readonlyIndexes.length) + l.readonlyIndexes.length;
  }
  return 1 + 64 * message.header.numRequiredSignatures + bytes;
}

console.log(`| Instruction | Legacy | v0 with the router's table | v0 with the router's table and ours | Needs a table |`);
console.log(`| --- | --- | --- | --- | --- |`);
for (const [name, ixs, jup] of cases) {
  const legacy = size(ixs, [], true);
  const withJup = size(ixs, jup, false);
  const withBoth = size(ixs, [...jup, ours], false);
  const need = legacy <= LIMIT ? "no" : withJup <= LIMIT ? "the router's" : withBoth <= LIMIT ? "ours too" : "no size fits";
  console.log(`| ${name} | ${legacy} | ${withJup} | ${withBoth} | ${need} |`);
}
console.log(`\nLimit ${LIMIT} bytes. Our table holds ${sharedAddresses(cfg).length} addresses; creating it takes ${lookupTableInstructions(payer, payer, 1, sharedAddresses(cfg)).instructions.length} transactions (one create, then extends of 20).`);
void conditionalOrders;
