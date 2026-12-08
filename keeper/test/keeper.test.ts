import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { AddressLookupTableAccount, Keypair, PublicKey, type VersionedTransaction } from "@solana/web3.js";
import { Backoff, Keeper, type Chain, type Simulation } from "../src/keeper.ts";
import { addresses, stakeAddress } from "../src/instructions.ts";
import { decodeVault } from "../src/layout.ts";
import { assembleRoute, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM, JUPITER_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM } from "../src/route.ts";

const fixture = (p: string) => JSON.parse(readFileSync(new URL(`./fixtures/${p}`, import.meta.url), "utf8"));
const hex = (s: string) => Uint8Array.from(Buffer.from(s, "hex"));
const PROGRAM = new PublicKey("4ujWGJb3KvEy4hr1Sp3QtqKRtf5ZJN3dEUPmcmcCN3S2");
const sell = fixture("jupiter-sell.json");
const buy = fixture("jupiter-buy.json");
const HEDGE_TAG = 3;
const CREDIT_TAG = 10;
const PINNED = [SYSTEM_PROGRAM, TOKEN_PROGRAM, JUPITER_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM];

const tagOf = (tx: VersionedTransaction) => {
  const ixs = tx.message.compiledInstructions;
  return ixs[ixs.length - 1].data[0];
};

const MARKET = new PublicKey("HfvWgfnVRbr9hPitS8HwFsGNQmqbioEQ59ZUeqVsoJ2L");
const MINT = new PublicKey("5UhEn8SRBpTcDTbtwXA5ojBoHeLVJd34Gj4Rf9qaWbjK");
/** A World market's bytes as far as the keeper reads them: the slot it was decided at, zero while open. */
const marketBytes = (decidedAt: bigint) => {
  const b = new Uint8Array(320);
  new DataView(b.buffer).setBigUint64(176, decidedAt, true);
  return b;
};

function setup(name: string, opts: { dryRun?: boolean; ahead?: number; sim?: (tag: number) => Simulation; moreSol?: bigint; linkedStake?: boolean } = {}) {
  const fx = fixture(`vaults/${name}.json`);
  if (opts.linkedStake) {
    const bytes = hex(fx.vault);
    new DataView(bytes.buffer).setUint32(104, 1, true);
    fx.vault = Buffer.from(bytes).toString("hex");
  }
  // The market account as the chain holds it: open, decided, or closed (null).
  const world: { market: Uint8Array | null } = { market: marketBytes(0n) };
  if (opts.moreSol) {
    // The vault holds more SOL than its newest reading shows short, as after a stake that cleared a debt.
    const bytes = hex(fx.vault);
    const view = new DataView(bytes.buffer);
    view.setBigUint64(72, view.getBigUint64(72, true) + opts.moreSol, true);
    fx.vault = Buffer.from(bytes).toString("hex");
  }
  const v = decodeVault(hex(fx.vault));
  const { state, config } = addresses(PROGRAM, v.owner);
  const sent: number[] = [];
  const simulated: number[] = [];
  const lines: string[] = [];
  let now = fx.now + (opts.ahead ?? 0);
  const chain: Chain = {
    async accounts() { return [{ pubkey: state, data: hex(fx.vault) }]; },
    async account(k) {
      if (k.equals(config)) return hex(fx.config);
      if (opts.linkedStake && k.equals(stakeAddress(PROGRAM, state, 0))) {
        const b = new Uint8Array(168);
        b[0] = 3;
        b[2] = 1;
        b.set(MINT.toBytes(), 88);
        b.set(MARKET.toBytes(), 120);
        return b;
      }
      if (opts.linkedStake && k.equals(MARKET)) return world.market;
      return null;
    },
    async clock() { return { unixTime: now, slot: 1000n }; },
    async blockhash() { return "11111111111111111111111111111111"; },
    async simulate(tx) { const t = tagOf(tx); simulated.push(t); return opts.sim?.(t) ?? (t === 12 ? { err: { InstructionError: [1, { Custom: 6042 }] } } : { err: null, unitsConsumed: 100_000 }); },
    async lookupTable(k) {
      // A table holding every account of the real route that is not a signer, standing in for the router's own.
      const rs = [["sell", sell], ["buy", buy]].map(([d, f]) => assembleRoute({ direction: d as "sell" | "buy", amount: 1n, vault: sell.user, payer: "11111111111111111111111111111111", pinned: PINNED }, f.instructions, f.quote));
      const addrs = [...new Set(rs.flatMap((r) => r.accounts.filter((a) => !a.isSigner).map((a) => a.pubkey)))].map((a) => new PublicKey(a));
      return new AddressLookupTableAccount({ key: k, state: { deactivationSlot: BigInt("18446744073709551615"), lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, authority: undefined, addresses: addrs } });
    },
    async send(tx) { sent.push(tagOf(tx)); return "sig"; },
  };
  const payer = Keypair.generate();
  const routeFor = (async (i: { direction: "sell" | "buy"; amount: bigint; vault: string; payer: string; pinned: string[] }) =>
    assembleRoute({ ...i, vault: sell.user, pinned: PINNED }, i.direction === "sell" ? sell.instructions : buy.instructions, i.direction === "sell" ? sell.quote : buy.quote)) as never;
  const keeper = new Keeper({
    lookupTableAddress: Keypair.generate().publicKey,
    programId: PROGRAM, payer, chain, dryRun: opts.dryRun ?? false, routeFor,
    log: { info: (m) => lines.push(m), warn: (m) => lines.push(`WARN ${m}`) },
  });
  return { keeper, sent, simulated, lines, payer, advance: (s: number) => (now += s), state, world };
}

