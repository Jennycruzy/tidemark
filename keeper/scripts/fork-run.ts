// Rehearses the whole product on a Surfpool fork of mainnet state, with the
// real Phoenix, Ember and Jupiter programs and a live Jupiter route. It sends
// nothing anywhere but the fork and refuses to run against anything else.
//
//   FORK_URL=http://127.0.0.1:18899 npx vite-node scripts/fork-run.ts
//
// The results are written to evidence/fork/results.md. Set FORK_UNTIL=<step number> to stop
// after a step while developing; FORK_STATE=<file> keeps the keys between runs.

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { AddressLookupTableAccount, ComputeBudgetProgram, Keypair, PublicKey, SystemProgram, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { MAINNET, MAINNET_VENUES, initConfigIx, settingsFrom } from "../src/initConfig.ts";
import { readPins } from "../src/pins.ts";
import { config as C, decodeConfig as keeperConfig, decodeVault, vault as V } from "../src/layout.ts";
import { lookupTableInstructions, sharedAddresses } from "../src/lookupTable.ts";
import { addresses, associated, conditionalOrders, observeIx, switchIx } from "../src/instructions.ts";
import { Fork, MARKET_AUTHORITY, PHOENIX, cheats, grantPermission, note, notes, oracleUpdateIx, rows, txBytes, type Row } from "./fork/support.ts";
import { buildRegisterInstructions } from "../../app/src/tidemark/register";
import { decodeConfig as appConfig, type Config as AppConfig } from "../../app/src/tidemark/state/config";
import { openVault } from "../../app/src/tidemark/ix/openVault";
import { createQuoteAccount } from "../../app/src/tidemark/ata";
import { deposit } from "../../app/src/tidemark/ix/deposit";
import { hedge } from "../../app/src/tidemark/ix/hedge";
import { stake as stakeIx } from "../../app/src/tidemark/ix/stake";
import { decodeVault as appVault } from "../../app/src/tidemark/state/vault";
import { quoteStake } from "../../app/src/app/model";
import { priceTicks } from "../../app/src/app/model";
import { debtSaleLamports } from "../../app/src/tidemark/math";
import { PHOENIX_USD_MINT, SYSTEM_PROGRAM, TOKEN_PROGRAM, USDC_MINT, WSOL_MINT, buildRoute, redeemToUsdc } from "../src/route.ts";
import { stakeAddress } from "../../app/src/tidemark/pda";
import { decodeStake } from "../../app/src/tidemark/state/stake";

const url = process.env.FORK_URL;
if (!url) throw new Error("FORK_URL is not set");
const until = Number(process.env.FORK_UNTIL ?? 99);
let lastRouteAccounts: string[] = [];
const fork = new Fork(url);
// On a fork only on-chain pools can be used (see the notes): the aggregator is asked to leave out venues that price from an off-chain feed.
if (process.env.FORK_DEXES) {
  const realFetch = globalThis.fetch;
  globalThis.fetch = ((input: any, init?: any) => {
    const u = typeof input === "string" ? input : input.url ?? String(input);
    const p = realFetch(u.includes("/swap/v1/quote?") && !u.includes("dexes=") ? `${u}&dexes=${encodeURIComponent(process.env.FORK_DEXES!)}` : input, init);
    if (!u.includes("/swap-instructions")) return p;
    return p.then(async (res) => {
      // remember the accounts of the route just built, so a pool copy that is older than the quote can be copied again
      const body: any = await res.clone().json().catch(() => null);
      lastRouteAccounts = [...new Set<string>([body?.swapInstruction, ...(body?.setupInstructions ?? []), body?.cleanupInstruction].filter(Boolean).flatMap((i: any) => i.accounts.map((a: any) => a.pubkey as string)))];
      return res;
    });
  }) as typeof fetch;
}
const PROGRAM = new PublicKey("xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57");
const DEPOSIT_SOL = Number(process.env.FORK_SOL ?? 1);
const LAMPORTS = BigInt(Math.round(DEPOSIT_SOL * 1e9));
const stateFile = process.env.FORK_STATE;

process.on("uncaughtException", async (e) => {
  console.error(e);
  await fork.rpc("surfnet_resumeClock").catch(() => {});
  try {
    writeResults(`The run stopped before the end: ${String(e).slice(0, 300)}`);
  } finally {
    process.exit(1);
  }
});

const failStep = async (step: string, e: unknown) => {
  console.log(`  STEP ${step} STOPPED: ${String(e).slice(0, 400)}`);
  note(step, `STOPPED, not rehearsed past this point: ${String(e).slice(0, 400)}`);
  await fork.rpc("surfnet_pauseClock").catch(() => {});
};
const heading = (n: number, t: string) => console.log(`\n== step ${n}: ${t}`);
const must = <T extends { ok: boolean; row: { outcome: string }; logs: string[] }>(r: T): T => {
  if (!r.ok) console.log(r.logs.filter((l) => !l.includes("ORACLE STALENESS")).slice(-30).join("\n"));
  if (!r.ok && process.env.FORK_DUMP) writeFileSync(process.env.FORK_DUMP, r.logs.join("\n"));
  if (!r.ok) console.log("FAILED:", r.row.outcome, "compute units", r.row.computeUnits, "bytes", r.row.bytes);
  if (!r.ok) throw new Error(`step failed: ${r.row.outcome}`);
  return r;
};

// ---- keys -------------------------------------------------------------------

const keys: Record<string, Keypair> = {};
const load = (name: string) => {
  if (stateFile && existsSync(stateFile)) {
    const saved = JSON.parse(readFileSync(stateFile, "utf8"));
    if (saved[name]) return Keypair.fromSecretKey(Uint8Array.from(saved[name]));
  }
  return Keypair.generate();
};
for (const n of ["payer", "owner", "deployer", "pauseKey", "oracle", "onboarder"]) keys[n] = load(n);
if (stateFile) writeFileSync(stateFile, JSON.stringify(Object.fromEntries(Object.entries(keys).map(([n, k]) => [n, [...k.secretKey]]))), { mode: 0o600 });

// Every transaction this run sends is measured: what it cost the fee payer and the owner, the fee itself, and the rent of the accounts it created.
const spend: { step: string; what: string; payer: number; owner: number; fee: number; rent: number }[] = [];
{
  const sendRaw = fork.send.bind(fork) as any;
  (fork as any).send = async (step: string, what: string, ixs: any, signers: any, opts: any) => {
    const p0 = await fork.conn.getBalance(keys.payer.publicKey, "confirmed");
    const o0 = await fork.conn.getBalance(keys.owner.publicKey, "confirmed");
    const r = await sendRaw(step, what, ixs, signers, opts);
    const p1 = await fork.conn.getBalance(keys.payer.publicKey, "confirmed");
    const o1 = await fork.conn.getBalance(keys.owner.publicKey, "confirmed");
    const tx: any = await fork.conn.getTransaction(r.row.signature, { commitment: "confirmed", maxSupportedTransactionVersion: 0 }).catch(() => null);
    let rent = 0;
    if (tx?.meta) {
      const n = tx.meta.preBalances.length;
      for (let i = 0; i < n; i++) if (tx.meta.preBalances[i] === 0 && tx.meta.postBalances[i] > 0) rent += tx.meta.postBalances[i];
    }
    spend.push({ step, what: r.row.what, payer: p1 - p0, owner: o1 - o0, fee: tx?.meta?.fee ?? 0, rent });
    return r;
  };
}
const info = await fork.assertFork();
console.log(`fork: Surfpool ${info.version}, genesis ${info.genesis}`);
await fork.rpc("surfnet_resumeClock").catch(() => {}); // an earlier run may have stopped with the clock paused
if (process.env.FORK_RESET === "1") {
  cheats.push({ step: "1", method: "surfnet_resetNetwork", target: "the whole fork", what: "start from a clean copy of current mainnet state, with the fork's clock back in step with mainnet's" });
  await fork.rpc("surfnet_resetNetwork");
  await new Promise((r) => setTimeout(r, 3000));
}

// ---- 1. wallets and program -------------------------------------------------

heading(1, "wallets and the program");
const owner = keys.owner.publicKey;
{
  // A fork copies Phoenix's accounts as they are on mainnet now, and Phoenix refuses prices from old slots.
  // If an earlier run moved this fork's slot ahead of mainnet's, every copied account looks stale.
  const spl = (await readPins(fork.conn)).pins.spline;
  await fork.rpc("surfnet_resetAccount", [spl.toBase58(), { includeOwnedAccounts: false }]);
  const stamp = Number((await fork.account(spl))!.readBigUInt64LE(64));
  const gap = (await fork.clock()).slot - stamp;
  if (Math.abs(gap) > 300) throw new Error(`the fork's slot is ${gap} slots away from the market data it copies; start again with FORK_RESET=1`);
}
await fork.fundWallet("1", keys.payer.publicKey, 20, "fee payer, 20 SOL");
await fork.fundWallet("1", owner, DEPOSIT_SOL + 10, `owner wallet, ${DEPOSIT_SOL + 10} SOL`);
await fork.fundWallet("1", keys.deployer.publicKey, 20, "program upgrade authority, 20 SOL");
await fork.fundWallet("1", keys.pauseKey.publicKey, 1, "pause key, 1 SOL");
await fork.fundWallet("1", keys.oracle.publicKey, 1, "fork-local key standing in for Phoenix's oracle updater, 1 SOL");
await fork.fundWallet("1", keys.onboarder.publicKey, 1, "fork-local key standing in for Phoenix's trader onboarder, 1 SOL");

const so = readFileSync(process.env.FORK_PROGRAM ?? new URL("../../target/deploy/tidemark.so", import.meta.url));
cheats.push({ step: "1", method: "surfnet_writeProgram", target: PROGRAM.toBase58(), what: `the program build under test (${so.length} bytes, sha256 ${createHash("sha256").update(so).digest("hex")}) written as an upgradeable program with the deployer as upgrade authority` });
await fork.rpc("surfnet_writeProgram", [PROGRAM.toBase58(), so.toString("hex"), 0, keys.deployer.publicKey.toBase58()]);
const pd = PublicKey.findProgramAddressSync([PROGRAM.toBytes()], new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111"))[0];
const written = await fork.conn.getAccountInfo(pd);
console.log(`  program data account: ${written?.data.length} bytes`);

// Phoenix's own oracle keepers are not on a fork. The market takes prices from five
// registered oracle keys, so the five keys in the SOL market's oracle list are replaced by
// five fork-local keys, which then push prices (and so move the funding index) as the real
// ones do on mainnet.
const oracleKeys = Array.from({ length: 5 }, (_, i) => load(`oracle${i}`));
if (stateFile) writeFileSync(stateFile, JSON.stringify(Object.fromEntries([...Object.entries(keys), ...oracleKeys.map((k, i) => [`oracle${i}`, k])].map(([n, k]: any) => [n, [...k.secretKey]]))), { mode: 0o600 });
const pinsEarly = (await readPins(fork.conn)).pins;
await fork.rpc("surfnet_resetAccount", [pinsEarly.perpAssetMap.toBase58(), { includeOwnedAccounts: false }]);
{
  const map = Buffer.from((await fork.conn.getAccountInfo(pinsEarly.perpAssetMap))!.data);
  const sym = map.indexOf(Buffer.from("SOL\0\0\0\0\0\0\0\0\0\0\0\0\0"));
  oracleKeys.forEach((k, i) => k.publicKey.toBuffer().copy(map, sym + 624 + 40 * i));
  await fork.setAccount("1", pinsEarly.perpAssetMap, "the SOL market's five oracle keys replaced by five fork-local keys (32 bytes each, at the oracle list inside the asset map); nothing else in the map changed", { data: map });
  const copyFrom = PublicKey.findProgramAddressSync([Buffer.from("permission"), MARKET_AUTHORITY.toBytes(), new PublicKey("HBZtx2DHMe99Mb8uvXVebQvziZny9AMBbK9iMAkZJ5dv").toBytes()], PHOENIX)[0];
  for (const k of oracleKeys) {
    await fork.fundWallet("1", k.publicKey, 1, "fork-local oracle key, 1 SOL");
    await grantPermission(fork, "1", k.publicKey, copyFrom, 1n, "copy of a real oracle key's Phoenix permission account (bit 0), user and bump fields changed");
  }
}
async function snapshotAndPause() {
// Phoenix's order book, spline and trader index are copies of mainnet taken at one moment. They
// refuse prices from old slots, and a fork's slots keep moving, so the copies would go stale during
// a run. All of them are re-read together now, and the fork's clock is then paused: slots stand
// still while unix time is moved by hand, hour by hour. (Moving the slot as well made every copy look
// hours old; re-reading them separately left the book pointing at traders the index copy lacked.)
for (const k of [pinsEarly.orderbook, pinsEarly.spline, ...pinsEarly.index, ...pinsEarly.buffer]) await fork.rpc("surfnet_resetAccount", [k.toBase58(), { includeOwnedAccounts: false }]);
cheats.push({ step: "1", method: "surfnet_pauseClock", target: "the fork's clock", what: "slots stop advancing so the copied order book and spline stay as fresh as when they were copied; unix time is moved by surfnet_timeTravel instead" });
await fork.rpc("surfnet_pauseClock");
}


/**
 * Pools a live route goes through are copied from mainnet when first used and carry mainnet's current slot, while the fork's slot was
 * left standing so Phoenix's copied market data stays fresh. So before a route: Phoenix's book and spline are copied again (the
 * fork's own trades take depth from the copy and nothing refills it; the trader index is left alone because it holds this vault's
 * registration), the slot is moved just past the slot the quote was made at, the slot stamp inside the spline copy is moved with it,
 * and the oracle is pushed again. Unix time is not touched.
 */
async function catchUp(step: string, contextSlot: number) {
  for (const k of [pinsEarly.orderbook, pinsEarly.spline]) await fork.rpc("surfnet_resetAccount", [k.toBase58(), { includeOwnedAccounts: false }]);
  cheats.push({ step, method: "surfnet_resetAccount", target: "Phoenix order book and spline", what: "re-copied from mainnet before a route so the book has mainnet's depth again (our earlier fills took the copy's depth and nothing refills it); the trader index is not re-copied because it holds this vault's registration" });
  const c = await fork.clock();
  const target = Math.max(contextSlot + 60, c.slot + 1);
  await fork.rpc("surfnet_timeTravel", [{ absoluteSlotAt: { slot: target, timestamp: c.unix * 1000 } }]);
  await fork.rpc("surfnet_pauseClock");
  cheats.push({ step, method: "surfnet_timeTravel", target: "the fork's slot", what: `slot moved from ${c.slot} to ${target} (Jupiter's quote slot plus 60), unix time unchanged, so pools copied from mainnet now are not dated in the fork's future` });
  const sp = Buffer.from((await fork.account(pinsEarly.spline))!);
  sp.writeBigUInt64LE(BigInt(target), 64);
  await fork.setAccount(step, pinsEarly.spline, `the slot stamp (8 bytes at offset 64) inside the SOL spline copy set to ${target}, the fork's new slot; no price or order in it changed`, { data: sp });
  await oracle(step, PREMIUM);
}
let lastOracleMs = 0;
let spot = 0;
const jupSpot = async () => {
  const q = (await (await fetch("https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&slippageBps=50")).json()) as any;
  return Number(q.outAmount) / 1e6;
};
/** One price push by every oracle key: the oracle price is `spotUsd`, the perp trades at `perpOverSpot` times it. */
async function oracle(step: string, perpOverSpot: number, spotUsd = spot) {
  const clock = await fork.clock();
  lastOracleMs = Math.max(clock.unix * 1000, lastOracleMs + 1000);
  const updates = [{ symbol: "SOL", perpUsd: spotUsd * perpOverSpot, spotUsd }];
  const ixs = oracleKeys.map((k) => oracleUpdateIx(k.publicKey, pinsEarly.globalConfig, pinsEarly.logAuthority, pinsEarly.perpAssetMap, lastOracleMs, updates));
  for (const group of [ixs.slice(0, 3), ixs.slice(3)]) {
    const signers = oracleKeys.filter((k) => group.some((g) => g.keys.some((m) => m.isSigner && m.pubkey.equals(k.publicKey))));
    const r = await fork.send(step, "oracle price push", group, signers, { payer: keys.payer });
    rows.pop(); // price pushes stand in for Phoenix's own keeper; they are summarised, not tabulated
    oracleCalls++;
    if (!r.ok) throw new Error(`oracle push failed: ${r.row.outcome}`);
  }
}
let oracleCalls = 0;
let roundTrip: Record<string, unknown> | null = null;
const keeperOutput: string[] = [];

spot = await jupSpot();
console.log(`  SOL spot from Jupiter: ${spot}`);

const { config: configKey, state: stateKey, authority } = addresses(PROGRAM, owner);
if (await fork.account(configKey)) {
  await fork.setAccount("1", configKey, "removed a config account left by an earlier rehearsal so init_config runs fresh", { lamports: 0, data: new Uint8Array(), owner: SystemProgram.programId.toBase58() });
}
if (until < 2) process.exit(0);

// ---- 2. init_config and the lookup table ------------------------------------

heading(2, "init_config with the proposed mainnet settings, and the lookup table");
const { pins } = await readPins(fork.conn);
const ix = initConfigIx({ programId: PROGRAM, deployer: keys.deployer.publicKey, pauseKey: keys.pauseKey.publicKey, pins, venues: MAINNET_VENUES, settings: settingsFrom(MAINNET) });
must(await fork.send("2", "init_config (proposed mainnet settings)", [ix], [keys.deployer]));
const configData = (await fork.account(configKey))!;
console.log(`  config account: ${configData.length} bytes`);
const cfg = keeperConfig(configData);

let table: AddressLookupTableAccount | undefined;
{
  const slot = (await fork.clock()).slot - 1;
  const { table: tableKey, instructions } = lookupTableInstructions(keys.payer.publicKey, keys.payer.publicKey, slot, sharedAddresses(cfg));
  for (const [i, ixs] of instructions.entries()) must(await fork.send("2", i === 0 ? "create the lookup table" : `extend the lookup table (${i} of ${instructions.length - 1})`, ixs, [keys.payer]));
  for (let i = 0; i < 40 && !table; i++) {
    const t = (await fork.conn.getAddressLookupTable(tableKey)).value;
    if (t && t.state.addresses.length === sharedAddresses(cfg).length) table = t;
    else await new Promise((r) => setTimeout(r, 300));
  }
  if (!table) throw new Error("lookup table did not appear");
  console.log(`  lookup table ${tableKey.toBase58()} with ${table.state.addresses.length} addresses`);
}
await snapshotAndPause();
if (until < 3) { await fork.rpc("surfnet_resumeClock").catch(() => {}); process.exit(0); }

// ---- 3. register the vault authority as a Phoenix trader -------------------

heading(3, "register the vault authority as a Phoenix trader");
const trader = PublicKey.findProgramAddressSync([Buffer.from("trader"), authority.toBytes(), Buffer.from([0, 0])], PHOENIX)[0];
{
  const { instructions, response } = await buildRegisterInstructions(owner, keys.payer.publicKey);
  const realOnboarder = new PublicKey(response.traderOnboarder);
  const realPerm = PublicKey.findProgramAddressSync([Buffer.from("permission"), MARKET_AUTHORITY.toBytes(), realOnboarder.toBytes()], PHOENIX)[0];
  const myPerm = await grantPermission(fork, "3", keys.onboarder.publicKey, realPerm, 1n << 4n, "a copy of Phoenix's trader-onboarder permission account, for a fork-local key; the user and bump fields changed. It lets this key sign the capabilities instruction that only Phoenix's own onboarder can sign on mainnet");
  const mine = instructions.map((i, n) => n === 0 ? i : new TransactionInstruction({
    programId: i.programId, data: i.data,
    keys: i.keys.map((k) => k.pubkey.equals(realOnboarder) ? { ...k, pubkey: keys.onboarder.publicKey } : k.pubkey.equals(realPerm) ? { ...k, pubkey: myPerm } : k),
  }));
  must(await fork.send("3", "Phoenix register_trader (real instruction from the API) and set capabilities (signed by the fork-local onboarder)", mine, [keys.payer, keys.onboarder]));
  note("3", "The registration instructions are Phoenix's own, unchanged, from build-register-ixs; only the onboarder's key and its permission account are swapped for fork-local ones.");
}
if (until < 4) process.exit(0);

// ---- 4. open the vault, deposit, hedge --------------------------------------

heading(4, `open_vault, deposit ${DEPOSIT_SOL} SOL, hedge`);
const app: AppConfig = appConfig(configData);
await oracle("4", 1.0001);
must(await fork.send("4", "create the vault's dollar token account and open_vault (app client, one transaction as the app sends it)", [createQuoteAccount(owner, authority, app.quoteMint, app.quoteTokenProgram), openVault(owner, app)], [keys.owner], { payer: keys.payer }));
must(await fork.send("4", `deposit ${DEPOSIT_SOL} SOL (app client)`, [deposit(owner, app, LAMPORTS)], [keys.owner], { payer: keys.payer }));
await oracle("4", 1.0001);
must(await fork.send("4", "hedge (app client)", [hedge(owner, app)], [keys.owner], { payer: keys.payer }));
const ctx = { programId: PROGRAM, owner, cfg, trader };
await oracle("4", 1.0001);
must(await fork.send("4", "observe (keeper)", [observeIx(ctx)], [keys.payer], { tables: table ? [table] : [] }));
{
  const v = decodeVault((await fork.account(stateKey))!);
  const r = v.readings[v.readings.length - 1];
  const co = (await fork.account(conditionalOrders(trader)))!;
  console.log(`  vault ${v.solLamports} lamports, position ${r.baseLots} lots, stop armed ${(co[96 + 112 + 81] & 1) !== 0}`);
}
if (until < 5) { await fork.rpc("surfnet_resumeClock").catch(() => {}); writeResults(); process.exit(0); }

// ---- 5. hourly observations until a stake is possible, then stake ----------

heading(5, "observe hour by hour until the vault can stake, then stake 7 days");




const PREMIUM = Number(process.env.FORK_PREMIUM ?? 1.0005);
const appView = (data: Buffer) => appVault(data);
async function hour(label: string, premium = PREMIUM) {
  await fork.advance(3600);
    await oracle("5", premium);
  return must(await fork.send("5", label, [observeIx(ctx)], [keys.payer], { tables: table ? [table] : [] }));
}
/**
 * Sends a transaction that carries a live Jupiter route: builds the route, sends, and when the fork's cloned pool refuses
 * (the clone of a pool is older than the quote), asks for a new quote and tries again, up to twelve times. Every attempt is a row.
 */
async function routedSend(step: string, what: string, direction: "sell" | "buy", amount: bigint, make: (route: Awaited<ReturnType<typeof buildRoute>>) => TransactionInstruction[], signer: Keypair, payer: PublicKey, extraTables: string[] = []) {
  let last;
  for (let attempt = 1; attempt <= 12; attempt++) {
    const built = await buildRoute({ direction, amount, vault: authority.toBase58(), payer: payer.toBase58(), pinned: app.venues.map((k) => k.toBase58()), slippageBps: Number(process.env.FORK_SLIP ?? 300), dexes: process.env.FORK_DEXES });
    if (!SCEN) await catchUp(step, Number((built.quote as any).contextSlot ?? 0));
    // Pools are copies taken when first used; copy them again now so they are as fresh as the quote. The vault's own accounts are left alone.
    const own = new Set([authority, associated(authority, new PublicKey(WSOL_MINT)), associated(authority, new PublicKey(USDC_MINT)), associated(authority, new PublicKey(cfg.quoteMint)), ...[WSOL_MINT, USDC_MINT, PHOENIX_USD_MINT]].map((k) => k.toString()));
    const distinct = [...new Set(built.accounts.map((a) => a.pubkey))];
    const infos = await fork.conn.getMultipleAccountsInfo(distinct.map((k) => new PublicKey(k)));
    const refresh = distinct.filter((k, i) => !own.has(k) && !infos[i]?.executable && k !== SYSTEM_PROGRAM && k !== TOKEN_PROGRAM);
    if (!SCEN || attempt > 1) for (const k of refresh) await fork.rpc("surfnet_resetAccount", [k, { includeOwnedAccounts: false }]);
    if (!SCEN || attempt > 1) cheats.push({ step, method: "surfnet_resetAccount", target: `${refresh.length} route accounts`, what: "pool accounts re-copied from mainnet just before the route is sent, so they are as fresh as the quote (no value is written)" });
    const tables: AddressLookupTableAccount[] = [];
    for (const a of [...extraTables, ...built.lookupTables]) { const t = (await fork.conn.getAddressLookupTable(new PublicKey(a))).value; if (t) tables.push(t); }
    last = await fork.send(step, `${what}, attempt ${attempt} (${built.accounts.length} route accounts)`, make(built), [signer], { payer: signer, tables });
    if (last.ok) return { ...last, attempts: attempt, built };
    console.log(`  attempt ${attempt} failed: ${last.row.outcome}`);
    if (process.env.FORK_DUMP) writeFileSync(`${process.env.FORK_DUMP}.${attempt}`, last.logs.join("\n"));
    console.log(last.logs.filter((l) => l.startsWith("Program log")).slice(-2).map((l) => `    ${l.slice(0, 220)}`).join("\n"));
  }
  throw new Error(`step failed after 12 routes: ${last!.row.outcome}`);
}
const { asRoute, toIx, planWithDebtRoute } = await import("../../app/src/app/routes");
const SCEN = process.env.FORK_SCENARIO ?? "";
if (SCEN) {
  await handReadings(SCEN === "s" ? 6 : 24);
} else {
let quote;
let hours = 0;
for (; hours < 80; hours++) {
  await hour(`observe, hour ${hours + 1} (keeper)`, PREMIUM);
  const data = (await fork.account(stateKey))!;
  const av = appView(data);
  quote = quoteStake(av, app, 7, spot, (await fork.clock()).unix);
  const rs = av.readings;
  const per = rs.length > 1 ? Number(rs[rs.length - 1].fundingAccumulated - rs[rs.length - 2].fundingAccumulated) : 0;
  if (hours % 4 === 0 || quote.blocked === null) console.log(`  hour ${hours + 1}: ${rs.length} readings, earned ${av.earned}, reserve ${av.reserve}, last hour ${per} lots, stake: ${quote.blocked ?? "possible"}`);
  if (quote.blocked === null) break;
}
if (!quote || quote.blocked !== null) throw new Error(`still cannot stake after ${hours} hours: ${quote?.blocked}`);
await oracle("5", PREMIUM);
const before = BigInt((await fork.conn.getBalance(owner)));
const av = appView((await fork.account(stateKey))!);

// The app plans a debt route with planWithDebtRoute; it reads its lookup table from a build-time variable, which a script cannot set
// after start, so the script does the same steps with the app's own helpers: ask the program (plain), size the sale, build the route, add our table.
const plainStake = await fork.conn.simulateTransaction(new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: (await fork.conn.getLatestBlockhash()).blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), stakeIx(owner, app, 0, 7)] }).compileToV0Message([])), { sigVerify: false, replaceRecentBlockhash: true });
console.log(`  stake without a route: ${JSON.stringify(plainStake.value.err)}`);
let stakeIxs = [stakeIx(owner, app, 0, 7)];
let stakeTables: AddressLookupTableAccount[] = [];
if (plainStake.value.err) {
  const lastR = av.readings[av.readings.length - 1];
  const debt = lastR.quoteLots < 0n ? -lastR.quoteLots : 0n;
  const sell = debtSaleLamports(debt, priceTicks(spot, app), app.tickSize, app.lotsLamports, app.toleranceBps);
  if (!sell) throw new Error("cannot size the debt sale");
  const routed = await routedSend("5", "stake 7 days (with a debt route)", "sell", sell, (route) => [createQuoteAccount(owner, authority, app.quoteMint, app.quoteTokenProgram), ...route.setup.map(toIx), stakeIx(owner, app, 0, 7, asRoute(route))], keys.owner, owner, [table!.key.toBase58()]);
  note("5", `the stake needed a debt route: the hedge had lost ${debt} quote lots; sold ${sell} lamports; ${routed.attempts} attempt(s)`);
} else {
  must(await fork.send("5", "stake 7 days", stakeIxs, [keys.owner], { payer: keys.owner }));
}
const stakeRec = decodeStake((await fork.account(stakeAddress(stateKey, 0)))!);
const mismatch = stakeRec.advanceLamports === BigInt(quote.advanceLamports) ? "equal" : `different by ${stakeRec.advanceLamports - BigInt(quote.advanceLamports)}`;
console.log(`  stake record: advance ${stakeRec.advanceLamports} lamports (${stakeRec.advanceQuoteLots} quote lots); the app's quote ${quote.advanceLamports} lamports (${quote.advanceQuote} quote lots): ${mismatch}`);
note("5", `the stake paid ${stakeRec.advanceLamports} lamports from the vault to the owner; the app's quote before sending was ${quote.advanceLamports} (${mismatch})`);
}
if (until < 6) { await fork.rpc("surfnet_resumeClock").catch(() => {}); writeResults(); process.exit(0); }

