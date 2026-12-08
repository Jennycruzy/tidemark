import vaultFile from '../../fixtures/vault.json'
import { describe, expect, it } from 'vitest'
import { createFixtureSource, fixtureConfig } from '../data/fixture'
import { usd, sol, cash } from './format'
import { lookbackRate, maxDaysAllowed, quoteStake, refillProgress, reserveGap, stakeState } from './model'
import { STAKE_AT, decodeStake } from '../tidemark'
import { PublicKey } from '@solana/web3.js'

const src = createFixtureSource()
const owner = new PublicKey(new Uint8Array(32))

describe('formatting', () => {
  it('shows millionths of a dollar', () => {
    expect(usd(38_183_040n)).toBe('$38.18')
    expect(usd(-1_500_000n)).toBe('-$1.50')
    expect(usd(1_234_567_890n)).toBe('$1,234.57')
    expect(usd(499n)).toBe('$0.00')
    expect(usd(11_810_000n, 4)).toBe('$11.8100')
  })
  it('shows lamports and CASH', () => {
    expect(sol(6_660_000_000n, 2)).toBe('6.66 SOL')
    expect(sol(1_500_000n, 4)).toBe('0.0015 SOL')
    expect(cash(27_440_000n)).toBe('27.44 CASH')
  })
})

describe('stake quote from the recorded readings', async () => {
  const cfg = fixtureConfig()
  const { vault } = await src.getSnapshot(owner)
  const now = src.now()
  const solUsd = (await src.getSolUsd())!

  it('prices 14 days the way the program does', () => {
    const q = quoteStake(vault!, cfg, 14, solUsd, now)
    expect(q.blocked).toBeNull()
    // the fixture's own stake was priced by the fixture script from the same readings
    expect(q.advanceQuote).toBe(1_633_996n)
    expect(q.advanceLamports).toBeGreaterThan(0n)
    expect(q.refillAt).toBeGreaterThan(now)
  })
  it('scales with the days and refuses outside the bounds', () => {
    const a = quoteStake(vault!, cfg, 7, solUsd, now).advanceQuote!
    const b = quoteStake(vault!, cfg, 14, solUsd, now).advanceQuote!
    expect(b).toBeGreaterThanOrEqual(a * 2n - 1n)
    expect(quoteStake(vault!, cfg, 0, solUsd, now).blocked).toBe('days')
    expect(quoteStake(vault!, cfg, 31, solUsd, now).blocked).toBe('days')
  })
  it('refuses when paused, with too few readings or stale funding', () => {
    expect(quoteStake(vault!, { ...cfg, paused: true }, 7, solUsd, now).blocked).toBe('paused')
    expect(quoteStake({ ...vault!, readings: vault!.readings.slice(-3) }, cfg, 7, solUsd, now).blocked).toBe('few-readings')
    const stale = vault!.readings.map((r, i, a) => (i === a.length - 1 ? { ...r, marketUpdated: r.timestamp - 3 * 3600 } : r))
    expect(quoteStake({ ...vault!, readings: stale }, cfg, 7, solUsd, now).blocked).toBe('stale')
  })
  it('refuses past the share of the deposit', () => {
    const q = quoteStake({ ...vault!, advanceOutstanding: 10_000_000_000n }, cfg, 7, solUsd, now)
    expect(q.blocked).toBe('over-limit')
  })
  it('refuses while the hedge is off and until the reserve is full', () => {
    expect(quoteStake({ ...vault!, hedge: 'off' }, cfg, 7, solUsd, now).blocked).toBe('hedge-off')
    const unfilled = { ...vault!, reserve: vault!.earned + 1n }
    expect(quoteStake(unfilled, cfg, 7, solUsd, now).blocked).toBe('reserve')
    expect(reserveGap(unfilled)).toBe(1n)
    expect(reserveGap(vault!)).toBe(0n)
    expect(quoteStake({ ...vault!, reserve: vault!.earned }, cfg, 7, solUsd, now).blocked).toBeNull()
  })
  it('never blocks on a reserve when the config has none', () => {
    const unfilled = { ...vault!, reserve: vault!.earned + 1n }
    expect(quoteStake(unfilled, { ...cfg, reserveBps: 0 }, 7, solUsd, now).blocked).not.toBe('reserve')
    expect(quoteStake(unfilled, { ...cfg, reserveBps: 50 }, 7, solUsd, now).blocked).toBe('reserve')
  })
  it('counts only funding above the reserve toward room', () => {
    // with nothing refilled and the mark below the funding above the reserve, outstanding falls by that gain
    const v = { ...vault!, advanceOutstanding: 5_000_000n, refillMark: 0n, reserve: vault!.earned - 1_000_000n }
    const q = quoteStake(v, cfg, 7, solUsd, now)
    expect(q.blocked).toBeNull()
  })
  it('averages the complete days among the last 30 from the daily records', () => {
    const today = Math.floor(now / 86_400)
    const days = [
      { day: today - 3, flags: 1, earned: 300_000n, market: 0n },
      { day: today - 2, flags: 1, earned: 100_000n, market: 0n },
      { day: today - 1, flags: 3, earned: 9_000_000n, market: 0n }, // incomplete: left out
      { day: today - 40, flags: 1, earned: 9_000_000n, market: 0n }, // outside the window
      { day: today, flags: 1, earned: 9_000_000n, market: 0n }, // today is still in progress
    ]
    expect(lookbackRate({ ...vault!, days }, now, 30)).toEqual({ perDay: 200_000n, days: 2 })
    expect(lookbackRate({ ...vault!, days: [] }, now, 30)).toBeNull()
  })
  it('finds the most days allowed', () => {
    expect(maxDaysAllowed(vault!, cfg, solUsd, now)).toBe(30)
  })
})

describe('stake status', () => {
  const base = decodeStake(Uint8Array.from(Buffer.from((vaultFile.stakes[0]), 'base64')))
  const set = (status: 'open' | 'linked' | 'credited', winnings = 0n) => ({ ...base, status, winnings })
  it('maps the record to what the person sees', () => {
    expect(stakeState(set('open'), null, 10n)).toEqual({ kind: 'waiting' })
    expect(stakeState(set('linked'), null, 10n)).toEqual({ kind: 'open' })
    expect(stakeState(set('credited', 27_440_000n), null, 10n)).toEqual({ kind: 'won', winnings: 27_440_000n })
    expect(stakeState(set('credited'), null, 10n)).toEqual({ kind: 'lost' })
    const market = { yesMint: base.mint, noMint: new PublicKey(new Uint8Array(32).fill(1)), determinedAtSlot: 5n, yesRedemptionBps: 10_000 }
    expect(stakeState(set('linked'), market, 4n)).toEqual({ kind: 'open' })
    expect(stakeState(set('linked'), market, 5n)).toEqual({ kind: 'ready-to-credit', wins: true })
    expect(stakeState(set('linked'), { ...market, yesRedemptionBps: 0 }, 5n)).toEqual({ kind: 'lost' })
  })
  it('measures the refill from funding since the stake', async () => {
    const { vault } = await src.getSnapshot(owner)
    const earned = vault!.earned
    expect(refillProgress(base, vault!.readings, earned)).toBe(0)
    const later = refillProgress({ ...base, created: vault!.readings[100].timestamp }, vault!.readings, earned)
    expect(later).not.toBeNull()
    expect(later!).toBeGreaterThan(0)
    expect(STAKE_AT.size).toBe(168)
  })
})
