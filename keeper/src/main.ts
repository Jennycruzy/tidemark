// Command line entry: reads its settings from the environment, never prints
// the key, runs a pass every minute (or once with --once), and between
// passes credits stakes as soon as their market is decided.
//
//   TIDEMARK_RPC_URL, TIDEMARK_KEYPAIR_PATH, TIDEMARK_PROGRAM_ID, TIDEMARK_SWAP_API_URL,
//   TIDEMARK_LOOKUP_TABLE, TIDEMARK_DRY_RUN, KEEPER_MIN_DEBT_USD (see .env.example)

import { readFileSync } from "node:fs";
import { Connection, Keypair, PublicKey, type VersionedTransaction } from "@solana/web3.js";
import { Keeper, type Chain, type Logger } from "./keeper.ts";

function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
}

export function chainFor(conn: Connection): Chain {
  return {
    async accounts(programId, dataSize) {
      const found = await conn.getProgramAccounts(programId, { filters: [{ dataSize }], commitment: "confirmed" });
      return found.map((f) => ({ pubkey: f.pubkey, data: f.account.data }));
    },
    async account(pubkey) {
      return (await conn.getAccountInfo(pubkey, "confirmed"))?.data ?? null;
    },
    async clock() {
      const slot = await conn.getSlot("confirmed");
      const t = await conn.getBlockTime(slot);
      return { unixTime: t ?? Math.floor(Date.now() / 1000), slot: BigInt(slot) };
    },
    async blockhash() {
      return (await conn.getLatestBlockhash("confirmed")).blockhash;
    },
    async simulate(tx: VersionedTransaction) {
      const r = await conn.simulateTransaction(tx, { sigVerify: false, commitment: "confirmed" });
      return { err: r.value.err, logs: r.value.logs, unitsConsumed: r.value.unitsConsumed, returnData: r.value.returnData as never };
    },
    async lookupTable(key) {
      return (await conn.getAddressLookupTable(key)).value;
    },
    async send(tx: VersionedTransaction) {
      return conn.sendTransaction(tx, { skipPreflight: true, maxRetries: 3 });
    },
  };
}

const log: Logger = {
  info: (m) => console.log(`${new Date().toISOString()} ${m}`),
  warn: (m) => console.warn(`${new Date().toISOString()} WARN ${m}`),
};

async function main() {
  const secret = Uint8Array.from(JSON.parse(readFileSync(need("TIDEMARK_KEYPAIR_PATH"), "utf8")));
  const payer = Keypair.fromSecretKey(secret);
  const conn = new Connection(need("TIDEMARK_RPC_URL"), "confirmed");
  const dryRun = process.env.TIDEMARK_DRY_RUN !== "0";
  const keeper = new Keeper({
    programId: new PublicKey(need("TIDEMARK_PROGRAM_ID")), payer, chain: chainFor(conn), log, dryRun,
    swapApiUrl: process.env.TIDEMARK_SWAP_API_URL || undefined,
    minDebtUsd: process.env.KEEPER_MIN_DEBT_USD ? Number(process.env.KEEPER_MIN_DEBT_USD) : undefined,
    lookupTableAddress: process.env.TIDEMARK_LOOKUP_TABLE ? new PublicKey(process.env.TIDEMARK_LOOKUP_TABLE) : undefined,
  });
  log.info(`keeper for ${payer.publicKey.toBase58()}${dryRun ? " (dry run: nothing is sent)" : ""}`);
  do {
    try {
      await keeper.runOnce();
    } catch (e) {
      log.warn(`pass failed: ${String(e).slice(0, 300)}`);
    }
    if (process.argv.includes("--once")) return;
    // Between passes, watch the markets that stakes are waiting on, every two seconds.
    for (const until = Date.now() + 60_000; Date.now() < until; ) {
      if (keeper.waiting > 0) await keeper.creditDecided();
      await new Promise((r) => setTimeout(r, 2_000));
    }
  } while (true);
}

if (process.argv[1]?.endsWith("main.ts")) await main();
