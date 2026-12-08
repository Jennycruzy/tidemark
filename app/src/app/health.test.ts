import { describe, expect, it } from 'vitest'
import type { Margin } from '@keeper/health'
import { debtOf, repairVisible } from './health'

const margin = (collateral: bigint, effective: bigint, maintenance: bigint, liquidatable = false): Margin => ({ collateral, effective, maintenance, liquidatable })
const MIN = 15_000

describe('when a repair is offered', () => {
  const healthy = (collateral: bigint) => margin(collateral, 200_000_000n, 100_000_000n)
  it('hides it on a healthy vault with a cent of fee debt', () => {
    expect(repairVisible(healthy(-10_000n), MIN)).toBe(false)
    expect(debtOf(healthy(-10_000n))).toBe(10_000n)
  })
  it('shows it on a healthy vault that owes $2', () => {
    expect(repairVisible(healthy(-2_000_000n), MIN)).toBe(true)
  })
  it('shows it at exactly $1.00 but not just under', () => {
    expect(repairVisible(healthy(-1_000_000n), MIN)).toBe(true)
    expect(repairVisible(healthy(-999_999n), MIN)).toBe(false)
  })
  it('shows it on a weak vault even with a cent of debt', () => {
    expect(repairVisible(margin(-10_000n, 120_000_000n, 100_000_000n), MIN)).toBe(true)
    expect(repairVisible(margin(-10_000n, 500_000_000n, 100_000_000n, true), MIN)).toBe(true)
  })
  it('says nothing when the margin cannot be read', () => {
    expect(repairVisible(null, MIN)).toBe(false)
  })
  it('does not count a positive balance as debt', () => {
    expect(debtOf(healthy(5_000_000n))).toBe(0n)
    expect(repairVisible(healthy(5_000_000n), MIN)).toBe(false)
  })
})
