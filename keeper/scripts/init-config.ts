// Builds, and only prints, the init_config transaction with the proposed
// mainnet settings. It reads Phoenix's addresses from mainnet with read-only
// calls and never sends anything.
//
//   TIDEMARK_RPC_URL=... TIDEMARK_DEPLOYER=<upgrade authority> TIDEMARK_PAUSE_KEY=<pause key> \
//     node --experimental-strip-types keeper/scripts/init-config.ts
//
// TIDEMARK_PROGRAM_ID is optional (defaults to the id built into the program).

import { Connection, PublicKey, TransactionMessage, VersionedTransaction } from "@solana/web3.js";
import { MAINNET, MAINNET_VENUES, initConfigIx, settingsFrom } from "../src/initConfig.ts";
import { readPins } from "../src/pins.ts";

const need = (n: string) => {
  const v = process.env[n];
  if (!v) throw new Error(`${n} is not set`);
  return new PublicKey(v);
};
const programId = new PublicKey(process.env.TIDEMARK_PROGRAM_ID ?? "xwcaDqNyaGQaaHyGC1UMm1qw8k5RTTTJEPrUtoukg57");
const deployer = need("TIDEMARK_DEPLOYER");
const pauseKey = need("TIDEMARK_PAUSE_KEY");
const conn = new Connection(process.env.TIDEMARK_RPC_URL ?? "https://api.mainnet-beta.solana.com", "confirmed");

const { pins, checked } = await readPins(conn);
console.log("Pinned accounts read from mainnet:");
for (const c of checked) console.log(`  ${c.name.padEnd(22)} ${c.address}  owner ${c.owner ?? "(no account)"}  ${c.bytes ?? "-"} bytes`);
console.log(`  tick size ${pins.tickSize}, lot ${pins.lotsLamports} lamports, asset id ${pins.assetId}`);
console.log("\nRoute programs pinned:");
for (const v of MAINNET_VENUES) console.log(`  ${v.toBase58()}`);
console.log("\nSettings:");
for (const [k, s] of Object.entries(MAINNET)) console.log(`  ${k.padEnd(18)} ${String(s.value).padStart(12)}   ${s.why}`);

const ix = initConfigIx({ programId, deployer, pauseKey, pins, venues: MAINNET_VENUES, settings: settingsFrom(MAINNET) });

// Read every field back out of the instruction bytes that will be signed, so what is printed is what is sent.
const d = ix.data;
const u16 = (at: number) => d.readUInt16LE(at);
const fields: [string, string][] = [
  ["pause key", new PublicKey(d.subarray(55, 87)).toBase58()],
  ["tolerance_bps", String(u16(5))], ["band_bps", String(u16(7))], ["min_deposit (lamports)", String(d.readBigUInt64LE(9))],
  ["tick_size", String(d.readBigUInt64LE(17))], ["lots_lamports", String(d.readBigUInt64LE(25))], ["asset_id", String(d.readUInt32LE(33))],
  ["haircut_bps", String(u16(37))], ["max_stake_bps", String(u16(39))], ["min_days", String(u16(41))], ["max_days", String(u16(43))],
  ["min_readings", String(u16(45))], ["funding_age_minutes", String(u16(47))], ["stop_bps", String(u16(49))],
  ["min_health_bps", String(u16(51))], ["reserve_bps", String(u16(53))],
  ["route programs", String(d[3])], ["trader index accounts", String(d[1])], ["trader buffer accounts", String(d[2])],
];
console.log("\nEvery field as it is encoded in the transaction (this is what gets signed):");
for (const [k, v] of fields) console.log(`  ${k.padEnd(24)} ${v}`);
console.log(`  deployer (signer)        ${deployer.toBase58()}`);
console.log(`  program                  ${programId.toBase58()}`);
const msg = new TransactionMessage({
  payerKey: deployer,
  recentBlockhash: (await conn.getLatestBlockhash("confirmed")).blockhash,
  instructions: [ix],
}).compileToV0Message();
const tx = new VersionedTransaction(msg);
console.log(`\ninit_config transaction (unsigned, ${tx.serialize().length} bytes with empty signature; limit 1232). NOT SENT.`);
console.log(Buffer.from(tx.serialize()).toString("base64"));
