import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { clearFundingCache, funding, fundingRates, parseRates, windowRate, type RatePoint } from './funding.ts'

const NOW = 1_800_000_000
const hourly = (days: number, percent: (k: number) => number, now = NOW): RatePoint[] =>
  Array.from({ length: days * 24 }, (_, k) => [now - k * 3600, percent(k)] as RatePoint)

describe('reading Phoenix funding rows', () => {
  it('takes seconds, milliseconds and ISO times, and drops broken rows', () => {
    const out = parseRates({ rates: [
      { timestamp: 1796713200, fundingRatePercentage: '0.001169' },
      { timestamp: 1796716800000, fundingRatePercentage: '-0.002' },
      { timestamp: '2026-01-01T00:00:00Z', fundingRatePercentage: 0.001 },
      { timestamp: 'never', fundingRatePercentage: '0.001' },
      { timestamp: 1796720400, fundingRatePercentage: '' },
      { timestamp: 1796720400 },
    ] })
    expect(out).toEqual([[1796713200, 0.001169], [1796716800, -0.002], [1767225600, 0.001]])
    expect(parseRates(null)).toEqual([])
    expect(parseRates({ rates: 'x' })).toEqual([])
  })
})

describe('yearly rate paid to shorts', () => {
  it('is the average hourly rate times the hours in a year', () => {
    const r = windowRate(hourly(30, () => 0.001), NOW, 30)!
    expect(r.hours).toBe(720)
    expect(r.perYearPercent).toBeCloseTo(8.76, 10)
  })
  it('counts hours that paid the other way', () => {
    const r = windowRate(hourly(30, (k) => (k % 2 ? 0.003 : -0.001)), NOW, 30)!
    expect(r.perYearPercent).toBeCloseTo(8.76, 10)
  })
  it('uses only the window asked for, and one payment an hour', () => {
    const points = hourly(90, (k) => (k < 720 ? 0.002 : 0.001))
    expect(windowRate(points, NOW, 30)!.perYearPercent).toBeCloseTo(17.52, 10)
    expect(windowRate(points, NOW, 90)!.perYearPercent).toBeCloseTo(((720 * 0.002 + 1440 * 0.001) / 2160) * 8760, 10)
    expect(windowRate([...points, ...points], NOW, 30)!.hours).toBe(720)
  })
  it('refuses a window the history does not cover', () => {
    const points = hourly(30, () => 0.001)
    expect(windowRate(points, NOW, 90)).toBeNull()
    expect(windowRate(hourly(6, () => 0.001), NOW, 30)).toBeNull()
    expect(fundingRates(points, NOW)).toEqual({ asOf: NOW, last30Days: { perYearPercent: expect.closeTo(8.76, 10), hours: 720 }, last90Days: null })
    expect(fundingRates(hourly(6, () => 0.001), NOW)).toBeNull()
    expect(fundingRates([], NOW)).toBeNull()
  })
})

describe('funding route', () => {
  let calls: string[] = []
  let fail = false
  let short = false
  beforeEach(() => {
    calls = []
    fail = false
    short = false
    clearFundingCache()
    vi.useFakeTimers()
    vi.setSystemTime(NOW * 1000)
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      if (fail) return new Response('{}', { status: 429 })
      const q = new URL(url).searchParams
      const start = Number(q.get('startTime')) / 1000
      const end = Number(q.get('endTime')) / 1000
      // `short` behaves like a server that only ever returns the newest six days of what was asked
      const from = short ? Math.max(start, end - 6 * 86_400) : start
      const rates = []
      for (let t = Math.ceil(from / 3600) * 3600; t <= end; t += 3600) if (t > start) rates.push({ timestamp: t, fundingRatePercentage: '0.001' })
      return new Response(JSON.stringify({ rates }), { status: 200 })
    })
  })
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers() })

  it('reads ninety days in one call and keeps the answer for an hour', async () => {
    const a = await funding({ method: 'GET', url: '/api/phoenix/funding', headers: {} })
    expect(a.status).toBe(200)
    expect((a.json as { last30Days: { perYearPercent: number } }).last30Days.perYearPercent).toBeCloseTo(8.76, 8)
    expect((a.json as { last90Days: { hours: number } }).last90Days.hours).toBe(2160)
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain(`startTime=${(NOW - 90 * 86_400) * 1000}`)
    vi.setSystemTime(NOW * 1000 + 59 * 60 * 1000)
    await funding({ method: 'GET', url: '/', headers: {} })
    expect(calls).toHaveLength(1)
    vi.setSystemTime(NOW * 1000 + 61 * 60 * 1000)
    await funding({ method: 'GET', url: '/', headers: {} })
    expect(calls).toHaveLength(2)
  })
  it('falls back to six-day windows when one call is not enough', async () => {
    short = true
    const a = await funding({ method: 'GET', url: '/', headers: {} })
    expect(a.status).toBe(200)
    expect(calls).toHaveLength(1 + 15)
    expect((a.json as { last90Days: { hours: number } }).last90Days.hours).toBe(2160)
  })
  it('serves the last good answer when Phoenix stops answering, and an error when there is none', async () => {
    fail = true
    expect((await funding({ method: 'GET', url: '/', headers: {} })).status).toBe(504)
    fail = false
    const good = await funding({ method: 'GET', url: '/', headers: {} })
    vi.setSystemTime(NOW * 1000 + 2 * 60 * 60 * 1000)
    fail = true
    expect(await funding({ method: 'GET', url: '/', headers: {} })).toEqual(good)
    expect((await funding({ method: 'POST', url: '/', headers: {} })).status).toBe(405)
  })
})
