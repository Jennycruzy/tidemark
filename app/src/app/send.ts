import { useConnection, useWallet } from '@solana/wallet-adapter-react'
import { AddressLookupTableAccount, TransactionInstruction, VersionedTransaction } from '@solana/web3.js'
import { useCallback } from 'react'
import { confirmSignature } from '../tidemark'
import { setStep } from './progress'
import { budgetInstructions, compile, priorityFee, UNIT_LIMITS, unitsFromSimulation, type Kind } from './routes'

const POLL = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))

type Build = (blockhash: string, budget: TransactionInstruction[]) => VersionedTransaction[]

/**
 * Signs and sends transactions from the connected wallet and waits for each to land. Every
 * transaction carries an explicit compute limit (a simulation's use plus 20% when that is lower
 * than the limit for its kind) and a priority fee from recent network fees.
 */
export function useSend() {
  const { connection } = useConnection()
  const { publicKey, sendTransaction } = useWallet()

  const sendBuilt = useCallback(
    async (kind: Kind, build: Build): Promise<string> => {
      if (!publicKey) throw new Error('Connect a wallet first.')
      setStep('simulate')
      const limit = UNIT_LIMITS[kind]
      const fee = await priorityFee(connection)
      let latest = await connection.getLatestBlockhash('confirmed')
      let txs = build(latest.blockhash, budgetInstructions(limit, fee))
      if (txs.length === 1) {
        // Only a single transaction can be simulated on its own; the second of two depends on the first.
        try {
          const sim = await connection.simulateTransaction(txs[0], { sigVerify: false, replaceRecentBlockhash: true })
          if (sim.value.err === null) txs = build(latest.blockhash, budgetInstructions(unitsFromSimulation(sim.value.unitsConsumed, limit), fee))
        } catch {
          // keep the limit for this kind
        }
      }
      let last = ''
      for (const tx of txs) {
        // A later transaction gets a fresh blockhash so the wait for the first cannot expire it.
        if (last) {
          latest = await connection.getLatestBlockhash('confirmed')
          tx.message.recentBlockhash = latest.blockhash
        }
        setStep('sign')
        last = await sendTransaction(tx, connection, { skipPreflight: false })
        setStep('sent')
        await confirmSignature(connection, last, latest.lastValidBlockHeight, POLL)
      }
      setStep('confirmed')
      return last
    },
    [connection, publicKey, sendTransaction],
  )

  /** One transaction of these instructions, with the lookup tables it needs (none for most). */
  const send = useCallback(
    (kind: Kind, instructions: TransactionInstruction[], tables: AddressLookupTableAccount[] = []) =>
      sendBuilt(kind, (blockhash, budget) => [compile(publicKey!, blockhash, instructions, tables, budget)]),
    [sendBuilt, publicKey],
  )

  return { send, sendBuilt }
}

export { explain } from './errors'
