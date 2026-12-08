import { Connection, PublicKey } from '@solana/web3.js'
import { decodeMargin, isWeak, marginViewIx, type Margin } from '@keeper/health'
import type { Config } from '../tidemark'
import { compile } from './routes'

/** A debt this large is worth repairing even on a healthy vault; smaller ones clear themselves from funding. */
export const REPAIR_DEBT_LOTS = 1_000_000n

/** What the vault owes, in quote lots (millionths of a dollar); zero when its dollar balance is not negative. */
export const debtOf = (m: Margin): bigint => (m.collateral < 0n ? -m.collateral : 0n)

/**
 * Whether to tell the person their vault needs a repair: only when its margin is under the config's
 * minimum or it owes at least $1.00. A fresh hedge always carries a cent or two of fee debt, and that
 * is not worth a warning. When the margin could not be read, say nothing: the keeper covers that side.
 */
export function repairVisible(margin: Margin | null, minHealthBps: number): boolean {
  if (!margin) return false
  return isWeak(margin, minHealthBps) || debtOf(margin) >= REPAIR_DEBT_LOTS
}

/** Reads the vault's margin from Phoenix through the Hawkeye view by simulation, as the keeper does. Null when it cannot be read. */
export async function readMargin(connection: Connection, wallet: PublicKey, trader: PublicKey, config: Config): Promise<Margin | null> {
  try {
    const ix = marginViewIx({ phoenix: config } as never, trader)
    const tx = compile(wallet, '11111111111111111111111111111111', [ix], [], [])
    const res = await connection.simulateTransaction(tx, { sigVerify: false, replaceRecentBlockhash: true })
    const data = res.value.returnData?.data?.[0]
    return data ? decodeMargin(Buffer.from(data, 'base64')) : null
  } catch {
    return null
  }
}
