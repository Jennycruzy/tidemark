import {
  AccountMeta, AddressLookupTableAccount, ComputeBudgetProgram, Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from '@solana/web3.js'
import { buildRoute, redeemToUsdc, type BuiltRoute, type RouteIx } from '@keeper/route'
import { MAX_TX_BYTES } from './jupiter'
import { explain, PlainError, programErrorCode } from './errors'
import { priceTicks } from './model'
import {
  createQuoteAccount, debtSaleLamports, rebalance, stake, switchHedge, vaultAuthority, withdraw,
  type Config, type Route, type Vault,
} from '../tidemark'

export interface Planned {
  instructions: TransactionInstruction[]
  tables: AddressLookupTableAccount[]
}
export type Plan = ({ ok: true; /** The wallet's SOL balance change if this goes through, from the last simulation. */ walletDelta?: bigint } & Planned) | { ok: false; reason: string }

const VENUE_DATA_INVALID = 6014
const SLIPPAGE_BPS = 25

export const toIx = (ix: RouteIx): TransactionInstruction =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a): AccountMeta => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data),
  })

/** The route as the client's instruction builders take it. */
export const asRoute = (b: BuiltRoute): Route => ({
  data: b.bytes,
  accounts: b.accounts.map((a) => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
})

/** The optional address lookup table for routes that are too big for one plain transaction. */
export const configuredTable = (override?: string | PublicKey | null): PublicKey | null => {
  if (override) return new PublicKey(override)
  const v = import.meta.env.VITE_LOOKUP_TABLE
  try {
    return v ? new PublicKey(v) : null
  } catch {
    return null
  }
}

export const TABLE_MISSING = 'This swap needs more room than one transaction has, and this site has no lookup table set up for it. Nothing was changed.'

async function tablesFor(connection: Pick<Connection, 'getAddressLookupTable'>, extra: string[], table?: PublicKey | string | null): Promise<AddressLookupTableAccount[]> {
  const addresses = [...new Set([configuredTable(table)?.toBase58(), ...extra].filter((a): a is string => !!a))]
  const out: AddressLookupTableAccount[] = []
  for (const a of addresses) {
    const { value } = await connection.getAddressLookupTable(new PublicKey(a))
    if (value) out.push(value)
  }
  return out
}

/** Most compute units each kind of transaction is given, from what a rehearsal against mainnet state measured. */
export const UNIT_LIMITS = {
  stake: 1_400_000, withdraw: 1_400_000, switch: 1_400_000, repair: 1_400_000, swap: 1_400_000,
  observe: 900_000, hedge: 400_000, attach: 400_000, open: 200_000, deposit: 150_000, accounts: 100_000, winnings: 150_000,
} as const
export type Kind = keyof typeof UNIT_LIMITS

export const MIN_PRIORITY = 1_000
export const MAX_PRIORITY = 200_000

/** Median of recent prioritisation fees, in micro-lamports per compute unit, kept between the floor and the cap. */
export async function priorityFee(connection: Pick<Connection, 'getRecentPrioritizationFees'>): Promise<number> {
  try {
    const fees = (await connection.getRecentPrioritizationFees()).map((f) => f.prioritizationFee).sort((a, b) => a - b)
    const median = fees.length === 0 ? 0 : fees.length % 2 ? fees[(fees.length - 1) / 2] : Math.floor((fees[fees.length / 2 - 1] + fees[fees.length / 2]) / 2)
    return Math.min(MAX_PRIORITY, Math.max(MIN_PRIORITY, median))
  } catch {
    return MIN_PRIORITY
  }
}

export const budgetInstructions = (units: number, microLamports: number): TransactionInstruction[] => [
  ComputeBudgetProgram.setComputeUnitLimit({ units }),
  ComputeBudgetProgram.setComputeUnitPrice({ microLamports }),
]

/** The limit to send with: what a simulation used plus 20%, when that is lower than the limit for this kind. */
export const unitsFromSimulation = (used: number | undefined, limit: number): number => (used && used > 0 ? Math.min(limit, Math.ceil(used * 1.2)) : limit)

const budget = budgetInstructions(UNIT_LIMITS.stake, MIN_PRIORITY)

/** Compiles to a version-0 transaction. Throws the plain table message when it does not fit and no table is configured. */
export function compile(payer: PublicKey, blockhash: string, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[], budgetIxs: TransactionInstruction[] = budget): VersionedTransaction {
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [...budgetIxs, ...instructions] }).compileToV0Message(tables))
  let size = Infinity
  try {
    size = tx.serialize().length
  } catch {
    // web3.js refuses to write more than one packet; that is the same answer
  }
  if (size > MAX_TX_BYTES) throw new PlainError(tables.length === 0 ? TABLE_MISSING : 'This swap is too large for one transaction, even with its lookup table. Nothing was changed.')
  return tx
}

