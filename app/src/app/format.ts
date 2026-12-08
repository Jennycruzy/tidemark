/** Money in plain units. Quote lots are millionths of a dollar; lamports are billionths of a SOL. */

export const usd = (quoteLots: bigint, digits = 2): string => {
  const neg = quoteLots < 0n
  const abs = neg ? -quoteLots : quoteLots
  const scale = 10n ** BigInt(6 - digits)
  const rounded = (abs + scale / 2n) / scale
  const whole = rounded / 10n ** BigInt(digits)
  const frac = (rounded % 10n ** BigInt(digits)).toString().padStart(digits, '0')
  const w = whole.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')
  return `${neg && rounded > 0n ? '-' : ''}$${w}${digits ? '.' + frac : ''}`
}

export const usdNumber = (dollars: number, digits = 2): string =>
  `$${dollars.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`

export const sol = (lamports: bigint, digits = 4): string => {
  const scale = 10n ** BigInt(9 - digits)
  const rounded = (lamports + scale / 2n) / scale
  const whole = rounded / 10n ** BigInt(digits)
  const frac = (rounded % 10n ** BigInt(digits)).toString().padStart(digits, '0')
  return `${whole} .${frac}`.replace(' ', '') + ' SOL'
}

/** CASH has six decimals and is worth one dollar. */
export const cash = (base: bigint, digits = 2): string => `${usd(base, digits).replace('$', '')} CASH`

export const date = (unixSeconds: number): string =>
  new Date(unixSeconds * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })

export const dateTime = (unixSeconds: number): string =>
  new Date(unixSeconds * 1000).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'

export const shortKey = (key: string): string => `${key.slice(0, 4)}…${key.slice(-4)}`

export const solscanTx = (signature: string) => `https://solscan.io/tx/${signature}`

/** "1 reading", "2 readings". */
export const count = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`
