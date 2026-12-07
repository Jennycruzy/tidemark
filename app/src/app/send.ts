import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { ComputeBudgetProgram, Transaction, TransactionInstruction } from '@solana/web3.js'
import { useCallback } from 'react'
import { confirmSignature } from '../tidemark'

const POLL = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

/** Signs and sends one transaction from the connected wallet and waits for it to land. */
export function useSendTransaction() {
  const { connection } = useConnection()
  const { publicKey, sendTransaction } = useWallet()
  return useCallback(
    async (instructions: TransactionInstruction[], opts: { computeUnits?: number } = {}): Promise<string> => {
      if (!publicKey) throw new Error('Connect a wallet first.')
      const latest = await connection.getLatestBlockhash('confirmed')
      const tx = new Transaction({ feePayer: publicKey, ...latest })
      tx.add(ComputeBudgetProgram.setComputeUnitLimit({ units: opts.computeUnits ?? 1_400_000 }), ...instructions)
      const signature = await sendTransaction(tx, connection, { skipPreflight: false })
      await confirmSignature(connection, signature, latest.lastValidBlockHeight, POLL)
      return signature
    },
    [connection, publicKey, sendTransaction],
  )
}

/** The words for a failed transaction, from the program's error codes. */
const PROGRAM_ERRORS: Record<number, string> = {
  6008: 'The deposit is below the minimum.',
  6009: 'The short would be larger than your SOL.',
  6010: 'A reading was already recorded in the last hour.',
  6011: 'That is more than your deposit holds.',
  6012: 'Your collateral is too low to clear a loss from the hedge. Try again with a smaller amount.',
  6013: 'The swap route is not allowed.',
  6021: 'There are not enough readings yet. Readings are recorded once an hour.',
  6022: 'That stake is more than the share of your deposit that may be advanced.',
  6023: 'Earnings are not positive right now, so a stake cannot be priced.',
  6024: 'That number of days is outside the allowed range.',
  6025: 'New stakes are paused.',
  6028: 'The hedge is switched off, so earnings are paused.',
  6031: 'That market has already been decided.',
  6033: 'That stake already has a position attached.',
  6036: 'The market has not been decided yet.',
  6037: 'World has not paid this position out yet.',
  6038: 'Nothing has arrived to credit yet.',
  6040: 'The latest market reading is too old. Record a new reading and try again.',
  6041: 'That position is already linked to a stake.',
  6043: 'The hedge was switched less than seven days ago.',
}

export function explainError(e: unknown): string {
  const text = String((e as { message?: string })?.message ?? e)
  const custom = /custom program error: 0x([0-9a-f]+)/i.exec(text)
  const code = custom ? parseInt(custom[1], 16) : (/"Custom":\s*(\d+)/.exec(text)?.[1] ? Number(/"Custom":\s*(\d+)/.exec(text)![1]) : null)
  if (code !== null && PROGRAM_ERRORS[code]) return PROGRAM_ERRORS[code]
  if (/User rejected/i.test(text)) return 'You closed the wallet request, so nothing was sent.'
  return text.length > 220 ? text.slice(0, 220) + '…' : text
}
