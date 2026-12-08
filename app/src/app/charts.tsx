import { axisTime, usdNumber } from './format'
import { useEntrance } from '../landing/motion'

export interface ChartPoint {
  t: number
  v: number
}

/** A plain line chart: time across, dollars up. */
export function LineChart({ points, label, height = 220 }: { points: ChartPoint[]; label: string; height?: number }) {
  const [ref, phase] = useEntrance<SVGSVGElement>(0.3)
  if (points.length < 2) return <p className="source">Not enough readings yet to draw a chart.</p>
  const W = 640
  const H = height
  const pad = { l: 8, r: 8, t: 14, b: 30 }
  const minT = points[0].t
  const maxT = points[points.length - 1].t
  const maxV = Math.max(...points.map((p) => p.v), 0.000001)
  const lo = Math.min(...points.map((p) => p.v))
  let minV = lo > 0 && lo < maxV * 0.6 ? 0 : lo - (maxV - lo) * 0.1
  if (maxV - minV < 1e-9) minV = maxV - 1
  const x = (t: number) => pad.l + ((t - minT) / (maxT - minT)) * (W - pad.l - pad.r)
  const y = (v: number) => H - pad.b - ((v - minV) / (maxV - minV)) * (H - pad.t - pad.b)
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(p.t).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ')
  const area = `${line} L${x(maxT).toFixed(1)} ${y(minV)} L${x(minT).toFixed(1)} ${y(minV)} Z`
  const last = points[points.length - 1]
  return (
    <svg ref={ref} className={`chart ${phase === 'waiting' ? '' : 'seen'}`} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
      <path className="area" d={area} fill="var(--brand)" fillOpacity="0.28" />
      <path className="line" pathLength={1} d={line} fill="none" stroke="var(--heading)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
      <line x1={pad.l} x2={W - pad.r} y1={y(minV)} y2={y(minV)} stroke="var(--line)" />
      <circle className="endpoint" cx={x(last.t)} cy={y(last.v)} r="5" fill="var(--heading)" />
      <text x={pad.l} y={H - 8}>{axisTime(minT, maxT - minT)}</text>
      <text x={W - pad.r} y={H - 8} textAnchor="end">{axisTime(maxT, maxT - minT)}</text>
      <text className="endpoint" x={W - pad.r - 10} y={Math.max(y(last.v) - 12, 12)} textAnchor="end" style={{ fill: 'var(--heading)', fontWeight: 600 }}>
        {usdNumber(last.v)}
      </text>
    </svg>
  )
}
