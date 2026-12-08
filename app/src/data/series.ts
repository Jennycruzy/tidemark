/** Plain names for World's series tickers, and the hourly crypto series the stake screen puts first. */

const NAMES: Record<string, string> = {
  WXBUNDESLIGA: 'Bundesliga',
  WXBUNDESLIGACHAMP: 'Bundesliga winner',
  WXEPL: 'Premier League',
  WXEPLCHAMP: 'Premier League winner',
  WXLALIGA: 'La Liga',
  WXLALIGACHAMP: 'La Liga winner',
  WXLIGUE1: 'Ligue 1',
  WXLIGUE1CHAMP: 'Ligue 1 winner',
  WXSERIEA: 'Serie A',
  WXSERIEACHAMP: 'Serie A winner',
  WXMLS: 'MLS',
  WXMLSCHAMP: 'MLS winner',
  WXNBA: 'NBA',
  WXNBACHAMP: 'NBA winner',
  WXNCAAMBB: 'College basketball',
  WXNCAAMBBCHAMP: 'College basketball winner',
  WXNFL: 'NFL',
  WXNFLCHAMP: 'NFL winner',
  WXNHL: 'NHL',
  WXNHLCHAMP: 'NHL winner',
  WXNHLCONF: 'NHL conference',
  WXSOL60M: 'SOL, this hour',
  WXBTC60M: 'BTC, this hour',
  WXETH60M: 'ETH, this hour',
  WXBTC15M: 'BTC, 15 minutes',
}

const titleCase = (s: string) => s.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())

/** A readable name for a series ticker: the map first, then a guess that drops "WX" and turns "CHAMP" into "winner". */
export function seriesName(ticker: string): string {
  const known = NAMES[ticker.toUpperCase()]
  if (known) return known
  let t = ticker.toUpperCase().replace(/^WX/, '')
  const champ = /CHAMP$/.test(t)
  t = t.replace(/CHAMP$/, '')
  const base = titleCase(t.replace(/[_-]+/g, ' ')).trim() || ticker
  return champ ? `${base} winner` : base
}

/** The series that settle within the hour or sooner, in the order the chips show them. */
export const CRYPTO_SERIES: { ticker: string; label: string }[] = [
  { ticker: 'WXSOL60M', label: 'SOL' },
  { ticker: 'WXBTC60M', label: 'BTC' },
  { ticker: 'WXETH60M', label: 'ETH' },
  { ticker: 'WXBTC15M', label: 'BTC, 15 min' },
]
export const isCryptoSeries = (ticker: string | null): boolean => !!ticker && CRYPTO_SERIES.some((c) => c.ticker === ticker)
