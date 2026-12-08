import { useEffect, useRef } from 'react'
import { clockNow, prefersReducedMotion } from './clock'

/** What the canvas draws. The owner mutates it each frame; heights are shares of the panel, 0 at the bottom. */
export interface WaterScene {
  level: number
  /** Extra horizontal drift for the layers, in pixels (scroll parallax). */
  drift: number
  /** Droplets in panel shares (x from the left, y from the top) with an opacity. */
  drops: { x: number; y: number; a: number }[]
  /** Dots resting on the surface, panel shares, with an opacity. */
  dots: { x: number; a: number }[]
  /** A calmer surface once the water has settled. */
  calm: number
  /** Coral draw-down band between two heights, when a stake has drawn the water down. */
  band: { top: number; bottom: number; a: number } | null
  /** Ruler ticks drawn on the left edge: a share of the panel height and a label. */
  ruler?: { f: number; label: string }[]
  /** A stream pouring in from the top to the surface, 0..1. */
  pour: number
}

export const newScene = (): WaterScene => ({ level: 0.5, drift: 0, drops: [], dots: [], calm: 0, band: null, pour: 0 })

const LAYERS = [
  { amp: 7, len: 340, speed: 0.16, par: 0.35, alpha: 0.5, dy: -10 },
  { amp: 5, len: 230, speed: -0.24, par: 0.7, alpha: 0.7, dy: -4 },
  { amp: 3.5, len: 150, speed: 0.34, par: 1.1, alpha: 0.95, dy: 0 },
] as const

