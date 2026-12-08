import { createLiveSource } from './live'
import type { DataSource } from './types'

export * from './types'
export { payoutIfWins, parseEvents, parseMarket } from './world'

/** Empty when not configured. The public Solana endpoint refuses browsers, so there is no default in a production build. */
// "/api/rpc" is the site's own route, which asks public endpoints in turn.
// The built site always uses its own route; VITE_RPC_URL names an endpoint for local development only.
const configured: string = import.meta.env.DEV ? import.meta.env.VITE_RPC_URL || 'https://api.mainnet-beta.solana.com' : '/api/rpc'
export const RPC_URL: string = configured.startsWith('/') && typeof location !== 'undefined' ? `${location.origin}${configured}` : configured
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
