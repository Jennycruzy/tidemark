import { useEffect, useMemo, useRef, useState } from 'react'
import { clockNow, prefersReducedMotion, previewParam } from '../water/clock'
import { advanceSpring, fracFor, levelAtTime, sequenceAt, SEQ_END, ticks, windowFor, type SpringState } from '../water/tide'
import WaterCanvas, { newScene, type WaterScene } from '../water/WaterCanvas'
import type { WorldMarket } from '../data/types'
import { outcomeName, ticketLine } from '../app/ticket'
import { FUNDING, TIME_STAKES } from './data'
import { percent, type LiveRates } from './live'
import { Tween } from './motion'
import type { TimeStakeRow } from './results'

const DEPOSIT = 1000
const usd0 = (n: number) => `$${n.toLocaleString('en-US', { maximumFractionDigits: 0 })}`
const usd2 = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/**
 * The hero: a living gauge of a $1,000 deposit. Choosing a number of days draws the water down by that
 * stake's advance, carries the advance out to the chip, then refills it over the real median number of
 * days and settles at the mark. The gauge is zoomed around the mark so a few dollars can be seen; its
 * tick labels are real dollars.
 *
 * `stakes` are the example stakes to show: priced at Phoenix's last 30 days when `live`, otherwise the bundled
 * replay rows. `market` is a live World market the advance is priced against, when one could be read.
 */
