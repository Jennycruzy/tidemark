import { describe, expect, it } from "vitest";
import { Keypair, PublicKey } from "@solana/web3.js";
import { MAINNET, MAINNET_VENUES, MAX_RESERVE_BPS, initConfigIx, settingsFrom, type Pins } from "../src/initConfig.ts";
import { config } from "../src/layout.ts";

const k = () => Keypair.generate().publicKey;
const pins: Pins = {
  quoteMint: k(), perpAssetMap: k(), orderbook: k(), spline: k(), withdrawQueue: k(), globalConfig: k(), logAuthority: k(), globalVault: k(), nativeSolAuthority: k(),
  index: [k()], buffer: [k()], tickSize: 100n, lotsLamports: 10_000_000n, assetId: 0,
};
const input = { programId: k(), deployer: k(), pauseKey: k(), pins, venues: MAINNET_VENUES, settings: settingsFrom(MAINNET) };

describe("init_config", () => {
  it("has the data length the program expects: 54 fixed bytes then 32 per key", () => {
    const ix = initConfigIx(input);
    expect(ix.data.length).toBe(1 + 54 + 32 * (10 + MAINNET_VENUES.length + 1 + 1));
    expect(ix.data[0]).toBe(0);
    expect([ix.data[1], ix.data[2], ix.data[3]]).toEqual([1, 1, MAINNET_VENUES.length]);
  });

  it("puts each setting where the program reads it", () => {
    const d = initConfigIx(input).data.subarray(1);
    expect(d.readUInt16LE(4)).toBe(MAINNET.toleranceBps.value);
    expect(d.readUInt16LE(6)).toBe(MAINNET.bandBps.value);
    expect(d.readBigUInt64LE(8)).toBe(MAINNET.minDeposit.value);
    expect(d.readBigUInt64LE(16)).toBe(100n);
    expect(d.readBigUInt64LE(24)).toBe(10_000_000n);
    expect([36, 38, 40, 42, 44, 46, 48, 50, 52].map((at) => d.readUInt16LE(at))).toEqual([
      MAINNET.haircutBps.value, MAINNET.maxStakeBps.value, MAINNET.minDays.value, MAINNET.maxDays.value, MAINNET.minReadings.value,
      MAINNET.fundingAgeMinutes.value, MAINNET.stopBps.value, MAINNET.minHealthBps.value, MAINNET.reserveBps.value,
    ]);
    expect(new PublicKey(d.subarray(54, 86)).toBase58()).toBe(input.pauseKey.toBase58());
  });

  it("is the config account's size once the program stores it", () => {
    expect(config.SIZE).toBe(932);
  });

  it("keeps every proposed value inside the program's limits", () => {
    const s = settingsFrom(MAINNET);
    expect(s.reserveBps).toBeLessThanOrEqual(MAX_RESERVE_BPS);
    expect(s.toleranceBps).toBeGreaterThanOrEqual(1);
    expect(s.toleranceBps).toBeLessThanOrEqual(1000);
    expect(s.bandBps).toBeLessThanOrEqual(2000);
    expect(s.minDeposit).toBeGreaterThanOrEqual(50_000_000n);
    expect(s.minReadings).toBeLessThanOrEqual(168);
    expect(s.maxStakeBps).toBeLessThanOrEqual(2000);
    expect(s.minHealthBps).toBeGreaterThan(10_000);
    expect(s.stopBps).toBeLessThanOrEqual(9000);
    expect(s.maxDays).toBeGreaterThanOrEqual(s.minDays);
    expect(MAINNET_VENUES.length).toBeLessThanOrEqual(8);
  });

  it("refuses a reserve above the program's cap", () => {
    expect(() => initConfigIx({ ...input, settings: { ...input.settings, reserveBps: 201 } })).toThrow(/reserve/);
  });
});
