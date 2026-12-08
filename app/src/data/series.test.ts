import { describe, expect, it } from 'vitest'
import { CASH_MINT } from '../tidemark'
import { listMarkets } from './world'
const CASH = CASH_MINT.toBase58()
import { CRYPTO_SERIES, isCryptoSeries, seriesName } from './series'

describe('series names', () => {
  it('names the known series', () => {
    expect(seriesName('WXBUNDESLIGA')).toBe('Bundesliga')
    expect(seriesName('WXEPLCHAMP')).toBe('Premier League winner')
    expect(seriesName('WXNCAAMBB')).toBe('College basketball')
    expect(seriesName('WXNHLCONF')).toBe('NHL conference')
  })
  it('guesses the rest: drops WX, CHAMP becomes winner', () => {
    expect(seriesName('WXRUGBYCHAMP')).toBe('Rugby winner')
    expect(seriesName('WXCRICKET')).toBe('Cricket')
    expect(seriesName('ABC')).toBe('Abc')
  })
  it('knows the hourly crypto series', () => {
    expect(CRYPTO_SERIES.map((c) => c.ticker)).toEqual(['WXSOL60M', 'WXBTC60M', 'WXETH60M', 'WXBTC15M'])
    expect(isCryptoSeries('WXSOL60M')).toBe(true)
    expect(isCryptoSeries('WXEPL')).toBe(false)
    expect(isCryptoSeries(null)).toBe(false)
  })
})

describe('listing markets', () => {
  const ev = (ticker: string, series: string) => ({ ticker: 'E' + ticker, seriesTicker: series, title: ticker, markets: [{ ticker, title: ticker, closeTime: 1, accounts: { [CASH]: { yesMint: 'y' + ticker, noMint: 'n' + ticker, marketLedger: 'l' + ticker } } }] })
  it('follows the cursor and asks for each hourly crypto series by name', async () => {
    const calls: Record<string, string>[] = []
    const get = async (p: Record<string, string>) => {
      calls.push(p)
      if (p.seriesTicker === 'WXSOL60M') return { events: [ev('SOLHOUR', 'WXSOL60M')] }
      if (p.seriesTicker) return { events: [] }
      return p.cursor ? { events: [ev('B', 'WXEPL')] } : { events: [ev('A', 'WXEPL')], cursor: 'next' }
    }
    const out = await listMarkets(get, {})
    expect(out.map((m) => m.ticker)).toEqual(['SOLHOUR', 'A', 'B'])
    expect(calls.filter((c) => c.seriesTicker).map((c) => c.seriesTicker).sort()).toEqual(['WXBTC15M', 'WXBTC60M', 'WXETH60M', 'WXSOL60M'])
    expect(calls.some((c) => c.cursor === 'next')).toBe(true)
  })
  it('queries only the chosen series when one is picked', async () => {
    const calls: Record<string, string>[] = []
    await listMarkets(async (p) => (calls.push(p), { events: [] }), { league: 'WXNBA' })
    expect(calls).toHaveLength(1)
    expect(calls[0].seriesTicker).toBe('WXNBA')
  })
})
