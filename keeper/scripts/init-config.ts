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
const msg = new TransactionMessage({
  payerKey: deployer,
  recentBlockhash: (await conn.getLatestBlockhash("confirmed")).blockhash,
  instructions: [ix],
}).compileToV0Message();
const tx = new VersionedTransaction(msg);
console.log(`\ninit_config transaction (unsigned, ${tx.serialize().length} bytes with empty signature; limit 1232). NOT SENT.`);
console.log(Buffer.from(tx.serialize()).toString("base64"));
