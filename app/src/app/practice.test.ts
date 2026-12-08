import { describe, expect, it } from 'vitest'
import type { WorldMarket } from '../data/types'
import { duePractice, loadPractice, makePractice, savePractice, scaleAdvance, settlePractice, sideName } from './practice'

const market: WorldMarket = {
  ticker: 'WXBTC15M-1', eventTitle: 'BTC', title: 'BTC price up in next 15 mins?', yesLabel: 'Yes', noLabel: 'No', league: 'WXBTC15M', category: null,
  closeTime: 2000, address: 'ledger', yesMint: 'yesMint', noMint: 'noMint', yesPrice: 0.5, noPrice: 0.52, result: null,
}

const memory = () => {
  const m = new Map<string, string>()
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }
}

describe('practice stakes', () => {
  it('buys shares at the side’s live price', () => {
    const s = makePractice(market, 'no', 30, 0.13, 3000, 1000)!
    expect(s.price).toBe(0.52)
    expect(s.shares).toBe(0.25)
    expect(s.result).toBeNull()
  })

  it('sizes the advance for a $1,000 deposit from the live vault’s own rate', () => {
    expect(scaleAdvance(0.13, 25)).toBe(5.2)
    expect(scaleAdvance(0.13, 0)).toBeNull()
    expect(scaleAdvance(null, 25)).toBeNull()
    expect(scaleAdvance(0, 25)).toBeNull()
  })

  it('names a side plainly', () => {
    expect(sideName(market, 'yes')).toBe('Yes')
    expect(sideName({ yesLabel: 'Price to beat: $58.93', noLabel: 'Price to beat: $58.93' }, 'no')).toBe('No')
    expect(sideName({ yesLabel: 'Arsenal', noLabel: 'Chelsea' }, 'no')).toBe('Chelsea')
  })

  it('makes nothing when there is no price or no advance', () => {
    expect(makePractice({ ...market, yesPrice: null }, 'yes', 30, 0.13, null, 1000)).toBeNull()
    expect(makePractice(market, 'yes', 30, null, null, 1000)).toBeNull()
  })

  it('takes its result from World and keeps it', () => {
    const s = makePractice(market, 'no', 30, 0.13, null, 1000)!
    expect(settlePractice(s, { result: null })).toBe(s)
    expect(settlePractice(s, null)).toBe(s)
    const won = settlePractice(s, { result: 'no' })
    expect(won.result).toBe('won')
    expect(settlePractice(won, { result: 'yes' }).result).toBe('won')
    expect(settlePractice(s, { result: 'yes' }).result).toBe('lost')
  })

  it('asks for a result only after the market closes', () => {
    const s = makePractice(market, 'yes', 7, 0.13, null, 1000)!
    expect(duePractice(s, 1999)).toBe(false)
    expect(duePractice(s, 2000)).toBe(true)
    expect(duePractice({ ...s, result: 'lost' }, 5000)).toBe(false)
  })

  it('survives a round trip through storage and ignores junk', () => {
    const store = memory()
    const s = makePractice(market, 'yes', 7, 0.13, null, 1000)!
    savePractice(store, [s])
    expect(loadPractice(store)).toEqual([s])
    savePractice(store, [])
    expect(loadPractice(store)).toEqual([])
    store.setItem('tidemark.practice.v1', '{not json')
    expect(loadPractice(store)).toEqual([])
    store.setItem('tidemark.practice.v1', JSON.stringify([{ id: 1 }, s]))
    expect(loadPractice(store)).toEqual([s])
  })
})