// ---- 6. switch off and on with live Jupiter routes -----------------------------

heading(6, "switch the hedge off and on with live Jupiter routes; the round trip in dollars");
const HAWKEYE = new PublicKey("RiSeVw3ZjNfsaXPRb4mgaqYaEEt41pNNJoDvVh7pgQj");
const ASSET_ID = configData.readUInt32LE(C.ASSET_ID);
/** One Hawkeye view of the vault's Phoenix trader, run as a simulation: its return data. */
async function view(kind: "margin" | "asset"): Promise<Buffer> {
  const disc = kind === "margin" ? [178, 10, 124, 173, 236, 210, 117, 6] : [32, 18, 175, 254, 161, 237, 77, 155];
  const asset = Buffer.alloc(8);
  asset.writeUInt32LE(ASSET_ID);
  const p = cfg.phoenix;
  const ixv = new TransactionInstruction({
    programId: HAWKEYE,
    keys: [PHOENIX, p.globalConfig, ...p.index, ...p.buffer, p.perpAssetMap, trader].map((k) => ({ pubkey: k, isSigner: false, isWritable: false })),
    data: Buffer.concat([Buffer.from(disc), kind === "asset" ? asset : Buffer.alloc(0)]),
  });
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: keys.payer.publicKey, recentBlockhash: (await fork.conn.getLatestBlockhash()).blockhash, instructions: [ixv] }).compileToV0Message([]));
  const sim = await fork.conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true });
  const rd = sim.value.returnData;
  if (!rd) throw new Error(`Hawkeye ${kind} view returned nothing: ${JSON.stringify(sim.value.err)}`);
  return Buffer.from(rd.data[0], "base64");
}
function nativeSol(data: Buffer): bigint {
  const count = Number(data.readBigUInt64LE(224));
  for (let i = 0; i < count; i++) {
    const at = 240 + i * 40;
    if (Number(data.readBigUInt64LE(at) & 0xffffffffn) === 0xffff0000) return data.readBigUInt64LE(at + 8);
  }
  return 0n;
}
interface Snap { label: string; sol: bigint; quote: bigint; base: bigint; pnl: bigint; withdrawable: bigint; usd: number; price: number }
async function snap(label: string): Promise<Snap> {
  const sol = nativeSol((await fork.account(trader))!);
  const m = await view("margin");
  const a = await view("asset");
  const quote = m.readBigInt64LE(16);
  const base = a.readBigInt64LE(24);
  const pnl = a.readBigInt64LE(64);
  const usd = (Number(sol) / 1e9) * spot + Number(quote + pnl) / 1e6;
  const out = { label, sol, quote, base, pnl, withdrawable: m.readBigUInt64LE(40), usd, price: spot };
  console.log(`  ${label}: ${Number(sol) / 1e9} SOL, short ${base} lots, dollars ${Number(quote) / 1e6}, hedge result ${Number(pnl) / 1e6}, equity $${usd.toFixed(6)} at $${spot}`);
  return out;
}
/** Writes daily records into the vault state: this stands in for the days the vault would have lived through. */
async function writeDays(step: string, firstDay: number, count: number, earned: bigint, market: bigint, what: string) {
  const data = Buffer.from((await fork.account(stateKey))!);
  for (let k = 0; k < count; k++) {
    const day = firstDay + k;
    const at = V.DAYS + (day % 31) * 24;
    data.fill(0, at, at + 24);
    data.writeUInt32LE(day, at);
    data[at + 4] = 1;
    data.writeBigInt64LE(earned, at + 8);
    data.writeBigInt64LE(market, at + 16);
  }
  await fork.setAccount(step, stateKey, what, { data });
}
const stopArmed = async () => ((await fork.account(conditionalOrders(trader)))![96 + 112 + 81] & 1) !== 0;
const vaultState = async () => decodeVault((await fork.account(stateKey))!);

