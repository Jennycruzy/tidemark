// Sets Tidemark up on mainnet and opens a vault, one step at a time. Every
// step is built, signed and simulated first, and the simulation is printed.
// Nothing is sent unless SEND=1, and a step whose simulation fails is never sent.
//
//   TIDEMARK_RPC_URL=... TIDEMARK_KEYPAIR_PATH=<key file> STEP=<step> [SEND=1] \
//     npx vite-node scripts/mainnet.ts
//
// Steps, in order: config, table, register, open, deposit, hedge, observe.
// One wallet is the upgrade authority, the fee payer and the vault's owner.
// DEPOSIT_SOL sets the deposit (default 0.5).

import { readFileSync } from "node:fs";
import { AddressLookupTableAccount, ComputeBudgetProgram, Connection, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { MAINNET, MAINNET_VENUES, initConfigIx, settingsFrom } from "../src/initConfig.ts";
import { readPins } from "../src/pins.ts";
import { decodeConfig as keeperConfig, decodeVault } from "../src/layout.ts";
import { lookupTableInstructions, sharedAddresses } from "../src/lookupTable.ts";
import { addresses, observeIx } from "../src/instructions.ts";
import { buildRegisterInstructions, compileRegister, sendRegister } from "../../app/src/tidemark/register";
import { decodeConfig as appConfig } from "../../app/src/tidemark/state/config";
import { openVault } from "../../app/src/tidemark/ix/openVault";
import { createQuoteAccount } from "../../app/src/tidemark/ata";
import { deposit } from "../../app/src/tidemark/ix/deposit";
import { hedge } from "../../app/src/tidemark/ix/hedge";

const PROGRAM = new PublicKey("xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57");
const PHOENIX = new PublicKey("EtrnLzgbS7nMMy5fbD42kXiUzGg8XQzJ972Xtk1cjWih");
const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`${n} is not set`);
  return v;
};
const conn = new Connection(need("TIDEMARK_RPC_URL"), "confirmed");
const wallet = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(readFileSync(need("TIDEMARK_KEYPAIR_PATH"), "utf8"))));
const owner = wallet.publicKey;
const step = need("STEP");
const SEND = process.env.SEND === "1";
const PRIORITY = Number(process.env.PRIORITY_MICROLAMPORTS ?? 20_000);
const { config: configKey, state: stateKey, authority } = addresses(PROGRAM, owner);
const trader = PublicKey.findProgramAddressSync([Buffer.from("trader"), authority.toBytes(), Buffer.from([0, 0])], PHOENIX)[0];

const sol = (lamports: number | bigint) => (Number(lamports) / 1e9).toFixed(9);
const balance = () => conn.getBalance(owner, "confirmed");

/** Simulate; print; send only when asked and only when the simulation passed. */
async function run(what: string, ixs: TransactionInstruction[], tables: AddressLookupTableAccount[] = []) {
  console.log(`\n== ${what}`);
  const build = async (units: number) => {
    const bh = await conn.getLatestBlockhash("confirmed");
    const all = [ComputeBudgetProgram.setComputeUnitLimit({ units }), ComputeBudgetProgram.setComputeUnitPrice({ microLamports: PRIORITY }), ...ixs];
    const tx = new VersionedTransaction(new TransactionMessage({ payerKey: owner, recentBlockhash: bh.blockhash, instructions: all }).compileToV0Message(tables));
    tx.sign([wallet]);
    return { tx, bh };
  };
  const first = await build(1_400_000);
  const sim = await conn.simulateTransaction(first.tx, { sigVerify: true, commitment: "confirmed" });
  const used = sim.value.unitsConsumed ?? 0;
  console.log(`   simulation: ${sim.value.err ? "FAILED " + JSON.stringify(sim.value.err) : "ok"}, ${used} compute units, ${first.tx.serialize().length} bytes`);
  if (sim.value.err) {
    for (const l of sim.value.logs ?? []) console.log(`     ${l}`);
    throw new Error(`${what}: the simulation failed, nothing was sent`);
  }
  if (!SEND) {
    console.log("   not sent (SEND is not 1)");
    return null;
  }
  const before = await balance();
  const { tx, bh } = await build(Math.min(1_400_000, Math.ceil(used * 1.25) + 20_000));
  const signature = await conn.sendRawTransaction(tx.serialize(), { skipPreflight: false, preflightCommitment: "confirmed", maxRetries: 5 });
  console.log(`   sent: ${signature}`);
  const res = await conn.confirmTransaction({ signature, ...bh }, "confirmed");
  if (res.value.err) throw new Error(`${what}: landed with an error ${JSON.stringify(res.value.err)} (${signature})`);
  const after = await balance();
  console.log(`   confirmed. https://solscan.io/tx/${signature}`);
  console.log(`   wallet ${sol(before)} -> ${sol(after)} SOL (${sol(after - before)})`);
  return signature;
}

