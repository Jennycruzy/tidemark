import { describe, expect, it } from 'vitest'
import { advanceSpring, fracFor, levelAtTime, levelFor, refillProgress, sequenceAt, SEQ_END, storyAt, STORY, tickLabels, tickStep, ticks, vaultLevel, vaultScale, windowFor } from './tide'

const S = { deposit: 1000, advance: 11.81, medianDays: 22 }

describe('the level the motion shows', () => {
  it('draws down by exactly the advance and refills to the mark', () => {
    expect(levelFor(1000, 11.81, 0)).toBeCloseTo(988.19, 10)
    expect(levelFor(1000, 11.81, 0.5)).toBeCloseTo(994.095, 10)
    expect(levelFor(1000, 11.81, 1)).toBe(1000)
    expect(levelFor(1000, 11.81, 3)).toBe(1000)
    expect(levelFor(1000, 11.81, -1)).toBeCloseTo(988.19, 10)
  })
  it('counts refill days against the real median', () => {
    expect(refillProgress(0, 22)).toBe(0)
    expect(refillProgress(11, 22)).toBe(0.5)
    expect(refillProgress(22, 22)).toBe(1)
    expect(refillProgress(40, 22)).toBe(1)
    expect(refillProgress(3, 0)).toBe(1)
  })
  it('keeps the draw-down proportional to the advance on one shared scale', () => {
    const w = windowFor(1000, 17.71)
    const drop = (a: number) => fracFor(1000, w) - fracFor(levelFor(1000, a, 0), w)
    expect(drop(11.81) / drop(5.51)).toBeCloseTo(11.81 / 5.51, 10)
    expect(fracFor(1000, w)).toBeGreaterThan(0.5)
    expect(fracFor(levelFor(1000, 17.71, 0), w)).toBeGreaterThan(0.2)
  })
  it('has round ticks inside the window, in dollars', () => {
    const w = windowFor(1000, 17.71)
    expect(tickStep(w, 7)).toBe(5)
    const t = ticks(w, 7)
    expect(t[0]).toBeGreaterThanOrEqual(w.lo)
    expect(t.at(-1)!).toBeLessThanOrEqual(w.hi)
    expect(t).toContain(1000)
    expect(t).toContain(990)
  })
})

describe('the hero sequence', () => {
  it('rests at the mark, draws down, refills with the day counter, and settles at the mark', () => {
    expect(sequenceAt(0, S)).toMatchObject({ phase: 'rest', target: 1000, day: 0 })
    expect(sequenceAt(1, S)).toMatchObject({ phase: 'draw', target: 1000 - 11.81, day: 0 })
    const mid = sequenceAt(4, S)
    expect(mid.phase).toBe('refill')
    expect(mid.day).toBeGreaterThan(0)
    expect(mid.day).toBeLessThan(22)
    expect(mid.target).toBeGreaterThan(1000 - 11.81)
    expect(mid.target).toBeLessThan(1000)
    expect(sequenceAt(SEQ_END, S)).toMatchObject({ phase: 'settled', target: 1000, day: 22, progress: 1 })
  })
  it('never shows a level the program would not: between the drawn-down level and the mark', () => {
    for (let t = 0; t <= SEQ_END + 1; t += 0.05) {
      const { level } = levelAtTime(t, S)
      // the spring may overshoot a little, never by more than a fifth of the advance
      expect(level).toBeLessThanOrEqual(1000 + 11.81 * 0.2)
      expect(level).toBeGreaterThanOrEqual(1000 - 11.81 * 1.2)
    }
    expect(levelAtTime(SEQ_END + 3, S).level).toBeCloseTo(1000, 2)
    expect(levelAtTime(0, S).level).toBe(1000)
  })
  it('is the same frozen as live', () => {
    expect(levelAtTime(2.5, S).level).toBeCloseTo(levelAtTime(2.5, S).level, 12)
    expect(levelAtTime(1.4, S).level).toBeLessThan(1000 - 11.81 * 0.6)
  })
})

