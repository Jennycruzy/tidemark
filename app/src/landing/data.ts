/** Figures shown on the landing page. Every number comes from the repository's evidence files. */

/** evidence/bettors/results.md */
export const BETTORS = { wallets: 150, settled: 59, lost: 35, lostPercent: 59, totalLostUsd: 16_284 }

/** evidence/funding/results.md, "What a short earned" (Phoenix SOL-PERP) */
export const FUNDING = { perYearPercent: 14.4, daysPositivePercent: 95, worstThirtyDaysPercent: 0.52, earnedOn1000: 38.18, from: '1 September 2026', to: '7 December 2026' }

/** evidence/funding/results.md, "Time-stakes on Phoenix SOL", per $1,000 deposited */
export const TIME_STAKES = [
  { days: 14, advance: 5.51, typicalRefill: 11, p90Refill: 20, longestRefill: 31 },
  { days: 30, advance: 11.81, typicalRefill: 22, p90Refill: 38, longestRefill: 51 },
  { days: 45, advance: 17.71, typicalRefill: 35, p90Refill: 59, longestRefill: 60 },
]

/** The switch rule over the past year (evidence/funding/results.md) */
export const BAD_YEAR = { venue: 'Hyperliquid', paidShortsPercent: 1.2, deepestDipPercent: 0.03 }

/** README, "Safe by design", in plain words */
export const PROTECTIONS = [
  { title: 'Your deposit is never bet', body: 'Only you can take value out of the vault, and only to your own accounts. A stake pays you an advance and nothing more.' },
  { title: 'Advances stay small', body: 'Every stake is checked against a fixed share of your deposit. Past it, the stake is refused.' },
  { title: 'The hedge never goes beyond what you hold', body: 'After every change the program checks that the short is no bigger than your SOL.' },
  { title: 'Only real World markets can be attached', body: 'The program reads the market itself and checks it is a genuine World market that pays out in CASH and is still open.' },
  { title: 'No key can move your money', body: 'The only special key can pause new stakes. Deposits, withdrawals and winnings never ask it.' },
  { title: 'Nobody types in a price', body: 'The program reads prices from Phoenix itself. A stake takes one number from you: the days.' },
  { title: 'The settings are fixed', body: 'They are written once when the program is set up, and nothing can change them afterwards.' },
]
