/** Motion preferences and the development-only preview switches used to look at a frozen frame. */

export const prefersReducedMotion = (): boolean => typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches

/**
 * `?t=2.5` freezes the hero sequence at 2.5 seconds, `?p=0.6` freezes the scroll story at 60%.
 * Only in development builds, so a published site cannot be frozen by a link.
 */
export function previewParam(name: 't' | 'p'): number | null {
  if (!import.meta.env.DEV || typeof location === 'undefined') return null
  const v = new URLSearchParams(location.search).get(name)
  if (v === null) return null
  const n = Number(v)
  return Number.isFinite(n) ? n : null
}

/** Seconds on the animation clock: real time, or the frozen preview time. */
export const clockNow = (): number => previewParam('t') ?? performance.now() / 1000
