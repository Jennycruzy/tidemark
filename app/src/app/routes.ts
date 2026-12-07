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
export type Plan = ({ ok: true } & Planned) | { ok: false; reason: string }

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
export const configuredTable = (): PublicKey | null => {
  const v = import.meta.env.VITE_LOOKUP_TABLE
  try {
    return v ? new PublicKey(v) : null
  } catch {
    return null
  }
}

export const TABLE_MISSING = 'This swap needs more room than one transaction has, and this site has no lookup table set up for it. Nothing was changed.'

async function tablesFor(connection: Pick<Connection, 'getAddressLookupTable'>, extra: string[]): Promise<AddressLookupTableAccount[]> {
  const addresses = [...new Set([configuredTable()?.toBase58(), ...extra].filter((a): a is string => !!a))]
  const out: AddressLookupTableAccount[] = []
  for (const a of addresses) {
    const { value } = await connection.getAddressLookupTable(new PublicKey(a))
    if (value) out.push(value)
  }
  return out
}

const budget = ComputeBudgetProgram.setComputeUnitLimit({ units: 1_400_000 })

/** Compiles to a version-0 transaction. Throws the plain table message when it does not fit and no table is configured. */
export function compile(payer: PublicKey, blockhash: string, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[]): VersionedTransaction {
  const tx = new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [budget, ...instructions] }).compileToV0Message(tables))
  let size = Infinity
  try {
    size = tx.serialize().length
  } catch {
    // web3.js refuses to write more than one packet; that is the same answer
  }
  if (size > MAX_TX_BYTES) throw new PlainError(tables.length === 0 && !configuredTable() ? TABLE_MISSING : 'This swap is too large for one transaction, even with its lookup table. Nothing was changed.')
  return tx
}

export async function simulate(connection: Connection, payer: PublicKey, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[]): Promise<{ ok: true } | { ok: false; reason: string; code: number | null }> {
  try {
    const tx = compile(payer, '11111111111111111111111111111111', instructions, tables)
    const res = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true })
    if (res.value.err === null) return { ok: true }
    const raw = `${JSON.stringify(res.value.err)}\n${(res.value.logs ?? []).join('\n')}`
    return { ok: false, reason: explain(raw).message, code: programErrorCode(raw) }
  } catch (e) {
    return { ok: false, reason: explain(e).message, code: null }
  }
}

interface Ctx {
  connection: Connection
  wallet: PublicKey
  owner: PublicKey
  config: Config
}

const pinned = (c: Config) => c.venues.map((k) => k.toBase58())

async function route(ctx: Ctx, direction: 'sell' | 'buy', amount: bigint): Promise<{ route: Route; setup: TransactionInstruction[]; tables: AddressLookupTableAccount[] }> {
  const authority = vaultAuthority(ctx.owner)
  const built = await buildRoute({ direction, amount, vault: authority.toBase58(), payer: ctx.wallet.toBase58(), pinned: pinned(ctx.config), slippageBps: SLIPPAGE_BPS })
  return {
    route: asRoute(built),
    // The wallet pays for the vault's token accounts: the route's own, and the quote account the vault needs.
    setup: [createQuoteAccount(ctx.wallet, authority, ctx.config.quoteMint, ctx.config.quoteTokenProgram), ...built.setup.map(toIx)],
    tables: await tablesFor(ctx.connection, built.lookupTables),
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

/**
 * For stake, withdraw and rebalance: they need a swap only when the hedge has lost money and
 * a debt must be cleared. Try without one; if the program asks for a route, size it from the
 * debt the last reading shows and try again.
 */
export async function planWithDebtRoute(ctx: Ctx, vault: Vault, priceSolUsd: number | null, make: Make): Promise<Plan> {
  const plain = make()
  const first = await simulate(ctx.connection, ctx.wallet, plain, [])
  if (first.ok) return { ok: true, instructions: plain, tables: [] }
  if (first.code !== VENUE_DATA_INVALID) return { ok: false, reason: first.reason }
  const last = vault.readings[vault.readings.length - 1]
  const debt = last && last.quoteLots < 0n ? -last.quoteLots : 0n
  const ticks = priceSolUsd === null ? 0n : priceTicks(priceSolUsd, ctx.config)
  const sell = debtSaleLamports(debt, ticks, ctx.config.tickSize, ctx.config.lotsLamports, ctx.config.toleranceBps)
  if (sell === null) return { ok: false, reason: 'Your hedge has a loss to clear first, and its size cannot be worked out right now. Please try again after the next hourly reading.' }
  let built
  try {
    built = await route(ctx, 'sell', sell)
  } catch {
    return { ok: false, reason: 'Could not get a swap route right now. Please try again in a moment.' }
  }
  const instructions = [...built.setup, ...make(built.route)]
  const second = await simulate(ctx.connection, ctx.wallet, instructions, built.tables)
  if (second.ok) return { ok: true, instructions, tables: built.tables }
  return { ok: false, reason: second.reason }
}

export { rebalance, stake, withdraw }

/** What follows a withdrawal paid in Phoenix dollars: the owner redeems them for USDC through Ember, one for one. */
export const redeemInstructions = (owner: PublicKey, amount?: bigint): TransactionInstruction[] => redeemToUsdc(owner.toBase58(), amount).map(toIx)