/** A canvas of layered, slow sine waves with refraction lines. Draws only while visible. */
export default function WaterCanvas({ scene, tick, label }: { scene: { current: WaterScene }; tick?: (t: number, dt: number) => void; label?: string }) {
  const ref = useRef<HTMLCanvasElement>(null)
  const tickRef = useRef(tick)
  tickRef.current = tick

  useEffect(() => {
    const canvas = ref.current!
    const ctx = canvas.getContext('2d')!
    const reduced = prefersReducedMotion()
    let w = 0
    let h = 0
    let visible = true
    let raf = 0
    let last = clockNow()

    const resize = () => {
      const r = canvas.getBoundingClientRect()
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      w = Math.max(1, Math.round(r.width))
      h = Math.max(1, Math.round(r.height))
      canvas.width = Math.round(w * dpr)
      canvas.height = Math.round(h * dpr)
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      draw(clockNow())
    }

    const draw = (t: number) => {
      const s = scene.current
      ctx.clearRect(0, 0, w, h)
      const surface = h * (1 - s.level)
      const calm = 1 - 0.55 * s.calm
      // water body: three layers, each moving at its own pace, darker with depth
      const grad = ctx.createLinearGradient(0, surface, 0, h)
      grad.addColorStop(0, '#1f8f78')
      grad.addColorStop(0.35, '#126a60')
      grad.addColorStop(1, '#0a4a47')
      for (const L of LAYERS) {
        ctx.beginPath()
        ctx.moveTo(0, h)
        for (let x = 0; x <= w + 6; x += 6) {
          const ph = (x + s.drift * L.par) / L.len * Math.PI * 2 + t * L.speed * Math.PI * 2 * 0.25
          const y = surface + L.dy + Math.sin(ph) * L.amp * calm + Math.sin(ph * 0.43 + 1.7) * L.amp * 0.4 * calm
          ctx.lineTo(x, y)
        }
        ctx.lineTo(w, h)
        ctx.closePath()
        ctx.globalAlpha = L.alpha
        ctx.fillStyle = grad
        ctx.fill()
        ctx.globalAlpha = 1
      }
      // refraction lines: thin light streaks that drift and breathe inside the water
      ctx.save()
      ctx.beginPath()
      ctx.rect(0, surface, w, h - surface)
      ctx.clip()
      for (let i = 0; i < 9; i++) {
        const base = (i * 0.137 + 0.05) % 1
        const x = ((base * (w + 160) + t * (6 + i * 1.7) + s.drift * 0.25) % (w + 160)) - 80
        const y0 = surface + 8 + ((i * 53) % Math.max(60, h - surface))
        const a = 0.05 + 0.07 * (0.5 + 0.5 * Math.sin(t * 0.6 + i * 1.3))
        ctx.strokeStyle = `rgba(233,255,244,${a.toFixed(3)})`
        ctx.lineWidth = 1
        ctx.beginPath()
        ctx.moveTo(x, y0)
        ctx.lineTo(x + 46 + (i % 3) * 18, y0 - 22 - (i % 4) * 6)
        ctx.stroke()
      }
      ctx.restore()
      // the level line, following the front wave
      ctx.beginPath()
      for (let x = 0; x <= w + 4; x += 4) {
        const L = LAYERS[2]
        const ph = (x + s.drift * L.par) / L.len * Math.PI * 2 + t * L.speed * Math.PI * 2 * 0.25
        const y = surface + L.dy + Math.sin(ph) * L.amp * calm + Math.sin(ph * 0.43 + 1.7) * L.amp * 0.4 * calm
        if (x === 0) ctx.moveTo(x, y)
        else ctx.lineTo(x, y)
      }
      ctx.strokeStyle = '#9fe870'
      ctx.lineWidth = 2
      ctx.stroke()
      // the draw-down band: the part of the level a stake has taken
      if (s.band && s.band.a > 0) {
        const top = h * (1 - s.band.top)
        const bot = h * (1 - s.band.bottom)
        ctx.save()
        ctx.beginPath()
        ctx.rect(56, top, w - 56, Math.max(0, bot - top))
        ctx.clip()
        ctx.strokeStyle = `rgba(255,106,61,${(0.4 * s.band.a).toFixed(3)})`
        ctx.lineWidth = 1.5
        for (let x = -h; x < w + h; x += 14) {
          ctx.beginPath()
          ctx.moveTo(x, bot)
          ctx.lineTo(x + (bot - top), top)
          ctx.stroke()
        }
        ctx.restore()
        ctx.strokeStyle = `rgba(255,106,61,${s.band.a.toFixed(3)})`
        ctx.lineWidth = 2
        ctx.setLineDash([8, 6])
        ctx.beginPath()
        ctx.moveTo(56, top)
        ctx.lineTo(w, top)
        ctx.stroke()
        ctx.setLineDash([])
      }
      // a stream pouring in
      if (s.pour > 0 && s.pour < 1) {
        ctx.fillStyle = 'rgba(233,255,244,0.55)'
        const x = w * 0.5
        ctx.fillRect(x - 3, 0, 6, Math.max(0, surface))
      }
      if (s.ruler) {
        ctx.font = '500 12px Figtree, sans-serif'
        ctx.textBaseline = 'middle'
        ctx.fillStyle = 'rgba(6,43,42,0.7)'
        ctx.fillRect(0, 0, 56, h)
        ctx.strokeStyle = 'rgba(233,255,244,0.28)'
        ctx.beginPath()
        ctx.moveTo(56, 0)
        ctx.lineTo(56, h)
        ctx.stroke()
        for (const r of s.ruler) {
          const y = h * (1 - r.f)
          ctx.fillStyle = '#a9d6c8'
          ctx.fillText(r.label, 10, y)
          ctx.strokeStyle = 'rgba(233,255,244,0.5)'
          ctx.beginPath()
          ctx.moveTo(51, y)
          ctx.lineTo(56, y)
          ctx.stroke()
        }
      }
      for (const d of s.drops) {
        ctx.fillStyle = `rgba(233,255,244,${d.a.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(d.x * w, d.y * h, 3.2, 0, Math.PI * 2)
        ctx.fill()
      }
      const dotsFrom = s.ruler ? 56 : 0
      for (const d of s.dots) {
        ctx.fillStyle = `rgba(159,232,112,${d.a.toFixed(3)})`
        ctx.beginPath()
        ctx.arc(dotsFrom + d.x * (w - dotsFrom), surface - 9, 3, 0, Math.PI * 2)
        ctx.fill()
      }
    }

    const frame = () => {
      raf = 0
      if (!visible || document.hidden) return
      const now = clockNow()
      const dt = Math.min(0.05, Math.max(0, now - last))
      last = now
      tickRef.current?.(now, dt)
      draw(now)
      if (!reduced && import.meta.env.DEV && new URLSearchParams(location.search).has('t')) return // frozen preview frame
      if (!reduced) raf = requestAnimationFrame(frame)
    }
    const start = () => {
      if (raf || !visible || document.hidden) return
      last = clockNow()
      raf = requestAnimationFrame(frame)
    }
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting
      if (visible) start()
    })
    io.observe(canvas)
    const ro = new ResizeObserver(resize)
    ro.observe(canvas)
    const vis = () => (document.hidden ? undefined : start())
    document.addEventListener('visibilitychange', vis)
    resize()
    start()
    // with reduced motion there is no loop: the owner asks for a redraw by changing the scene and dispatching this event
    const redraw = () => {
      tickRef.current?.(clockNow(), 0)
      draw(clockNow())
    }
    canvas.addEventListener('water:redraw', redraw)
    return () => {
      cancelAnimationFrame(raf)
      io.disconnect()
      ro.disconnect()
      document.removeEventListener('visibilitychange', vis)
      canvas.removeEventListener('water:redraw', redraw)
    }
  }, [scene])

  return <canvas ref={ref} className="water" role="img" aria-label={label} />
}
