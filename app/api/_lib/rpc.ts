// The app's Solana connection. Free public endpoints refuse some browsers, so the app asks this route and
// the route asks the endpoints in turn until one answers. Only the calls the app makes are let through.

import type { ApiRequest, ApiResponse } from './world.ts'

/** SOLANA_RPC_URL, when set, is asked first. */
export const ENDPOINTS = [...(process.env.SOLANA_RPC_URL ? [process.env.SOLANA_RPC_URL] : []), 'https://solana-rpc.publicnode.com', 'https://api.mainnet-beta.solana.com']

export const ALLOWED = new Set([
  'getAccountInfo', 'getMultipleAccounts', 'getProgramAccounts', 'getBalance', 'getSlot', 'getBlockTime', 'getBlockHeight',
  'getLatestBlockhash', 'getSignaturesForAddress', 'getSignatureStatuses', 'getTransaction', 'getTokenAccountBalance',
  'getTokenAccountsByOwner', 'getMinimumBalanceForRentExemption', 'getAddressLookupTable', 'getFeeForMessage',
  'getRecentPrioritizationFees', 'getEpochInfo', 'getGenesisHash', 'getVersion', 'getHealth', 'isBlockhashValid',
  'simulateTransaction', 'sendTransaction',
])

interface Call { jsonrpc?: string; id?: unknown; method?: unknown }

/** The calls in a request body, or null when it is not a JSON-RPC request the app would make. */
export function callsIn(body: unknown): Call[] | null {
  const list = Array.isArray(body) ? body : [body]
  if (list.length === 0 || list.length > 40) return null
  for (const c of list) {
    if (!c || typeof c !== 'object' || typeof (c as Call).method !== 'string' || !ALLOWED.has((c as Call).method as string)) return null
  }
  return list as Call[]
}

/** An endpoint's answer is used unless it refused, failed, or said it is rate limited. */
function usable(status: number, json: unknown): boolean {
  if (status !== 200) return false
  const first = Array.isArray(json) ? json[0] : json
  const code = (first as { error?: { code?: number } } | null)?.error?.code
  return code !== 429 && code !== -32005 && code !== 403
}

export async function rpc(req: ApiRequest, fetchFn: typeof fetch = fetch, endpoints: string[] = ENDPOINTS): Promise<ApiResponse> {
  if (req.method !== 'POST') return { status: 405, json: { error: 'POST only' } }
  const body = typeof req.body === 'string' ? safeParse(req.body) : req.body
  if (!callsIn(body)) return { status: 400, json: { error: 'not a call this app makes' } }
  let last: ApiResponse = { status: 502, json: { error: 'no Solana endpoint answered' } }
  for (const url of endpoints) {
    try {
      const r = await fetchFn(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(8000) })
      const json = await r.json().catch(() => null)
      if (usable(r.status, json)) return { status: 200, json }
      last = { status: 502, json: { error: `the Solana endpoint answered ${r.status}` } }
    } catch {
      // try the next endpoint
    }
  }
  return last
}

function safeParse(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}
