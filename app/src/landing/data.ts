/** Figures shown on the landing page. Funding and time-stake numbers are read from evidence/funding/results.md. */
import resultsText from '../../../evidence/funding/results.md?raw'
import { parseResults } from './results'
import { SWITCH_LOOKBACK_DAYS } from '../rules'

const results = parseResults(resultsText)

/** evidence/bettors/results.md */
export const BETTORS = { wallets: 150, settled: 59, lost: 35, lostPercent: 59, totalLostUsd: 16_284 }

export const FUNDING = {
  perYearPercent: results.perYearPercent,
  daysPositivePercent: results.daysPositivePercent,
  worstThirtyDaysPercent: results.worstThirtyDaysPercent,
  earnedOn1000: results.earnedOn1000,
  from: results.from,
  to: results.to,
}

export const TIME_STAKES = results.timeStakes

export const BAD_YEAR = {
  venue: 'Hyperliquid',
  paidShortsPercent: results.hyperliquidPaidShortsPercent,
  deepestDipPercent: results.hyperliquidDeepestDipPercent,
}

/** README, "Safe by design", in plain words */
export const PROTECTIONS = [
  { title: 'Your deposit is never bet', body: 'Only you can take value out of the vault, and only to your own accounts. A stake pays you an advance and nothing more.' },
  { title: 'Advances stay small', body: 'Every stake is checked against a fixed share of your deposit. Past it, the stake is refused. An advance is priced at half the funding your vault has really been earning.' },
  { title: 'The hedge never goes beyond what you hold', body: 'After every change the program checks that the short is no bigger than your SOL.' },
  { title: 'Funding against you moves the deposit into dollars', body: `If the last ${SWITCH_LOOKBACK_DAYS} days of funding turn against the short, the program sells the deposit into dollars on Phoenix and waits, so its dollar value stays put.` },
  { title: 'Only real World markets can be attached', body: 'The program reads the market itself and checks it is a genuine World market that pays out in CASH and is still open.' },
  { title: 'No key can move your money', body: 'The only special key can pause new stakes. Deposits, withdrawals and winnings never ask it.' },
  { title: 'Nobody types in a price', body: 'The program reads prices from Phoenix itself. A stake takes one number from you: the days.' },
  { title: 'The settings are fixed', body: 'They are written once when the program is set up, and nothing can change them afterwards.' },
]