const { withdraw: withdrawIx } = await import("../../app/src/tidemark/ix/withdraw");
const ownerQuote = createQuoteAccount(owner, owner, app.quoteMint, app.quoteTokenProgram);
const redeemIxs = redeemToUsdc;
const U64_MAX = 0xffffffffffffffffn;

/** Sends a withdraw as the app would: plain first, and with a debt route when the program asks for one (error 6014). */
async function withdrawStep(step: string, what: string, lamports: bigint) {
  const before = { owner: BigInt(await fork.conn.getBalance(owner)), sol: nativeSol((await fork.account(trader))!) };
  const plain = [ownerQuote, withdrawIx(owner, app, lamports)];
  const sim = await fork.conn.simulateTransaction(new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: (await fork.conn.getLatestBlockhash()).blockhash, instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...plain] }).compileToV0Message([table!])), { sigVerify: false, replaceRecentBlockhash: true });
  let result;
  if (!sim.value.err) {
    result = must(await fork.send(step, what, plain, [keys.owner], { payer: keys.owner, tables: [table!] }));
  } else {
    // The program says how much SOL the debt takes once the short is closed; the route is sized from that.
    const said = sim.value.logs?.map((l) => /debt sale needs (\d+) lamports/.exec(l)?.[1]).find(Boolean);
    const sell = said ? BigInt(said) : 0n;
    const loss = 0n;
    console.log(`  plain withdraw refused (${JSON.stringify(sim.value.err)}); loss to clear ${loss} quote lots, route sells ${sell} lamports`);
    if (!sell) throw new Error("cannot size the debt sale");
    result = await routedSend(step, `${what} (with a debt route)`, "sell", sell, (route) => [ownerQuote, ...route.setup.map(toIx), withdrawIx(owner, app, lamports, asRoute(route))], keys.owner, owner, [table!.key.toBase58()]);
  }
  const after = { owner: BigInt(await fork.conn.getBalance(owner)), sol: nativeSol((await fork.account(trader))!) };
  console.log(`  ${what}: vault SOL ${Number(before.sol) / 1e9} -> ${Number(after.sol) / 1e9}; owner wallet ${Number(after.owner - before.owner) / 1e9} SOL (fees and any account rent included)`);
  note(step, `${what}: vault SOL ${before.sol} -> ${after.sol} lamports; owner wallet changed by ${after.owner - before.owner} lamports including fees`);
  return { before, after, result };
}

