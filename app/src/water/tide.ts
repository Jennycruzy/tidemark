/**
 * The mechanic the motion shows, as plain arithmetic. Dollars in, dollars out: nothing here
 * invents a number. A deposit's level is its dollar value. A stake draws the level down by
 * exactly the advance, the mark stays where the level was, and earnings refill it to the mark.
 */

export const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x)

/** Level in dollars at `progress` (0 just after the stake, 1 fully refilled). */
export const levelFor = (deposit: number, advance: number, progress: number) => deposit - advance * (1 - clamp01(progress))

/** How much of the refill has happened after `day` days when the median refill takes `medianDays`. */
export const refillProgress = (day: number, medianDays: number) => (medianDays <= 0 ? 1 : clamp01(day / medianDays))

export interface Window {
  lo: number
  hi: number
}

/**
 * The dollar range a gauge shows. It is zoomed around the mark so a draw-down of a few dollars
 * on a thousand-dollar deposit can be seen; the tick labels always carry the real dollars.
 */
export const windowFor = (mark: number, biggestAdvance: number): Window => ({ lo: mark - biggestAdvance * 1.7, hi: mark + biggestAdvance * 1.1 })

/** Where a dollar level sits in the window: 0 at the bottom edge, 1 at the top. */
export const fracFor = (level: number, w: Window) => (level - w.lo) / (w.hi - w.lo)

/** A round step (1, 2, 5, 10 ...) that gives about `want` ticks across the window. */
export function tickStep(w: Window, want = 6): number {
  const raw = (w.hi - w.lo) / want
  const pow = Math.pow(10, Math.floor(Math.log10(raw)))
  const f = raw / pow
  return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * pow
}

export function ticks(w: Window, want = 6): number[] {
  const step = tickStep(w, want)
  const out: number[] = []
  for (let v = Math.ceil(w.lo / step) * step; v <= w.hi + 1e-9; v += step) out.push(Math.round(v * 100) / 100)
  return out
}

/* ---- the hero sequence: draw down, carry out, refill, settle ------------------------------ */

export interface Sequence {
  deposit: number
  advance: number
  /** Median days the real funding took to earn the advance back. */
  medianDays: number
}

export const SEQ = { start: 0.2, drawn: 1.1, flowFrom: 0.35, flowTo: 1.5, refillFrom: 1.9, refillFor: 4.6 } as const
export const SEQ_END = SEQ.refillFrom + SEQ.refillFor

export interface SeqState {
  phase: 'rest' | 'draw' | 'refill' | 'settled'
  /** The level the water is heading for at this moment, in dollars. */
  target: number
  /** 0..1 while the advance is carried out to the chip, else 0. */
  flow: number
  /** Whole days counted so far, up to the real median. */
  day: number
  progress: number
}

export function sequenceAt(t: number, s: Sequence): SeqState {
  if (t < SEQ.start) return { phase: 'rest', target: s.deposit, flow: 0, day: 0, progress: 1 }
  const flow = t >= SEQ.flowFrom && t <= SEQ.flowTo ? clamp01((t - SEQ.flowFrom) / (SEQ.flowTo - SEQ.flowFrom)) : 0
  if (t < SEQ.refillFrom) return { phase: 'draw', target: s.deposit - s.advance, flow, day: 0, progress: 0 }
  if (t >= SEQ_END) return { phase: 'settled', target: s.deposit, flow: 0, day: s.medianDays, progress: 1 }
  const progress = clamp01((t - SEQ.refillFrom) / SEQ.refillFor)
  return { phase: 'refill', target: levelFor(s.deposit, s.advance, progress), flow: 0, day: Math.floor(progress * s.medianDays), progress }
}

/* ---- the scroll story: one object through four states ------------------------------------- */

export interface Story {
  /** 0 pour, 1 hourly earnings, 2 the stake, 3 the result */
  phase: 0 | 1 | 2 | 3
  /** Water height as a share of the panel, 0..1. */
  level: number
  /** The mark's height, once there is one. */
  mark: number | null
  /** Hourly dots shown so far, out of `hours`. */
  dots: number
  /** 0..1: how much of the advance has been drawn out. */
  draw: number
  /** 0..1: the ticket sliding out. */
  ticket: number
  /** 0..1: the result (winnings glass fill, or the quiet refill). */
  result: number
}

export const STORY = { markFrac: 0.58, hourlyRise: 0.035, drawFrac: 0.14 } as const

