import { useEffect, useState } from 'react'
import type { WorldMarket } from '../data'
import { isCryptoSeries, seriesName } from '../data/series'
import { countdown, teamsOf } from './countdown'
import { dateTime, usdNumber } from './format'

interface Props {
  market: WorldMarket
  selected: 'yes' | 'no' | null
  disabled: boolean
  onPick: (side: 'yes' | 'no') => void
}

/** A match with real hierarchy: league, the two teams, how long until it closes, then two large halves, one for each side. */
export default function MarketCard({ market: m, selected, disabled, onPick }: Props) {
  const [now, setNow] = useState(() => Math.floor(Date.now() / 1000))
  useEffect(() => {
    if (!m.closeTime) return
    const id = setInterval(() => setNow(Math.floor(Date.now() / 1000)), 30_000)
    return () => clearInterval(id)
  }, [m.closeTime])
  const teams = teamsOf(m.title)
  const left = m.closeTime ? countdown(m.closeTime, now) : null
  const closed = left === 'closed'
  const crypto = isCryptoSeries(m.league)
  const toBeat = crypto && m.yesLabel !== 'Yes' ? m.yesLabel.replace(/^price to beat:?\s*/i, '') : null
  return (
    <article className={`mc ${selected ? 'sel' : ''}`} aria-label={m.title}>
      <header>
        <span className="mc-league">{m.league ? (crypto ? (m.league === 'WXBTC15M' ? 'Crypto, 15 minutes' : 'Crypto, this hour') : seriesName(m.league)) : 'Market'}</span>
        {m.closeTime && (
          <time className="mc-close num" dateTime={new Date(m.closeTime * 1000).toISOString()} title={dateTime(m.closeTime)}>
            {closed ? 'Closed' : <>Closes in <b>{left}</b></>}
          </time>
        )}
      </header>
      {teams ? (
        <h4 className="mc-teams"><span>{teams[0]}</span><i>vs</i><span>{teams[1]}</span></h4>
      ) : (
        <h4 className="mc-teams single">{m.title}</h4>
      )}
      {toBeat && <p className="mc-beat">Price to beat <b className="num">{toBeat}</b></p>}
      <div className="mc-sides">
        {(['yes', 'no'] as const).map((side) => {
          const label = crypto ? (side === 'yes' ? 'Yes' : 'No') : side === 'yes' ? m.yesLabel : m.noLabel
          const price = side === 'yes' ? m.yesPrice : m.noPrice
          return (
            <button key={side} className={`mc-side ${side}`} disabled={disabled || closed} aria-pressed={selected === side} onClick={() => onPick(side)}>
              <span className="mc-label">{label}</span>
              <b className={price !== null ? 'num' : 'none'}>{price !== null ? usdNumber(price) : 'no price'}</b>
            </button>
          )
        })}
      </div>
    </article>
  )
}
