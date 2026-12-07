import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { ComputeBudgetProgram, Transaction, TransactionInstruction, VersionedTransaction } from '@solana/web3.js'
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

/** Sends already-built transactions one after another, waiting for each to land. */
export function useSendVersioned() {
  const { connection } = useConnection()
  const { publicKey, sendTransaction } = useWallet()
  return useCallback(
    async (build: (blockhash: string) => VersionedTransaction[]): Promise<string> => {
      if (!publicKey) throw new Error('Connect a wallet first.')
      let last = ''
      let latest = await connection.getLatestBlockhash('confirmed')
      for (const tx of build(latest.blockhash)) {
        // A second transaction gets a fresh blockhash so the first one's wait cannot expire it.
        if (last) {
          latest = await connection.getLatestBlockhash('confirmed')
          tx.message.recentBlockhash = latest.blockhash
        }
        last = await sendTransaction(tx, connection, { skipPreflight: false })
        await confirmSignature(connection, last, latest.lastValidBlockHeight, POLL)
      }
      return last
    },
    [connection, publicKey, sendTransaction],
  )
}

export { explain } from './errors'
