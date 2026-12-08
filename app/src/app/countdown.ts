/** "2d 4h", "3h 12m", "9m", or "closed": how long until a market closes. */
export function countdown(closeSeconds: number, nowSeconds: number): string {
  const left = Math.floor(closeSeconds - nowSeconds)
  if (left <= 0) return 'closed'
  const d = Math.floor(left / 86400)
  const h = Math.floor((left % 86400) / 3600)
  const m = Math.floor((left % 3600) / 60)
  if (d > 0) return `${d}d ${h}h`
  if (h > 0) return `${h}h ${m}m`
  return `${Math.max(1, m)}m`
}

/** Splits "Arsenal vs Chelsea" into its two sides; null when the title is not a match. */
export function teamsOf(title: string): [string, string] | null {
  const m = title.match(/^(.+?)\s+(?:vs\.?|v|@)\s+(.+?)(?:\s*[:?-].*)?$/i)
  return m ? [m[1].trim(), m[2].trim()] : null
}