describe("keeper decisions on vaults captured from the program's tests", () => {
  it("switches a vault off once it has lost money for seven days, and does not observe twice in an hour", async () => {
    const t = setup("off_after_seven_days_of_losses");
    const r = await t.keeper.runOnce();
    expect(t.sent).toEqual([7]);
    expect(Object.values(r)[0]).toEqual(["sent"]);
  });

  it("credits a stake between passes as soon as its market is decided, and only once", async () => {
    const t = setup("positive_funding", { linkedStake: true });
    await t.keeper.runOnce();
    expect(t.keeper.waiting).toBe(1);
    expect(await t.keeper.creditDecided()).toEqual([]);
    expect(t.sent).not.toContain(CREDIT_TAG);

    t.world.market = marketBytes(900n);
    expect(await t.keeper.creditDecided()).toEqual(["sent"]);
    // Sent a moment ago: the next check does not send a second one.
    expect(await t.keeper.creditDecided()).toEqual([]);
    expect(t.sent.filter((x) => x === CREDIT_TAG)).toHaveLength(1);
  });

  it("stops waiting on a stake whose market account was closed before it was credited, and says so", async () => {
    const t = setup("positive_funding", { linkedStake: true });
    await t.keeper.runOnce();
    t.world.market = null;
    expect(await t.keeper.creditDecided()).toEqual([]);
    expect(t.keeper.waiting).toBe(0);
    expect(t.lines.some((l) => l.startsWith("WARN") && l.includes("market account is closed"))).toBe(true);
    await t.keeper.runOnce();
    expect(t.keeper.waiting).toBe(0);
    expect(t.sent).not.toContain(CREDIT_TAG);
  });

  it("hedges a short that is smaller than the SOL once per reading, not on every pass", async () => {
    const t = setup("positive_funding", { moreSol: 20_000_000n });
    await t.keeper.runOnce();
    await t.keeper.runOnce();
    await t.keeper.runOnce();
    expect(t.sent.filter((tag) => tag === HEDGE_TAG)).toHaveLength(1);
    expect(t.lines.join("\n")).toContain("smaller than the SOL");
  });

  it("observes first when an hour has passed", async () => {
    const t = setup("positive_funding", { ahead: 3700 });
    await t.keeper.runOnce();
    expect(t.sent).toEqual([4]);
  });

  it("leaves a healthy, profitable vault alone", async () => {
    const t = setup("positive_funding");
    await t.keeper.runOnce();
    expect(t.sent).toEqual([]);
    expect(t.lines.join("\n")).toContain("no switch (not needed)");
  });

  it("waits while there are too few readings, too few days, a stale index or a dwell", async () => {
    for (const name of ["few_readings", "six_days", "on_needs_thirty_days", "stalled_index", "dwell_after_switching_on"]) {
      const t = setup(name);
      await t.keeper.runOnce();
      expect(t.sent, name).toEqual([]);
    }
  });

  it("switches a vault back on after a month of market funding", async () => {
    const t = setup("on_after_a_month");
    await t.keeper.runOnce();
    expect(t.sent).toEqual([7]);
  });

  it("does not turn the hedge on while the month's market funding is negative", async () => {
    const t = setup("market_still_negative");
    await t.keeper.runOnce();
    expect(t.sent).toEqual([]);
  });
});

