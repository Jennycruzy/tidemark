import { describe, expect, it } from 'vitest'
import { CASH_MINT } from '../tidemark'
import { createFixtureSource, fixtureConfig } from './fixture'
import { parseEvents, parseMarket } from './world'
import { payoutIfWins } from './world'
import { PublicKey } from '@solana/web3.js'

const cash = CASH_MINT.toBase58()
const market = (over: Record<string, unknown> = {}) => ({
  ticker: 'M1', title: 'Will Arsenal win?', yesSubTitle: 'Arsenal', noSubTitle: 'Not Arsenal', closeTime: 1_800_000_000, yesAsk: '0.42', noAsk: '0.60',
  accounts: { [cash]: { yesMint: 'Y', noMint: 'N', marketLedger: 'L', isInitialized: true } }, ...over,
})

describe('World events', () => {
  it('reads markets from the CASH account and prices from the asks', () => {
    const out = parseEvents({ events: [{ ticker: 'E', title: 'Arsenal v Chelsea', seriesTicker: 'EPL', category: 'sports', markets: [market()] }] })
    expect(out).toEqual([{ ticker: 'M1', eventTitle: 'Arsenal v Chelsea', title: 'Will Arsenal win?', yesLabel: 'Arsenal', noLabel: 'Not Arsenal', league: 'EPL', category: 'sports', closeTime: 1_800_000_000, address: 'L', yesMint: 'Y', noMint: 'N', yesPrice: 0.42, noPrice: 0.6, result: null }])
  })
  it('drops markets without outcome mints or not yet initialised, and tolerates missing fields', () => {
    const out = parseEvents({ events: [{ ticker: 'E', markets: [market({ accounts: {} }), market({ accounts: { [cash]: { yesMint: 'Y', noMint: 'N', isInitialized: false } } }), market({ yesAsk: null, noAsk: undefined, title: undefined })] }, { ticker: 'F' }] })
    expect(out).toHaveLength(1)
    expect(out[0].yesPrice).toBeNull()
    expect(out[0].noPrice).toBeNull()
    expect(out[0].title).toBe('E')
    expect(parseEvents(null)).toEqual([])
    expect(parseEvents({ events: 'x' })).toEqual([])
  })
  it('reads a single market looked up by mint, open or settled, and takes its series from the event ticker', () => {
    const out = parseMarket(market({ ticker: 'WXSOL60M-26DEC081000-60', eventTicker: 'WXSOL60M-26DEC081000', status: 'finalized', result: 'yes', yesAsk: null, noAsk: null }))
    expect(out).toMatchObject({ ticker: 'WXSOL60M-26DEC081000-60', title: 'Will Arsenal win?', league: 'WXSOL60M', address: 'L', yesMint: 'Y', noMint: 'N', yesPrice: null, result: 'yes' })
    expect(parseMarket(market({ status: 'active', result: '' }))?.result).toBeNull()
    expect(parseMarket({ msg: 'Not found', code: 'not_found' })).toBeNull()
    expect(parseMarket(null)).toBeNull()
    expect(parseMarket(market({ accounts: {} }))).toBeNull()
  })
  it('works out what a win pays', () => {
    expect(payoutIfWins(1.5, 0.5)).toBe(3)
    expect(payoutIfWins(1.5, null)).toBeNull()
    expect(payoutIfWins(1.5, 0)).toBeNull()
  })
})

describe('fixture source', () => {
  it('serves the program-test market and a vault built from the evidence funding series', async () => {
    const src = createFixtureSource()
    const snap = await src.getSnapshot(new PublicKey(new Uint8Array(32)))
    expect(snap.vault!.readings).toHaveLength(168)
    expect(snap.vault!.earned).toBe(snap.vault!.readings.at(-1)!.fundingAccumulated)
    expect(snap.stakes).toHaveLength(1)
    expect(snap.stakes[0].stake.days).toBe(14)
    const cfg = fixtureConfig()
    expect(cfg.haircutBps).toBe(5000)
    expect(cfg.tickSize).toBe(100n)
    const [m] = await src.getMarkets({})
    expect(m.address).toBe('HcibqECNR5kGAJefwtQjdv2fPdPTq68HSxLqxiXyB4vz')
    expect(m.yesPrice).toBe(0.54)
  })
})
