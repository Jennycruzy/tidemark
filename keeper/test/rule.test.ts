import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync } from "node:fs";
import { decodeConfig, decodeVault, type DayRecord } from "../src/layout.ts";
import { lookback, shortfallLots, switchDecision } from "../src/rule.ts";

const dir = (p: string) => new URL(`./fixtures/${p}`, import.meta.url);
const hex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));

describe("lookback arithmetic shared with the program", () => {
  const cases = JSON.parse(readFileSync(dir("../../../programs/tidemark/tests/fixtures/lookback/cases.json"), "utf8"));
  for (const c of cases) {
    it(c.name, () => {
      const days: DayRecord[] = c.days
        .filter((d: { flags: number }) => d.flags & 1)
        .map((d: { day: number; flags: number; earned: number; market: number }) => ({ day: d.day, flags: d.flags, earned: BigInt(d.earned), market: BigInt(d.market) }));
      const got = lookback(days, c.today);
      expect(got.run).toBe(c.expect.run);
      expect(got.earned).toBe(BigInt(c.expect.earned));
      expect(got.market === null ? null : Number(got.market)).toBe(c.expect.market);
    });
  }
});

describe("switch decisions on vault accounts captured from the program's tests", () => {
  const files = readdirSync(dir("vaults/")).filter((f) => f.endsWith(".json"));
  it("has fixtures", () => expect(files.length).toBeGreaterThanOrEqual(6));
  for (const f of files) {
    const fx = JSON.parse(readFileSync(dir(`vaults/${f}`), "utf8"));
    it(`${fx.name}: ${fx.expect.action} (${fx.expect.reason})`, () => {
      const v = decodeVault(hex(fx.vault));
      const cfg = decodeConfig(hex(fx.config));
      const d = switchDecision(v, cfg, fx.now);
      expect({ action: d.action, reason: d.reason }).toEqual(fx.expect);
    });
  }
});

describe("the short being smaller than the SOL", () => {
  const base = { hedge: 1, solLamports: 998_000_000n, readings: [{ timestamp: 1, baseLots: -97, quoteLots: 0n, funding: 0n, marketFunding: 0n, marketUpdated: 1 }] } as never;
  it("counts whole lots from the newest reading", () => expect(shortfallLots(base, 10_000_000n)).toBe(2));
  it("is zero when the short is as large as the SOL", () => expect(shortfallLots({ ...(base as object), solLamports: 970_000_000n } as never, 10_000_000n)).toBe(0));
  it("is zero when the short is larger", () => expect(shortfallLots({ ...(base as object), solLamports: 500_000_000n } as never, 10_000_000n)).toBe(0));
  it("is zero with the hedge off or no reading", () => {
    expect(shortfallLots({ ...(base as object), hedge: 2 } as never, 10_000_000n)).toBe(0);
    expect(shortfallLots({ ...(base as object), readings: [] } as never, 10_000_000n)).toBe(0);
  });
});
