import { PublicKey, VersionedTransaction } from '@solana/web3.js'
import { fromBase64, toBase64 } from './bytes'

export const WRAPPED_SOL_MINT = 'So11111111111111111111111111111111111111112'

export interface OrderQuery {
  /** Mint of the YES or NO position being bought. */
  outputMint: PublicKey
  /** Lamports of SOL to spend. */
  lamports: bigint
  user: PublicKey
  /** The vault's outcome token account, which must already exist. */
  destination: PublicKey
}

export interface WorldOrder {
  transaction: string
  lastValidBlockHeight?: number
  inAmount?: string
  outAmount?: string
  minOutAmount?: string
  slippageBps?: number
}

/** Query string for the order route. Version 0 because web3.js 1.x cannot write version 1 transactions. */
export function orderParams(q: OrderQuery): URLSearchParams {
  return new URLSearchParams({
    inputMint: WRAPPED_SOL_MINT,
    outputMint: q.outputMint.toBase58(),
    amount: q.lamports.toString(),
    userPublicKey: q.user.toBase58(),
    destinationTokenAccount: q.destination.toBase58(),
    transactionVersion: 'v0',
  })
}

export async function requestOrder(apiBase: string, q: OrderQuery, doFetch: typeof fetch = fetch): Promise<WorldOrder> {
  const res = await doFetch(`${apiBase}/world/order?${orderParams(q)}`)
  const body = await res.json().catch(() => ({}))
  if (res.status === 451) throw new Error('World is not available in your country.')
  if (!res.ok || typeof body.transaction !== 'string') throw new Error(body?.error ? String(body.error) : `World did not return an order (${res.status})`)
  return body as WorldOrder
}

/**
 * The order carries a signature slot the user does not hold (World's sender
 * fills it). The wallet signs its own slot; the bytes are written without
 * requiring every slot to be filled.
 */
export async function partialSign(
  base64Transaction: string,
  signTransaction: (tx: VersionedTransaction) => Promise<VersionedTransaction>,
): Promise<string> {
  const tx = VersionedTransaction.deserialize(fromBase64(base64Transaction))
  const signed = await signTransaction(tx)
  return toBase64(signed.serialize())
}

/** Sends the signed order through the proxy. Returns the signature. */
export async function sendSigned(apiBase: string, signedBase64: string, doFetch: typeof fetch = fetch): Promise<string> {
  const res = await doFetch(`${apiBase}/world/send`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ transaction: signedBase64 }),
  })
  const body = await res.json().catch(() => ({}))
  if (res.status === 451) throw new Error('World is not available in your country.')
  if (typeof body.result !== 'string') throw new Error(body?.error?.message ?? body?.error ?? `World did not accept the order (${res.status})`)
  return body.result
}

/** Polls the chain until the signature is confirmed, fails, or the block height passes the order's limit. */
export async function confirmSignature(
  connection: { getSignatureStatuses(s: string[]): Promise<{ value: ({ err: unknown; confirmationStatus?: string } | null)[] }>; getBlockHeight(): Promise<number> },
  signature: string,
  lastValidBlockHeight: number | undefined,
  wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<'confirmed'> {
  for (;;) {
    const { value } = await connection.getSignatureStatuses([signature])
    const s = value[0]
    if (s?.err) throw new Error('The purchase failed on chain.')
    if (s && (s.confirmationStatus === 'confirmed' || s.confirmationStatus === 'finalized')) return 'confirmed'
    if (lastValidBlockHeight && (await connection.getBlockHeight()) > lastValidBlockHeight) throw new Error('The purchase expired before it was confirmed.')
    await wait(1500)
  }
}