/** Writes hourly readings into the vault state, standing in for the hours that would otherwise have to pass. */
async function handReadings(n: number) {
  const data = Buffer.from((await fork.account(stateKey))!);
  const now = (await fork.clock()).unix;
  const quoteLots = 0n;
  for (let i = 0; i < n; i++) {
    const at = V.RING + i * 40;
    const t = now - (n - i) * 3600 - 10;
    data.writeUInt32LE(t, at);
    data.writeInt32LE(-100 * DEPOSIT_SOL, at + 4);
    data.writeBigInt64LE(quoteLots, at + 8);
    data.writeBigInt64LE(BigInt(i * 700 * DEPOSIT_SOL), at + 16);
    data.writeBigInt64LE(BigInt(i * 700), at + 24);
    data.writeUInt32LE(t, at + 32);
  }
  data.writeUInt16LE(n, V.RING_LEN);
  data.writeUInt16LE(n, V.RING_HEAD);
  data.writeBigInt64LE(BigInt(now - 3601), V.LAST_OBSERVED);
  await fork.setAccount("5", stateKey, `${n} hourly readings written into the vault state (timestamps one hour apart ending an hour ago, short ${100 * DEPOSIT_SOL} lots, funding +${700 * DEPOSIT_SOL} quote lots an hour, market index fresh) and the last-observed time set to an hour ago, because a scenario cannot wait ${n} hours`, { data });
}
let today = 0;
/** One keeper cycle against the fork, as the service runs it: its own process, its own key, one pass. */
let proxyStarted = false;
async function keeperCycle(step: string, dry: boolean): Promise<string> {
  const { spawnSync, spawn } = await import("node:child_process");
  if (!proxyStarted && process.env.FORK_DEXES) {
    const child = spawn("node", ["--experimental-strip-types", "--no-warnings", new URL("./fork/jupiter-proxy.ts", import.meta.url).pathname, "18898", process.env.FORK_DEXES], { stdio: "ignore", detached: true });
    child.unref();
    process.on("exit", () => { try { process.kill(child.pid!); } catch { /* already gone */ } });
    proxyStarted = true;
    await new Promise((r) => setTimeout(r, 1500));
  }
  const { dirname } = await import("node:path");
  const keyFile = `${dirname(process.env.FORK_STATE!)}/keeper-key.json`;
  writeFileSync(keyFile, JSON.stringify(Array.from(keys.payer.secretKey)), { mode: 0o600 });
  const r = spawnSync("node", ["--experimental-strip-types", "--no-warnings", "src/main.ts", "--once"], {
    cwd: new URL("../", import.meta.url).pathname,
    env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TIDEMARK_RPC_URL: process.env.FORK_URL!, TIDEMARK_KEYPAIR_PATH: keyFile, TIDEMARK_PROGRAM_ID: PROGRAM.toBase58(), TIDEMARK_LOOKUP_TABLE: table!.key.toBase58(), TIDEMARK_DRY_RUN: dry ? "1" : "0", ...(process.env.FORK_DEXES ? { TIDEMARK_SWAP_API_URL: "http://127.0.0.1:18898/swap/v1" } : {}) },
    encoding: "utf8",
    timeout: 240_000,
  });
  const out = `${r.stdout}${r.stderr}`.trim();
  console.log(out.split("\n").map((l) => `  [${dry ? "dry" : "live"}] ${l}`).join("\n"));
  keeperOutput.push(`${step}, ${dry ? "dry-run" : "live"} cycle:`, "```", out, "```");
  if (!dry) for (const m of out.matchAll(/(\S+ (?:observe|switch \w+|hedge|rebalance|credit stake \d+)\S*?)[^\n]*?: sent ([1-9A-HJ-NP-Za-km-z]{60,90})/g)) await fork.record(step, `keeper live cycle: ${m[1].split(" ").slice(1).join(" ")}`, m[2]);
  return out;
}

