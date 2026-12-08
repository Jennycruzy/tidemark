import { describe, expect, it } from 'vitest'
import type { WorldMarket } from '../data/types'
import { advanceAtRate, exampleMarket, parseLiveRates, percent, stakesAtRate } from './live'

const rows = [
  { days: 14, advance: 5.51, typicalRefill: 11, p90Refill: 20, longestRefill: 31 },
  { days: 30, advance: 11.81, typicalRefill: 22, p90Refill: 38, longestRefill: 51 },
]
const market = (over: Partial<WorldMarket>): WorldMarket => ({
  ticker: 'M', eventTitle: 'E', title: 'A vs B', yesLabel: 'A', noLabel: 'B', league: 'WXEPL', category: null, closeTime: 2000, address: 'L', yesMint: 'Y', noMint: 'N', yesPrice: 0.4, noPrice: 0.6, result: null, ...over,
})

describe('live funding on the landing page', () => {
  it('reads the route reply and refuses one without a rate', () => {
    expect(parseLiveRates({ asOf: 1, last30Days: { perYearPercent: 11.5, hours: 720 }, last90Days: { perYearPercent: 13.25, hours: 2160 } })).toEqual({ last30Days: 11.5, last90Days: 13.25 })
    expect(parseLiveRates({ last30Days: { perYearPercent: 11.5 }, last90Days: null })).toEqual({ last30Days: 11.5, last90Days: null })
    expect(parseLiveRates({ error: 'no' })).toBeNull()
    expect(parseLiveRates({ last30Days: { perYearPercent: 'x' } })).toBeNull()
    expect(parseLiveRates(null)).toBeNull()
  })
  it('prices an advance as days of funding at the yearly rate', () => {
    expect(advanceAtRate(1000, 14.6, 30)).toBe(6)
    expect(advanceAtRate(1000, 36.5, 1)).toBe(0.5)
    expect(advanceAtRate(1000, 10, 14)).toBe(1.92)
    expect(advanceAtRate(500, 14.6, 30)).toBe(3)
  })
  it('reprices the example from the 30-day rate and keeps the refill figures', () => {
    const { stakes, live } = stakesAtRate(rows, { last30Days: 14.6, last90Days: 20 }, 1000)
    expect(live).toBe(true)
    expect(stakes.map((s) => s.advance)).toEqual([2.8, 6])
    expect(stakes[1].typicalRefill).toBe(22)
  })
  it('falls back to the bundled figures without a usable 30-day rate', () => {
    for (const r of [null, { last30Days: null, last90Days: 12 }, { last30Days: 0, last90Days: 12 }, { last30Days: -3, last90Days: 12 }, { last30Days: 0.001, last90Days: 12 }]) {
      expect(stakesAtRate(rows, r, 1000)).toEqual({ stakes: rows, live: false })
    }
  })
  it('writes a rate to one decimal', () => {
    expect(percent(11.4567)).toBe('11.5%')
  })
})

describe('the example market', () => {
  it('takes the open sports market that closes soonest and has a Yes price', () => {
    const out = exampleMarket([
      market({ ticker: 'late', closeTime: 9000 }),
      market({ ticker: 'crypto', league: 'WXSOL60M', closeTime: 1100 }),
      market({ ticker: 'soon', closeTime: 3000 }),
      market({ ticker: 'closed', closeTime: 900 }),
      market({ ticker: 'unpriced', closeTime: 1200, yesPrice: null }),
      market({ ticker: 'settled', closeTime: 1300, yesPrice: 1 }),
    ], 1000)
    expect(out?.ticker).toBe('soon')
  })
  it('prefers an open sports long shot over a favourite that closes sooner', () => {
    const out = exampleMarket([
      market({ ticker: 'favourite', closeTime: 2000, yesPrice: 0.6 }),
      market({ ticker: 'longshot', closeTime: 5000, yesPrice: 0.05 }),
      market({ ticker: 'dust', closeTime: 1500, yesPrice: 0.004 }),
    ], 1000)
    expect(out?.ticker).toBe('longshot')
  })
  it('uses a crypto market only when nothing else is open, and nothing when nothing is', () => {
    expect(exampleMarket([market({ ticker: 'crypto', league: 'WXSOL60M' })], 1000)?.ticker).toBe('crypto')
    expect(exampleMarket([market({ closeTime: 900 })], 1000)).toBeNull()
    expect(exampleMarket([], 1000)).toBeNull()
  })
})
