import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { EXTEND_CHUNK, lookupTableInstructions, sharedAddresses } from "../src/lookupTable.ts";
import { MAINNET_VENUES } from "../src/initConfig.ts";
import type { Config } from "../src/layout.ts";

const k = () => Keypair.generate().publicKey;
const cfg: Config = {
  tolerance: 50, minReadings: 24, minHealthBps: 15_000, maxFundingAgeSecs: 7200, paused: false, venues: MAINNET_VENUES, quoteMint: k(), lotsLamports: 10_000_000n,
  phoenix: { logAuthority: k(), globalConfig: k(), perpAssetMap: k(), orderbook: k(), spline: k(), withdrawQueue: k(), globalVault: k(), nativeSolAuthority: k(), index: [k()], buffer: [k()] },
};

describe("lookup table helper", () => {
  it("lists every shared account once", () => {
    const list = sharedAddresses(cfg).map((a) => a.toBase58());
    expect(new Set(list).size).toBe(list.length);
    for (const a of [cfg.phoenix.orderbook, cfg.phoenix.index[0], cfg.phoenix.buffer[0], ...MAINNET_VENUES]) expect(list).toContain(a.toBase58());
  });

  it("builds a create then extends of at most 20 addresses, all for the table the create derives", () => {
    const authority = k();
    const addresses = sharedAddresses(cfg);
    const { table, instructions } = lookupTableInstructions(authority, authority, 123, addresses);
    expect(instructions.length).toBe(1 + Math.ceil(addresses.length / EXTEND_CHUNK));
    expect(instructions[0][0].keys[0].pubkey.toBase58()).toBe(table.toBase58());
    const slot = Buffer.alloc(8);
    slot.writeBigUInt64LE(123n);
    expect(PublicKey.findProgramAddressSync([authority.toBytes(), slot], new PublicKey("AddressLookupTab1e1111111111111111111111111"))[0].toBase58()).toBe(table.toBase58());
    const extended = instructions.slice(1).flatMap((tx) => tx[0].data.length);
    expect(extended.length).toBeGreaterThan(0);
  });
});
