import {
  AccountMeta, AddressLookupTableAccount, Connection, PublicKey, TransactionInstruction, TransactionMessage, VersionedTransaction,
} from '@solana/web3.js'

/** Jupiter's public swap API. It needs no key and answers browser calls. */
export const JUPITER_API = 'https://lite-api.jup.ag/swap/v1'
export const USDC_MINT = new PublicKey('EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')
export const SOL_MINT = new PublicKey('So11111111111111111111111111111111111111112')
/** Largest serialised transaction the network accepts. */
export const MAX_TX_BYTES = 1232

export interface JupiterQuote {
  inputMint: string
  inAmount: string
  outputMint: string
  outAmount: string
  /** The least the swap will pay out after slippage. */
  otherAmountThreshold: string
  slippageBps: number
  [k: string]: unknown
}

interface ApiInstruction {
  programId: string
  accounts: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
  data: string
}
export interface SwapInstructions {
  computeBudgetInstructions: ApiInstruction[]
  setupInstructions: ApiInstruction[]
  swapInstruction: ApiInstruction
  cleanupInstruction: ApiInstruction | null
  otherInstructions?: ApiInstruction[]
  addressLookupTableAddresses: string[]
}

type Fetch = typeof fetch

export async function fetchQuote(inputMint: PublicKey, outputMint: PublicKey, amount: bigint, slippageBps: number, doFetch: Fetch = fetch): Promise<JupiterQuote> {
  const params = new URLSearchParams({ inputMint: inputMint.toBase58(), outputMint: outputMint.toBase58(), amount: amount.toString(), slippageBps: String(slippageBps) })
  const res = await doFetch(`${JUPITER_API}/quote?${params}`)
  if (!res.ok) throw new Error(`Jupiter quote failed (${res.status})`)
  const q = (await res.json()) as JupiterQuote
  if (typeof q.outAmount !== 'string' || typeof q.otherAmountThreshold !== 'string') throw new Error('Jupiter returned no route')
  return q
}

export async function fetchSwapInstructions(quote: JupiterQuote, user: PublicKey, doFetch: Fetch = fetch): Promise<SwapInstructions> {
  const res = await doFetch(`${JUPITER_API}/swap-instructions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ quoteResponse: quote, userPublicKey: user.toBase58(), wrapAndUnwrapSol: true }),
  })
  if (!res.ok) throw new Error(`Jupiter swap request failed (${res.status})`)
  return (await res.json()) as SwapInstructions
}

const toIx = (ix: ApiInstruction): TransactionInstruction =>
  new TransactionInstruction({
    programId: new PublicKey(ix.programId),
    keys: ix.accounts.map((a): AccountMeta => ({ pubkey: new PublicKey(a.pubkey), isSigner: a.isSigner, isWritable: a.isWritable })),
    data: Buffer.from(ix.data, 'base64'),
  })

/** The swap's own instructions in order: setup, swap, cleanup. Its compute budget is left out: the app sets its own. */
export function swapInstructionList(s: SwapInstructions): TransactionInstruction[] {
  return [
    ...s.setupInstructions.map(toIx),
    ...(s.otherInstructions ?? []).map(toIx),
    toIx(s.swapInstruction),
    ...(s.cleanupInstruction ? [toIx(s.cleanupInstruction)] : []),
  ]
}

export async function loadTables(connection: Pick<Connection, 'getAddressLookupTable'>, addresses: string[]): Promise<AddressLookupTableAccount[]> {
  const out: AddressLookupTableAccount[] = []
  for (const a of addresses) {
    const { value } = await connection.getAddressLookupTable(new PublicKey(a))
    if (value) out.push(value)
  }
  return out
}

const compile = (payer: PublicKey, blockhash: string, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[], budget: TransactionInstruction[]) =>
  new VersionedTransaction(new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions: [...budget, ...instructions] }).compileToV0Message(tables))

export interface Composition {
  /** Unsigned transactions to send in order. */
  transactions: VersionedTransaction[]
  /** True when the swap and the deposit fit in one transaction. */
  single: boolean
}

/**
 * Puts the swap and the follow-on instruction (the deposit) in one transaction
 * when it fits, and in two (swap first) when it does not. With no follow-on
 * instruction it is just the swap.
 */
export function composeSwapAnd(
  payer: PublicKey,
  swap: SwapInstructions,
  tables: AddressLookupTableAccount[],
  blockhash: string,
  then?: TransactionInstruction,
  maxBytes: number = MAX_TX_BYTES,
  before?: TransactionInstruction[],
  budget: TransactionInstruction[] = [],
): Composition {
  if (before?.length) {
    // The swap spends what `before` pays out (a withdrawal), so they go together or in order.
    const all = [...before, ...swapInstructionList(swap)]
    try {
      const one = compile(payer, blockhash, all, tables, budget)
      if (one.serialize().length <= maxBytes) return { transactions: [one], single: true }
    } catch {
      // fall through to two
    }
    return { transactions: [compile(payer, blockhash, before, tables, budget), compile(payer, blockhash, swapInstructionList(swap), tables, budget)], single: false }
  }
  const swapIxs = swapInstructionList(swap)
  if (!then) return { transactions: [compile(payer, blockhash, swapIxs, tables, budget)], single: true }
  try {
    const one = compile(payer, blockhash, [...swapIxs, then], tables, budget)
    if (one.serialize().length <= maxBytes) return { transactions: [one], single: true }
  } catch {
    // too many accounts for one message: fall through to two
  }
  return { transactions: [compile(payer, blockhash, swapIxs, tables, budget), compile(payer, blockhash, [then], [], budget)], single: false }
}

/** Lamports the swap is guaranteed to pay out, and so exactly what is deposited. */
export const guaranteedOut = (q: JupiterQuote): bigint => BigInt(q.otherAmountThreshold)
