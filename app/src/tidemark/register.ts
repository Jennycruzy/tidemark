import {
  AccountMeta,
  Connection,
  PublicKey,
  TransactionInstruction,
  TransactionMessage,
  VersionedTransaction,
} from '@solana/web3.js'
import { fromBase64, toBase64 } from './bytes'
import { phoenixTrader, vaultAuthority } from './pda'

/** Phoenix's public API. It answers cross-origin calls, so the browser calls it directly. */
export const PHOENIX_API = 'https://perp-api.phoenix.trade'

interface ApiInstruction {
  data: number[]
  keys: { pubkey: string; isSigner: boolean; isWritable: boolean }[]
  programId: string
}
export interface BuildRegisterResponse {
  instructions: ApiInstruction[]
  traderPda: string
  traderOnboarder: string
  txFeePayer: string
  maxPositions: number
  includeRegisterTrader: boolean
}

type Fetch = typeof fetch

/** Whether the vault's Phoenix account already exists, so registration can be skipped. */
export async function isTraderRegistered(connection: Pick<Connection, 'getAccountInfo'>, owner: PublicKey): Promise<boolean> {
  const info = await connection.getAccountInfo(phoenixTrader(vaultAuthority(owner)))
  return info !== null
}

/** Asks Phoenix for the registration instructions of the vault authority, paid by `payer`. */
export async function buildRegisterInstructions(
  owner: PublicKey,
  payer: PublicKey,
  doFetch: Fetch = fetch,
  base = PHOENIX_API,
): Promise<{ instructions: TransactionInstruction[]; response: BuildRegisterResponse }> {
  const res = await doFetch(`${base}/v1/exchange/build-register-ixs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ traderAuthority: vaultAuthority(owner).toBase58(), txFeePayer: payer.toBase58() }),
  })
  if (!res.ok) throw new Error(`Phoenix could not prepare the setup (${res.status})`)
  const response = (await res.json()) as BuildRegisterResponse
  const expected = phoenixTrader(vaultAuthority(owner)).toBase58()
  if (response.traderPda !== expected) throw new Error('Phoenix returned a different account than expected')
  const instructions = response.instructions.map(
    (ix) =>
      new TransactionInstruction({
        programId: new PublicKey(ix.programId),
        keys: ix.keys.map((k): AccountMeta => ({ pubkey: new PublicKey(k.pubkey), isSigner: k.isSigner, isWritable: k.isWritable })),
        data: Buffer.from(ix.data),
      }),
  )
  return { instructions, response }
}

/** A version 0 transaction with the user as fee payer; the user signs it, Phoenix adds its own signature. */
export function compileRegister(payer: PublicKey, instructions: TransactionInstruction[], blockhash: string): VersionedTransaction {
  const message = new TransactionMessage({ payerKey: payer, recentBlockhash: blockhash, instructions }).compileToV0Message()
  return new VersionedTransaction(message)
}

/** Sends the user-signed transaction to Phoenix, which co-signs and submits it. Returns the signature. */
export async function sendRegister(
  owner: PublicKey,
  payer: PublicKey,
  signed: VersionedTransaction,
  maxPositions: number,
  doFetch: Fetch = fetch,
  base = PHOENIX_API,
): Promise<string> {
  const res = await doFetch(`${base}/v1/exchange/send-register-ixs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      transaction: toBase64(signed.serialize()),
      traderAuthority: vaultAuthority(owner).toBase58(),
      txFeePayer: payer.toBase58(),
      maxPositions,
    }),
  })
  if (!res.ok) throw new Error(`Phoenix could not finish the setup (${res.status})`)
  const body = (await res.json()) as { signature?: string }
  if (!body.signature) throw new Error('Phoenix did not return a signature')
  return body.signature
}

/**
 * What the setup costs in rent, in lamports: found by simulating the
 * transaction and reading how big the new account would be.
 */
export async function estimateRegisterRent(connection: Connection, tx: VersionedTransaction, trader: PublicKey): Promise<bigint | null> {
  const sim = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true, accounts: { encoding: 'base64', addresses: [trader.toBase58()] } })
  const acc = sim.value.accounts?.[0]
  if (!acc) return null
  const size = fromBase64(acc.data[0]).length
  return BigInt(await connection.getMinimumBalanceForRentExemption(size))
}