async function loadConfig() {
  const info = await conn.getAccountInfo(configKey, "confirmed");
  if (!info) throw new Error("the config account does not exist yet: run STEP=config first");
  return { keeper: keeperConfig(info.data), app: appConfig(info.data) };
}
async function loadTable(): Promise<AddressLookupTableAccount[]> {
  const key = process.env.TIDEMARK_LOOKUP_TABLE;
  if (!key) return [];
  const t = (await conn.getAddressLookupTable(new PublicKey(key))).value;
  if (!t) throw new Error("the lookup table was not found");
  return [t];
}

console.log(`wallet ${owner.toBase58()}  balance ${sol(await balance())} SOL  step ${step}  ${SEND ? "SENDING" : "simulate only"}`);
console.log(`config ${configKey.toBase58()}  vault state ${stateKey.toBase58()}  vault authority ${authority.toBase58()}  trader ${trader.toBase58()}`);

if (step === "config") {
  if (await conn.getAccountInfo(configKey)) throw new Error("the config already exists");
  const { pins, checked } = await readPins(conn);
  for (const c of checked) console.log(`   ${c.name.padEnd(22)} ${c.address}  owner ${c.owner ?? "(no account)"}  ${c.bytes ?? "-"} bytes`);
  // The two authorities are signing addresses of Phoenix and hold no account; everything else must exist.
  const missing = checked.filter((c) => !c.owner && !c.name.endsWith("authority"));
  if (missing.length) throw new Error(`pinned accounts do not exist: ${missing.map((c) => c.name).join(", ")}`);
  console.log(`   tick size ${pins.tickSize}, lot ${pins.lotsLamports} lamports, asset id ${pins.assetId}`);
  for (const [k, s] of Object.entries(MAINNET)) console.log(`   ${k.padEnd(18)} ${String(s.value).padStart(12)}`);
  for (const v of MAINNET_VENUES) console.log(`   route program ${v.toBase58()}`);
  const pauseKey = new PublicKey(process.env.TIDEMARK_PAUSE_KEY ?? owner.toBase58());
  console.log(`   pause key ${pauseKey.toBase58()}`);
  await run("init_config", [initConfigIx({ programId: PROGRAM, deployer: owner, pauseKey, pins, venues: MAINNET_VENUES, settings: settingsFrom(MAINNET) })]);
} else if (step === "table") {
  const { keeper } = await loadConfig();
  const wanted = sharedAddresses(keeper);
  const existing = process.env.TIDEMARK_LOOKUP_TABLE ? new PublicKey(process.env.TIDEMARK_LOOKUP_TABLE) : null;
  if (!existing) {
    const slot = (await conn.getSlot("finalized")) - 1;
    const { table, instructions } = lookupTableInstructions(owner, owner, slot, wanted);
    console.log(`   lookup table will be ${table.toBase58()} with ${wanted.length} addresses, in ${instructions.length} transactions`);
    console.log("   only the first can be simulated before the table exists; set TIDEMARK_LOOKUP_TABLE to that address and run this step again for the rest");
    await run("create the lookup table", instructions[0]);
  } else {
    const have = (await conn.getAddressLookupTable(existing)).value;
    if (!have) throw new Error("the lookup table was not found");
    const held = new Set(have.state.addresses.map((a) => a.toBase58()));
    const missing = wanted.filter((a) => !held.has(a.toBase58()));
    console.log(`   table holds ${held.size} of ${wanted.length} addresses; ${missing.length} to add`);
    const { AddressLookupTableProgram } = await import("@solana/web3.js");
    for (let i = 0; i < missing.length; i += 20) {
      const ix = AddressLookupTableProgram.extendLookupTable({ lookupTable: existing, authority: owner, payer: owner, addresses: missing.slice(i, i + 20) });
      await run(`extend the lookup table (${Math.min(i + 20, missing.length)} of ${missing.length})`, [ix]);
      if (!SEND) break;
    }
  }
} else if (step === "register") {
  if (await conn.getAccountInfo(trader)) throw new Error("the Phoenix trader account already exists");
  const { instructions, response } = await buildRegisterInstructions(owner, owner);
  console.log(`   Phoenix returned ${instructions.length} instructions; trader ${response.traderPda}; onboarder ${response.traderOnboarder}; max positions ${response.maxPositions}`);
  for (const [i, ix] of instructions.entries()) console.log(`   ${i}: program ${ix.programId.toBase58()}, ${ix.keys.length} accounts, ${ix.data.length} bytes, signers ${ix.keys.filter((k) => k.isSigner).map((k) => k.pubkey.toBase58()).join(", ")}`);
  const allowedSigners = new Set([owner.toBase58(), response.traderOnboarder]);
  for (const ix of instructions) {
    if (!ix.programId.equals(PHOENIX)) throw new Error(`unexpected program ${ix.programId.toBase58()} in the registration`);
    for (const k of ix.keys) if (k.isSigner && !allowedSigners.has(k.pubkey.toBase58())) throw new Error(`unexpected signer ${k.pubkey.toBase58()}`);
  }
  const bh = await conn.getLatestBlockhash("confirmed");
  const tx = compileRegister(owner, instructions, bh.blockhash);
  const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" });
  console.log(`   simulation: ${sim.value.err ? "FAILED " + JSON.stringify(sim.value.err) : "ok"}, ${sim.value.unitsConsumed} compute units, ${tx.serialize().length} bytes`);
  if (sim.value.err) {
    for (const l of sim.value.logs ?? []) console.log(`     ${l}`);
    throw new Error("registration simulation failed, nothing was sent");
  }
  if (SEND) {
    const before = await balance();
    tx.sign([wallet]);
    const signature = await sendRegister(owner, owner, tx, response.maxPositions);
    console.log(`   Phoenix co-signed and sent: ${signature}`);
    const res = await conn.confirmTransaction({ signature, ...bh }, "confirmed");
    if (res.value.err) throw new Error(`registration landed with an error ${JSON.stringify(res.value.err)}`);
    const after = await balance();
    console.log(`   confirmed. https://solscan.io/tx/${signature}`);
    console.log(`   wallet ${sol(before)} -> ${sol(after)} SOL (${sol(after - before)})`);
  } else console.log("   not sent (SEND is not 1)");
} else if (step === "open") {
  const { app } = await loadConfig();
  if (await conn.getAccountInfo(stateKey)) throw new Error("the vault already exists");
  await run("create the vault's dollar account and open_vault", [createQuoteAccount(owner, authority, app.quoteMint, app.quoteTokenProgram), openVault(owner, app)]);
} else if (step === "deposit") {
  const { app } = await loadConfig();
  const lamports = BigInt(Math.round(Number(process.env.DEPOSIT_SOL ?? 0.5) * 1e9));
  console.log(`   deposit ${sol(lamports)} SOL`);
  await run(`deposit ${sol(lamports)} SOL`, [deposit(owner, app, lamports)]);
} else if (step === "withdraw") {
  // Takes WITHDRAW_SOL of the deposit back to the owner while the hedge is on. No swap route: if closing part of
  // the short would realise a loss the program asks for one, the simulation fails, and nothing is sent.
  const { withdraw } = await import("../../app/src/tidemark/ix/withdraw");
  const { app } = await loadConfig();
  const lamports = BigInt(Math.round(Number(need("WITHDRAW_SOL")) * 1e9));
  await run(`withdraw ${sol(lamports)} SOL`, [createQuoteAccount(owner, owner, app.quoteMint, app.quoteTokenProgram), withdraw(owner, app, lamports)], await loadTable());
} else if (step === "hedge") {
  const { app } = await loadConfig();
  await run("hedge", [hedge(owner, app)]);
} else if (step === "observe") {
  const { keeper } = await loadConfig();
  await run("observe", [observeIx({ programId: PROGRAM, owner, cfg: keeper, trader })], await loadTable());
} else if (step === "status") {
  const info = await conn.getAccountInfo(stateKey, "confirmed");
  if (!info) console.log("   no vault yet");
  else {
    const v = decodeVault(info.data);
    const r = v.readings[v.readings.length - 1];
    console.log(`   vault: ${v.solLamports} lamports, hedge ${v.hedge ? "on" : "off"}, ${v.readings.length} readings, last position ${r ? r.baseLots : "-"} lots, funding so far ${r ? r.funding : "-"}`);
  }
} else if (step === "stake") {
  // The app's own planner: run the stake plain, read the sale the program asks for, build the route, run it again.
  const { planWithDebtRoute } = await import("../../app/src/app/routes");
  const { stake } = await import("../../app/src/tidemark/ix/stake");
  const { decodeVault: appVault } = await import("../../app/src/tidemark/state/vault");
  const { app } = await loadConfig();
  const days = Number(process.env.DAYS ?? 30);
  const vault = appVault((await conn.getAccountInfo(stateKey, "confirmed"))!.data);
  const n = vault.stakeCount;
  const q = (await (await fetch("https://lite-api.jup.ag/swap/v1/quote?inputMint=So11111111111111111111111111111111111111112&outputMint=EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v&amount=1000000000&slippageBps=50")).json()) as { outAmount: string };
  const spot = Number(q.outAmount) / 1e6;
  console.log(`   stake ${n}: ${days} days; SOL at $${spot}; ${vault.readings.length} readings`);
  const ctx = { connection: conn, wallet: owner, owner, config: app, table: process.env.TIDEMARK_LOOKUP_TABLE ?? null };
  const plan = await planWithDebtRoute(ctx as never, vault as never, spot, ((route?: unknown) => [stake(owner, app, n, days, route as never)]) as never);
  if (!plan.ok) throw new Error(`the planner refused: ${plan.reason}`);
  console.log(`   plan: ${plan.instructions.length} instructions, ${plan.tables.length} lookup tables, wallet change ${plan.walletDelta === undefined ? "?" : sol(plan.walletDelta)} SOL`);
  await run(`stake ${days} days`, plan.instructions, plan.tables);
} else if (step === "buy") {
  // Buys a World position with SOL straight into the vault's own outcome-token account.
  const { createToken2022Account } = await import("../../app/src/tidemark/ata");
  const { token2022Ata } = await import("../../app/src/tidemark/pda");
  const { requestOrder, sendSigned, confirmSignature } = await import("../../app/src/tidemark/worldTrade");
  const api = need("TIDEMARK_API_BASE");
  const mint = new PublicKey(need("MINT"));
  const lamports = BigInt(need("LAMPORTS"));
  const destination = token2022Ata(authority, mint);
  console.log(`   buy with ${sol(lamports)} SOL of ${mint.toBase58()} into the vault's account ${destination.toBase58()}`);
  if (!(await conn.getAccountInfo(destination))) {
    await run("create the vault's outcome-token account", [createToken2022Account(owner, authority, mint)]);
    if (!SEND) throw new Error("the order can only be simulated once that account exists");
  }
  const order = await requestOrder(api, { outputMint: mint, lamports, user: owner, destination });
  const tx = VersionedTransaction.deserialize(Buffer.from(order.transaction, "base64"));
  const keys = tx.message.staticAccountKeys;
  const signers = keys.slice(0, tx.message.header.numRequiredSignatures).map((k) => k.toBase58());
  console.log(`   World order: in ${order.inAmount}, out ${order.outAmount}, least ${order.minOutAmount}; signers ${signers.join(", ")}; ${tx.serialize().length} bytes`);
  if (!signers.includes(owner.toBase58())) throw new Error("the order does not ask for this wallet's signature");
  const before = await balance();
  const sim = await conn.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed", accounts: { encoding: "base64", addresses: [owner.toBase58(), destination.toBase58()] } });
  console.log(`   simulation: ${sim.value.err ? "FAILED " + JSON.stringify(sim.value.err) : "ok"}, ${sim.value.unitsConsumed} compute units`);
  if (sim.value.err) {
    for (const l of (sim.value.logs ?? []).slice(-12)) console.log(`     ${l}`);
    throw new Error("the order simulation failed, nothing was sent");
  }
  const walletAfter = sim.value.accounts?.[0]?.lamports;
  const destData = sim.value.accounts?.[1]?.data?.[0];
  const got = destData ? Buffer.from(destData, "base64").readBigUInt64LE(64) : null;
  console.log(`   simulated: wallet ${sol(before)} -> ${walletAfter === undefined ? "?" : sol(walletAfter)} SOL; the vault's account would hold ${got} tokens`);
  if (walletAfter !== undefined && BigInt(before) - BigInt(walletAfter) > lamports + 10_000_000n) throw new Error("the order would take more SOL than asked");
  if (SEND) {
    tx.sign([wallet]);
    const signature = await sendSigned(api, Buffer.from(tx.serialize()).toString("base64"));
    console.log(`   sent through World: ${signature}`);
    await confirmSignature(conn as never, signature, order.lastValidBlockHeight);
    const held = (await conn.getTokenAccountBalance(destination, "confirmed")).value.amount;
    console.log(`   confirmed. https://solscan.io/tx/${signature}`);
    console.log(`   wallet ${sol(before)} -> ${sol(await balance())} SOL; the vault's account holds ${held} tokens`);
  } else console.log("   not sent (SEND is not 1)");
} else if (step === "attach") {
  const { attach } = await import("../../app/src/tidemark/ix/attach");
  const n = Number(need("STAKE"));
  await run(`attach stake ${n}`, [attach(owner, n, new PublicKey(need("MARKET")), new PublicKey(need("MINT")))]);
} else if (step === "credit") {
  const { creditIx, stakeAddress } = await import("../src/instructions.ts");
  const { keeper } = await loadConfig();
  const n = Number(need("STAKE"));
  await run(`credit stake ${n}`, [creditIx({ programId: PROGRAM, owner, cfg: keeper, trader }, stakeAddress(PROGRAM, stateKey, n), new PublicKey(need("MARKET")), new PublicKey(need("MINT")))], await loadTable());
} else if (step === "creditwatch") {
  // World closes a short market's account seconds after it is decided, so wait on the account and credit at once.
  // STAKES is "n:mint,n:mint". Each credit is still simulated before it is sent.
  const { creditIx, stakeAddress } = await import("../src/instructions.ts");
  const { marketDeterminedAt } = await import("../src/layout.ts");
  const { keeper } = await loadConfig();
  const tables = await loadTable();
  const market = new PublicKey(need("MARKET"));
  const stakes = need("STAKES").split(",").map((p) => p.split(":")).map(([n, mint]) => ({ n: Number(n), mint: new PublicKey(mint) }));
  const until = Date.now() + Number(process.env.WAIT_SECONDS ?? 600) * 1000;
  console.log(`watching ${market.toBase58()} for stakes ${stakes.map((s) => s.n).join(", ")}`);
  for (;;) {
    if (Date.now() > until) throw new Error("the market was not decided in time");
    const [info, slot] = await Promise.all([conn.getAccountInfo(market, "confirmed"), conn.getSlot("confirmed")]).catch(() => [undefined, 0] as const);
    if (info === null) throw new Error("the market account is closed");
    if (info) {
      const at = marketDeterminedAt(info.data);
      if (at > 0n && at <= BigInt(slot)) {
        console.log(`${new Date().toISOString()} decided at slot ${at} (now ${slot})`);
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  // The keeper credits within a couple of seconds; this is the second pair of hands, so it waits for the keeper first
  // and then tries one stake at a time, slowly: a burst of requests gets the public RPC to refuse both of them.
  await new Promise((r) => setTimeout(r, Number(process.env.CREDIT_DELAY_MS ?? 9000)));
  for (let attempt = 1; attempt <= 6; attempt++) {
    for (const s of stakes) {
      try {
        await run(`credit stake ${s.n} (attempt ${attempt})`, [creditIx({ programId: PROGRAM, owner, cfg: keeper, trader }, stakeAddress(PROGRAM, stateKey, s.n), market, s.mint)], tables);
      } catch (e) {
        console.log(`   stake ${s.n}: ${String(e).slice(0, 160)}`);
      }
    }
    await new Promise((r) => setTimeout(r, 1500));
  }
} else if (step === "winnings") {
  const { withdrawWinnings } = await import("../../app/src/tidemark/ix/withdrawWinnings");
  const { createToken2022Account } = await import("../../app/src/tidemark/ata");
  const cash = new PublicKey("CASHx9KJUStyftLFWGvEVf59SGeG9sh5FfcnZMVPCASH");
  await run("withdraw_winnings", [createToken2022Account(owner, owner, cash), withdrawWinnings(owner)]);
} else throw new Error(`unknown step ${step}`);