describe("rebalance with a debt", () => {
  it("sizes the route from the sale the program asks for, then sends the rebalance with it", async () => {
    let rebalances = 0;
    const asked: bigint[] = [];
    const t = setup("positive_funding", {
      sim: (tag) => {
        if (tag !== 12) return { err: null, unitsConsumed: 100_000 };
        rebalances += 1;
        return rebalances === 1
          ? { err: { InstructionError: [0, { Custom: 6014 }] }, logs: ["Program log: tidemark: debt sale needs 521937 lamports"] }
          : { err: null, unitsConsumed: 900_000 };
      },
    });
    const original = t.keeper["o"].routeFor!;
    t.keeper["o"].routeFor = (async (i: { amount: bigint }) => { asked.push(i.amount); return (original as never as (x: unknown) => unknown)(i); }) as never;
    await t.keeper.runOnce();
    expect(asked).toEqual([521937n]);
    expect(t.sent).toEqual([12]);
    expect(rebalances).toBe(2);
  });

  it("leaves a vault that needs no rebalance alone", async () => {
    const t = setup("positive_funding");
    await t.keeper.runOnce();
    expect(t.sent).toEqual([]);
  });
});

function marginAnswer(collateral: bigint, effective: bigint, maintenance: bigint): { data: [string, string] } {
  const b = Buffer.alloc(112);
  b.writeBigUInt64LE(10_763_422_365_346_899_263n, 0);
  b.writeBigInt64LE(collateral, 16);
  b.writeBigInt64LE(effective, 24);
  b.writeBigUInt64LE(maintenance, 56);
  return { data: [b.toString("base64"), "base64"] };
}

describe("small debts wait, weak vaults and large debts are repaired", () => {
  const owes = (collateral: bigint, effective: bigint, maintenance: bigint) => {
    let rebalances = 0;
    const asked: bigint[] = [];
    const t = setup("positive_funding", {
      sim: (tag) => {
        if (tag === 178) return { err: null, returnData: marginAnswer(collateral, effective, maintenance) };
        if (tag !== 12) return { err: null, unitsConsumed: 100_000 };
        rebalances += 1;
        return rebalances === 1
          ? { err: { InstructionError: [0, { Custom: 6014 }] }, logs: ["Program log: tidemark: debt sale needs 364518 lamports"] }
          : { err: null, unitsConsumed: 900_000 };
      },
    });
    const original = t.keeper["o"].routeFor!;
    t.keeper["o"].routeFor = (async (i: { amount: bigint }) => { asked.push(i.amount); return (original as never as (x: unknown) => unknown)(i); }) as never;
    return { t, asked };
  };

  it("waits when a healthy vault owes two cents", async () => {
    const { t, asked } = owes(-20_000n, 60_000_000n, 20_000_000n);
    await t.keeper.runOnce();
    expect(t.sent).toEqual([]);
    expect(asked).toEqual([]);
    expect(t.lines.join("\n")).toContain("debt $0.02 below threshold, waiting");
  });

  it("repairs a healthy vault that owes more than the threshold", async () => {
    const { t, asked } = owes(-2_000_000n, 60_000_000n, 20_000_000n);
    await t.keeper.runOnce();
    expect(asked).toEqual([364518n]);
    expect(t.sent).toEqual([12]);
  });

  it("repairs a weak vault however small the debt", async () => {
    // effective collateral 1.2 times maintenance margin, under the 1.5 minimum
    const { t, asked } = owes(-20_000n, 24_000_000n, 20_000_000n);
    await t.keeper.runOnce();
    expect(asked).toEqual([364518n]);
    expect(t.sent).toEqual([12]);
  });

  it("repairs a liquidatable vault", async () => {
    const m = marginAnswer(-20_000n, 60_000_000n, 20_000_000n);
    const raw = Buffer.from(m.data[0], "base64");
    raw[14] = 1;
    let n = 0;
    const t = setup("positive_funding", {
      sim: (tag) => {
        if (tag === 178) return { err: null, returnData: { data: [raw.toString("base64"), "base64"] } };
        if (tag !== 12) return { err: null, unitsConsumed: 100_000 };
        return ++n === 1 ? { err: { InstructionError: [0, { Custom: 6014 }] }, logs: ["Program log: tidemark: debt sale needs 364518 lamports"] } : { err: null, unitsConsumed: 900_000 };
      },
    });
    await t.keeper.runOnce();
    expect(t.sent).toEqual([12]);
  });
});

