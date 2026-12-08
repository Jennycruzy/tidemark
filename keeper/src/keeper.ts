// The keeper: for each vault, observe hourly, switch when the rule allows,
// credit decided stakes and rebalance when unhealthy. Every action is
// simulated first; in dry-run mode that is all it does.

import {
  ComputeBudgetProgram, Keypair, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction, type AddressLookupTableAccount,
} from "@solana/web3.js";
import { BENIGN, ERR, NOT_YET, customCode } from "./errors.ts";
import { creditIx, observeIx, hedgeIx, rebalanceIx, stakeAddress, switchIx, addresses } from "./instructions.ts";
import {
  HEDGE_OFF, HEDGE_ON, OBSERVE_INTERVAL, decodeConfig, decodeStake, decodeVault, marketDeterminedAt, stake as stakeLayout, vault as vaultLayout,
  type Config, type VaultState,
} from "./layout.ts";
import { buildRoute, type BuiltRoute } from "./route.ts";
import { shortfallLots, switchDecision } from "./rule.ts";
import { decodeMargin, isWeak, marginViewIx } from "./health.ts";

export interface Simulation {
  err: unknown | null;
  logs?: string[] | null;
  unitsConsumed?: number;
  /** What the last program wrote with set_return_data, as the RPC gives it. */
  returnData?: { data: [string, string] } | null;
}

/** Everything the keeper needs from the network, so tests can stand in for it. */
export interface Chain {
  accounts(programId: PublicKey, dataSize: number): Promise<{ pubkey: PublicKey; data: Uint8Array }[]>;
  account(pubkey: PublicKey): Promise<Uint8Array | null>;
  /** Unix time and slot of the latest block. */
  clock(): Promise<{ unixTime: number; slot: bigint }>;
  blockhash(): Promise<string>;
  simulate(tx: VersionedTransaction): Promise<Simulation>;
  send(tx: VersionedTransaction): Promise<string>;
  /** An address lookup table, or null when it does not exist. */
  lookupTable(key: PublicKey): Promise<AddressLookupTableAccount | null>;
}

export interface Logger {
  info(msg: string): void;
  warn(msg: string): void;
}

export interface KeeperOptions {
  programId: PublicKey;
  payer: Keypair;
  chain: Chain;
  log: Logger;
  dryRun: boolean;
  swapApiUrl?: string;
  /** Address of the table holding Tidemark's shared accounts (see lookupTable.ts). */
  lookupTableAddress?: PublicKey;
  fetchFn?: typeof fetch;
  /** Builds a route; replaced in tests. */
  routeFor?: typeof buildRoute;
  now?: () => number;
  /** A vault that owes less than this many dollars, and is not weak, is left alone. Default 1. */
  minDebtUsd?: number;
}

export type Outcome = "sent" | "dry-run" | "done already" | "not yet" | "skipped" | "failed";

/** Exponential backoff per key, from an injected clock. */
export class Backoff {
  private failures = new Map<string, { n: number; until: number }>();
  private baseSecs: number;
  private maxSecs: number;
  constructor(baseSecs = 30, maxSecs = 3600) {
    this.baseSecs = baseSecs;
    this.maxSecs = maxSecs;
  }
  ready(key: string, now: number): boolean {
    return (this.failures.get(key)?.until ?? 0) <= now;
  }
  fail(key: string, now: number): number {
    const n = (this.failures.get(key)?.n ?? 0) + 1;
    const wait = Math.min(this.baseSecs * 2 ** (n - 1), this.maxSecs);
    this.failures.set(key, { n, until: now + wait });
    return wait;
  }
  ok(key: string): void {
    this.failures.delete(key);
  }
}

const RESEND_AFTER_MS = 6_000;

export class Keeper {
  readonly backoff = new Backoff();
  private cfg?: Config;
  private o: KeeperOptions;
  constructor(o: KeeperOptions) {
    this.o = o;
  }

  private async config(): Promise<Config> {
    if (!this.cfg) {
      const data = await this.o.chain.account(addresses(this.o.programId, PublicKey.default).config);
      if (!data) throw new Error("the program's config account does not exist");
      this.cfg = decodeConfig(data);
    }
    return this.cfg;
  }

