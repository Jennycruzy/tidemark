import { CASH_MINT } from '../tidemark'
import type { WorldMarket } from './types'
import { CRYPTO_SERIES } from './series'

const str = (v: unknown): string | null => (typeof v === 'string' && v.length > 0 ? v : null)
const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number(v) : typeof v === 'number' ? v : NaN
  return Number.isFinite(n) ? n : null
}

/** Reads World's events reply defensively: unknown fields are ignored, markets without outcome mints are dropped. */
export function parseEvents(body: unknown): WorldMarket[] {
  const events = (body as { events?: unknown[] } | null)?.events
  if (!Array.isArray(events)) return []
  const out: WorldMarket[] = []
  for (const e of events as Record<string, unknown>[]) {
    const markets = Array.isArray(e.markets) ? (e.markets as Record<string, unknown>[]) : []
    for (const m of markets) {
      const accounts = (m.accounts as Record<string, Record<string, unknown>> | undefined)?.[CASH_MINT.toBase58()]
      const yesMint = str(accounts?.yesMint)
      const noMint = str(accounts?.noMint)
      if (!yesMint || !noMint || accounts?.isInitialized === false) continue
      const eventTitle = str(e.title) ?? str(e.ticker) ?? 'Market'
      out.push({
        ticker: str(m.ticker) ?? yesMint,
        eventTitle,
        title: str(m.title) ?? eventTitle,
        yesLabel: str(m.yesSubTitle) ?? 'Yes',
        noLabel: str(m.noSubTitle) ?? 'No',
        league: str(e.seriesTicker) ?? str(m.seriesTicker),
        category: str(e.category),
        closeTime: num(m.closeTime),
        address: str(accounts?.marketLedger),
        yesMint,
        noMint,
        yesPrice: num(m.yesAsk),
        noPrice: num(m.noAsk),
        result: m.status === 'finalized' && (m.result === 'yes' || m.result === 'no') ? m.result : null,
      })
    }
  }
  return out
}

/**
 * Reads World's reply for a single market (looked up by outcome mint). The reply has no series of its own, so the
 * series is taken from the event ticker, whose first part it is.
 */
export function parseMarket(body: unknown): WorldMarket | null {
  const m = body as Record<string, unknown> | null
  if (!m || typeof m !== 'object' || !str(m.ticker)) return null
  const event = str(m.eventTicker)
  return parseEvents({ events: [{ ticker: event, title: m.title, seriesTicker: event?.split('-')[0], markets: [m] }] })[0] ?? null
}

/** What a position pays if it wins, in dollars, for `spendUsd` bought at `price` per share that pays one dollar. */
export function payoutIfWins(spendUsd: number, price: number | null): number | null {
  if (price === null || price <= 0 || price >= 1.0000001) return null
  return spendUsd / price
}

const nextCursor = (body: unknown): string | null => {
  const b = (body ?? {}) as Record<string, unknown>
  return str(b.cursor) ?? str(b.nextCursor) ?? str(b.next_cursor)
}

/**
 * Lists live markets. World returns events a page at a time, so this follows the cursor (up to a few pages), and
 * with no filter it also asks for each hourly crypto series by name, so a market that settles within the hour is never
 * lost beyond the first page. Crypto markets come first.
 */
export async function listMarkets(get: (params: Record<string, string>) => Promise<unknown>, query: { q?: string; league?: string }): Promise<WorldMarket[]> {
  const base: Record<string, string> = { status: 'active', withNestedMarkets: 'true' }
  if (query.q) base.q = query.q
  const pages = async (extra: Record<string, string>): Promise<WorldMarket[]> => {
    const out: WorldMarket[] = []
    let cursor: string | null = null
    for (let i = 0; i < 5; i++) {
      const body = await get({ ...base, ...extra, ...(cursor ? { cursor } : {}) })
      out.push(...parseEvents(body))
      const next = nextCursor(body)
      if (!next || next === cursor) break
      cursor = next
    }
    return out
  }
  if (query.league) return pages({ seriesTicker: query.league })
  const [main, ...crypto] = await Promise.all([pages({}), ...CRYPTO_SERIES.map((c) => pages({ seriesTicker: c.ticker }).catch(() => [] as WorldMarket[]))])
  const seen = new Set<string>()
  return [...crypto.flat(), ...main].filter((m) => (seen.has(m.ticker) ? false : (seen.add(m.ticker), true)))
}
