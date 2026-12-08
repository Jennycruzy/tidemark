import { isEligible } from './countries.js'

export interface ApiRequest {
  method: string
  /** Path and query, e.g. /api/world/order?amount=1 */
  url: string
  headers: Record<string, string | string[] | undefined>
  /** Parsed JSON body, if any. */
  body?: unknown
}
export interface ApiResponse {
  status: number
  json: unknown
}

const META_BASE = 'https://api.world.xyz'
const QUOTE_BASE = 'https://quote-api.world.xyz'
const LANDER_URL = 'https://lander.world.xyz'
const TIMEOUT_MS = 10_000

export const EVENT_PARAMS = ['status', 'withNestedMarkets', 'seriesTicker', 'q', 'limit', 'cursor']
export const ORDER_PARAMS = ['inputMint', 'outputMint', 'amount', 'userPublicKey', 'destinationTokenAccount', 'transactionVersion']

const header = (req: ApiRequest, name: string): string | undefined => {
  const v = req.headers[name]
  return Array.isArray(v) ? v[0] : v
}
const country = (req: ApiRequest) => header(req, 'x-vercel-ip-country')
const key = (): string | undefined => process.env.WORLD_API_KEY

const notEligible: ApiResponse = {
  status: 451,
  json: { error: 'World is not available in your country, so this action is blocked here.' },
}
const noKey: ApiResponse = { status: 503, json: { error: 'The market service is not configured.' } }

/** Only the named query parameters, copied from the incoming URL. */
export function allowed(url: string, names: string[], extra: Record<string, string> = {}): URLSearchParams {
  const incoming = new URL(url, 'http://local').searchParams
  const out = new URLSearchParams()
  for (const n of names) {
    const v = incoming.get(n)
    if (v) out.set(n, v)
  }
  for (const [k, v] of Object.entries(extra)) out.set(k, v)
  return out
}

async function relay(url: string, init: RequestInit): Promise<ApiResponse> {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
    let json: unknown
    try {
      json = await res.json()
    } catch {
      json = { error: 'The market service sent an unreadable reply.' }
    }
    return { status: res.status, json }
  } catch {
    return { status: 504, json: { error: 'The market service did not answer in time.' } }
  }
}

export async function events(req: ApiRequest): Promise<ApiResponse> {
  if (req.method !== 'GET') return { status: 405, json: { error: 'Use GET.' } }
  const k = key()
  if (!k) return noKey
  const params = allowed(req.url, EVENT_PARAMS)
  return relay(`${META_BASE}/api/v1/events?${params}`, { headers: { 'x-api-key': k } })
}

const MINT = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/

/** One market, found by either of its outcome mints. Unlike the events list this answers for a market in any state, open, closed or settled. */
export async function market(req: ApiRequest): Promise<ApiResponse> {
  if (req.method !== 'GET') return { status: 405, json: { error: 'Use GET.' } }
  const k = key()
  if (!k) return noKey
  const mint = new URL(req.url, 'http://local').searchParams.get('mint') ?? ''
  if (!MINT.test(mint)) return { status: 400, json: { error: 'Send ?mint=<outcome mint address>.' } }
  return relay(`${META_BASE}/api/v1/market/by-mint/${mint}`, { headers: { 'x-api-key': k } })
}

export async function order(req: ApiRequest): Promise<ApiResponse> {
  if (req.method !== 'GET') return { status: 405, json: { error: 'Use GET.' } }
  if (!isEligible(country(req))) return notEligible
  const k = key()
  if (!k) return noKey
  const params = allowed(req.url, ORDER_PARAMS, { dynamicComputeUnitLimit: 'true' })
  return relay(`${QUOTE_BASE}/order?${params}`, { headers: { 'x-api-key': k } })
}

export async function send(req: ApiRequest): Promise<ApiResponse> {
  if (req.method !== 'POST') return { status: 405, json: { error: 'Use POST.' } }
  if (!isEligible(country(req))) return notEligible
  const k = key()
  if (!k) return noKey
  const tx = (req.body as { transaction?: unknown } | undefined)?.transaction
  if (typeof tx !== 'string' || tx.length === 0 || tx.length > 4096) {
    return { status: 400, json: { error: 'Send {"transaction": "<base64>"}.' } }
  }
  return relay(LANDER_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-api-key': k },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: [tx, { encoding: 'base64', skipPreflight: true }] }),
  })
}

export async function eligibility(req: ApiRequest): Promise<ApiResponse> {
  if (req.method !== 'GET') return { status: 405, json: { error: 'Use GET.' } }
  return { status: 200, json: { eligible: isEligible(country(req)) } }
}