  private ownTable?: AddressLookupTableAccount;

  private async tx(ixs: TransactionInstruction[], tableKeys: string[]): Promise<VersionedTransaction> {
    const keys = [...(this.o.lookupTableAddress ? [this.o.lookupTableAddress.toBase58()] : []), ...tableKeys];
    const tables: AddressLookupTableAccount[] = [];
    for (const k of keys) {
      // Tidemark's own table does not change, so it is read once; a route's tables are read every time.
      const own = k === this.o.lookupTableAddress?.toBase58();
      const t = (own && this.ownTable) || (await this.o.chain.lookupTable(new PublicKey(k)));
      if (own && t) this.ownTable = t;
      if (t) tables.push(t);
    }
    const msg = new TransactionMessage({
      payerKey: this.o.payer.publicKey,
      recentBlockhash: await this.o.chain.blockhash(),
      instructions: [ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 }), ...ixs],
    }).compileToV0Message(tables);
    const tx = new VersionedTransaction(msg);
    tx.sign([this.o.payer]);
    return tx;
  }

  /** Simulate, then send unless dry-run. Program errors that mean "already done" count as success. */
  async submit(label: string, ixs: TransactionInstruction[], tableKeys: string[] = []): Promise<Outcome> {
    const tx = await this.tx(ixs, tableKeys);
    const sim = await this.o.chain.simulate(tx);
    if (sim.err) {
      const code = customCode(sim.err);
      if (code !== undefined && BENIGN.has(code)) return "done already";
      if (code !== undefined && NOT_YET.has(code)) return "not yet";
      this.o.log.warn(`${label}: simulation failed (${code ?? JSON.stringify(sim.err).slice(0, 200)})`);
      return "failed";
    }
    if (this.o.dryRun) {
      this.o.log.info(`${label}: would send, ${sim.unitsConsumed ?? "?"} compute units, ${tx.serialize().length} bytes`);
      return "dry-run";
    }
    try {
      const sig = await this.o.chain.send(tx);
      this.o.log.info(`${label}: sent ${sig}`);
      return "sent";
    } catch (e) {
      const code = customCode(String(e));
      if (code !== undefined && BENIGN.has(code)) return "done already";
      if (/already been processed|AlreadyProcessed/i.test(String(e))) return "done already";
      this.o.log.warn(`${label}: send failed (${code ?? String(e).slice(0, 200)})`);
      return "failed";
    }
  }

  /**
   * Rebalance a vault. A healthy vault answers "not needed". One with a debt to clear is refused without a route, and the
   * refusal says how much SOL the sale must cover once the short is closed, so the route is sized from that, then tried again.
   */
  async rebalance(id: string, ctx: Parameters<typeof rebalanceIx>[0], v: VaultState): Promise<Outcome> {
    const plain = [rebalanceIx(ctx)];
    const sim = await this.o.chain.simulate(await this.tx(plain, []));
    const code = sim.err ? customCode(sim.err) : undefined;
    const need = code === ERR.VenueDataInvalid ? debtSaleFromLogs(sim.logs) : null;
    if (need === null || need <= 0n) return this.submit(`${id} rebalance`, plain);

    // The vault owes something and needs a route. A small debt on a healthy vault repairs itself from funding, and the sale
    // costs more than it saves, so it waits; a weak vault or a larger debt is repaired now.
    const margin = await this.margin(ctx);
    const debtUsd = margin && margin.collateral < 0n ? Number(-margin.collateral) / 1e6 : 0;
    const weak = margin ? isWeak(margin, ctx.cfg.minHealthBps) : true;
    const threshold = this.o.minDebtUsd ?? 1;
    if (!weak && debtUsd < threshold) {
      this.o.log.info(`${id}: debt $${debtUsd.toFixed(2)} below threshold, waiting`);
      return "skipped";
    }
    const route = await (this.o.routeFor ?? buildRoute)({
      direction: "sell", amount: need, vault: addresses(this.o.programId, v.owner).authority.toBase58(),
      payer: this.o.payer.publicKey.toBase58(), pinned: ctx.cfg.venues.map((k) => k.toBase58()), apiUrl: this.o.swapApiUrl, fetchFn: this.o.fetchFn,
    });
    return this.submit(`${id} rebalance (selling ${need} lamports of SOL to clear a debt of $${debtUsd.toFixed(2)}${weak ? ", weak" : ""})`, [...setupInstructions(route), rebalanceIx(ctx, route.bytes, route.accounts)], route.lookupTables);
  }

  /** The vault's margin from Phoenix, or null when it cannot be read. */
  private async margin(ctx: Parameters<typeof rebalanceIx>[0]) {
    try {
      const sim = await this.o.chain.simulate(await this.tx([marginViewIx(ctx.cfg, ctx.trader)], []));
      const data = sim.returnData?.data?.[0];
      return data ? decodeMargin(Buffer.from(data, "base64")) : null;
    } catch {
      return null;
    }
  }

  /** One pass over every vault. */
  async runOnce(): Promise<Record<string, Outcome[]>> {
    const { chain, log, programId } = this.o;
    const clock = await chain.clock();
    const cfg = await this.config();
    const results: Record<string, Outcome[]> = {};
    for (const { pubkey, data } of await chain.accounts(programId, vaultLayout.SIZE)) {
      const id = pubkey.toBase58();
      if (!this.backoff.ready(id, clock.unixTime)) {
        log.info(`${id}: backing off`);
        continue;
      }
      try {
        const out = await this.vault(pubkey, decodeVault(data), cfg, clock);
        results[id] = out;
        if (out.includes("failed")) log.warn(`${id}: ${this.backoff.fail(id, clock.unixTime)}s before the next try`);
        else this.backoff.ok(id);
      } catch (e) {
        log.warn(`${id}: ${this.backoff.fail(id, clock.unixTime)}s before the next try after: ${String(e).slice(0, 200)}`);
        results[id] = ["failed"];
      }
    }
    return results;
  }

  /** Stakes holding a position in a market that is still open, by stake address. */
  private linked = new Map<string, { label: string; ix: TransactionInstruction; market: PublicKey; sentAt?: number }>();
  /** Stakes whose market account was closed before they were credited. */
  private missed = new Set<string>();

  /** How many stakes are waiting on a market's decision. */
  get waiting(): number {
    return this.linked.size;
  }

  private async creditIfDecided(key: string, slot?: bigint, markets?: Map<string, Uint8Array | null>): Promise<Outcome | undefined> {
    const s = this.linked.get(key);
    if (!s) return undefined;
    // Stakes on the same market share one read of it.
    const mk = s.market.toBase58();
    const market = markets?.has(mk) ? markets.get(mk)! : await this.o.chain.account(s.market);
    markets?.set(mk, market);
    if (!market) {
      this.linked.delete(key);
      this.missed.add(key);
      this.o.log.warn(`${s.label}: the market account is closed, so the stake can no longer be credited`);
      return undefined;
    }
    const at = marketDeterminedAt(market);
    if (at === 0n || (slot !== undefined && at > slot)) return undefined;
    // A credit that was just sent is given a few seconds to land before it is tried again.
    const now = (this.o.now ?? Date.now)();
    if (s.sentAt !== undefined && now - s.sentAt < RESEND_AFTER_MS) return undefined;
    const sent = await this.submit(s.label, [s.ix]);
    if (sent === "sent") s.sentAt = now;
    if (sent === "done already") this.linked.delete(key);
    return sent;
  }

  /**
   * Credit every waiting stake whose market has been decided. World closes a short market's account seconds
   * after the decision, so this runs between the minute passes. A future decision slot is refused by the program.
   */
  async creditDecided(): Promise<Outcome[]> {
    const out: Outcome[] = [];
    const markets = new Map<string, Uint8Array | null>();
    for (const key of [...this.linked.keys()]) {
      try {
        const sent = await this.creditIfDecided(key, undefined, markets);
        if (sent) out.push(sent);
      } catch (e) {
        this.o.log.warn(`credit check failed: ${String(e).slice(0, 200)}`);
      }
    }
    return out;
  }

  /** The reading each vault was last hedged on, so a hedge is not repeated until a newer reading is recorded. */
  private hedgedAt = new Map<string, number>();

  private async vault(state: PublicKey, v: VaultState, cfg: Config, clock: { unixTime: number; slot: bigint }): Promise<Outcome[]> {
    const ctx = { programId: this.o.programId, owner: v.owner, cfg, trader: v.trader };
    const id = state.toBase58();
    const out: Outcome[] = [];

    if (v.readings.length === 0 || clock.unixTime - Number(v.lastObserved) >= OBSERVE_INTERVAL) {
      out.push(await this.submit(`${id} observe`, [observeIx(ctx)]));
    }

    const d = switchDecision(v, cfg, clock.unixTime);
    if (d.action === "off" || d.action === "on") {
      const off = d.action === "off";
      const amount = off ? v.solLamports : BigInt(v.readings[v.readings.length - 1].quoteLots);
      if (amount <= 0n) {
        out.push("skipped");
      } else {
        const route = await (this.o.routeFor ?? buildRoute)({
          direction: off ? "sell" : "buy", amount, vault: addresses(this.o.programId, v.owner).authority.toBase58(),
          payer: this.o.payer.publicKey.toBase58(), pinned: cfg.venues.map((k) => k.toBase58()), apiUrl: this.o.swapApiUrl, fetchFn: this.o.fetchFn,
        });
        out.push(await this.submit(`${id} switch ${d.action}`, [...setupInstructions(route), switchIx(ctx, route.bytes, route.accounts)], route.lookupTables));
      }
    } else {
      this.o.log.info(`${id}: no switch (${d.reason})`);
    }

    // The shortfall is read from the newest reading, so one hedge per reading: the next reading shows whether it took.
    const under = shortfallLots(v, cfg.lotsLamports);
    const reading = v.readings.length > 0 ? Number(v.readings[v.readings.length - 1].timestamp) : 0;
    if (under >= 1 && this.hedgedAt.get(id) !== reading) {
      const sent = await this.submit(`${id} hedge (the short is ${under} lot(s) smaller than the SOL)`, [hedgeIx(ctx)]);
      if (sent !== "failed") this.hedgedAt.set(id, reading);
      out.push(sent);
    }

    for (let n = 0; n < v.stakeCount; n++) {
      const sk = stakeAddress(this.o.programId, state, n);
      const sd = await this.o.chain.account(sk);
      if (!sd || sd.length !== stakeLayout.SIZE) continue;
      const s = decodeStake(sd);
      const key = sk.toBase58();
      if (s.status !== stakeLayout.LINKED) {
        this.linked.delete(key);
        continue;
      }
      if (this.missed.has(key)) continue;
      this.linked.set(key, { label: `${id} credit stake ${n}`, ix: creditIx(ctx, sk, s.market, s.mint), market: s.market });
      const sent = await this.creditIfDecided(key, clock.slot);
      if (sent) out.push(sent);
    }

    // A vault that is healthy answers "not needed"; one with a debt needs a route sized by Phoenix's own numbers.
    if (v.hedge === HEDGE_ON || v.hedge === HEDGE_OFF) {
      const r = await this.rebalance(id, ctx, v);
      if (r !== "done already" && r !== "not yet") out.push(r);
    }
    return out;
  }
}

/** How many lamports of SOL the program says a refused debt-clearing instruction must sell, from the simulation's logs. */
export function debtSaleFromLogs(logs: string[] | null | undefined): bigint | null {
  for (const l of logs ?? []) {
    const m = /debt sale needs (\d+) lamports/.exec(l);
    if (m) return BigInt(m[1]);
  }
  return null;
}

function setupInstructions(route: BuiltRoute): TransactionInstruction[] {
  return route.setup.map(
    (s) =>
      new TransactionInstruction({
        programId: new PublicKey(s.programId),
        keys: s.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
        data: Buffer.from(s.data),
      }),
  );
}
