import type { Config, Reading, Stake, Vault, WorldMarketAccount } from '../tidemark'
import { SWITCH_DWELL_DAYS, SWITCH_LOOKBACK_DAYS } from '../rules'
import { RING_CAPACITY, advanceFor, applyRefill, fundingAboveReserve, fundingPerDay, fundingPoints, lamportsForQuote, pricingRate, quoteLotsFor, redemptionBps, isDetermined, stakeRoom } from '../tidemark'

const DAY = 86_400

/** Dollars per SOL to the exchange's price in ticks, for one hedge lot. */
export const priceTicks = (solUsd: number, cfg: Pick<Config, 'lotsLamports' | 'tickSize'>): bigint => {
  const perLotQuote = (solUsd * 1e6 * Number(cfg.lotsLamports)) / 1e9
  return BigInt(Math.round(perLotQuote / Number(cfg.tickSize)))
}

/** The deposit's value in quote lots: its SOL at the price plus the recorded quote balance. */
export function depositValue(vault: Vault, cfg: Config, solUsd: number): bigint {
  const last = vault.readings[vault.readings.length - 1]
  const quote = last ? last.quoteLots : 0n
  const v = quoteLotsFor(vault.solLamports, priceTicks(solUsd, cfg), cfg.tickSize, cfg.lotsLamports) + quote
  return v > 0n ? v : 0n
}

export type StakeBlock =
  | 'paused'
  | 'days'
  | 'few-readings'
  | 'stale'
  | 'no-funding'
  | 'over-limit'
  | 'hedge-off'
  | 'reserve'

export interface StakeQuote {
  days: number
  /** What the program pays, quote lots. Null when it would refuse. */
  advanceQuote: bigint | null
  advanceLamports: bigint | null
  /** The funding rate it is priced on, quote lots per day. */
  ratePerDay: bigint | null
  /** When funding refills it, unix seconds. */
  refillAt: number | null
  refillDays: number | null
  /** Most that may still be advanced, quote lots. */
  room: bigint | null
  blocked: StakeBlock | null
}

/** Prices a stake the way `stake` does, from the vault's recorded readings. */
export function quoteStake(vault: Vault, cfg: Config, days: number, solUsd: number | null, now: number): StakeQuote {
  const none = (blocked: StakeBlock, extra: Partial<StakeQuote> = {}): StakeQuote => ({
    days, advanceQuote: null, advanceLamports: null, ratePerDay: null, refillAt: null, refillDays: null, room: null, blocked, ...extra,
  })
  if (cfg.paused) return none('paused')
  if (vault.hedge === 'off') return none('hedge-off')
  if (days < cfg.minDays || days > cfg.maxDays) return none('days')
  if (vault.readings.length < cfg.minReadings) return none('few-readings')
  const last = vault.readings[vault.readings.length - 1]
  if (!last || last.timestamp < last.marketUpdated || last.timestamp - last.marketUpdated > cfg.fundingAgeMinutes * 60) return none('stale')
  const rate = pricingRate(fundingPoints(vault.readings))
  if (rate === null || rate <= 0n) return none('no-funding')
  const advanceQuote = advanceFor(rate, days, cfg.haircutBps)
  if (advanceQuote === null || advanceQuote <= 0n) return none('no-funding')
  if (vault.earned < vault.reserve) return none('reserve', { ratePerDay: rate })

  let room: bigint | null = null
  let advanceLamports: bigint | null = null
  if (solUsd !== null) {
    const ticks = priceTicks(solUsd, cfg)
    const { outstanding } = applyRefill(vault.advanceOutstanding, vault.refillMark, fundingAboveReserve(vault.earned, vault.reserve))
    room = stakeRoom(depositValue(vault, cfg, solUsd), cfg.maxStakeBps, outstanding)
    advanceLamports = lamportsForQuote(advanceQuote, ticks, cfg.tickSize, cfg.lotsLamports)
    if (advanceQuote > room) return none('over-limit', { ratePerDay: rate, room })
  }
  const refillDays = Math.max(1, Math.ceil(Number(advanceQuote) / Number(rate)))
  return { days, advanceQuote, advanceLamports, ratePerDay: rate, refillAt: now + refillDays * DAY, refillDays, room, blocked: null }
}

/** The most days that may be staked, given the room left. */
export function maxDaysAllowed(vault: Vault, cfg: Config, solUsd: number | null, now: number): number {
  for (let d = cfg.maxDays; d >= cfg.minDays; d--) {
    const q = quoteStake(vault, cfg, d, solUsd, now)
    if (q.blocked === null) return d
    if (q.blocked !== 'over-limit') return cfg.maxDays
  }
  return cfg.minDays
}

