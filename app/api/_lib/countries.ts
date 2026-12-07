/**
 * Places where World's prediction markets are not available: the United
 * States and the jurisdictions on https://docs.world.xyz/countries.md,
 * read on 2026-12-07. Codes are ISO 3166-1 alpha-2, as sent by the host in
 * the x-vercel-ip-country header.
 */
export const COUNTRIES_READ_ON = '2026-12-07'

export const RESTRICTED: Record<string, string> = {
  AU: 'Australia',
  BY: 'Belarus',
  BE: 'Belgium',
  BI: 'Burundi',
  CF: 'Central African Republic',
  CU: 'Cuba',
  CD: 'Democratic Republic of the Congo',
  ET: 'Ethiopia',
  FR: 'France',
  DE: 'Germany',
  IR: 'Iran',
  IQ: 'Iraq',
  IT: 'Italy',
  JP: 'Japan',
  LB: 'Lebanon',
  LY: 'Libya',
  MM: 'Myanmar',
  NL: 'Netherlands',
  NI: 'Nicaragua',
  KP: 'North Korea',
  PL: 'Poland',
  RU: 'Russia',
  SG: 'Singapore',
  SO: 'Somalia',
  SS: 'South Sudan',
  SD: 'Sudan',
  SY: 'Syria',
  TW: 'Taiwan',
  TH: 'Thailand',
  GB: 'United Kingdom',
  US: 'United States',
  UM: 'United States Minor Outlying Islands',
  VE: 'Venezuela',
  YE: 'Yemen',
  ZW: 'Zimbabwe',
}

/** An unknown or missing country is not eligible. */
export function isEligible(country: string | undefined | null): boolean {
  if (!country) return false
  const code = country.trim().toUpperCase()
  if (!/^[A-Z]{2}$/.test(code)) return false
  return !(code in RESTRICTED)
}
