import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { prefersReducedMotion } from '../water/clock'

/**
 * How an entrance animation stands. Everything starts `shown`: the finished state, with the real numbers on the
 * page, so nothing depends on a scroll to be readable. Only when the reader starts to scroll, and the element is
 * still below the screen, does it step back to `waiting`; it plays (`entering`) as it comes into view.
 */
export type Entrance = 'shown' | 'waiting' | 'entering'

export function useEntrance<T extends Element>(threshold = 0.35): [React.RefObject<T>, Entrance] {
  const ref = useRef<T>(null)
  const [phase, setPhase] = useState<Entrance>('shown')
  useEffect(() => {
    if (prefersReducedMotion() || typeof IntersectionObserver === 'undefined') return
    const arm = () => {
      const el = ref.current
      if (el && el.getBoundingClientRect().top >= window.innerHeight) setPhase('waiting')
    }
    window.addEventListener('scroll', arm, { once: true, passive: true })
    return () => window.removeEventListener('scroll', arm)
  }, [])
  useEffect(() => {
    if (phase !== 'waiting' || !ref.current) return
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          setPhase('entering')
          io.disconnect()
        }
      },
      { threshold },
    )
    io.observe(ref.current)
    return () => io.disconnect()
  }, [phase, threshold])
  return [ref, phase]
}

const easeOut = (x: number) => 1 - Math.pow(1 - x, 3)

/**
 * A figure that shows its real value, and counts up to it when it scrolls into view. The final text is always
 * in the layout (invisible), so the width never changes and screen readers read the real number.
 */
export function CountUp({ value, format, ms = 1400, delay = 0 }: { value: number; format: (n: number) => string; ms?: number; delay?: number }) {
  const [ref, phase] = useEntrance<HTMLSpanElement>(0.4)
  const live = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const el = live.current
    if (!el) return
    if (phase !== 'entering') {
      el.textContent = format(phase === 'waiting' ? 0 : value)
      return
    }
    let raf = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const k = Math.min(1, Math.max(0, (now - t0 - delay) / ms))
      el.textContent = format(value * easeOut(k))
      if (k < 1) raf = requestAnimationFrame(step)
      else el.textContent = format(value)
    }
    raf = requestAnimationFrame(step)
    return () => {
      cancelAnimationFrame(raf)
      el.textContent = format(value)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, value])
  return (
    <span className="count num" ref={ref}>
      <span className="count-final">{format(value)}</span>
      <span className="count-live" ref={live} aria-hidden="true">{format(value)}</span>
    </span>
  )
}

/**
 * A figure that glides from the value it showed to the new one when the value changes, with a small pop, so a
 * choice visibly moves its number. It shows the true value at once on first sight and with reduced motion.
 */
export function Tween({ value, format, ms = 520 }: { value: number; format: (n: number) => string; ms?: number }) {
  const el = useRef<HTMLSpanElement>(null)
  const shown = useRef<number | null>(null)
  const fmt = useRef(format)
  fmt.current = format
  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const from = shown.current
    if (from === null || from === value || prefersReducedMotion() || !Number.isFinite(from) || !Number.isFinite(value)) {
      shown.current = value
      node.textContent = fmt.current(value)
      return
    }
    node.textContent = fmt.current(from)
    let raf = 0
    const t0 = performance.now()
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / ms)
      const v = k < 1 ? from + (value - from) * easeOut(k) : value
      shown.current = v
      node.textContent = fmt.current(v)
      if (k < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    node.animate?.([{ transform: 'scale(1)' }, { transform: 'scale(1.09)', offset: 0.3 }, { transform: 'scale(1)' }], { duration: ms, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' })
    return () => cancelAnimationFrame(raf)
  }, [value, ms])
  return <span className="tween num" ref={el} />
}

/** The edge between two scenes: a wave that drifts sideways, filled with the colour of the scene it leads into. */
export function WaveEdge({ into, flip = false }: { into: 'deep' | 'paper'; flip?: boolean }) {
  const d = 'M0 40 C 90 8, 180 8, 270 40 S 450 72, 540 40 S 720 8, 810 40 S 990 72, 1080 40 S 1260 8, 1350 40 S 1530 72, 1620 40 S 1800 8, 1890 40 S 2070 72, 2160 40 V 80 H0 Z'
  return (
    <div className={`wave-edge ${flip ? 'flip' : ''} into-${into}`} aria-hidden="true">
      <svg viewBox="0 0 2160 80" preserveAspectRatio="none">
        <path d={d} />
      </svg>
    </div>
  )
}

/** The wallets sample: 59 marks in two blocks, the 35 that lost and the 24 that did not, then the sentence. Scrolled into view, they sort themselves from a scatter. */
export function BettorMarks({ total, lost, children }: { total: number; lost: number; children: ReactNode }) {
  const [ref, phase] = useEntrance<HTMLDivElement>(0.5)
  const field = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = field.current
    if (!el) return
    const set = () => el.style.setProperty('--u', `${el.clientWidth / 100}px`)
    set()
    const ro = new ResizeObserver(set)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // scattered start, then two tidy blocks: lost on the left, not lost on the right
  const marks = Array.from({ length: total }, (_, k) => {
    const isLost = k < lost
    const rng = (n: number) => {
      const x = Math.sin(k * 12.9898 + n * 78.233) * 43758.5453
      return x - Math.floor(x)
    }
    const idx = isLost ? k : k - lost
    const cols = isLost ? 7 : 5
    const baseX = isLost ? 2 : 58
    return {
      isLost,
      x0: 2 + rng(1) * 90,
      y0: 4 + rng(2) * 84,
      x1: baseX + (idx % cols) * 7.4,
      y1: 6 + Math.floor(idx / cols) * 14,
      rot: (rng(3) - 0.5) * 120,
    }
  })
  return (
    <div className={`marks ${phase === 'waiting' ? '' : 'sorted'}`} ref={ref}>
      <div className="marks-field" ref={field} role="img" aria-label={`${total} wallets with settled bets: ${lost} lost money overall and ${total - lost} did not.`}>
        {marks.map((m, k) => (
          <i
            key={k}
            className={m.isLost ? 'lost' : 'kept'}
            style={{ ['--x0' as string]: m.x0, ['--y0' as string]: m.y0, ['--x1' as string]: m.x1, ['--y1' as string]: m.y1, ['--r' as string]: `${m.rot}deg`, ['--d' as string]: `${k * 22}ms` }}
          />
        ))}
        <span className="marks-label lostl"><b className="num">{lost}</b> lost</span>
        <span className="marks-label keptl"><b className="num">{total - lost}</b> did not</span>
      </div>
      <div className="marks-sentence">{children}</div>
    </div>
  )
}