if (SCEN === "h") {
  heading(0, "scenario h: hostile routes against the real pinned programs");
  try {
    spot = await jupSpot();
    await oracle("h", PREMIUM);
    today = Math.floor((await fork.clock()).unix / 86400);
    await writeDays("h", today - 7, 7, -1000n, -1000n, `seven complete days written as earning -1000 quote lots a day, so the rule says "turn off" and a switch gets as far as the route`);
    await oracle("h", PREMIUM);
    const { packRoute, vaultAccounts } = await import("../src/route.ts");
    const { SYSTEM_PROGRAM: SYS, TOKEN_PROGRAM: TOK } = await import("../src/route.ts");
    const vaultKey = authority.toBase58();
    const acc = vaultAccounts(vaultKey);
    const u32 = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32LE(n); return b; };
    const u64 = (n: bigint) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(n); return b; };
    const meta = (pubkey: string, isWritable: boolean, isSigner = false) => ({ pubkey, isSigner, isWritable });
    const legit = [
      { programId: SYS, accounts: [meta(vaultKey, true, true), meta(acc.wsol, true)], data: new Uint8Array(Buffer.concat([u32(2), u64(1_000_000n)])) },
      { programId: TOK, accounts: [meta(acc.wsol, true)], data: Uint8Array.of(17) },
    ];
    const other = Keypair.generate().publicKey.toBase58();
    const cases: [string, any[]][] = [
      ["control: a plain transfer and SyncNative only", legit],
      ["System Assign signed by the vault", [...legit, { programId: SYS, accounts: [meta(vaultKey, true, true)], data: new Uint8Array(Buffer.concat([u32(1), new PublicKey(other).toBuffer()])) }]],
      ["Token Approve on the vault's USDC account", [...legit, { programId: TOK, accounts: [meta(acc.usdc, true), meta(other, false), meta(vaultKey, false, true)], data: new Uint8Array(Buffer.concat([Buffer.from([4]), u64(1_000_000n)])) }]],
    ];
    for (const [what, ixs] of cases) {
      const packed = packRoute(vaultKey, ixs);
      const r = await fork.send("h", `switch off with a hostile route: ${what}`, [switchIx(ctx, packed.bytes, packed.accounts)], [keys.payer], { payer: keys.payer, tables: [table!] });
      const refused6047 = /6047|0x179f/i.test(r.row.outcome);
      console.log(`  ${what}: ${r.ok ? "SUCCEEDED" : r.row.outcome} (${refused6047 ? "refused with 6047" : "not 6047"})`);
      note("h", `${what}: ${r.ok ? "the transaction succeeded" : r.row.outcome}; ${refused6047 ? "refused with 6047 (VenueStepNotAllowed)" : "NOT refused with 6047"}`);
      if (!r.ok) console.log(r.logs.filter((l: string) => l.startsWith("Program log")).slice(-3).join("\n"));
    }
  } catch (e) {
    await failStep("h", e);
  }
  await fork.rpc("surfnet_resumeClock").catch(() => {});
  writeResults();
  process.exit(0);
}

if (SCEN === "s") {
  heading(0, "scenario s: the opening sequence with the mainnet settings; six readings written by hand, hedge, stake with the app's own planner, one live keeper observe");
  try {
    spot = await jupSpot();
    await oracle("s", PREMIUM);
    const ctxApp = { connection: fork.conn, wallet: owner, owner, config: app, table: table!.key };
    must(await fork.send("s", "hedge (anyone may call it; the app's builder)", [hedge(owner, app)], [keys.payer], { payer: keys.payer, tables: [table!] }));
    await oracle("s", PREMIUM);
    // The planner asks the network to run the stake, so a pool copy older than the quote makes it refuse once; each refusal re-copies the route's pools and asks again.
    let plan: any;
    for (let attempt = 1; attempt <= 8; attempt++) {
      plan = await planWithDebtRoute(ctxApp as any, appView((await fork.account(stateKey))!) as any, spot, (route?: any) => [stakeIx(owner, app, 0, 7, route)]);
      if (plan.ok) break;
      console.log(`  planner attempt ${attempt} refused: ${plan.reason}`);
      for (const k of lastRouteAccounts) await fork.rpc("surfnet_resetAccount", [k, { includeOwnedAccounts: false }]).catch(() => {});
      cheats.push({ step: "s", method: "surfnet_resetAccount", target: `${lastRouteAccounts.length} route accounts`, what: "the pools of the route just refused were copied again from mainnet" });
    }
    if (!plan.ok) throw new Error(`the app's planner refused: ${plan.reason}`);
    console.log(`  the planner's transaction: ${plan.instructions.length} instructions, ${plan.tables.length} lookup table(s)`);
    note("s", `the app's planWithDebtRoute simulated the stake plain, read the sale the program asked for, built the route and simulated again; ${plan.instructions.length} instructions`);
    must(await fork.send("s", "stake 7 days (the app's planner: simulate, read the sale from the log, route, simulate)", plan.instructions, [keys.owner], { payer: keys.owner, tables: plan.tables }));
    const stakeRec = decodeStake((await fork.account(stakeAddress(stateKey, 0)))!);
    console.log(`  stake 0: advance ${stakeRec.advanceLamports} lamports`);
    note("s", `stake 0 advance ${stakeRec.advanceLamports} lamports (${Number(stakeRec.advanceLamports) / 1e9} SOL)`);
    await oracle("s", PREMIUM);
    await keeperCycle("s keeper observe", false);
    const after = await snap("after the opening sequence");
    note("s", `after: ${after.sol} lamports of SOL, short ${after.base} lots`);
    for (const r of spend) note("s", `cost, ${r.what}: fee payer ${(r.payer / 1e9).toFixed(6)} SOL, owner ${(r.owner / 1e9).toFixed(6)} SOL; of which transaction fee ${(r.fee / 1e9).toFixed(6)} SOL, rent of accounts created ${(r.rent / 1e9).toFixed(6)} SOL`);
  } catch (e) {
    await failStep("s", e);
  }
  await fork.rpc("surfnet_resumeClock").catch(() => {});
  writeResults();
  process.exit(0);
}

