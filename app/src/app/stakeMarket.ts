import type { WorldMarket } from '../data/types'
import { shortKey } from './format'

/** What a stake's card says about the market it holds a position on. */
export interface StakeMarketText {
  /** The market's question and the side held: "SOL price up in next 60 mins? · Yes". The short address only when the market could not be looked up. */
  title: string
  /** The side held, as the market names it, or Yes / No. Null when it cannot be told. */
  side: string | null
  /** The price the market is measured against, for the hourly price markets: "$60.05". */
  priceToBeat: string | null
}

const BEAT = /^price to beat:?\s*(.*)$/i

/**
 * `info` is the market as World describes it (null when the lookup failed); `chain` is the market's own account
 * (null when it could not be read). Which side the stake holds comes from its outcome mint, checked against either.
 */
export function stakeMarketText(
  info: Pick<WorldMarket, 'title' | 'yesLabel' | 'noLabel' | 'yesMint' | 'noMint'> | null,
  chain: { yesMint: string; noMint: string } | null,
  stakeMint: string,
  ledger: string,
): StakeMarketText {
  const mints = info ?? chain
  const held = mints ? (mints.yesMint === stakeMint ? 'yes' : mints.noMint === stakeMint ? 'no' : null) : null
  const plain = held === 'yes' ? 'Yes' : held === 'no' ? 'No' : null
  if (!info) return { title: `Market ${shortKey(ledger)}${plain ? ` · ${plain}` : ''}`, side: plain, priceToBeat: null }
  const label = held === 'yes' ? info.yesLabel : held === 'no' ? info.noLabel : null
  const beat = BEAT.exec(info.yesLabel)?.[1].trim() ?? null
  // The hourly price markets carry the price to beat where other markets carry a side's name.
  const side = label === null ? null : BEAT.test(label) ? plain : label
  return { title: side ? `${info.title} · ${side}` : info.title, side, priceToBeat: beat && !/^tbd$/i.test(beat) ? beat : null }
}

/** Once the market is decided: whether the side this stake holds won. */
export const resultText = (side: string | null, won: boolean): string => `${side ?? 'This side'} ${won ? 'won' : 'lost'}`