describe("dry run, duplicates and errors", () => {
  it("simulates and sends nothing in dry-run", async () => {
    const t = setup("off_after_seven_days_of_losses", { dryRun: true });
    const r = await t.keeper.runOnce();
    expect(t.sent).toEqual([]);
    expect(t.simulated).toContain(7);
    expect(Object.values(r)[0]).toEqual(["dry-run"]);
    expect(t.lines.join("\n")).toMatch(/would send, 100000 compute units, \d+ bytes/);
  });

  it("treats the program's own duplicate errors as done", async () => {
    for (const code of [6010, 6027, 6039, 6043]) {
      const t = setup("off_after_seven_days_of_losses", { sim: (tag) => (tag === 12 ? { err: { InstructionError: [1, { Custom: 6042 }] } } : { err: { InstructionError: [1, { Custom: code }] } }) });
      const r = await t.keeper.runOnce();
      expect(t.sent).toEqual([]);
      expect(Object.values(r)[0]).toEqual(["done already"]);
    }
  });

  it("backs off after a failure and tries again once the wait is over", async () => {
    let fail = true;
    const t = setup("off_after_seven_days_of_losses", { sim: (tag) => (tag === 7 && fail ? { err: { InstructionError: [1, { Custom: 6013 }] } } : tag === 12 ? { err: { InstructionError: [1, { Custom: 6042 }] } } : { err: null }) });
    await t.keeper.runOnce();
    expect(t.sent).toEqual([]);
    const calls = t.simulated.length;
    await t.keeper.runOnce();
    expect(t.simulated.length, "no calls while backing off").toBe(calls);
    fail = false;
    t.advance(40);
    await t.keeper.runOnce();
    expect(t.sent).toEqual([7]);
  });

  it("never writes the key into its log", async () => {
    const t = setup("off_after_seven_days_of_losses", { sim: () => ({ err: { InstructionError: [1, { Custom: 6013 }] } }) });
    await t.keeper.runOnce();
    const text = t.lines.join("\n");
    const secret = t.payer.secretKey;
    expect(text).not.toContain(Buffer.from(secret).toString("hex"));
    expect(text).not.toContain(Buffer.from(secret).toString("base64"));
    expect(text).not.toContain(JSON.stringify(Array.from(secret)));
    expect(text).not.toContain(Buffer.from(secret.slice(0, 32)).toString("hex"));
  });
});

describe("Backoff", () => {
  it("doubles the wait up to a ceiling and forgets on success", () => {
    const b = new Backoff(30, 100);
    expect([b.fail("a", 0), b.fail("a", 0), b.fail("a", 0), b.fail("a", 0)]).toEqual([30, 60, 100, 100]);
    expect(b.ready("a", 99)).toBe(false);
    expect(b.ready("a", 100)).toBe(true);
    b.ok("a");
    expect(b.fail("a", 0)).toBe(30);
  });
});
