import type { WorldMarket } from '../data/types'
import { ticketFor } from './ticket'

/**
 * A practice stake: the same quote and the same World price a real stake would get, kept in this browser only.
 * No transaction is sent and no money moves. Its result is the real market's result.
 */
export interface PracticeStake {
  id: string
  /** Unix seconds. */
  made: number
  days: number
  /** The practice deposit, in dollars. */
  depositUsd: number
  /** Dollars a deposit of that size would have been advanced, at the live vault's rate. */
  advanceUsd: number
  /** Unix seconds by which earnings would have paid the advance back, when the quote gave one. */
  refillAt: number | null
  ticker: string
  title: string
  side: 'yes' | 'no'
  sideLabel: string
  /** World's asking price for one share when the stake was placed. */
  price: number
  shares: number
  /** Looks the market up again once it has closed. */
  yesMint: string
  closeTime: number | null
  result: 'won' | 'lost' | null
}

const KEY = 'tidemark.practice.v1'
const MAX = 20

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

const valid = (s: unknown): s is PracticeStake => {
  const p = s as PracticeStake | null
  return !!p && typeof p.id === 'string' && typeof p.ticker === 'string' && typeof p.yesMint === 'string'
    && (p.side === 'yes' || p.side === 'no') && Number.isFinite(p.advanceUsd) && Number.isFinite(p.depositUsd) && Number.isFinite(p.shares) && Number.isFinite(p.price)
}

export function loadPractice(store: Store): PracticeStake[] {
  try {
    const raw = JSON.parse(store.getItem(KEY) ?? '[]')
    return Array.isArray(raw) ? raw.filter(valid) : []
  } catch {
    return []
  }
}

export function savePractice(store: Store, stakes: PracticeStake[]): void {
  try {
    if (stakes.length === 0) store.removeItem(KEY)
    else store.setItem(KEY, JSON.stringify(stakes.slice(0, MAX)))
  } catch {
    // A browser that refuses storage still shows the stake until the page is closed.
  }
}

/** The deposit a practice stake is sized for. */
export const PRACTICE_DEPOSIT_USD = 1000

/** What a deposit of `depositUsd` would be advanced, given what the live vault of `vaultUsd` is advanced. */
export function scaleAdvance(advanceUsd: number | null, vaultUsd: number | null, depositUsd = PRACTICE_DEPOSIT_USD): number | null {
  if (advanceUsd === null || vaultUsd === null || !(vaultUsd > 0) || !(advanceUsd > 0)) return null
  return Math.floor((advanceUsd * depositUsd / vaultUsd) * 100) / 100
}

/** A side's name as a stake row shows it: the side's own name, or Yes / No where the market has none. */
export function sideName(market: Pick<WorldMarket, 'yesLabel' | 'noLabel'>, side: 'yes' | 'no'): string {
  const label = side === 'yes' ? market.yesLabel : market.noLabel
  return /^price to beat/i.test(label) || !label ? (side === 'yes' ? 'Yes' : 'No') : label
}

/** Builds a practice stake from what the screen is showing. Null when the advance buys nothing at that price. */
export function makePractice(
  market: WorldMarket, side: 'yes' | 'no', days: number, advanceUsd: number | null, refillAt: number | null, now: number, depositUsd = PRACTICE_DEPOSIT_USD,
): PracticeStake | null {
  const price = side === 'yes' ? market.yesPrice : market.noPrice
  const ticket = ticketFor(advanceUsd, price)
  if (!ticket || advanceUsd === null) return null
  return {
    id: `${now}-${market.ticker}-${side}`, made: now, days, depositUsd, advanceUsd, refillAt, ticker: market.ticker, title: market.title, side, sideLabel: sideName(market, side),
    price: ticket.price, shares: ticket.shares, yesMint: market.yesMint, closeTime: market.closeTime, result: null,
  }
}

/** The stake with World's result applied, once World has one. */
export function settlePractice(stake: PracticeStake, market: Pick<WorldMarket, 'result'> | null): PracticeStake {
  if (stake.result !== null || !market?.result) return stake
  return { ...stake, result: market.result === stake.side ? 'won' : 'lost' }
}

/** Whether it is time to ask World for the result. */
export const duePractice = (stake: PracticeStake, now: number): boolean =>
  stake.result === null && stake.closeTime !== null && stake.closeTime <= now
