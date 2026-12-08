// The switch rule, as the program applies it (programs/tidemark/src/math.rs
// `lookback` and instructions/switch.rs). Browser-safe, no I/O.

import {
  DAY_INCOMPLETE, DAY_MARKET_STALE, DAY_PRESENT, DAY_SECS, DWELL_SECS, HEDGE_OFF, HEDGE_ON, LOOKBACK_DAYS, MIN_OFF_DAYS,
  type Config, type DayRecord, type VaultState,
} from "./layout.ts";

export interface Lookback {
  /** Consecutive complete days ending yesterday, at most LOOKBACK_DAYS. */
  run: number;
  earned: bigint;
  /** Only when all LOOKBACK_DAYS days are complete and their market index was live. */
  market: bigint | null;
}

const complete = (d: DayRecord) => (d.flags & DAY_PRESENT) !== 0 && (d.flags & DAY_INCOMPLETE) === 0;

export function lookback(days: DayRecord[], today: number): Lookback {
  let run = 0;
  let earned = 0n;
  let market = 0n;
  let live = true;
  for (let k = 1; k <= LOOKBACK_DAYS; k++) {
    const day = today - k;
    if (day < 0) break;
    const rec = days.find((d) => d.day === day && complete(d));
    if (!rec) break;
    run++;
    earned += rec.earned;
    market += rec.market;
    live &&= (rec.flags & DAY_MARKET_STALE) === 0;
  }
  return { run, earned, market: run === LOOKBACK_DAYS && live ? market : null };
}

export type Action = "off" | "on" | "none" | "wait";
export interface Decision {
  action: Action;
  /** Why, in a few words, for the log. */
  reason: "turn off" | "turn on" | "not needed" | "too few readings" | "too few days" | "stale funding" | "dwell" | "not hedged";
}

/** What `switch` would do for this vault at unix time `now`. */
export function switchDecision(v: VaultState, cfg: Pick<Config, "minReadings" | "maxFundingAgeSecs">, now: number): Decision {
  const on = v.hedge === HEDGE_ON;
  const off = v.hedge === HEDGE_OFF;
  if (!on && !off) return { action: "none", reason: "not hedged" };
  if (v.readings.length < cfg.minReadings) return { action: "wait", reason: "too few readings" };
  const seen = lookback(v.days, Math.floor(now / DAY_SECS));
  if (on && seen.run < MIN_OFF_DAYS) return { action: "wait", reason: "too few days" };
  const turnOff = on && seen.earned < 0n;
  const newest = v.readings[v.readings.length - 1];
  const fresh = newest.timestamp >= newest.marketUpdated && newest.timestamp - newest.marketUpdated <= cfg.maxFundingAgeSecs;
  if (!(turnOff || !off || fresh)) return { action: "wait", reason: "stale funding" };
  let turnOn = false;
  if (off && !turnOff) {
    if (seen.market === null) return { action: "wait", reason: "too few days" };
    turnOn = seen.market >= 0n;
  }
  if (!turnOff && !turnOn) return { action: "none", reason: "not needed" };
  if (v.lastSwitch !== 0n && BigInt(now) < v.lastSwitch + BigInt(DWELL_SECS)) return { action: "wait", reason: "dwell" };
  return turnOff ? { action: "off", reason: "turn off" } : { action: "on", reason: "turn on" };
}

/**
 * Lots by which the short is smaller than the SOL, from the newest reading. A stake that clears a debt closes a lot or two
 * more than the SOL it sells strictly needs (a rounding margin), and `hedge` sells them again; so does any drift.
 * Zero when the hedge is off, there is no reading, or the short is not smaller by a whole lot.
 */
export function shortfallLots(v: VaultState, lotsLamports: bigint): number {
  if (v.hedge !== HEDGE_ON || v.readings.length === 0 || lotsLamports <= 0n) return 0;
  const lots = Number(v.solLamports / lotsLamports);
  const short = Math.max(0, -v.readings[v.readings.length - 1].baseLots);
  return Math.max(0, lots - short);
}