export default function TideGauge({ stakes, live, rates, market }: { stakes: TimeStakeRow[]; live: boolean; rates: LiveRates | null; market: WorldMarket | null }) {
  const [i, setI] = useState(stakes.length - 1)
  const s = stakes[i]
  const biggest = Math.max(...stakes.map((t) => t.advance))
  const win = useMemo(() => windowFor(DEPOSIT, biggest), [biggest])
  const markFrac = fracFor(DEPOSIT, win)

  const scene = useRef<WaterScene>(newScene())
  const panel = useRef<HTMLDivElement>(null)
  const chip = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLDivElement>(null)
  const drawTag = useRef<HTMLDivElement>(null)
  const dayEl = useRef<HTMLSpanElement>(null)
  const noteEl = useRef<HTMLParagraphElement>(null)
  const params = useRef({ advance: s.advance, medianDays: s.typicalRefill })
  const started = useRef<number | null>(null)
  const spring = useRef<SpringState>({ x: DEPOSIT, v: 0 })
  const reduced = useRef(prefersReducedMotion())

  const paint = (level: number, phase: string, day: number, flow: number) => {
    const sc = scene.current
    const h = panel.current?.clientHeight ?? 0
    const y = fracFor(level, win)
    if (readout.current) {
      readout.current.style.transform = `translateY(${-(y * h).toFixed(1)}px)`
      readout.current.textContent = usd2(level)
    }
    const drawn = phase === 'draw' || phase === 'refill'
    sc.band = drawn ? { top: markFrac, bottom: Math.min(y, markFrac), a: 1 } : null
    if (drawTag.current) {
      drawTag.current.style.opacity = drawn ? '1' : '0'
      drawTag.current.style.transform = `translateY(${-(markFrac * h).toFixed(1)}px)`
    }
    if (dayEl.current) dayEl.current.textContent = phase === 'refill' || phase === 'settled' ? `Day ${day} of ${params.current.medianDays}` : `Day 0 of ${params.current.medianDays}`
    if (noteEl.current) noteEl.current.textContent = phase === 'settled' ? 'untouched' : phase === 'rest' ? 'your deposit' : 'refilling'
    sc.calm = phase === 'settled' || phase === 'rest' ? 1 : 0
    sc.level = y
    // the advance is carried out to the chip
    sc.drops = []
    if (flow > 0 && panel.current && chip.current) {
      const pr = panel.current.getBoundingClientRect()
      const cr = chip.current.getBoundingClientRect()
      const tx = (cr.left + cr.width / 2 - pr.left) / pr.width
      const ty = (cr.bottom - pr.top) / pr.height
      for (let k = 0; k < 8; k++) {
        const u = Math.min(1, Math.max(0, flow * 1.5 - k * 0.07))
        if (u <= 0 || u >= 1) continue
        const sx = 0.46 + k * 0.012
        const sy = 1 - markFrac + 0.02
        const x = sx + (tx - sx) * u
        const yy = sy + (ty - sy) * u - Math.sin(u * Math.PI) * 0.18
        sc.drops.push({ x, y: yy, a: Math.sin(u * Math.PI) })
      }
    }
  }

  // a new choice restarts the sequence from the mark
  useEffect(() => {
    params.current = { advance: s.advance, medianDays: s.typicalRefill }
    const frozen = previewParam('t') !== null
    started.current = frozen ? 0 : clockNow() + (started.current === null ? 0.7 : 0)
    spring.current = { x: DEPOSIT, v: 0 }
    if (reduced.current) paint(DEPOSIT, 'settled', s.typicalRefill, 0)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i, s.advance])

  const tick = (now: number, dt: number) => {
    if (reduced.current || started.current === null) return
    const t = Math.max(0, now - started.current)
    const p = { deposit: DEPOSIT, advance: params.current.advance, medianDays: params.current.medianDays }
    const seq = sequenceAt(t, p)
    let level: number
    if (previewParam('t') !== null) level = levelAtTime(t, p).level
    else {
      spring.current = advanceSpring(spring.current, seq.target, dt)
      level = seq.phase === 'settled' && Math.abs(spring.current.x - seq.target) < 0.004 ? seq.target : spring.current.x
      if (t > SEQ_END + 2) level = DEPOSIT
    }
    paint(level, seq.phase, seq.day, seq.flow)
  }

  const gaugeTicks = ticks(win, 7).filter((v) => fracFor(v, win) > 0.06 && fracFor(v, win) < 0.95)
  const afterDraw = DEPOSIT - s.advance
  const ticket = market ? ticketLine(s.advance, market.yesPrice, outcomeName(market, 'yes'), usd0(DEPOSIT)) : null

  return (
    <div className="tide-wrap">
    <div className="tide" ref={panel}>
      <WaterCanvas
        scene={scene}
        tick={tick}
        label={`A gauge of a ${usd0(DEPOSIT)} deposit. A ${s.days}-day stake draws the level down by ${usd2(s.advance)}, to ${usd2(afterDraw)}. Funding refills it in about ${s.typicalRefill} days, back to ${usd0(DEPOSIT)}.`}
      />
      <div className="tide-top">
        <div className="seg" role="group" aria-label="Days to stake">
          {stakes.map((t, n) => (
            <button key={t.days} aria-pressed={n === i} onClick={() => setI(n)}>
              {t.days} days
            </button>
          ))}
        </div>
        <div className="tide-chip" ref={chip}>
          <small>You get now, to bet with</small>
          <b><Tween value={s.advance} format={usd2} /></b>
        </div>
      </div>

      <div className="tide-ruler" aria-hidden="true">
        {gaugeTicks.map((v) => (
          <span key={v} className="num" style={{ bottom: `${fracFor(v, win) * 100}%` }}>{usd0(v)}</span>
        ))}
      </div>
      <div className="tide-mark" style={{ bottom: `${markFrac * 100}%` }} aria-hidden="true">
        <span>your deposit <b className="num">{usd0(DEPOSIT)}</b></span>
      </div>
      <div className="tide-draw" ref={drawTag} aria-hidden="true">
        <span className="num">−{usd2(s.advance)}</span>
      </div>
      <div className="tide-read" ref={readout} aria-hidden="true">{usd2(DEPOSIT)}</div>

      <div className="tide-facts">
        <p className="tide-day num"><span ref={dayEl}>Day 0 of {s.typicalRefill}</span></p>
        <p className="tide-state" ref={noteEl}>your deposit</p>
        <p className="tide-small">Usually refilled in <b className="num">{s.typicalRefill} days</b>. Slowest 1 in 10: <b className="num">{s.p90Refill} days</b>.</p>
      </div>
    </div>
    {ticket && <p className="tide-ticket">{ticket}</p>}
    {live && rates?.last30Days != null ? (
      <p className="tide-scale">With a $1,000 deposit on Phoenix. The advance is what a {s.days}-day stake pays now: half of what those days would earn at the rate Phoenix paid shorts over the last 30 days, {percent(rates.last30Days)} a year{rates.last90Days !== null ? ` (last 90 days: ${percent(rates.last90Days)} a year)` : ''}. Refill times are from the funding Phoenix really paid from {FUNDING.from} to {FUNDING.to}, when the same stake typically paid {usd2(TIME_STAKES[i].advance)}; the longest refill was {s.longestRefill} days.{ticket ? ' The market and its price are live from World.' : ''} The gauge is zoomed so a few dollars can be seen; its labels are real dollars.</p>
    ) : (
      <p className="tide-scale">With a $1,000 deposit on Phoenix, from the funding it really earned. The advance is what a {s.days}-day stake typically paid from {FUNDING.from} to {FUNDING.to}: half of what those days would earn at the rate the vault had recorded. The longest refill was {s.longestRefill} days.{ticket ? ' The market and its price are live from World.' : ''} The gauge is zoomed so a few dollars can be seen; its labels are real dollars.</p>
    )}
    </div>
  )
}
