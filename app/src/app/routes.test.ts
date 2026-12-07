import { readFileSync } from 'node:fs'
import { AddressLookupTableAccount, Connection, PublicKey } from '@solana/web3.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import vaultFile from '../../fixtures/vault.json'
import { decodeVault, switchHedge, vaultAuthority, withdraw } from '../tidemark'
import { fixtureConfig } from '../data/fixture'
import { DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM, JUPITER_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, decodeRoute } from '@keeper/route'
import { fromBase64 } from '../tidemark/bytes'
import { planSwitch, planWithDebtRoute, redeemInstructions, TABLE_MISSING } from './routes'

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`../../../keeper/test/fixtures/${name}`, import.meta.url), 'utf8'))
const sell = fixture('jupiter-sell.json')
const buy = fixture('jupiter-buy.json')
const owner = new PublicKey(vaultFile.owner)
const authority = vaultAuthority(owner)
const wallet = new PublicKey('9s9wVKWUxsawPPEHwKaTuK7SKnfLSrxDRyVdRshuwwsi')
const cfg = { ...fixtureConfig(), venues: [SYSTEM_PROGRAM, TOKEN_PROGRAM, JUPITER_PROGRAM, DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM].map((k) => new PublicKey(k)) }
const baseVault = decodeVault(fromBase64(vaultFile.state))
/** A lookup table holding every account a captured route and the program's own accounts use: what a deployment's table would hold. */
function tableFor(f: { user: string; instructions: unknown }, extra: PublicKey[]) {
  const text = JSON.stringify(f.instructions).replaceAll(f.user, authority.toBase58())
  const found = new Set<string>(extra.map((k) => k.toBase58()))
  for (const m of text.matchAll(/[1-9A-HJ-NP-Za-km-z]{32,44}/g)) {
    try {
      found.add(new PublicKey(m[0]).toBase58())
    } catch {
      /* not an address */
    }
  }
  found.delete(wallet.toBase58())
  return new AddressLookupTableAccount({
    key: new PublicKey('95WgGHQVT6eYqBYPcme2YeQbmbKLjLEkUeQMtLiVvHRK'),
    state: { deactivationSlot: 0xffff_ffff_ffff_ffffn, lastExtendedSlot: 0, lastExtendedSlotStartIndex: 0, addresses: [...found].map((a) => new PublicKey(a)) },
  })
}
const programKeys = () => switchHedge(owner, cfg).keys.map((k) => k.pubkey)

/** Serves a captured quote as if it were made for this vault. */
function serve(f: { user: string; quote: unknown; instructions: unknown }, inAmount?: (asked: string) => string) {
  const swap = JSON.stringify(f.instructions).replaceAll(f.user, authority.toBase58())
  vi.stubGlobal('fetch', vi.fn(async (url: string) => ({ ok: true, status: 200, json: async () => (url.includes('/quote') ? { ...(f.quote as object), inAmount: inAmount ? inAmount(new URL(url).searchParams.get('amount')!) : (f.quote as { inAmount: string }).inAmount } : JSON.parse(swap)) })))
}

/** A network that refuses without a route (as the program does) and accepts with one. */
const network = (table: AddressLookupTableAccount | null, opts: { withRouteError?: unknown } = {}) => {
  const sims: number[] = []
  const connection = {
    getAddressLookupTable: async () => ({ value: table }),
    simulateTransaction: async (tx: { message: { staticAccountKeys: PublicKey[]; compiledInstructions: unknown[] } }) => {
      sims.push(tx.message.compiledInstructions.length)
      const routed = tx.message.compiledInstructions.length > 3
      if (!routed) return { value: { err: { InstructionError: [1, { Custom: 6014 }] }, logs: [] } }
      return { value: { err: opts.withRouteError ?? null, logs: [] } }
    },
  } as unknown as Connection
  return { connection, sims }
}

afterEach(() => vi.unstubAllGlobals())

