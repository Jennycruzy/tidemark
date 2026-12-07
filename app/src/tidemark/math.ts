/**
 * The program's own arithmetic, repeated so the screens can show what a stake
 * will pay before it is signed. Money is in quote lots (millionths of a
 * dollar) unless a name says lamports. Integer division truncates toward zero,
 * as it does in the program.
 */
import type { Reading } from './state/vault'

export type Point = readonly [timestamp: number, total: bigint]

export const fundingPoints = (readings: Reading[]): Point[] => readings.map((r) => [r.timestamp, r.fundingAccumulated])

/** Funding earned per day over the newest `windowHours` of readings, in quote lots. */
export function fundingPerDay(points: readonly Point[], windowHours: number): bigint | null {
  const last = points[points.length - 1]
  if (!last) return null
  const [endTime, endTotal] = last
  const from = Math.max(0, endTime - windowHours * 3600)
  const first = points.find(([t]) => t >= from)
  if (!first) return null
  const span = endTime - first[0]
  if (span <= 0) return null
  return ((endTotal - first[1]) * 86_400n) / BigInt(span)
}

/** The rate an advance is priced on: the lower of the trailing week and trailing three days. */
export function pricingRate(points: readonly Point[]): bigint | null {
  const week = fundingPerDay(points, 168)
  const three = fundingPerDay(points, 72)
  if (week === null || three === null) return null
  return week < three ? week : three
}

/** Quote lots paid for `days` of funding at `ratePerDay`, after the haircut. */
export function advanceFor(ratePerDay: bigint, days: number, haircutBps: number): bigint | null {
  if (ratePerDay <= 0n) return null
  return (ratePerDay * BigInt(days) * BigInt(haircutBps)) / 10_000n
}

/** How much more may be advanced: the share of the deposit's value, less what is outstanding. */
export function stakeRoom(depositValue: bigint, maxStakeBps: number, outstanding: bigint): bigint {
  const limit = (depositValue * BigInt(maxStakeBps)) / 10_000n
  return limit > outstanding ? limit - outstanding : 0n
}

/** Funding earned beyond the highest total already counted pays down what is outstanding. */
export function applyRefill(outstanding: bigint, mark: bigint, earnedNow: bigint): { outstanding: bigint; mark: bigint } {
  if (earnedNow <= mark) return { outstanding, mark }
  const gain = earnedNow - mark
  return { outstanding: outstanding > gain ? outstanding - gain : 0n, mark: earnedNow }
}

/** Quote lots that `lamports` is worth at `priceTicks`. */
export function quoteLotsFor(lamports: bigint, priceTicks: bigint, tickSize: bigint, lotLamports: bigint): bigint {
  return (lamports * priceTicks * tickSize) / lotLamports
}

/** Lamports that `quoteLots` buys at `priceTicks`. */
export function lamportsForQuote(quoteLots: bigint, priceTicks: bigint, tickSize: bigint, lotLamports: bigint): bigint | null {
  const perLot = priceTicks * tickSize
  return perLot === 0n ? null : (quoteLots * lotLamports) / perLot
}

/** Whole hedge lots that fit in `lamports`. */
export const lotsFor = (lamports: bigint, lotLamports: bigint) => lamports / lotLamports

/** What the program does to the short to match the collateral. */
export function hedgeAdjust(positionLots: bigint, collateralLots: bigint): { kind: 'nothing' | 'sell' | 'buy'; lots: bigint } {
  if (positionLots > 0n) return { kind: 'nothing', lots: 0n }
  const short = -positionLots
  if (short < collateralLots) return { kind: 'sell', lots: collateralLots - short }
  if (short > collateralLots) return { kind: 'buy', lots: short - collateralLots }
  return { kind: 'nothing', lots: 0n }
}

/** What a winning outcome pays: tokens times the redemption share (rounded up as in the program). */
export function expectedWinnings(amount: bigint, bps: number): bigint {
  return (amount * BigInt(bps) + 9_999n) / 10_000n
}

/** The funding earned beyond the cost reserve: only this refills advances. */
export function fundingAboveReserve(earned: bigint, reserve: bigint): bigint {
  const above = earned - reserve
  return above > 0n ? above : 0n
}

/** The reserve for a deposit worth `depositValue` quote lots. */
export function reserveTarget(depositValue: bigint, reserveBps: number): bigint {
  return depositValue <= 0n ? 0n : (depositValue * BigInt(reserveBps)) / 10_000n
}

/** SOL to sell (lamports) to clear `debt` quote lots, with the program's allowance for the tolerance. Mirrors the program's own sizing. */
export function debtSaleLamports(debt: bigint, priceTicksNow: bigint, tickSize: bigint, lotLamports: bigint, toleranceBps: number): bigint | null {
  const perLot = priceTicksNow * tickSize
  if (perLot <= 0n || debt <= 0n) return null
  const needed = ((debt + 1n) * lotLamports + perLot - 1n) / perLot
  const scaled = needed * BigInt(10_000 + 2 * toleranceBps)
  return (scaled + 9_999n) / 10_000n
}
