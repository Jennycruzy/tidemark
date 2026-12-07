import { CASH_MINT } from '../tidemark'
import type { WorldMarket } from './types'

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
      })
    }
  }
  return out
}

/** What a position pays if it wins, in dollars, for `spendUsd` bought at `price` per share that pays one dollar. */
export function payoutIfWins(spendUsd: number, price: number | null): number | null {
  if (price === null || price <= 0 || price >= 1.0000001) return null
  return spendUsd / price
}