const ease = (x: number) => 1 - Math.pow(1 - clamp01(x), 3)

export function storyAt(p: number, hours: number, win: boolean): Story {
  p = clamp01(p)
  const m = STORY.markFrac
  if (p < 0.25) {
    return { phase: 0, level: m * ease(p / 0.25), mark: null, dots: 0, draw: 0, ticket: 0, result: 0 }
  }
  if (p < 0.5) {
    const q = (p - 0.25) / 0.25
    return { phase: 1, level: m + STORY.hourlyRise * q, mark: null, dots: Math.round(q * hours), draw: 0, ticket: 0, result: 0 }
  }
  const top = m + STORY.hourlyRise
  if (p < 0.75) {
    const q = (p - 0.5) / 0.25
    return { phase: 2, level: top - STORY.drawFrac * ease(q * 1.4), mark: top, dots: hours, draw: ease(q * 1.4), ticket: ease((q - 0.25) / 0.75), result: 0 }
  }
  const q = ease((p - 0.75) / 0.25)
  // A win leaves the water drawn down for now and fills the winnings glass; a loss refills quietly.
  const level = win ? top - STORY.drawFrac : top - STORY.drawFrac * (1 - q)
  return { phase: 3, level, mark: top, dots: hours, draw: win ? 1 : 1 - q, ticket: 1, result: q }
}

/* ---- spring physics ------------------------------------------------------------------------ */

export interface SpringState {
  x: number
  v: number
}

/** One fixed step of a damped spring toward `target`. A little under critical damping: a soft settle with one small overshoot. */
export function stepSpring(s: SpringState, target: number, dt: number, stiffness = 120, damping = 15): SpringState {
  const a = -stiffness * (s.x - target) - damping * s.v
  const v = s.v + a * dt
  return { x: s.x + v * dt, v }
}

/** Advances a spring by `dt` seconds in small fixed steps, so frame rate does not change the motion. */
export function advanceSpring(s: SpringState, target: number, dt: number, stiffness = 120, damping = 15): SpringState {
  const STEP = 1 / 240
  let left = dt
  let cur = s
  while (left > 1e-9) {
    const h = Math.min(STEP, left)
    cur = stepSpring(cur, target, h, stiffness, damping)
    left -= h
  }
  return cur
}

/** The water level (dollars) at `t` seconds into the hero sequence, by integrating the spring from rest. Deterministic, so a frozen frame is the same as a live one. */
export function levelAtTime(t: number, s: Sequence): { level: number; seq: SeqState } {
  let spring: SpringState = { x: s.deposit, v: 0 }
  const STEP = 1 / 120
  let at = 0
  while (at + STEP < t) {
    spring = advanceSpring(spring, sequenceAt(at, s).target, STEP)
    at += STEP
  }
  const seq = sequenceAt(t, s)
  spring = advanceSpring(spring, seq.target, Math.max(0, t - at))
  // Once the sequence is over the water is at the mark, exactly.
  return { level: seq.phase === 'settled' || seq.phase === 'rest' ? (Math.abs(spring.x - seq.target) < 0.005 ? seq.target : spring.x) : spring.x, seq }
}

/** Decimal places a ruler needs so that no two labels repeat: whole dollars for steps of a dollar or more, cents below that. */
export const tickDigits = (step: number): number => (step >= 1 ? 0 : 2)

/** The ruler's ticks with their dollar labels, in cents when the step is under a dollar. */
export function tickLabels(w: Window, want = 5): { value: number; label: string }[] {
  const digits = tickDigits(tickStep(w, want))
  return ticks(w, want).map((value) => ({ value, label: `$${value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}` }))
}

/* ---- the vault panel ---------------------------------------------------------------------- */

/**
 * The draw-down the vault gauge is zoomed to. With an advance outstanding the gauge is scaled so the
 * advance fills about a third of the window; with none it shows a 3% range (never less than 1%) so
 * the hourly rise can be seen. The tick labels always carry the real dollars.
 */
export const vaultScale = (mark: number, limit: number | null, outstanding: number): number =>
  outstanding > 0 ? Math.max(outstanding * 1.5, mark * 0.001) : Math.max(Math.min(limit ?? Infinity, mark * 0.03), mark * 0.01)

/** The vault's level in dollars: the mark (deposit value) less what a stake has advanced and earnings have not yet refilled. */
export const vaultLevel = (mark: number, outstanding: number): number => Math.max(0, mark - Math.max(0, outstanding))
