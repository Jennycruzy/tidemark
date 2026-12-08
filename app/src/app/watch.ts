import { PublicKey } from '@solana/web3.js'
import { PROGRAM_ID, vaultState } from '../tidemark'

/** The vault shown, read-only, to a visitor with no wallet connected. */
export const WATCHED_OWNER = new PublicKey('BampRqraxoMx2TPEBRkKSLrLDw7CmcvQtwbM1S3sXVUU')

/** `?owner=<address>` watches another vault. Anything that is not an address falls back to the default. */
export function watchedOwner(search: string): PublicKey {
  const raw = new URLSearchParams(search).get('owner')
  if (raw) {
    try {
      return new PublicKey(raw)
    } catch {
      // not an address
    }
  }
  return WATCHED_OWNER
}

/** The part of the query that must follow a visitor from tab to tab: the watched owner, when one was asked for. */
export function keepOwner(search: string): string {
  const raw = new URLSearchParams(search).get('owner')
  return raw ? `?owner=${encodeURIComponent(raw)}` : ''
}

const solscan = (address: PublicKey) => `https://solscan.io/account/${address.toBase58()}`
export const watchLinks = (owner: PublicKey) => ({ vault: solscan(vaultState(owner)), program: solscan(PROGRAM_ID) })