export type StakeState =
  | { kind: 'waiting' }
  | { kind: 'open' }
  | { kind: 'ready-to-credit'; wins: boolean }
  | { kind: 'won'; winnings: bigint }
  | { kind: 'lost' }

/** Where a stake stands, from its own record and the market's chain state. */
export function stakeState(stake: Stake, market: WorldMarketAccount | null, slot: bigint): StakeState {
  if (stake.status === 'open') return { kind: 'waiting' }
  if (stake.status === 'credited') return stake.winnings > 0n ? { kind: 'won', winnings: stake.winnings } : { kind: 'lost' }
  if (!market || !isDetermined(market, slot)) return { kind: 'open' }
  const bps = redemptionBps(market, stake.mint)
  return bps !== null && bps > 0 ? { kind: 'ready-to-credit', wins: true } : { kind: 'lost' }
}

/** Share of the advance that funding has paid back since the stake was made, 0 to 1. Null if the readings no longer reach back that far. */
export function refillProgress(stake: Stake, readings: Reading[], earnedNow: bigint): number | null {
  const first = readings[0]
  if (!first || first.timestamp > stake.created + 3600 || stake.refillTarget === 0n) return null
  let at = first
  for (const r of readings) if (r.timestamp <= stake.created) at = r
  const gained = earnedNow - at.fundingAccumulated
  if (gained <= 0n) return 0
  return Math.min(1, Number(gained) / Number(stake.refillTarget))
}

/** Funding earned per day over the last week, quote lots, for display. */
export const weekRate = (vault: Vault): bigint | null => {
  const pts = fundingPoints(vault.readings)
  const last = pts[pts.length - 1]
  if (!last) return null
  const from = last[0] - 168 * 3600
  const first = pts.find(([t]) => t >= from)
  if (!first || last[0] === first[0]) return null
  return ((last[1] - first[1]) * 86_400n) / BigInt(last[0] - first[0])
}

export interface SwitchView {
  /** What pressing "Switch" would do, if the rule allows it now. */
  action: 'turn-off' | 'turn-on' | null
  /** Why not, in plain words, when the rule does not allow it. */
  why: string | null
}

/** Applies the program's switch rule to the vault's readings, so the screen can say whether a switch is allowed. */
export function switchView(vault: Vault, cfg: Config, now: number): SwitchView {
  const wait = (why: string): SwitchView => ({ action: null, why })
  if (vault.hedge === 'never') return wait('The hedge has not started yet.')
  if (vault.readings.length < cfg.minReadings) return wait('Your vault needs a few more hourly readings first.')
  const hours = SWITCH_LOOKBACK_DAYS * 24
  const own = fundingPerDay(fundingPoints(vault.readings), hours)
  if (own === null) return wait('Your vault needs a few more hourly readings first.')
  const last = vault.readings[vault.readings.length - 1]
  const fresh = last.timestamp >= last.marketUpdated && last.timestamp - last.marketUpdated <= cfg.fundingAgeMinutes * 60
  let action: SwitchView['action'] = null
  if (vault.hedge === 'on' && own < 0) action = 'turn-off'
  else if (vault.hedge === 'off') {
    if (!fresh) return wait('The market’s latest funding reading is too old.')
    const market: [number, bigint][] = vault.readings.filter((r) => r.timestamp >= r.marketUpdated && r.timestamp - r.marketUpdated <= cfg.fundingAgeMinutes * 60).map((r) => [r.timestamp, r.marketFunding])
    const span = market.length ? market[market.length - 1][0] - market[0][0] : 0
    if (span < (RING_CAPACITY - 1) * 3600) return wait('The vault needs a full run of fresh market readings before it can switch back.')
    const m = fundingPerDay(market, hours)
    if (m !== null && m >= 0n) action = 'turn-on'
  }
  if (!action) return wait(vault.hedge === 'on' ? `Funding over the last ${SWITCH_LOOKBACK_DAYS} days is not negative, so the hedge stays on.` : `Market funding over the last ${SWITCH_LOOKBACK_DAYS} days has not recovered yet.`)
  if (vault.lastSwitch !== 0 && now < vault.lastSwitch + SWITCH_DWELL_DAYS * 86_400) return wait(`The hedge was switched less than ${SWITCH_DWELL_DAYS} days ago.`)
  return { action, why: null }
}

/** Funding the vault still has to earn before staking opens, quote lots. */
export const reserveGap = (vault: Vault): bigint => (vault.earned >= vault.reserve ? 0n : vault.reserve - vault.earned)
