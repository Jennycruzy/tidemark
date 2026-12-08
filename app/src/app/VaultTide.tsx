import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '../water/clock'
import { advanceSpring, fracFor, tickLabels, vaultLevel, vaultScale, windowFor, type SpringState } from '../water/tide'
import WaterCanvas, { newScene, type WaterScene } from '../water/WaterCanvas'
import { count, usdNumber } from './format'

interface Props {
  /** The deposit's dollar value: the mark. Null when it cannot be known. */
  mark: number | null
  /** What stakes have advanced and earnings have not refilled, in dollars. */
  outstanding: number
  /** The most a stake may advance, in dollars, when known. */
  limit: number | null
  /** Hourly funding readings, newest last, as dollars earned so far; each becomes a dot on the surface. */
  hourly: number[]
  /** One plain sentence for the calm state when there is nothing to draw. */
  empty: string
  held?: boolean
  /** The vault is someone else's, shown read-only: say "this vault", not "your vault". */
  watching?: boolean
}

const spring = (x: number): SpringState => ({ x, v: 0 })

/**
 * The real vault as water. The mark is the deposit's value; the level is the mark less the advance
 * a stake has drawn and earnings have not refilled; each hourly reading is a dot on the surface. When
 * the deposit, the advance or the withdrawal changes, the numbers spring from the true before to the
 * true after.
 */
export default function VaultTide({ mark, outstanding, limit, hourly, empty, held, watching }: Props) {
  const scene = useRef<WaterScene>(newScene())
  const box = useRef<HTMLDivElement>(null)
  const readout = useRef<HTMLDivElement>(null)
  const markEl = useRef<HTMLDivElement>(null)
  const markVal = useRef<HTMLElement>(null)
  const drawEl = useRef<HTMLDivElement>(null)
  const level = useRef<SpringState | null>(null)
  const markS = useRef<SpringState | null>(null)
  const anchor = useRef<SpringState | null>(null)
  const target = useRef({ mark, outstanding, limit })
  target.current = { mark, outstanding, limit }
  const reduced = useRef(prefersReducedMotion())
  const seen = useRef<number | null>(null)
  const canvasHost = useRef<HTMLDivElement>(null)

  const dots = hourly.slice(-24)

  const tick = (now: number, dt: number) => {
    const t = target.current
    if (t.mark === null) return
    const L = vaultLevel(t.mark, t.outstanding)
    const scale = vaultScale(t.mark, t.limit, t.outstanding)
    // First sight: the mark is where it belongs and the water rises to its level from the bottom of the gauge.
    // The gauge shows only a few dollars around the mark, so a rise from zero would never be inside it.
    if (!level.current) {
      level.current = spring(windowFor(t.mark, scale).lo)
      markS.current = spring(t.mark)
      anchor.current = spring(t.mark)
    }
    // Real time since the last frame, not the frame's own capped step: a browser that draws only a few frames still ends at the true level.
    const elapsed = seen.current === null ? dt : Math.min(3, Math.max(dt, now - seen.current))
    seen.current = now
    // keep the gauge window where it is until the mark moves far enough that it would leave the window
    const aT = Math.abs(t.mark - anchor.current!.x) > scale * 0.7 ? t.mark : anchor.current!.x
    const step = reduced.current ? 100 : elapsed
    level.current = advanceSpring(level.current, L, step, 90, 14)
    markS.current = advanceSpring(markS.current!, t.mark, step, 90, 14)
    anchor.current = advanceSpring(anchor.current!, aT, step, 60, 14)
    const w = windowFor(anchor.current.x, scale)
    const sc = scene.current
    const H = box.current?.clientHeight ?? 0
    const lf = fracFor(level.current.x, w)
    const mf = fracFor(markS.current!.x, w)
    sc.level = lf
    sc.calm = Math.abs(level.current.v) < 0.5 ? 0.6 : 0
    sc.band = t.outstanding > 0 ? { top: mf, bottom: Math.min(lf, mf), a: 1 } : null
    sc.ruler = tickLabels(w, 5).map((t) => ({ f: fracFor(t.value, w), label: t.label })).filter((r) => r.f > 0.05 && r.f < 0.95)
    sc.dots = dots.map((_, k) => ({ x: (k + 1) / (dots.length + 1), a: 0.4 + 0.6 * ((k + 1) / dots.length) }))
    if (readout.current) {
      readout.current.style.transform = `translateY(${-(lf * H).toFixed(1)}px)`
      readout.current.textContent = usdNumber(level.current.x)
    }
    if (markEl.current) markEl.current.style.transform = `translateY(${-(mf * H).toFixed(1)}px)`
    if (markVal.current) markVal.current.textContent = usdNumber(markS.current!.x)
    if (drawEl.current) {
      drawEl.current.style.opacity = t.outstanding > 0 ? '1' : '0'
      drawEl.current.style.transform = `translateY(${-(mf * H).toFixed(1)}px)`
    }
  }

  // with reduced motion there is no loop: redraw when the numbers change
  useEffect(() => {
    canvasHost.current?.querySelector('canvas')?.dispatchEvent(new Event('water:redraw'))
  }, [mark, outstanding, limit])

  if (mark === null || mark <= 0) {
    return (
      <div className="tide tide-calm" role="status">
        <p>{empty}</p>
      </div>
    )
  }
  const lvl = vaultLevel(mark, outstanding)
  const label = `${watching ? 'This' : 'Your'} vault as water. The mark is ${watching ? 'the' : 'your'} deposit, ${usdNumber(mark)}. ${outstanding > 0 ? `Stakes have drawn the level down by ${usdNumber(outstanding)}, to ${usdNumber(lvl)}; later earnings refill it.` : 'Nothing is advanced, so the level is at the mark.'} ${count(dots.length, 'hourly reading')} ${dots.length === 1 ? 'is' : 'are'} shown as dots on the surface.${held ? ' The deposit is held in dollars on Phoenix and is not earning.' : ''}`

  return (
    <div className="vault-wrap">
    <div className="tide vault-tide" ref={box}>
      <div ref={canvasHost} className="canvas-host">
        <WaterCanvas scene={scene} tick={tick} label={label} />
      </div>
      <div className="tide-mark vault-mark" ref={markEl} aria-hidden="true">
        <span>deposit <b className="num" ref={markVal}>{usdNumber(mark)}</b></span>
      </div>
      <div className="tide-draw vault-draw" ref={drawEl} aria-hidden="true">
        <span className="num">−{usdNumber(outstanding)} advanced</span>
      </div>
      <div className="tide-read" ref={readout} aria-hidden="true">{usdNumber(lvl)}</div>
    </div>
    <p className="tide-scale">The gauge is zoomed to show the change. Its labels are real dollars{dots.length > 0 ? `, and ${dots.length === 1 ? `the dot is ${watching ? 'this' : 'your'} vault’s only hourly reading so far` : `each dot is one of ${watching ? 'this' : 'your'} vault’s last ${dots.length} hourly readings`}` : ''}.</p>
    </div>
  )
}