describe('swap routes from the keeper', () => {
  it('switch to dollars: builds the sale for all the SOL, with setup paid by the wallet', async () => {
    serve(sell)
    const { connection } = network(tableFor(sell, programKeys()))
    const vault = { ...baseVault, hedge: 'on' as const, solLamports: 2_000_000_000n }
    const plan = await planSwitch({ connection, wallet, owner, config: cfg }, vault)
    expect(plan.ok).toBe(true)
    if (!plan.ok) return
    const ix = plan.instructions.at(-1)!
    expect(ix.data[0]).toBe(7)
    // setup comes first and the wallet pays for every account it creates
    const setup = plan.instructions.slice(0, -1)
    expect(setup.length).toBeGreaterThanOrEqual(3)
    for (const s of setup) expect(s.keys[0].pubkey.equals(wallet)).toBe(true)
    // the route's accounts follow the program's own, and only the wallet signs the transaction
    expect(ix.keys.length).toBeGreaterThan(switchHedge(owner, cfg).keys.length)
    expect(ix.keys.some((k) => k.isSigner)).toBe(false)
    // the bytes after the tag are a packed route to pinned programs only
    const extra = ix.keys.slice(switchHedge(owner, cfg).keys.length)
    const decoded = decodeRoute(ix.data.subarray(1), extra.map((k) => ({ pubkey: k.pubkey.toBase58() })))
    const pinnedSet = new Set(cfg.venues.map((v) => v.toBase58()))
    expect(decoded.length).toBeGreaterThan(0)
    for (const d of decoded) expect(pinnedSet.has(d.programId)).toBe(true)
  })

  it('switch back to SOL: buys with the dollars the last reading shows', async () => {
    serve(buy)
    const { connection } = network(tableFor(buy, programKeys()))
    const readings = baseVault.readings.map((r, i, all) => (i === all.length - 1 ? { ...r, quoteLots: 100_000_000n } : r))
    const plan = await planSwitch({ connection, wallet, owner, config: cfg }, { ...baseVault, hedge: 'off', solLamports: 0n, readings })
    expect(plan.ok).toBe(true)
    expect((vi.mocked(fetch).mock.calls[0][0] as string)).toContain('amount=100000000')
  })

  it('says the program’s reason in plain words when the rule does not allow a switch', async () => {
    const connection = {
      getAddressLookupTable: async () => ({ value: null }),
      simulateTransaction: async () => ({ value: { err: { InstructionError: [1, { Custom: 6027 }] }, logs: [] } }),
    } as unknown as Connection
    const plan = await planSwitch({ connection, wallet, owner, config: cfg }, baseVault)
    expect(plan).toEqual({ ok: false, reason: 'The hedge does not need switching right now.' })
  })

  it('says so plainly when the route does not fit and no lookup table is set', async () => {
    serve(sell)
    const connection = { getAddressLookupTable: async () => ({ value: null }), simulateTransaction: network(null).connection.simulateTransaction } as unknown as Connection
    const plan = await planSwitch({ connection, wallet, owner, config: cfg }, { ...baseVault, hedge: 'on', solLamports: 2_000_000_000n })
    expect(plan.ok).toBe(false)
    if (!plan.ok) expect(plan.reason).toBe(TABLE_MISSING)
  })

  it('withdraw with a loss to clear: asks for a route sized from the debt', async () => {
    serve(sell, (asked) => asked)
    const { connection } = network(tableFor(sell, programKeys()))
    const readings = baseVault.readings.map((r, i, all) => (i === all.length - 1 ? { ...r, quoteLots: -1_000_000n } : r))
    const plan = await planWithDebtRoute({ connection, wallet, owner, config: cfg }, { ...baseVault, readings }, 150, (route) => [withdraw(owner, cfg, 1_000_000n, route)])
    expect(plan.ok).toBe(true)
    // the sale was sized from the 1 dollar debt at $150: just over 1/150 SOL
    const asked = new URL(vi.mocked(fetch).mock.calls[0][0] as string).searchParams.get('amount')!
    expect(BigInt(asked)).toBeGreaterThan(6_666_666n)
    expect(BigInt(asked)).toBeLessThan(7_300_000n)
  })

  it('refuses to guess when there is no debt to size the sale from', async () => {
    const { connection } = network(null)
    const plan = await planWithDebtRoute({ connection, wallet, owner, config: cfg }, baseVault, 150, () => [])
    expect(plan.ok).toBe(false)
  })

  it('a withdrawal paid in Phoenix dollars is followed by the redemption for USDC, signed by the owner', () => {
    const ixs = redeemInstructions(owner, 5_000_000n)
    expect(ixs.at(-1)!.programId.toBase58()).toBe(EMBER_PROGRAM)
    expect(ixs.at(-1)!.keys[0].pubkey.equals(owner)).toBe(true)
    expect(ixs.at(-1)!.keys[0].isSigner).toBe(true)
    expect(Buffer.from(ixs.at(-1)!.data).readBigUInt64LE(ixs.at(-1)!.data.length - 8)).toBe(5_000_000n)
    const all = redeemInstructions(owner)
    expect(all.at(-1)!.data.at(-1)).toBe(0)
  })
})
