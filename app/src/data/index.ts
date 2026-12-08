import { createLiveSource } from './live'
import type { DataSource } from './types'

export * from './types'
export { payoutIfWins, parseEvents, parseMarket } from './world'

/** Empty when not configured. The public Solana endpoint refuses browsers, so there is no default in a production build. */
export const RPC_URL: string = import.meta.env.VITE_RPC_URL || (import.meta.env.DEV ? 'https://api.mainnet-beta.solana.com' : '')
export const API_BASE: string = import.meta.env.VITE_API_BASE || '/api'

/** The fixture source can only be chosen in local development. A production build always reads the chain. */
export async function createDataSource(): Promise<DataSource> {
  if (import.meta.env.DEV && import.meta.env.VITE_DATA === 'fixture') {
    const { createFixtureSource } = await import('./fixture')
    return createFixtureSource()
  }
  return createLiveSource(RPC_URL, API_BASE)
}

export const isFixtureMode = import.meta.env.DEV && import.meta.env.VITE_DATA === 'fixture'
