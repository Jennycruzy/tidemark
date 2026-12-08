import { describe, expect, it } from 'vitest'
import { axisTime, underACent, usd, usdNumber } from './format'

describe('amounts under one cent', () => {
  it('shows two significant figures instead of rounding to nothing', () => {
    expect(underACent(0.0023)).toBe('$0.0023')
    expect(underACent(0.002345)).toBe('$0.0023')
    expect(underACent(0.0079)).toBe('$0.0079')
    expect(underACent(0.0005)).toBe('$0.0005')
    expect(underACent(0.000004)).toBe('$0.000004')
    expect(underACent(-0.00123)).toBe('-$0.0012')
  })
  it('leaves zero and a cent or more to the usual two decimals', () => {
    for (const n of [0, 0.01, 0.00996, 0.13, 29.87, NaN]) expect(underACent(n)).toBeNull()
  })
  it('is used by both dollar formatters', () => {
    expect(usd(2_345n)).toBe('$0.0023')
    expect(usd(499n)).toBe('$0.0005')
    expect(usd(4n)).toBe('$0.000004')
    expect(usd(-2_345n)).toBe('-$0.0023')
    expect(usd(9_960n)).toBe('$0.01')
    expect(usd(10_000n)).toBe('$0.01')
    expect(usd(0n)).toBe('$0.00')
    expect(usd(130_000n)).toBe('$0.13')
    expect(usdNumber(0.0023)).toBe('$0.0023')
    expect(usdNumber(0.0079)).toBe('$0.0079')
    expect(usdNumber(0)).toBe('$0.00')
    expect(usdNumber(38.18)).toBe('$38.18')
    expect(usdNumber(1234.5)).toBe('$1,234.50')
  })
})

describe('chart time labels', () => {
  const t = Date.UTC(2026, 11, 8, 3, 0) / 1000
  it('names the hour, in UTC, when the chart spans less than two days', () => {
    expect(axisTime(t, 7 * 3600)).toBe('8 Dec, 03:00 UTC')
    expect(axisTime(t + 7 * 3600, 7 * 3600)).toBe('8 Dec, 10:00 UTC')
  })
  it('names the day for longer charts', () => {
    expect(axisTime(t, 2 * 86_400)).toBe('8 Dec 2026')
    expect(axisTime(t, 97 * 86_400)).toBe('8 Dec 2026')
  })
})