if (SCEN === "b" || SCEN === "c" || SCEN === "d") {
  heading(0, `scenario ${SCEN}: a fresh fork, one pass, vault state written by hand where time would have to pass`);
  try {
    spot = await jupSpot();
    await oracle(SCEN, PREMIUM);
    const e0 = await snap("start (hedge on, hourly readings written by hand)");
    if (SCEN === "b") {
      const w1 = await withdrawStep("b", "partial withdraw of 0.3 SOL, hedge on", 300_000_000n);
      const s1 = await snap("after the partial withdraw");
      note("b", `partial withdraw: vault SOL ${e0.sol} -> ${s1.sol} lamports; short ${e0.base} -> ${s1.base} lots (SOL is ${s1.sol / BigInt(app.lotsLamports)} lots)`);
      const w2 = await withdrawStep("b", "full withdraw, hedge on", U64_MAX);
      const s2 = await snap("after the full withdraw");
      note("b", `full withdraw: vault SOL ${s2.sol}, short ${s2.base} lots, dollars left in Phoenix ${Number(s2.quote) / 1e6}`);
      void w1; void w2;
    } else if (SCEN === "c") {
      today = Math.floor((await fork.clock()).unix / 86400);
      await writeDays("c", today - 7, 7, -1000n, -1000n, `seven complete days written as earning -1000 quote lots a day, so the rule says "turn off"`);
      await routedSend("c", "switch off (live Jupiter route)", "sell", e0.sol, (route) => [...route.setup.map(toIx), switchIx(ctx, route.bytes, route.accounts)], keys.payer, keys.payer.publicKey, [table!.key.toBase58()]);
      const e1 = await snap("after switch off");
      await withdrawStep("c", "full withdraw, hedge off (paid in Phoenix dollars)", U64_MAX);
      const phusdAta = associated(owner, new PublicKey(cfg.quoteMint));
      const phusd = BigInt((await fork.conn.getTokenAccountBalance(phusdAta, "confirmed")).value.amount);
      const usdcAta = associated(owner, new PublicKey(USDC_MINT));
      const u0 = BigInt((await fork.conn.getTokenAccountBalance(usdcAta, "confirmed").catch(() => ({ value: { amount: "0" } }))).value.amount);
      must(await fork.send("c", "redeem Phoenix dollars for USDC through Ember (the app's redeem instructions)", redeemToUsdc(owner.toBase58()).map(toIx), [keys.owner], { payer: keys.owner }));
      const u1 = BigInt((await fork.conn.getTokenAccountBalance(usdcAta, "confirmed")).value.amount);
      const left = BigInt((await fork.conn.getTokenAccountBalance(phusdAta, "confirmed")).value.amount);
      console.log(`  vault held $${Number(e1.quote) / 1e6}; owner got ${phusd} Phoenix dollar units, then ${u1 - u0} USDC units (Phoenix dollars left ${left})`);
      note("c", `the vault held ${e1.quote} quote lots; the withdraw paid ${phusd} Phoenix dollar base units to the owner; the redemption paid ${u1 - u0} USDC base units into the owner's wallet; Phoenix dollars left ${left}`);
    } else {
      const d1 = await keeperCycle("d1 healthy vault", true);
      void d1;
      await keeperCycle("d1 healthy vault", false);
      note("d", `d1: vault healthy, observe due; see the keeper output`);
      today = Math.floor((await fork.clock()).unix / 86400);
      await writeDays("d", today - 7, 7, -1000n, -1000n, `seven complete days written as earning -1000 quote lots a day, so the rule says "turn off"`);
      await oracle("d", PREMIUM);
      await keeperCycle("d2 vault whose rule says switch", true);
      await keeperCycle("d2 vault whose rule says switch", false);
      const after = await snap("after the keeper's live cycle");
      note("d", `d2: after the live cycle the vault holds ${after.sol} lamports of SOL and a short of ${after.base} lots; hedge flag ${(await vaultState()).hedge}`);
    }
  } catch (e) {
    await failStep(SCEN, e);
  }
  await fork.rpc("surfnet_resumeClock").catch(() => {});
  writeResults();
  process.exit(0);
}

try {
spot = await jupSpot();
await oracle("6", PREMIUM);
const eqStart = await snap("before the switch (hedge on)");
// the rule: earned negative over at least seven complete days
today = Math.floor((await fork.clock()).unix / 86400);
await writeDays("6", today - 7, 7, -1000n, -1000n, `seven complete days before today (day numbers ${today - 7} to ${today - 1}) written as earning -1000 quote lots a day, so the rule says "turn off"; the rule itself is not rehearsed, only its effect`);
const offAmount = eqStart.sol;
const off = await routedSend("6", "switch off (sell all SOL through a live Jupiter route)", "sell", offAmount, (route) => [...route.setup.map(toIx), switchIx(ctx, route.bytes, route.accounts)], keys.payer, keys.payer.publicKey, [table!.key.toBase58()]);
const eqOff = await snap("after switch off (hedge off)");
const vOff = await vaultState();
console.log(`  hedge flag: ${vOff.hedge}; SOL left in Phoenix ${eqOff.sol}; short ${eqOff.base} lots`);
if (eqOff.sol !== 0n || eqOff.base !== 0n) throw new Error("switch off left SOL or a short behind");
note("6", `switch off: sold ${offAmount} lamports; the vault now holds $${(Number(eqOff.quote) / 1e6).toFixed(6)} in Phoenix dollars; no SOL, no short (${off.attempts} route attempt(s))`);

// dwell: seven days, then thirty complete days of market funding that was not negative
if (SCEN) {
  const d = Buffer.from((await fork.account(stateKey))!);
  d.writeBigInt64LE(0n, V.LAST_SWITCH);
  await fork.setAccount("6", stateKey, "the vault's last-switch time (8 bytes at offset 128) set back to 0, so the seven-day wait after a switch is already over; no time is moved", { data: d });
  spot = await jupSpot();
  await oracle("6", PREMIUM);
} else {
await fork.advance(7 * 86400 + 3600);
spot = await jupSpot();
await oracle("6", PREMIUM);
must(await fork.send("6", "observe after seven days (keeper)", [observeIx(ctx)], [keys.payer], { tables: [table!] }));
}
today = Math.floor((await fork.clock()).unix / 86400);
await writeDays("6", today - 30, 30, 0n, 1000n, `thirty complete days before today (day numbers ${today - 30} to ${today - 1}) written with market funding +1000 quote lots a day and not stale, so the rule says "turn on" (observe flags days it did not see as incomplete, so these are written after it)`);
spot = await jupSpot();
await oracle("6", PREMIUM);
const eqPreOn = await snap("just before switch on");
const spend = eqPreOn.quote < eqPreOn.withdrawable ? eqPreOn.quote : eqPreOn.withdrawable;
const on = await routedSend("6", "switch on (buy SOL through a live Jupiter route, open the equal short)", "buy", spend, (route) => [...route.setup.map(toIx), switchIx(ctx, route.bytes, route.accounts)], keys.payer, keys.payer.publicKey, [table!.key.toBase58()]);
const eqOn = await snap("after switch on (hedge on)");
const vOn = await vaultState();
const wantLots = eqOn.sol / BigInt(app.lotsLamports);
console.log(`  hedge flag: ${vOn.hedge}; SOL ${eqOn.sol}; short ${eqOn.base} lots (SOL is ${wantLots} lots); stop armed ${await stopArmed()}`);
if (eqOn.base !== -wantLots) note("6", `FINDING: after switch on the short is ${-eqOn.base} lots against ${wantLots} lots of SOL: the market order is immediate-or-cancel inside a price band and filled only part of it on the fork's book`);
const soldFor = Number(eqOff.quote - eqStart.quote) / 1e6; // dollars gained by the sale, after closing the short's cash result
const oracleOut = (Number(offAmount) / 1e9) * eqStart.price;
const boughtSol = Number(eqOn.sol) / 1e9;
const spentUsd = Number(eqPreOn.quote - eqOn.quote) / 1e6;
const cost = eqStart.usd - eqOn.usd;
const pct = (cost / eqStart.usd) * 100;
roundTrip = { sellFillVsOraclePct: ((soldFor - oracleOut) / oracleOut) * 100, buyFillVsOraclePct: ((boughtSol * eqPreOn.price - spentUsd) / spentUsd) * 100, cost, pct, start: eqStart.usd, end: eqOn.usd, solStart: eqStart.sol, solEnd: eqOn.sol, offAttempts: off.attempts, onAttempts: on.attempts };
console.log(`  ROUND TRIP: $${cost.toFixed(6)} of $${eqStart.usd.toFixed(6)} = ${pct.toFixed(4)}%`);
note("6", `round trip (off then on, each with a live Jupiter route, ${process.env.FORK_SLIP ?? 300} bps slippage allowance): $${cost.toFixed(6)} = ${pct.toFixed(4)}% of the $${eqStart.usd.toFixed(4)} value`);
} catch (e) {
  await failStep("6", e);
}
if (until < 7) { await fork.rpc("surfnet_resumeClock").catch(() => {}); writeResults(); process.exit(0); }


