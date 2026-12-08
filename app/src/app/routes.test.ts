import { readFileSync } from 'node:fs'
import { AddressLookupTableAccount, Connection, PublicKey } from '@solana/web3.js'
import { afterEach, describe, expect, it, vi } from 'vitest'
import vaultFile from '../../fixtures/vault.json'
import { decodeVault, switchHedge, vaultAuthority, withdraw } from '../tidemark'
import { fixtureConfig } from '../data/fixture'
import { DEPOSIT_ALL_PROGRAM, EMBER_PROGRAM, JUPITER_PROGRAM, SYSTEM_PROGRAM, TOKEN_PROGRAM, decodeRoute } from '@keeper/route'
import { fromBase64 } from '../tidemark/bytes'
import { budgetInstructions, compile, MAX_PRIORITY, MIN_PRIORITY, planSwitch, planWithDebtRoute, priorityFee, redeemInstructions, TABLE_MISSING, UNIT_LIMITS, unitsFromSimulation } from './routes'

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

  /** A network whose first answer (no route) is the given simulation, and which accepts a routed transaction, paying the wallet `after` lamports. */
  const withdrawNet = (first: { err: unknown; logs: string[] } | null, before = 1_000_000_000, after = 1_300_000_000) => {
    const calls: number[] = []
    const connection = {
      getBalance: async () => before,
      getAddressLookupTable: async () => ({ value: tableFor(sell, programKeys()) }),
      simulateTransaction: async (tx: { message: { compiledInstructions: unknown[] } }) => {
        calls.push(tx.message.compiledInstructions.length)
        const routed = tx.message.compiledInstructions.length > 4
        if (!routed && first) return { value: { err: first.err, logs: first.logs, accounts: null } }
        return { value: { err: null, logs: [], accounts: [{ lamports: after }] } }
      },
    } as unknown as Connection
    return { connection, calls }
  }
  const needsRoute = { err: { InstructionError: [1, { Custom: 6014 }] }, logs: ['Program log: tidemark: debt sale needs 521937 lamports', 'Program failed'] }
  const make = (route?: Parameters<typeof withdraw>[3]) => [withdraw(owner, cfg, 1_000_000n, route)]

  it('withdraw that goes through without a route is sent as it is', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const { connection } = withdrawNet(null, 1_000_000_000, 1_250_000_000)
    const plan = await planWithDebtRoute({ connection, wallet, owner, config: cfg }, baseVault, 150, make)
    expect(plan.ok).toBe(true)
    if (plan.ok) {
      expect(plan.instructions).toHaveLength(1)
      expect(plan.walletDelta).toBe(250_000_000n)
    }
    expect(f).not.toHaveBeenCalled()
  })

  it('withdraw that needs a route: reads the size the program logs and builds the route for exactly that', async () => {
    serve(sell, (asked) => asked)
    const { connection, calls } = withdrawNet(needsRoute)
    const plan = await planWithDebtRoute({ connection, wallet, owner, config: cfg }, baseVault, 150, make)
    expect(plan.ok).toBe(true)
    expect(new URL(vi.mocked(fetch).mock.calls[0][0] as string).searchParams.get('amount')).toBe('521937')
    // run once without a route, then again with it, before anyone is asked to sign
    expect(calls).toHaveLength(2)
    expect(calls[1]).toBeGreaterThan(calls[0])
    if (plan.ok) expect(plan.walletDelta).toBe(300_000_000n)
  })

  it('refuses in plain words for any other reason', async () => {
    const f = vi.fn()
    vi.stubGlobal('fetch', f)
    const { connection } = withdrawNet({ err: { InstructionError: [1, { Custom: 6011 }] }, logs: [] })
    const plan = await planWithDebtRoute({ connection, wallet, owner, config: cfg }, baseVault, 150, make)
    expect(plan).toEqual({ ok: false, reason: 'That is more than your deposit holds.' })
    expect(f).not.toHaveBeenCalled()
  })

  it('without the log line, falls back to the last reading’s loss with 60% added', async () => {
    serve(sell, (asked) => asked)
    const readings = baseVault.readings.map((r, i, all) => (i === all.length - 1 ? { ...r, quoteLots: -1_000_000n } : r))
    const { connection } = withdrawNet({ ...needsRoute, logs: [] })
    const plan = await planWithDebtRoute({ connection, wallet, owner, config: cfg }, { ...baseVault, readings }, 150, make)
    expect(plan.ok).toBe(true)
    const asked = BigInt(new URL(vi.mocked(fetch).mock.calls[0][0] as string).searchParams.get('amount')!)
    expect(asked).toBeGreaterThan(10_600_000n)
    expect(asked).toBeLessThan(11_800_000n)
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

describe('lookup tables', () => {
  it('uses the table the caller passes in, without a build-time variable', async () => {
    serve(sell)
    const asked: string[] = []
    const net = network(tableFor(sell, programKeys()))
    const connection = { ...net.connection, getAddressLookupTable: async (k: PublicKey) => { asked.push(k.toBase58()); return { value: tableFor(sell, programKeys()) } } } as unknown as Connection
    const ours = '7ZqVvXK6ST9Hbn4wz6rPvJbCS7bqXjvwXH2mYqVbvr1o'
    const plan = await planSwitch({ connection, wallet, owner, config: cfg, table: ours }, { ...baseVault, hedge: 'on', solLamports: 2_000_000_000n })
    expect(plan.ok).toBe(true)
    expect(asked).toContain(ours)
    // the router's own tables are passed along with ours
    expect(asked.length).toBeGreaterThan(1)
  })
})

describe('compute budget and priority fee', () => {
  const fees = (values: number[]) => ({ getRecentPrioritizationFees: async () => values.map((prioritizationFee, slot) => ({ slot, prioritizationFee })) })
  it('uses the median of recent fees', async () => {
    expect(await priorityFee(fees([0, 5_000, 9_000, 20_000, 30_000]))).toBe(9_000)
    expect(await priorityFee(fees([4_000, 6_000]))).toBe(5_000)
  })
  it('never goes below the floor or above the cap, and falls back to the floor', async () => {
    expect(await priorityFee(fees([0, 0, 0]))).toBe(MIN_PRIORITY)
    expect(await priorityFee(fees([]))).toBe(MIN_PRIORITY)
    expect(await priorityFee(fees([9_000_000, 9_000_000]))).toBe(MAX_PRIORITY)
    expect(await priorityFee({ getRecentPrioritizationFees: async () => { throw new Error('down') } })).toBe(MIN_PRIORITY)
  })
  it('gives each kind the limit the rehearsal calls for', () => {
    expect([UNIT_LIMITS.stake, UNIT_LIMITS.withdraw, UNIT_LIMITS.switch, UNIT_LIMITS.repair]).toEqual([1_400_000, 1_400_000, 1_400_000, 1_400_000])
    expect([UNIT_LIMITS.observe, UNIT_LIMITS.hedge]).toEqual([900_000, 400_000])
  })
  it('uses the simulated use plus 20% only when that is lower than the limit', () => {
    expect(unitsFromSimulation(500_000, 1_400_000)).toBe(600_000)
    expect(unitsFromSimulation(1_300_000, 1_400_000)).toBe(1_400_000)
    expect(unitsFromSimulation(undefined, 900_000)).toBe(900_000)
  })
  it('puts the limit and the price first in every transaction', () => {
    const tx = compile(wallet, '11111111111111111111111111111111', [switchHedge(owner, cfg)], [], budgetInstructions(777_000, 4_321))
    const first = tx.message.compiledInstructions.slice(0, 2).map((i) => tx.message.staticAccountKeys[i.programIdIndex].toBase58())
    expect(first).toEqual(['ComputeBudget111111111111111111111111111111', 'ComputeBudget111111111111111111111111111111'])
    const limit = Buffer.from(tx.message.compiledInstructions[0].data)
    expect(limit[0]).toBe(2)
    expect(limit.readUInt32LE(1)).toBe(777_000)
    const price = Buffer.from(tx.message.compiledInstructions[1].data)
    expect(price[0]).toBe(3)
    expect(price.readBigUInt64LE(1)).toBe(4_321n)
  })
})