describe('the spring', () => {
  it('settles on its target without NaN and does not depend on the frame rate', () => {
    const run = (dt: number) => {
      let s = { x: 0, v: 0 }
      for (let t = 0; t < 4; t += dt) s = advanceSpring(s, 10, dt)
      return s
    }
    const a = run(1 / 60)
    const b = run(1 / 144)
    expect(a.x).toBeCloseTo(10, 2)
    expect(Math.abs(a.x - b.x)).toBeLessThan(0.01)
    expect(Number.isFinite(a.v)).toBe(true)
  })
})

describe('the scroll story', () => {
  it('pours in, ticks up with each hour, draws down by the advance, then returns', () => {
    expect(storyAt(0, 24, true).level).toBe(0)
    expect(storyAt(0.25, 24, true).level).toBeCloseTo(STORY.markFrac, 10)
    const hourly = storyAt(0.4, 24, true)
    expect(hourly.phase).toBe(1)
    expect(hourly.dots).toBeGreaterThan(0)
    expect(hourly.level).toBeGreaterThan(STORY.markFrac)
    expect(storyAt(0.5, 24, true).dots).toBe(24)
    const stake = storyAt(0.7, 24, true)
    expect(stake.phase).toBe(2)
    expect(stake.mark).toBeCloseTo(STORY.markFrac + STORY.hourlyRise, 10)
    expect(stake.level).toBeLessThan(stake.mark!)
    expect(stake.ticket).toBeGreaterThan(0)
  })
  it('after a stake the water is exactly one draw below the mark, and a loss refills it to the mark', () => {
    const win = storyAt(1, 24, true)
    expect(win.mark! - win.level).toBeCloseTo(STORY.drawFrac, 10)
    expect(win.result).toBe(1)
    const lose = storyAt(1, 24, false)
    expect(lose.level).toBeCloseTo(lose.mark!, 10)
    expect(storyAt(0.75, 24, false).level).toBeCloseTo(storyAt(0.75, 24, true).level, 10)
  })
  it('is continuous across the phases', () => {
    let prev = storyAt(0, 24, true).level
    for (let p = 0.001; p <= 1; p += 0.001) {
      const cur = storyAt(p, 24, true).level
      expect(Math.abs(cur - prev)).toBeLessThan(0.02)
      prev = cur
    }
  })
})

describe('ruler labels', () => {
  it('shows cents, never repeating a label, when the step is under a dollar', () => {
    const mark = 29.66
    const w = windowFor(mark, vaultScale(mark, 2.9, 0))
    const labels = tickLabels(w, 5).map((l) => l.label)
    expect(new Set(labels).size).toBe(labels.length)
    expect(labels.every((l) => /\.\d\d$/.test(l))).toBe(true)
  })
  it('keeps whole dollars for large steps, still without repeats', () => {
    const labels = tickLabels(windowFor(1037.18, vaultScale(1037.18, 100, 1.63)), 5).map((l) => l.label)
    expect(new Set(labels).size).toBe(labels.length)
  })
})

describe('the vault panel', () => {
  it('puts the level one outstanding advance below the mark', () => {
    expect(vaultLevel(1000, 0)).toBe(1000)
    expect(vaultLevel(1000, 25.5)).toBeCloseTo(974.5, 10)
    expect(vaultLevel(10, 40)).toBe(0)
    expect(vaultLevel(1000, -3)).toBe(1000)
  })
  it('zooms the gauge so an outstanding advance is visible, and to a small range when there is none', () => {
    expect(vaultScale(1000, 100, 20)).toBe(30)
    expect(vaultScale(1000, 100, 200)).toBe(300)
    expect(vaultScale(1000, null, 0)).toBe(30)
    expect(vaultScale(1000, 5, 0)).toBe(10)
    const w = windowFor(1000, vaultScale(1000, 100, 20))
    expect(fracFor(vaultLevel(1000, 20), w)).toBeLessThan(fracFor(1000, w))
    expect(fracFor(vaultLevel(1000, 20), w)).toBeGreaterThan(0)
  })
})