// ---- 8. the keeper service against the fork: one dry-run cycle and one live cycle -----

heading(8, "the keeper service: one dry-run cycle, then one live cycle");
try {
  const { spawnSync } = await import("node:child_process");
  const { dirname } = await import("node:path");
  const keyFile = `${dirname(process.env.FORK_STATE!)}/keeper-key.json`;
  writeFileSync(keyFile, JSON.stringify(Array.from(keys.payer.secretKey)), { mode: 0o600 });
  await fork.advance(2 * 3600);
  spot = await jupSpot();
  await oracle("8", PREMIUM);
  const cycle = (dry: boolean) => {
    const r = spawnSync("node", ["--experimental-strip-types", "--no-warnings", "src/main.ts", "--once"], {
      cwd: new URL("../", import.meta.url).pathname,
      env: { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "", TIDEMARK_RPC_URL: process.env.FORK_URL!, TIDEMARK_KEYPAIR_PATH: keyFile, TIDEMARK_PROGRAM_ID: PROGRAM.toBase58(), TIDEMARK_LOOKUP_TABLE: table!.key.toBase58(), TIDEMARK_DRY_RUN: dry ? "1" : "0" },
      encoding: "utf8",
      timeout: 240_000,
    });
    return `${r.stdout}${r.stderr}`.trim();
  };
  const dryOut = cycle(true);
  console.log(dryOut.split("\n").map((l) => `  [dry] ${l}`).join("\n"));
  keeperOutput.push("Dry-run cycle:", "```", dryOut, "```");
  const liveOut = cycle(false);
  console.log(liveOut.split("\n").map((l) => `  [live] ${l}`).join("\n"));
  keeperOutput.push("Live cycle:", "```", liveOut, "```");
  for (const m of liveOut.matchAll(/(\w+)(?: stake \d+)?: sent ([1-9A-HJ-NP-Za-km-z]{60,90})/g)) await fork.record("8", `keeper live cycle: ${m[1]}`, m[2]);
  for (const m of dryOut.matchAll(/would send, (\d+) compute units, (\d+) bytes/g)) note("8", `dry run: simulated ${m[1]} compute units, ${m[2]} bytes`);
} catch (e) {
  await failStep("8", e);
}

// ---- 7. withdraw paths -------------------------------------------------------

heading(7, "withdraw: partial and full with the hedge on, a debt route, and full with the hedge off and PhUsd redeemed to USDC");
try {
const shortLots = async () => (await view("asset")).readBigInt64LE(24);

// 7a. partial withdraw, hedge on
spot = await jupSpot();
await oracle("7", PREMIUM);
{
  const w1 = await withdrawStep("7", "partial withdraw of 0.2 SOL, hedge on", 200_000_000n);
  const lots = await shortLots();
  const solLots = w1.after.sol / BigInt(app.lotsLamports);
  console.log(`  short ${lots} lots; SOL left is ${solLots} lots; stop armed ${await stopArmed()}`);
  if (-lots > solLots) throw new Error("the short is larger than the SOL left");
  note("7", `after the partial withdraw the short is ${lots} lots against ${solLots} lots of SOL; stop armed ${await stopArmed()}`);
}

// 7b. a withdraw that needs a debt route because the price moved against the short
{
  const movePct = (app.toleranceBps / 10_000) * 0.4;
  spot = (await jupSpot()) * (1 + movePct);
  await oracle("7", PREMIUM, spot);
  note("7", `the oracle price was set ${(movePct * 100).toFixed(2)}% above the live Jupiter price (a fifth of the swap tolerance) so the short loses; a larger move would put Phoenix's price outside what any real Jupiter fill can meet, since the program sets the least it accepts from Phoenix's own price`);
  const w2 = await withdrawStep("7", "partial withdraw of 0.2 SOL after the price moved against the short", 200_000_000n);
  const lots = await shortLots();
  console.log(`  short ${lots} lots; SOL left ${Number(w2.after.sol) / 1e9}`);
  const m = await view("margin");
  console.log(`  dollars in Phoenix after: ${Number(m.readBigInt64LE(16)) / 1e6}`);
  spot = await jupSpot();
}

// 7c. full withdraw, hedge on
spot = await jupSpot();
await oracle("7", PREMIUM);
{
  const w3 = await withdrawStep("7", "full withdraw, hedge on", U64_MAX);
  const lots = await shortLots();
  const m = await view("margin");
  console.log(`  after: SOL ${w3.after.sol}, short ${lots} lots, dollars in Phoenix ${Number(m.readBigInt64LE(16)) / 1e6}`);
  if (w3.after.sol !== 0n || lots !== 0n) throw new Error("a full withdraw left SOL or a short behind");
}
{
  const phusd = (await fork.conn.getTokenAccountBalance(associated(owner, new PublicKey(cfg.quoteMint)), "confirmed").catch(() => null))?.value.uiAmount ?? 0;
  note("7", `after the full withdraw with the hedge on, the owner's Phoenix dollar balance is ${phusd}`);
}

// 7d. full withdraw with the hedge off, then PhUsd redeemed to USDC through Ember
await fork.advance(8 * 86400);
spot = await jupSpot();
await oracle("7", PREMIUM);
must(await fork.send("7", `deposit ${DEPOSIT_SOL} SOL again (app client)`, [deposit(owner, app, LAMPORTS)], [keys.owner], { payer: keys.owner }));
await oracle("7", PREMIUM);
must(await fork.send("7", "hedge again (app client)", [hedge(owner, app)], [keys.owner], { payer: keys.owner }));
await oracle("7", PREMIUM);
must(await fork.send("7", "observe (keeper)", [observeIx(ctx)], [keys.payer], { tables: [table!] }));
today = Math.floor((await fork.clock()).unix / 86400);
await writeDays("7", today - 7, 7, -1000n, -1000n, `seven complete days before today written as earning -1000 quote lots a day, so the rule says "turn off" again`);
{
  const e0 = await snap("before the second switch off");
  await routedSend("7", "switch off again (live Jupiter route)", "sell", e0.sol, (route) => [...route.setup.map(toIx), switchIx(ctx, route.bytes, route.accounts)], keys.payer, keys.payer.publicKey, [table!.key.toBase58()]);
  const e1 = await snap("after the second switch off");
  const w4 = await withdrawStep("7", "full withdraw, hedge off (paid in Phoenix dollars)", U64_MAX);
  const phusdAta = associated(owner, new PublicKey(cfg.quoteMint));
  const phusd = BigInt((await fork.conn.getTokenAccountBalance(phusdAta, "confirmed")).value.amount);
  console.log(`  owner holds ${Number(phusd) / 1e6} Phoenix dollars (the vault had ${Number(e1.quote) / 1e6})`);
  const usdcAta = associated(owner, new PublicKey(USDC_MINT));
  const usdcBefore = BigInt((await fork.conn.getTokenAccountBalance(usdcAta, "confirmed").catch(() => ({ value: { amount: "0" } }))).value.amount);
  must(await fork.send("7", "redeem Phoenix dollars for USDC through Ember (the app's redeem instructions)", redeemIxs(owner.toBase58()).map(toIx), [keys.owner], { payer: keys.owner }));
  const usdcAfter = BigInt((await fork.conn.getTokenAccountBalance(usdcAta, "confirmed")).value.amount);
  const left = BigInt((await fork.conn.getTokenAccountBalance(phusdAta, "confirmed")).value.amount);
  console.log(`  USDC ${Number(usdcBefore) / 1e6} -> ${Number(usdcAfter) / 1e6}; Phoenix dollars left ${left}`);
  note("7", `redeem: the owner's ${phusd} Phoenix dollar base units became ${usdcAfter - usdcBefore} USDC base units; Phoenix dollars left ${left}`);
  if (left !== 0n || usdcAfter - usdcBefore !== phusd) throw new Error("the redemption was not one for one");
  void w4;
}
} catch (e) {
  await failStep("7", e);
}
if (until < 8) { await fork.rpc("surfnet_resumeClock").catch(() => {}); writeResults(); process.exit(0); }

// ---- 9. a real World market: attach, credit, withdraw_winnings -----------------

