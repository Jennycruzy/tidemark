// Builds app/fixtures from the repository's own evidence and program tests.
//   vault.json   a vault holding a $1,000 hedged SOL deposit whose hourly readings are the
//                funding Phoenix paid shorts (evidence/funding/phoenix_sol.json), last week kept
//   config.json  the settings the program tests run with; the pinned exchange addresses are
//                stand-ins, because only the live chain knows the real ones
//   world.json   the open World market the program tests read from mainnet
// Run with: npm run fixtures
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { PublicKey } from '@solana/web3.js'

const root = new URL('../../', import.meta.url)
const read = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'))
const out = (name, value) => writeFileSync(new URL(`../fixtures/${name}`, import.meta.url), JSON.stringify(value, null, 2) + '\n')
const b64 = (u8) => Buffer.from(u8).toString('base64')

const series = read('evidence/funding/phoenix_sol.json').rates // [unix seconds, fraction per hour]
const DEPOSIT_USD = 1000
const SOL_USD = 150 // the price the program tests run at
const LOT = 10_000_000n
const TICK = 100n // quote lots per tick per lot: $150 is 15,000 ticks
const price_ticks = BigInt(SOL_USD * 100)

// Funding earned so far, in quote lots, after each hourly rate.
let total = 0n
const cumulative = series.map(([t, rate]) => {
  total += BigInt(Math.round(rate * DEPOSIT_USD * 1e6))
  return [t, total]
})
const kept = cumulative.slice(-168)

const owner = new PublicKey(createHash('sha256').update('local preview owner').digest())
const trader = new PublicKey(createHash('sha256').update('local preview trader').digest())

const DAYS_AT = 144 + 168 * 40
const state = new Uint8Array(DAYS_AT + 31 * 24)
const dv = new DataView(state.buffer)
state[0] = 2
state[2] = 1 // hedge on
dv.setUint16(4, kept.length, true)
dv.setUint16(6, kept.length % 168, true)
state.set(owner.toBytes(), 8)
state.set(trader.toBytes(), 40)
const sol = 6_660_000_000n // 6.66 SOL, whole lots, about $999 at $150
dv.setBigUint64(72, sol, true)
kept.forEach(([t, f], i) => {
  const at = 144 + i * 40
  dv.setUint32(at, t, true)
  dv.setInt32(at + 4, -666, true) // short of 6.66 SOL in 0.01 SOL lots
  dv.setBigInt64(at + 8, f, true)
  dv.setBigInt64(at + 16, f, true)
  dv.setBigInt64(at + 24, f, true)
  dv.setUint32(at + 32, t, true)
})
// Daily records: the last 31 days of the series, each day's funding as the change in the running total.
{
  const lastDay = Math.floor(kept[kept.length - 1][0] / 86400)
  const endOfDay = (d) => {
    let v = 0n
    for (const [t, f] of cumulative) if (Math.floor(t / 86400) <= d) v = f
    return v
  }
  for (let d = lastDay - 30; d <= lastDay; d++) {
    const at = DAYS_AT + (d % 31) * 24
    const gain = endOfDay(d) - endOfDay(d - 1)
    dv.setUint32(at, d, true)
    state[at + 4] = 1
    dv.setBigInt64(at + 8, gain, true)
    dv.setBigInt64(at + 16, gain, true)
  }
}
const earned = kept[kept.length - 1][1]
dv.setBigInt64(80, earned, true)
dv.setBigInt64(96, BigInt(kept[kept.length - 1][0]), true)
// Cost reserve: 2% (the share the program's reserve tests use) of the deposit's value, SOL at $150 plus the quote balance.
const RESERVE_BPS = 200n
const solValue = (sol * price_ticks * TICK) / LOT
const reserve = ((solValue + earned) * RESERVE_BPS) / 10000n
dv.setBigUint64(136, reserve, true)
dv.setBigInt64(112, earned - reserve, true) // refill mark: only funding above the reserve counts

// One stake priced the way the program prices it: lower of 7-day and 3-day rate, half of it, times the days.
const perDay = (hours) => {
  const [et, ev] = kept[kept.length - 1]
  const from = et - hours * 3600
  const [st, sv] = kept.find(([t]) => t >= from)
  return ((ev - sv) * 86400n) / BigInt(et - st)
}
const rate = perDay(168) < perDay(72) ? perDay(168) : perDay(72)
const DAYS = 14
const advanceQuote = (rate * BigInt(DAYS) * 5000n) / 10000n
const advanceLamports = (advanceQuote * LOT) / (price_ticks * TICK)
dv.setUint32(104, 1, true) // one stake made
dv.setBigUint64(88, advanceQuote, true) // outstanding

const stake = new Uint8Array(168)
const sv = new DataView(stake.buffer)
stake[0] = 3
sv.setUint16(4, DAYS, true)
sv.setUint32(8, 0, true)
stake.set(new PublicKey(createHash('sha256').update('state').digest()).toBytes(), 16)
sv.setBigUint64(48, advanceLamports, true)
sv.setBigUint64(56, advanceQuote, true)
sv.setBigUint64(64, price_ticks, true)
sv.setBigInt64(72, BigInt(kept[kept.length - 1][0]), true)
sv.setBigUint64(80, advanceQuote, true)

out('vault.json', {
  owner: owner.toBase58(),
  now: kept[kept.length - 1][0] + 1800,
  solUsd: SOL_USD,
  state: b64(state),
  stakes: [b64(stake)],
})

const key = (label) => new PublicKey(createHash('sha256').update('stand-in ' + label).digest()).toBase58()
out('config.json', {
  tickSize: String(TICK),
  lotsLamports: String(LOT),
  settings: { toleranceBps: 100, bandBps: 200, minDeposit: '50000000', haircutBps: 5000, maxStakeBps: 500, minDays: 1, maxDays: 30, minReadings: 6, fundingAgeMinutes: 120, stopBps: 2500, minHealthBps: 15000, reserveBps: 200, assetId: 0 },
  pins: Object.fromEntries(['pauseKey', 'quoteMint', 'perpAssetMap', 'orderbook', 'spline', 'withdrawQueue', 'globalVault', 'nativeSolAuthority', 'venue', 'index0', 'buffer0'].map((k) => [k, key(k)])),
  logAuthority: 'GdxfTLSsdSY37G6fZoYtdGDSfgFnbT2EmRpuePZxWShS',
  globalConfig: '2zskx2iyCvb6Stg7RBZkt1f6MrF4dpYtMG3yMvKwqtUZ',
})

const market = read('programs/tidemark/tests/fixtures/world/market.json')
out('world.json', { pubkey: market.pubkey, slot: market.slot, data: market.data_base64 })
console.log('fixtures written; advance for', DAYS, 'days =', Number(advanceQuote) / 1e6, 'USD')

// Daily funding earned on $1,000, for the chart on the landing page: the same series, one point a day.
const daily = []
cumulative.forEach(([t, v], i) => {
  if (i % 24 === 23 || i === cumulative.length - 1) daily.push([t, Number(v) / 1e6])
})
writeFileSync(new URL('../src/landing/fundingSeries.json', import.meta.url), JSON.stringify({ depositUsd: DEPOSIT_USD, points: daily }) + '\n')

// The last 24 hourly funding payments to a $1,000 deposit, in dollars, for the landing page's hourly dots.
writeFileSync(
  new URL('../src/landing/hourly.json', import.meta.url),
  JSON.stringify({ depositUsd: DEPOSIT_USD, hours: series.slice(-24).map(([t, rate]) => [t, Math.round(rate * DEPOSIT_USD * 1e6) / 1e6]) }) + '\n',
)
