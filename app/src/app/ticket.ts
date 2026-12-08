/** What an advance buys on a World market at the current asking price. A share pays one dollar if its outcome happens. */
export interface Ticket {
  /** Shares the advance buys, rounded down: whole shares from 100 up, hundredths below. */
  shares: number
  /** Asking price of one share, in dollars. */
  price: number
  /** Dollars paid if the outcome happens: one for each share. */
  payout: number
}

export function ticketFor(advanceUsd: number | null, price: number | null): Ticket | null {
  if (advanceUsd === null || price === null) return null
  if (!Number.isFinite(advanceUsd) || !Number.isFinite(price) || advanceUsd <= 0 || price <= 0 || price > 1) return null
  const exact = advanceUsd / price
  // the tiny nudge keeps 0.30 / 0.05 at 6 shares instead of 5.99
  const shares = exact >= 100 ? Math.floor(exact + 1e-9) : Math.floor(exact * 100 + 1e-9) / 100
  if (shares <= 0) return null
  return { shares, price, payout: shares }
}

const plain = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 2 })
const dollars = (n: number) => `$${n.toLocaleString('en-US', Number.isInteger(n) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
/** A price as cents: 0.05 is "5c", 0.545 is "54.5c". */
export const cents = (price: number) => `${(Math.round(price * 1000) / 10).toLocaleString('en-US', { maximumFractionDigits: 1 })}c`

/**
 * The ticket in one line: "$11.81 buys 236 shares of Arsenal at 5c: pays $236 if it happens. Your $1,000 stays either way."
 * `deposit` is the deposit as the reader should see it ("$1,000"), or null when its value is not known.
 */
export function ticketLine(advanceUsd: number | null, price: number | null, outcome: string, deposit: string | null, whose: 'your' | 'the' = 'your'): string | null {
  const t = ticketFor(advanceUsd, price)
  if (!t || advanceUsd === null) return null
  const stays = deposit ? (whose === 'your' ? `Your ${deposit} stays either way.` : `The ${deposit} deposit stays either way.`) : whose === 'your' ? 'Your deposit stays either way.' : 'The deposit stays either way.'
  return `$${advanceUsd.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} buys ${plain(t.shares)} ${t.shares === 1 ? 'share' : 'shares'} of ${outcome} at ${cents(t.price)}: pays ${dollars(t.payout)} if it happens. ${stays}`
}

/** How a market's side reads inside the ticket line: the side's own name, or "Yes" / "No" with the question. */
export function outcomeName(market: { title: string; yesLabel: string; noLabel: string }, side: 'yes' | 'no'): string {
  const label = side === 'yes' ? market.yesLabel : market.noLabel
  // A price market labels its sides with the price to beat, which is not a side's name.
  if (/^price to beat/i.test(label)) return `${side === 'yes' ? 'Yes' : 'No'} on “${market.title}”`
  return /^(yes|no)$/i.test(label) ? `${label} on “${market.title}”` : label
}