export type Sim = { ok: true; logs: string[]; walletLamports: bigint | null } | { ok: false; reason: string; code: number | null; logs: string[] }

/** The line the program logs when it refuses a withdrawal, stake or repair because a swap route is needed. */
export const DEBT_SALE_LINE = /tidemark: debt sale needs (\d+) lamports/

export const debtSaleFromLogs = (logs: string[]): bigint | null => {
  for (const l of logs) {
    const m = DEBT_SALE_LINE.exec(l)
    if (m) return BigInt(m[1])
  }
  return null
}

/** Asks the network to run the instructions as `payer` without signing. Also reads the payer's SOL balance afterwards. */
export async function simulate(connection: Connection, payer: PublicKey, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[]): Promise<Sim> {
  try {
    const tx = compile(payer, '11111111111111111111111111111111', instructions, tables)
    const res = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: 'base64', addresses: [payer.toBase58()] } })
    const logs = res.value.logs ?? []
    if (res.value.err === null) {
      const lamports = res.value.accounts?.[0]?.lamports
      return { ok: true, logs, walletLamports: typeof lamports === 'number' ? BigInt(lamports) : null }
    }
    const raw = `${JSON.stringify(res.value.err)}\n${logs.join('\n')}`
    return { ok: false, reason: explain(raw).message, code: programErrorCode(raw), logs }
  } catch (e) {
    return { ok: false, reason: explain(e).message, code: null, logs: [] }
  }
}

export interface Ctx {
  connection: Connection
  wallet: PublicKey
  owner: PublicKey
  config: Config
  /** Our lookup table, when the caller has one; otherwise VITE_LOOKUP_TABLE. */
  table?: PublicKey | string | null
}

const pinned = (c: Config) => c.venues.map((k) => k.toBase58())

async function route(ctx: Ctx, direction: 'sell' | 'buy', amount: bigint): Promise<{ route: Route; setup: TransactionInstruction[]; tables: AddressLookupTableAccount[] }> {
  const authority = vaultAuthority(ctx.owner)
  const built = await buildRoute({ direction, amount, vault: authority.toBase58(), payer: ctx.wallet.toBase58(), pinned: pinned(ctx.config), slippageBps: SLIPPAGE_BPS })
  return {
    route: asRoute(built),
    // The wallet pays for the vault's token accounts: the route's own, and the quote account the vault needs.
    setup: [createQuoteAccount(ctx.wallet, authority, ctx.config.quoteMint, ctx.config.quoteTokenProgram), ...built.setup.map(toIx)],
    tables: await tablesFor(ctx.connection, built.lookupTables, ctx.table),
  }
}

/**
 * Decides whether a switch can go ahead by asking the network to run it. If the program
 * gets as far as wanting a swap, the rule allows it and a route is built and tried too.
 */
