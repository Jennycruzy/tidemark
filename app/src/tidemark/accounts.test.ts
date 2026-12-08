import { describe, expect, it } from 'vitest'
import accounts from './fixtures/accounts.json'
import { fromBase64 } from './bytes'
import { CONFIG_AT, decodeConfig } from './state/config'
import { decodeVault, VAULT_AT } from './state/vault'

// The fixtures hold accounts the program itself produced, with every field's expected value
// read using the offsets in the program's state.rs. If the program's layout changes and the
// app's layout files do not, these tests stop decoding.

const k = (x: { toBase58(): string }) => x.toBase58()

describe('the program’s own accounts', () => {
  it('have the sizes the app expects', () => {
    expect(CONFIG_AT.size).toBe(accounts.sizes.config)
    expect(VAULT_AT.size).toBe(accounts.sizes.vault)
  })

  it('every config offset matches the program’s', () => {
    const o = accounts.offsets.config as Record<string, number>
    const pairs: [keyof typeof CONFIG_AT, string][] = [
      ['nIndex', 'N_INDEX'], ['nBuffer', 'N_BUFFER'], ['nVenues', 'N_VENUES'], ['toleranceBps', 'TOLERANCE_BPS'], ['bandBps', 'BAND_BPS'],
      ['minDeposit', 'MIN_DEPOSIT'], ['tickSize', 'TICK_SIZE'], ['lotsLamports', 'LOTS_LAMPORTS'], ['quoteMint', 'QUOTE_MINT'],
      ['perpAssetMap', 'PERP_ASSET_MAP'], ['orderbook', 'ORDERBOOK'], ['spline', 'SPLINE'], ['withdrawQueue', 'WITHDRAW_QUEUE'],
      ['globalConfig', 'GLOBAL_CONFIG'], ['logAuthority', 'LOG_AUTHORITY'], ['globalVault', 'GLOBAL_VAULT'], ['nativeSolAuthority', 'NATIVE_SOL_AUTHORITY'],
      ['venues', 'VENUES'], ['index', 'INDEX'], ['buffer', 'BUFFER'], ['assetId', 'ASSET_ID'], ['haircutBps', 'HAIRCUT_BPS'], ['maxStakeBps', 'MAX_STAKE_BPS'],
      ['minDays', 'MIN_DAYS'], ['maxDays', 'MAX_DAYS'], ['minReadings', 'MIN_READINGS'], ['paused', 'PAUSED'], ['fundingAgeMinutes', 'FUNDING_AGE_MINUTES'],
      ['stopBps', 'STOP_BPS'], ['minHealthBps', 'MIN_HEALTH_BPS'], ['reserveBps', 'RESERVE_BPS'], ['pauseKey', 'PAUSE_KEY'], ['size', 'SIZE'],
    ]
    for (const [mine, theirs] of pairs) expect(CONFIG_AT[mine], theirs).toBe(o[theirs])
  })

  it('every vault offset matches the program’s', () => {
    const o = accounts.offsets.vault as Record<string, number>
    const pairs: [keyof typeof VAULT_AT, string][] = [
      ['hedge', 'HEDGE_ON'], ['ringLen', 'RING_LEN'], ['ringHead', 'RING_HEAD'], ['owner', 'OWNER'], ['trader', 'TRADER'], ['solLamports', 'SOL_LAMPORTS'],
      ['earned', 'EARNED'], ['advanceOutstanding', 'ADVANCE_OUTSTANDING'], ['lastObserved', 'LAST_OBSERVED'], ['stakeCount', 'STAKE_COUNT'],
      ['refillMark', 'REFILL_MARK'], ['cashPending', 'CASH_PENDING'], ['lastSwitch', 'LAST_SWITCH'], ['reserve', 'RESERVE'], ['ring', 'RING'], ['days', 'DAYS'], ['size', 'SIZE'],
    ]
    for (const [mine, theirs] of pairs) expect(VAULT_AT[mine], theirs).toBe(o[theirs])
  })

  it('decode the config field by field', () => {
    const e = accounts.expectedConfig
    const c = decodeConfig(fromBase64(accounts.config))
    expect(c.venues.length).toBeGreaterThan(0)
    expect(c.toleranceBps).toBe(e.toleranceBps)
    expect(c.bandBps).toBe(e.bandBps)
    expect(c.minDeposit.toString()).toBe(e.minDeposit)
    expect(c.tickSize.toString()).toBe(e.tickSize)
    expect(c.lotsLamports.toString()).toBe(e.lotsLamports)
    expect(k(c.quoteMint)).toBe(e.quoteMint)
    expect(k(c.perpAssetMap)).toBe(e.perpAssetMap)
    expect(k(c.orderbook)).toBe(e.orderbook)
    expect(k(c.spline)).toBe(e.spline)
    expect(k(c.withdrawQueue)).toBe(e.withdrawQueue)
    expect(k(c.globalConfig)).toBe(e.globalConfig)
    expect(k(c.logAuthority)).toBe(e.logAuthority)
    expect(k(c.globalVault)).toBe(e.globalVault)
    expect(k(c.nativeSolAuthority)).toBe(e.nativeSolAuthority)
    expect(c.venues.map(k)).toEqual(e.venues)
    expect(c.index.map(k)).toEqual(e.index)
    expect(c.buffer.map(k)).toEqual(e.buffer)
    expect(c.assetId).toBe(e.assetId)
    expect(c.haircutBps).toBe(e.haircutBps)
    expect(c.maxStakeBps).toBe(e.maxStakeBps)
    expect(c.minDays).toBe(e.minDays)
    expect(c.maxDays).toBe(e.maxDays)
    expect(c.minReadings).toBe(e.minReadings)
    expect(c.paused).toBe(e.paused)
    expect(c.fundingAgeMinutes).toBe(e.fundingAgeMinutes)
    expect(c.stopBps).toBe(e.stopBps)
    expect(c.minHealthBps).toBe(e.minHealthBps)
    expect(c.reserveBps).toBe(e.reserveBps)
    expect(k(c.pauseKey)).toBe(e.pauseKey)
  })

  for (const f of accounts.cases) {
    it(`decode the vault “${f.name}” field by field, readings and daily records included`, () => {
      const e = f.expected
      const v = decodeVault(fromBase64(f.vault))
      expect(k(v.owner)).toBe(e.owner)
      expect(k(v.trader)).toBe(e.trader)
      expect(v.hedge).toBe(e.hedge)
      expect(v.solLamports.toString()).toBe(e.solLamports)
      expect(v.earned.toString()).toBe(e.earned)
      expect(v.advanceOutstanding.toString()).toBe(e.advanceOutstanding)
      expect(v.lastObserved).toBe(e.lastObserved)
      expect(v.stakeCount).toBe(e.stakeCount)
      expect(v.refillMark.toString()).toBe(e.refillMark)
      expect(v.cashPending.toString()).toBe(e.cashPending)
      expect(v.lastSwitch).toBe(e.lastSwitch)
      expect(v.reserve.toString()).toBe(e.reserve)
      expect(v.readings.length).toBe(e.readings.length)
      v.readings.forEach((r, i) => {
        const x = e.readings[i]
        expect([r.timestamp, r.baseLots, r.quoteLots.toString(), r.fundingAccumulated.toString(), r.marketFunding.toString(), r.marketUpdated]).toEqual(
          [x.timestamp, x.baseLots, x.quoteLots, x.fundingAccumulated, x.marketFunding, x.marketUpdated],
        )
      })
      expect(v.days.map((d) => [d.day, d.flags, d.earned.toString(), d.market.toString()])).toEqual(e.days.map((d) => [d.day, d.flags, d.earned, d.market]))
    })
  }

  it('include a vault with daily records, so the 30-day line has data to show', () => {
    const month = accounts.cases.find((c) => c.name === 'on_after_a_month')!
    expect(month.expected.days.length).toBeGreaterThan(20)
  })
})
