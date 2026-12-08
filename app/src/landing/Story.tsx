import { useEffect, useRef, useState } from 'react'
import { prefersReducedMotion, previewParam } from '../water/clock'
import { storyAt, STORY } from '../water/tide'
import WaterCanvas, { newScene, type WaterScene } from '../water/WaterCanvas'
import hourly from './hourly.json'

const STEPS = [
  { title: 'Deposit', body: 'Put SOL into your own vault. It stays yours and you can take it out whenever you like.' },
  { title: 'Earn', body: 'The vault keeps your deposit hedged on Phoenix and records its earnings every hour.' },
  { title: 'Stake days', body: 'Choose a number of days. The program pays you that many days of expected earnings now.' },
  { title: 'Bet and get paid', body: 'Buy a Yes or No position on a World market. Winnings arrive in your vault. If you lose, later earnings pay the advance back.' },
] as const

const HOURS = hourly.hours.length
const EARNED = hourly.hours.map(([, v]) => v as number)

/**
 * One scene driven by scroll: the same water carries four states. The deposit pours in, hourly payments
 * raise the level, a stake draws it down and a ticket slides out, and the result either splashes into a
 * separate winnings glass or refills the water quietly.
 */
export default function Story({ stake }: { stake: { days: number; advance: number } }) {
  const stakeRef = useRef(stake)
  stakeRef.current = stake
  const outer = useRef<HTMLElement>(null)
  const scene = useRef<WaterScene>(newScene())
  const panel = useRef<HTMLDivElement>(null)
  const read = useRef<HTMLDivElement>(null)
  const mark = useRef<HTMLDivElement>(null)
  const draw = useRef<HTMLDivElement>(null)
  const ticket = useRef<HTMLDivElement>(null)
  const glass = useRef<HTMLDivElement>(null)
  const fill = useRef<HTMLDivElement>(null)
  const splash = useRef<HTMLDivElement>(null)
  const [win, setWin] = useState(true)
  const winRef = useRef(true)
  winRef.current = win
  const phase = useRef(-1)
  const reduced = useRef(prefersReducedMotion())
  const canvasHost = useRef<HTMLDivElement>(null)

  const progress = () => {
    const frozen = previewParam('p')
    if (frozen !== null) return frozen
    const el = outer.current
    if (!el) return 0
    const r = el.getBoundingClientRect()
    const span = r.height - window.innerHeight
    return span <= 0 ? 0 : Math.min(1, Math.max(0, -r.top / span))
  }

  const tick = () => {
    const p = progress()
    const st = storyAt(p, HOURS, winRef.current)
    const sc = scene.current
    const H = panel.current?.clientHeight ?? 0
    sc.level = st.level
    sc.pour = st.phase === 0 ? Math.min(0.999, Math.max(0.001, st.level / STORY.markFrac)) : 1
    sc.calm = st.phase === 0 ? 0 : 0.4
    sc.drift = p * 900
    sc.dots = Array.from({ length: st.dots }, (_, k) => ({ x: (k + 1) / (HOURS + 1), a: 0.35 + 0.65 * (k === st.dots - 1 ? 1 : 0.5) }))
    sc.band = st.mark !== null && st.draw > 0 ? { top: st.mark, bottom: st.level, a: Math.min(1, st.draw * 2) } : null

    const earned = EARNED.slice(0, st.dots).reduce((a, b) => a + b, 0)
    if (read.current) {
      read.current.style.transform = `translateY(${-(st.level * H).toFixed(1)}px)`
      read.current.textContent = st.phase === 0 ? `$${Math.round(1000 * (st.level / STORY.markFrac)).toLocaleString('en-US')}` : `$${(1000 + earned - (st.mark !== null ? stakeRef.current.advance * st.draw : 0)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    }
    if (mark.current) {
      mark.current.style.opacity = st.mark === null ? '0' : '1'
      mark.current.style.transform = `translateY(${-((st.mark ?? 0) * H).toFixed(1)}px)`
    }
    if (draw.current) {
      draw.current.style.opacity = st.mark !== null && st.draw > 0.05 ? '1' : '0'
      draw.current.style.transform = `translateY(${-((st.mark ?? 0) * H).toFixed(1)}px)`
    }
    if (ticket.current) {
      ticket.current.style.opacity = String(st.ticket)
      ticket.current.style.transform = `translate3d(${((1 - st.ticket) * -40).toFixed(1)}px, ${((1 - st.ticket) * -18).toFixed(1)}px, 0) rotate(${(-4 + st.ticket * 4).toFixed(2)}deg)`
    }
    const showGlass = st.phase === 3 && winRef.current
    if (glass.current) glass.current.style.opacity = showGlass ? '1' : '0'
    if (fill.current) fill.current.style.transform = `scaleY(${showGlass ? st.result : 0})`
    if (splash.current) {
      splash.current.style.opacity = showGlass && st.result < 0.98 ? String(Math.sin(st.result * Math.PI)) : '0'
      splash.current.style.transform = `translateY(${(-st.result * 26).toFixed(1)}px)`
    }
    const el = outer.current
    if (el && phase.current !== st.phase) {
      phase.current = st.phase
      el.dataset.phase = String(st.phase)
    }
  }

  // a frozen preview scrolls the scene into view so a screenshot shows it
  useEffect(() => {
    if (previewParam('p') !== null) outer.current?.scrollIntoView({ behavior: 'instant' as ScrollBehavior })
  }, [])

  // with reduced motion there is no frame loop: redraw when the page scrolls or the outcome changes
  useEffect(() => {
    if (!reduced.current) return
    const canvas = canvasHost.current?.querySelector('canvas')
    const redraw = () => canvas?.dispatchEvent(new Event('water:redraw'))
    window.addEventListener('scroll', redraw, { passive: true })
    redraw()
    return () => window.removeEventListener('scroll', redraw)
  }, [])
  useEffect(() => {
    canvasHost.current?.querySelector('canvas')?.dispatchEvent(new Event('water:redraw'))
  }, [win, stake.advance])

  return (
    <section className="story scene-deep" id="how" ref={outer} data-phase="0">
      <div className="story-pin wrap">
        <div className="story-copy">
          <h2>How it works</h2>
          <ol className="story-steps">
            {STEPS.map((s, n) => (
              <li key={s.title} data-n={n} data-num={n + 1}>
                <h3>{s.title}</h3>
                <p>{s.body}</p>
              </li>
            ))}
          </ol>
          <div className="seg story-toggle" role="group" aria-label="How the bet ends">
            <button aria-pressed={win} onClick={() => setWin(true)}>If it wins</button>
            <button aria-pressed={!win} onClick={() => setWin(false)}>If it loses</button>
          </div>
        </div>
        <div className="tide story-panel" ref={panel}>
          <div ref={canvasHost} className="canvas-host">
            <WaterCanvas
              scene={scene}
              tick={tick}
              label="One vault through four states: the deposit pours in, hourly payments raise the level, a stake draws it down by the advance and hands out a ticket, then a win fills a separate winnings glass while a loss quietly refills the water."
            />
          </div>
          <div className="tide-mark story-mark" ref={mark} aria-hidden="true"><span>the mark</span></div>
          <div className="tide-draw story-draw" ref={draw} aria-hidden="true"><span className="num">−${stake.advance.toFixed(2)}</span></div>
          <div className="tide-read" ref={read} aria-hidden="true">$0</div>
          <div className="ticket" ref={ticket} aria-hidden="true">
            <small>Stake</small>
            <b>{stake.days} days on Arsenal</b>
            <span className="num">${stake.advance.toFixed(2)} to bet with</span>
          </div>
          <div className="glass" ref={glass} aria-hidden="true">
            <div className="glass-body"><div className="glass-fill" ref={fill} /></div>
            <div className="glass-splash" ref={splash}><i /><i /><i /></div>
            <small>winnings</small>
          </div>
        </div>
      </div>
    </section>
  )
}
