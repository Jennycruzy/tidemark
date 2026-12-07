import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { parseResults } from './results'

const text = readFileSync(new URL('../../../evidence/funding/results.md', import.meta.url), 'utf8')

describe('results.md', () => {
  it('gives the landing page its figures', () => {
    const r = parseResults(text)
    expect(r.perYearPercent).toBeGreaterThan(0)
    expect(r.earnedOn1000).toBeGreaterThan(0)
    expect(r.from).toMatch(/^\d+ \w+ \d{4}$/)
    expect(r.timeStakes.length).toBeGreaterThanOrEqual(3)
    expect(r.timeStakes[0].days).toBe(14)
    expect(r.hyperliquidDeepestDipPercent).toBeGreaterThanOrEqual(0)
  })
  it('reads a small sample the same way', () => {
    const sample = `| Phoenix | SOL-PERP | 2,328 | 14.4% | 95% | 0.52% |
would have earned **$38.18** in funding by 2026-12-07
A $1,000 hedged SOL deposit on Phoenix from 2026-09-01 would have earned **$38.18** in funding by 2026-12-07
| Hyperliquid | SOL-PERP | 8,760 | 1.2% | 66% | -1.46% |
| Hyperliquid | SOL-PERP | 1.2% | 2.8% | -0.03% | 14 |
| 30 days | $11.81 | 22 days | 38 days | 51 days | 47 of 97 | $5.19 |`
    const r = parseResults(sample)
    expect(r).toMatchObject({ perYearPercent: 14.4, earnedOn1000: 38.18, from: '1 September 2026', to: '7 December 2026', hyperliquidPaidShortsPercent: 1.2, hyperliquidDeepestDipPercent: 0.03 })
    expect(r.timeStakes).toEqual([{ days: 30, advance: 11.81, typicalRefill: 22, p90Refill: 38, longestRefill: 51 }])
    expect(() => parseResults('nothing')).toThrow(/could not find/)
  })
})
