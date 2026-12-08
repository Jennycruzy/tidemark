import { describe, expect, it } from 'vitest'
import { cents, outcomeName, ticketFor, ticketLine } from './ticket'

describe('the ticket', () => {
  it('divides the advance by the asking price and pays a dollar a share', () => {
    expect(ticketFor(11.81, 0.05)).toEqual({ shares: 236, price: 0.05, payout: 236 })
    expect(ticketFor(100, 0.5)).toEqual({ shares: 200, price: 0.5, payout: 200 })
  })
  it('rounds down, never up: whole shares from 100, hundredths below', () => {
    expect(ticketFor(11.99, 0.1)!.shares).toBe(119)
    expect(ticketFor(0.31, 0.54)!.shares).toBe(0.57)
    expect(ticketFor(0.3, 0.05)!.shares).toBe(6)
    expect(ticketFor(5, 1)!.shares).toBe(5)
  })
  it('has no ticket without an advance or a usable price', () => {
    for (const [a, p] of [[null, 0.5], [1, null], [0, 0.5], [-1, 0.5], [1, 0], [1, -0.2], [1, 1.01], [NaN, 0.5], [1, NaN], [0.001, 0.9]] as const) expect(ticketFor(a, p)).toBeNull()
  })
  it('writes prices as cents', () => {
    expect(cents(0.05)).toBe('5c')
    expect(cents(0.545)).toBe('54.5c')
    expect(cents(1)).toBe('100c')
  })
  it('says it in one line', () => {
    expect(ticketLine(11.81, 0.05, 'Arsenal', '$1,000')).toBe('$11.81 buys 236 shares of Arsenal at 5c: pays $236 if it happens. Your $1,000 stays either way.')
    expect(ticketLine(0.31, 0.54, 'Arsenal', '$41.20', 'the')).toBe('$0.31 buys 0.57 shares of Arsenal at 54c: pays $0.57 if it happens. The $41.20 deposit stays either way.')
    expect(ticketLine(0.5, 0.5, 'Arsenal', null)).toBe('$0.50 buys 1 share of Arsenal at 50c: pays $1 if it happens. Your deposit stays either way.')
    expect(ticketLine(0.5, null, 'Arsenal', null)).toBeNull()
  })
  it('names the side', () => {
    const m = { title: 'Arsenal vs Chelsea', yesLabel: 'Arsenal', noLabel: 'Chelsea' }
    expect(outcomeName(m, 'yes')).toBe('Arsenal')
    expect(outcomeName(m, 'no')).toBe('Chelsea')
    const price = { title: 'SOL price up in next 60 mins?', yesLabel: 'Price to beat: $59.89', noLabel: 'Price to beat: $59.89' }
    expect(outcomeName(price, 'yes')).toBe('Yes on “SOL price up in next 60 mins?”')
    expect(outcomeName(price, 'no')).toBe('No on “SOL price up in next 60 mins?”')
    expect(outcomeName({ title: 'SOL above $200?', yesLabel: 'Yes', noLabel: 'No' }, 'no')).toBe('No on “SOL above $200?”')
  })
})