heading(9, "a real World market: attach, a decided market, credit and withdraw_winnings");
try {
  const { attach } = await import("../../app/src/tidemark/ix/attach");
  const { withdrawWinnings } = await import("../../app/src/tidemark/ix/withdrawWinnings");
  const { createToken2022Account } = await import("../../app/src/tidemark/ata");
  const { token2022Ata } = await import("../../app/src/tidemark/pda");
  const { creditIx } = await import("../src/instructions.ts");
  const WORLD = new PublicKey("prediCtPZCttYMvm2W3PtxmMxLmT1dtN7riU6Cxh6tM");
  const WORLD_AUTHORITY = new PublicKey("DDucv2DeUsTsg1rfAcWAnUSUVpqfdHEzxX66ARB2JYVg");
  const CASH = new PublicKey("CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH");
  const TOKEN_2022 = "TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb";
  const bs58 = (await import("bs58")).default;
  const found = await fork.conn.getProgramAccounts(WORLD, { filters: [{ memcmp: { offset: 0, bytes: bs58.encode(Buffer.from([219, 190, 213, 55, 0, 227, 198, 154])) } }], dataSlice: { offset: 0, length: 200 } });
  let market: PublicKey | null = null;
  let yesMint: PublicKey | null = null;
  let scanned = 0;
  for (const f of found) {
    const d = f.account.data;
    if (!new PublicKey(d.subarray(8, 40)).equals(WORLD_AUTHORITY) || !new PublicKey(d.subarray(40, 72)).equals(CASH)) continue;
    if (d.readBigUInt64LE(176) !== 0n) continue;
    const mint = new PublicKey(d.subarray(72, 104));
    const info = await fork.conn.getAccountInfo(mint);
    scanned++;
    if (info && info.owner.toBase58() === TOKEN_2022) { market = f.pubkey; yesMint = mint; break; }
    if (scanned > 40) break;
  }
  if (!market || !yesMint) throw new Error(`no active World market found among ${found.length} markets`);
  console.log(`  ${found.length} World markets on the fork; using active market ${market.toBase58()}, yes mint ${yesMint.toBase58()}`);
  note("9", `real World market ${market.toBase58()} (not decided: determined-at slot 0), yes mint ${yesMint.toBase58()}`);
  const AMOUNT = 5_000_000n;
  must(await fork.send("9", "create the vault's Token-2022 account for the outcome mint (app client)", [createToken2022Account(owner, authority, yesMint)], [keys.owner], { payer: keys.owner }));
  await fork.setToken("9", authority, yesMint.toBase58(), AMOUNT, `the vault's outcome token account for the market's yes mint set to ${AMOUNT} tokens: the app buys them straight into this account through World's order flow, which a fork cannot run`, TOKEN_2022);
  must(await fork.send("9", "attach (app client)", [attach(owner, 0, market, yesMint)], [keys.owner], { payer: keys.owner, units: 400_000 }));
  const linked = decodeStake((await fork.account(stakeAddress(stateKey, 0)))!);
  console.log(`  stake 0 status: ${linked.status}, amount ${linked.amount}, market ${linked.market.toBase58()}`);
  if (linked.status !== "linked") throw new Error("the stake is not linked");
  // World decides the market: its on-chain state shows the slot and the redemption value
  const mdata = Buffer.from((await fork.account(market))!);
  const slotNow = (await fork.clock()).slot;
  mdata.writeBigUInt64LE(BigInt(slotNow - 10), 176);
  mdata.writeUInt16LE(10_000, 184);
  await fork.setAccount("9", market, `the market's determined-at slot (8 bytes at offset 176) set to ${slotNow - 10} and its yes redemption (2 bytes at offset 184) set to 10000 basis points: the market is decided, yes wins`, { data: mdata });
  // World then burns the outcome tokens and pays CASH into the holder's account
  const cashBefore = BigInt(((await fork.conn.getTokenAccountBalance(token2022Ata(authority, CASH), "confirmed").catch(() => null))?.value.amount) ?? "0");
  await fork.setToken("9", authority, yesMint.toBase58(), 0n, "the vault's outcome tokens set to 0: World burns them when it redeems a decided market", TOKEN_2022);
  await fork.setToken("9", authority, CASH.toBase58(), cashBefore + AMOUNT, `the vault's CASH balance set to ${cashBefore + AMOUNT}: what World pays for ${AMOUNT} winning tokens at 10000 basis points (one CASH base unit per token)`, TOKEN_2022);
  must(await fork.send("9", "credit (keeper's instruction builder)", [creditIx(ctx, stakeAddress(stateKey, 0), market, yesMint)], [keys.payer]));
  const credited = decodeStake((await fork.account(stakeAddress(stateKey, 0)))!);
  const pending = (await fork.account(stateKey))!.readBigUInt64LE(V.CASH_PENDING);
  console.log(`  stake 0 status: ${credited.status}, winnings ${credited.winnings}; vault cash pending ${pending}`);
  if (credited.status !== "credited" || credited.winnings !== AMOUNT) throw new Error("credit did not count the winnings");
  must(await fork.send("9", "create the owner's CASH account", [createToken2022Account(owner, owner, CASH)], [keys.owner], { payer: keys.owner }));
  must(await fork.send("9", "withdraw_winnings (app client)", [withdrawWinnings(owner)], [keys.owner], { payer: keys.owner }));
  const ownerCash = BigInt((await fork.conn.getTokenAccountBalance(token2022Ata(owner, CASH), "confirmed")).value.amount);
  console.log(`  owner CASH ${ownerCash}`);
  if (ownerCash !== AMOUNT) throw new Error("the owner did not receive the winnings");
  note("9", `attach linked the stake, credit counted ${credited.winnings} CASH base units, withdraw_winnings paid ${ownerCash} to the owner`);
} catch (e) {
  await failStep("9", e);
}
await fork.rpc("surfnet_resumeClock").catch(() => {});
writeResults();



await fork.rpc("surfnet_resumeClock").catch(() => {});
writeResults();

function writeResults(stopped?: string) {
const TITLES: Record<string, string> = {
  "1": "Wallets and the program",
  "2": "init_config with the proposed mainnet settings, and the lookup table",
  "3": "Registering the vault authority as a Phoenix trader",
  "4": "open_vault, deposit, hedge",
  "5": "Hourly observations, then stake 7 days",
  "6": "Switch off and on with live Jupiter routes",
  "7": "Withdraw paths",
  "8": "The keeper service",
  "9": "A real World market: attach, credit, withdraw_winnings",
  h: "Scenario h: hostile routes",
  s: "Scenario s: the opening sequence, stake with the app planner, observe",
  b: "Scenario b: partial and full withdraw with the hedge on",
  c: "Scenario c: switch off, full withdraw, PhUsd redeemed to USDC",
  d: "Scenario d: the keeper service on a healthy vault and on a vault whose rule says switch",
};
  const out = new URL(`../../evidence/fork/${process.env.FORK_OUT ?? "results.md"}`, import.meta.url);
  mkdirSync(new URL("./", out), { recursive: true });
  const cell = (t: string) => t.split("|").join("/");
  const o: string[] = [];
  o.push(SCEN ? `# Rehearsal on a fork of mainnet state, scenario ${SCEN} (${DEPOSIT_SOL} SOL)` : "# Rehearsal on a fork of mainnet state", "");
  if (stopped) o.push(`**${stopped}**`, "");
  o.push(
    `Run against a Surfpool fork of Solana mainnet (${DEPOSIT_SOL} SOL deposit, Phoenix perp premium ${PREMIUM}). The program under test is written to the fork with surfnet_writeProgram at its mainnet address (the build's sha256 is in the list of hand-written state).`,
    "The fork reads real mainnet accounts when it first needs them; nothing here reached mainnet. Each transaction below was signed and sent to the fork. Compute units are what the network reported as consumed.",
    "Every state write the script makes by hand is listed under State written by hand, with the reason.",
    "",
  );
  if (roundTrip) {
    const r = roundTrip as any;
    o.push(
      "## Round trip cost of a switch off and on",
      "",
      `Value before: $${r.start.toFixed(6)}; after switching off and on again: $${r.end.toFixed(6)}.`,
      `**Cost: $${r.cost.toFixed(6)}, ${r.pct.toFixed(4)}% of the value.** Sale fill against Phoenix's price: ${r.sellFillVsOraclePct.toFixed(4)}%; purchase fill against Phoenix's price: ${r.buyFillVsOraclePct.toFixed(4)}%. Route attempts needed: ${r.offAttempts} off, ${r.onAttempts} on.`,
      "",
    );
  }
  for (const step of Object.keys(TITLES)) {
    const rs = rows.filter((r) => r.step === step);
    const ns = notes.filter((n) => n.step === step);
    if (!rs.length && !ns.length) continue;
    o.push(`## Step ${step}: ${TITLES[step]}`, "");
    if (rs.length) {
      o.push("| Transaction | Signature | Compute units | Bytes | Lookup tables | Outcome |", "| --- | --- | ---: | ---: | ---: | --- |");
      for (const r of rs) o.push(`| ${cell(r.what)} | ${r.signature.length > 30 ? r.signature.slice(0, 16) + "..." : r.signature} | ${r.computeUnits ?? "-"} | ${r.bytes ?? "-"} | ${r.tables} | ${cell(r.outcome)} |`);
      o.push("");
    }
    for (const n of ns) o.push(`- ${n.text}`);
    if (ns.length) o.push("");
  }
  if (keeperOutput.length) o.push("## Keeper service output", "", ...keeperOutput, "");
  o.push("## State written by hand", "", "| Step | Method | Target | What and why |", "| --- | --- | --- | --- |");
  for (const c of cheats) o.push(`| ${c.step} | ${c.method} | ${c.target.length > 50 ? c.target.slice(0, 44) + "..." : c.target} | ${cell(c.what)} |`);
  o.push("", `Oracle price pushes by the five fork-local oracle keys (standing in for Phoenix's own keeper): ${oracleCalls} pairs of transactions, not tabulated.`, "");
  writeFileSync(out, o.join("\n"));
}
