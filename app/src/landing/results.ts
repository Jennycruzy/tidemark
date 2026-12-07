/** Reads the figures the landing page shows out of evidence/funding/results.md, so they cannot drift from it. */

export interface TimeStakeRow {
  days: number
  advance: number
  typicalRefill: number
  p90Refill: number
  longestRefill: number
}

export interface Results {
  perYearPercent: number
  daysPositivePercent: number
  worstThirtyDaysPercent: number
  earnedOn1000: number
  from: string
  to: string
  timeStakes: TimeStakeRow[]
  hyperliquidPaidShortsPercent: number
  hyperliquidDeepestDipPercent: number
}

const num = (s: string) => Number(s.replace(/[^0-9.\-]/g, ''))
const cells = (line: string) => line.split('|').slice(1, -1).map((c) => c.trim())
const need = <T,>(v: T | null | undefined, what: string): T => {
  if (v === null || v === undefined) throw new Error(`results.md: could not find ${what}`)
  return v
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const longDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number)
  return `${d} ${MONTHS[m - 1]} ${y}`
}

export function parseResults(text: string): Results {
  const rows = text.split('\n').filter((l) => l.startsWith('|')).map(cells)
  const phoenixSol = rows.filter((r) => r[0] === 'Phoenix' && r[1] === 'SOL-PERP')
  const hlSol = rows.filter((r) => r[0] === 'Hyperliquid' && r[1] === 'SOL-PERP')
  const first = need(phoenixSol[0], 'the Phoenix SOL row')
  const switched = need(hlSol[1], 'the Hyperliquid SOL row of the switch table')
  const earned = need(/would have earned \*\*\$([\d,.]+)\*\*/.exec(text), 'the $1,000 deposit example')
  const range = need(/from (\d{4}-\d{2}-\d{2}) would have earned/.exec(text), 'the deposit start date')
  const end = need(/in funding by (\d{4}-\d{2}-\d{2})/.exec(text), 'the deposit end date')
  const timeStakes = rows
    .filter((r) => /^\d+ days$/.test(r[0]) && r.length >= 5 && r[1].startsWith('$'))
    .map((r) => ({ days: num(r[0]), advance: num(r[1]), typicalRefill: num(r[2]), p90Refill: num(r[3]), longestRefill: num(r[4]) }))
  if (timeStakes.length === 0) throw new Error('results.md: could not find the time-stake rows')
  return {
    perYearPercent: num(first[3]),
    daysPositivePercent: num(first[4]),
    worstThirtyDaysPercent: num(first[5]),
    earnedOn1000: num(earned[1]),
    from: longDate(range[1]),
    to: longDate(end[1]),
    timeStakes,
    hyperliquidPaidShortsPercent: num(switched[2]),
    hyperliquidDeepestDipPercent: Math.abs(num(switched[4])),
  }
}