export async function planSwitch(ctx: Ctx, vault: Vault): Promise<Plan> {
  const plain = [switchHedge(ctx.owner, ctx.config)]
  const first = await simulate(ctx.connection, ctx.wallet, plain, [])
  if (first.ok) return { ok: true, instructions: plain, tables: [] }
  if (first.code !== VENUE_DATA_INVALID) return { ok: false, reason: first.reason }
  const turningOff = vault.hedge === 'on'
  const last = vault.readings[vault.readings.length - 1]
  const amount = turningOff ? vault.solLamports : last && last.quoteLots > 0n ? last.quoteLots : 0n
  if (amount <= 0n) return { ok: false, reason: 'There is nothing to swap yet. Record a new reading and try again.' }
  let built
  try {
    built = await route(ctx, turningOff ? 'sell' : 'buy', amount)
  } catch (e) {
    return { ok: false, reason: e instanceof Error && /not pin/.test(e.message) ? 'The swap needs a router this deployment does not allow.' : 'Could not get a swap route right now. Please try again in a moment.' }
  }
  const instructions = [...built.setup, switchHedge(ctx.owner, ctx.config, built.route)]
  const second = await simulate(ctx.connection, ctx.wallet, instructions, built.tables)
  if (second.ok) return { ok: true, instructions, tables: built.tables }
  return { ok: false, reason: second.reason }
}

type Make = (route?: Route) => TransactionInstruction[]

/** When the program does not say how much it must sell, the reading-based estimate plus this share. */
const ESTIMATE_MARGIN_PERCENT = 60n

/** Change in the wallet's SOL between its balance now and after a simulation. */
const deltaOf = async (ctx: Ctx, sim: Sim): Promise<bigint | undefined> => {
  if (!sim.ok || sim.walletLamports === null) return undefined
  try {
    return sim.walletLamports - BigInt(await ctx.connection.getBalance(ctx.wallet))
  } catch {
    return undefined
  }
}

/**
 * For stake, withdraw and rebalance: they need a swap only when the hedge has lost money and a
 * debt must be cleared. Run the instruction without a route. If it goes through, that is the plan.
 * If the program refuses because it needs a route, it logs how many lamports it must sell: build
 * the route for exactly that and run it again before anyone is asked to sign.
 */
export async function planWithDebtRoute(ctx: Ctx, vault: Vault, priceSolUsd: number | null, make: Make): Promise<Plan> {
  const plain = make()
  const first = await simulate(ctx.connection, ctx.wallet, plain, [])
  if (first.ok) return { ok: true, instructions: plain, tables: [], walletDelta: await deltaOf(ctx, first) }
  if (first.code !== VENUE_DATA_INVALID) return { ok: false, reason: first.reason }
  let sell = debtSaleFromLogs(first.logs)
  if (sell === null) {
    // A program that does not log the size: the best available is the last reading's loss, with room added.
    const last = vault.readings[vault.readings.length - 1]
    const debt = last && last.quoteLots < 0n ? -last.quoteLots : 0n
    const est = debtSaleLamports(debt, priceSolUsd === null ? 0n : priceTicks(priceSolUsd, ctx.config), ctx.config.tickSize, ctx.config.lotsLamports, ctx.config.toleranceBps)
    if (est === null) return { ok: false, reason: 'Your hedge has a loss to clear first, and its size cannot be worked out right now. Please try again after the next hourly reading.' }
    sell = (est * (100n + ESTIMATE_MARGIN_PERCENT)) / 100n
  }
  let built
  try {
    built = await route(ctx, 'sell', sell)
  } catch {
    return { ok: false, reason: 'Could not get a swap route right now. Please try again in a moment.' }
  }
  const instructions = [...built.setup, ...make(built.route)]
  const second = await simulate(ctx.connection, ctx.wallet, instructions, built.tables)
  if (second.ok) return { ok: true, instructions, tables: built.tables, walletDelta: await deltaOf(ctx, second) }
  return { ok: false, reason: second.reason }
}

export { rebalance, stake, withdraw }

/** What follows a withdrawal paid in Phoenix dollars: the owner redeems them for USDC through Ember, one for one. */
export const redeemInstructions = (owner: PublicKey, amount?: bigint): TransactionInstruction[] => redeemToUsdc(owner.toBase58(), amount).map(toIx)
