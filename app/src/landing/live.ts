/** Live figures for the landing page: Phoenix's recent funding rate and a World market to price the example against. */
import type { WorldMarket } from '../data/types'
import { isCryptoSeries } from '../data/series'
import type { TimeStakeRow } from './results'

export interface LiveRates {
  /** Percent a year paid to SOL shorts on Phoenix over the last 30 days. Null when the history does not cover it. */
  last30Days: number | null
  last90Days: number | null
}

const rate = (v: unknown): number | null => {
  const n = (v as { perYearPercent?: unknown } | null)?.perYearPercent
  return typeof n === 'number' && Number.isFinite(n) ? n : null
}

/** Reads the funding route's reply. Null when it carries neither rate. */
export function parseLiveRates(body: unknown): LiveRates | null {
  const b = (body ?? {}) as Record<string, unknown>
  const out = { last30Days: rate(b.last30Days), last90Days: rate(b.last90Days) }
  return out.last30Days === null && out.last90Days === null ? null : out
}

/** The share of expected funding the program pays up front (its settings on Solana: 5,000 of 10,000). */
export const ADVANCE_SHARE = 0.5

/** What a `days`-day stake pays up front on `deposit` dollars at a yearly rate in percent: the program's share of what those days would earn, to the cent. */
export const advanceAtRate = (deposit: number, perYearPercent: number, days: number): number =>
  Math.round(((deposit * perYearPercent) / 100) * (days / 365) * ADVANCE_SHARE * 100) / 100

/**
 * The example stakes priced at the live 30-day rate. With no live rate, or one that pays shorts nothing,
 * the bundled rows are returned unchanged and `live` is false.
 */
export function stakesAtRate(bundled: TimeStakeRow[], rates: LiveRates | null, deposit: number): { stakes: TimeStakeRow[]; live: boolean } {
  const r = rates?.last30Days ?? null
  if (r === null || r <= 0) return { stakes: bundled, live: false }
  const stakes = bundled.map((s) => ({ ...s, advance: advanceAtRate(deposit, r, s.days) }))
  return stakes.every((s) => s.advance > 0) ? { stakes, live: true } : { stakes: bundled, live: false }
}

/** A Yes price in this range is a long shot: the kind of ticket a small advance is for. */
const LONG_SHOT = { from: 0.03, to: 0.15 }

/**
 * The market the example ticket is priced on, among those still open with a Yes price: a sports long shot,
 * the one closing soonest; with none, the sports market closing soonest; an hourly crypto market only if there is no other.
 */
export function exampleMarket(markets: WorldMarket[], now: number): WorldMarket | null {
  const open = markets.filter((m) => m.yesPrice !== null && m.yesPrice > 0 && m.yesPrice < 1 && (m.closeTime === null || m.closeTime > now))
  const byClose = (a: WorldMarket, b: WorldMarket) => (a.closeTime ?? Infinity) - (b.closeTime ?? Infinity)
  const sport = open.filter((m) => !isCryptoSeries(m.league)).sort(byClose)
  const longShot = sport.find((m) => m.yesPrice! >= LONG_SHOT.from && m.yesPrice! <= LONG_SHOT.to)
  return longShot ?? sport[0] ?? open.sort(byClose)[0] ?? null
}

/** "14.4%": one decimal, as the bundled figures are written. */
export const percent = (n: number): string => `${n.toFixed(1)}%`
