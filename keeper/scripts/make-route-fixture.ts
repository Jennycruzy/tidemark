// Writes the route fixture the program's LiteSVM tests feed to `switch`: the
// stand-in venue's sale and purchase, packed by the same code the keeper uses.
// Accounts are labels, which the Rust test replaces with its own addresses.
//
//   node --experimental-strip-types keeper/scripts/make-route-fixture.ts
import { writeFileSync, mkdirSync } from "node:fs";
import { packRoute, type RouteIx } from "../src/route.ts";

const u64 = (n: bigint) => {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(n);
  return b;
};
const MAX = 0xffffffffffffffffn;
// 150 dollars per SOL in quote lots per SOL.
const PRICE = 150_000_000n;

function venue(buying: boolean): RouteIx {
  const m = (pubkey: string, isWritable: boolean, isSigner = false) => ({ pubkey, isSigner, isWritable });
  const data = Buffer.concat([Buffer.from([0]), u64(MAX), u64(PRICE), ...(buying ? [Buffer.from([1])] : [])]);
  return {
    programId: "VENUE",
    accounts: [
      m("VAULT", true, true),
      m("SINK", true),
      m("POOL_TOKEN", true),
      m("QUOTE", true),
      m("POOL_AUTH", buying),
      m("SPL", false),
      m("SYSTEM", false),
      m("VENUE", false),
    ],
    data: Uint8Array.from(data),
  };
}

const out: Record<string, { bytes: string; accounts: { label: string; writable: boolean }[] }> = {};
for (const [name, buying] of [["sell", false], ["buy", true]] as const) {
  const route = packRoute("VAULT", [venue(buying)]);
  out[name] = {
    bytes: Buffer.from(route.bytes).toString("hex"),
    accounts: route.accounts.map((a) => ({ label: a.pubkey, writable: a.isWritable })),
  };
}
const dir = new URL("../../programs/tidemark/tests/fixtures/route/", import.meta.url);
mkdirSync(dir, { recursive: true });
writeFileSync(new URL("test-venue-routes.json", dir), JSON.stringify(out, null, 2) + "\n");
console.log("wrote", new URL("test-venue-routes.json", dir).pathname);
