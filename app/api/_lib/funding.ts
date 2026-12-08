import type { ApiRequest, ApiResponse } from './world.js'

const PHOENIX_RATES = 'https://perp-api.phoenix.trade/v1/funding/SOL/rates'
const TIMEOUT_MS = 10_000
const HOUR = 3600
const DAY = 86_400
const HOURS_PER_YEAR = 8760
/** Phoenix answers long windows in one call when asked; if it does not, the history is read in windows of this many days. */
const WINDOW_DAYS = 6
const CACHE_MS = 60 * 60 * 1000

/** One hourly funding payment: unix seconds and the rate for that hour, in percent. */
export type RatePoint = [time: number, percent: number]

export interface WindowRate {
  /** What a short was paid, in percent a year, at the average hourly rate of the window. */
  perYearPercent: number
  /** Hourly payments the average is made of. */
  hours: number
}
export interface FundingRates {
  /** Unix seconds of the newest payment read. */
  asOf: number
  last30Days: WindowRate | null
  last90Days: WindowRate | null
}

/** Reads Phoenix's reply defensively: rows without a time or a number are dropped. Times may be unix seconds or ISO text. */
export function parseRates(body: unknown): RatePoint[] {
  const rows = (body as { rates?: unknown } | null)?.rates
  if (!Array.isArray(rows)) return []
  const out: RatePoint[] = []
  for (const r of rows as Record<string, unknown>[]) {
    const raw = r?.timestamp
    const t = typeof raw === 'number' ? raw : typeof raw === 'string' ? (/^\d+$/.test(raw) ? Number(raw) : Date.parse(raw) / 1000) : NaN
    const v = typeof r?.fundingRatePercentage === 'string' && r.fundingRatePercentage !== '' ? Number(r.fundingRatePercentage) : typeof r?.fundingRatePercentage === 'number' ? r.fundingRatePercentage : NaN
    if (!Number.isFinite(t) || !Number.isFinite(v)) continue
    out.push([Math.floor(t > 1e11 ? t / 1000 : t), v])
  }
  return out
}

/**
 * The yearly rate paid to shorts over the last `days` days: the average hourly rate times the hours in a year.
 * Null unless the payments cover at least nine tenths of the window, so a short history is never shown as a long one.
 */
export function windowRate(points: RatePoint[], now: number, days: number): WindowRate | null {
  const from = now - days * DAY
  const byHour = new Map<number, number>()
  for (const [t, v] of points) if (t > from && t <= now) byHour.set(Math.floor(t / HOUR), v)
  const hours = byHour.size
  if (hours < days * 24 * 0.9) return null
  let sum = 0
  for (const v of byHour.values()) sum += v
  return { perYearPercent: (sum / hours) * HOURS_PER_YEAR, hours }
}

export function fundingRates(points: RatePoint[], now: number): FundingRates | null {
  if (points.length === 0) return null
  const asOf = points.reduce((a, [t]) => (t > a && t <= now ? t : a), 0)
  const last30Days = windowRate(points, now, 30)
  const last90Days = windowRate(points, now, 90)
  if (!last30Days && !last90Days) return null
  return { asOf, last30Days, last90Days }
}

async function pull(start: number, end: number): Promise<RatePoint[]> {
  const res = await fetch(`${PHOENIX_RATES}?startTime=${start * 1000}&endTime=${end * 1000}&limit=10000`, { signal: AbortSignal.timeout(TIMEOUT_MS) })
  if (!res.ok) throw new Error(`Phoenix answered ${res.status}`)
  return parseRates(await res.json())
}

/** Ninety days of hourly funding: one call when Phoenix serves it whole, otherwise window by window. */
async function history(now: number): Promise<RatePoint[]> {
  const start = now - 90 * DAY
  const whole = await pull(start, now)
  if (windowRate(whole, now, 90)) return whole
  const out: RatePoint[] = []
  for (let a = start; a < now; a += WINDOW_DAYS * DAY) out.push(...(await pull(a, Math.min(a + WINDOW_DAYS * DAY, now))))
  return out
}

let cached: { at: number; value: FundingRates } | null = null
/** For tests. */
export const clearFundingCache = () => { cached = null }

/** The yearly rate Phoenix paid SOL shorts over the last 30 and 90 days. Read at most once an hour. */
export async function funding(req: ApiRequest): Promise<ApiResponse> {
  if (req.method !== 'GET') return { status: 405, json: { error: 'Use GET.' } }
  const nowMs = Date.now()
  if (cached && nowMs - cached.at < CACHE_MS) return { status: 200, json: cached.value }
  try {
    const now = Math.floor(nowMs / 1000)
    const value = fundingRates(await history(now), now)
    if (!value) return { status: 502, json: { error: 'Phoenix did not return enough funding history.' } }
    cached = { at: nowMs, value }
    return { status: 200, json: value }
  } catch {
    // An older reading is better than none while Phoenix is not answering.
    if (cached) return { status: 200, json: cached.value }
    return { status: 504, json: { error: 'The funding history is not available right now.' } }
  }
}
