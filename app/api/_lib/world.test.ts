import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isEligible, RESTRICTED } from './countries.ts'
import { eligibility, events, market, order, send, type ApiRequest } from './world.ts'

const KEY = 'secret-key-value-123'
let calls: { url: string; init: RequestInit }[] = []

beforeEach(() => {
  calls = []
  process.env.WORLD_API_KEY = KEY
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return new Response(JSON.stringify({ transaction: 'abc', result: 'sig', events: [] }), { status: 200 })
  })
})
afterEach(() => vi.unstubAllGlobals())

const req = (over: Partial<ApiRequest>): ApiRequest => ({ method: 'GET', url: '/', headers: { 'x-vercel-ip-country': 'BR' }, ...over })

describe('country check', () => {
  it('blocks the listed places and the United States', () => {
    expect(Object.keys(RESTRICTED)).toHaveLength(35)
    for (const c of ['US', 'GB', 'DE', 'FR', 'JP', 'SG', 'UM', 'us']) expect(isEligible(c)).toBe(false)
    for (const c of ['BR', 'NG', 'IN', 'CA']) expect(isEligible(c)).toBe(true)
  })
  it('treats an unknown or missing country as not eligible', () => {
    for (const c of [undefined, null, '', 'XX1', 'x', '??']) expect(isEligible(c as never)).toBe(false)
  })
  it('answers the eligibility route from the header', async () => {
    expect((await eligibility(req({}))).json).toEqual({ eligible: true })
    expect((await eligibility(req({ headers: { 'x-vercel-ip-country': 'US' } }))).json).toEqual({ eligible: false })
    expect((await eligibility(req({ headers: {} }))).json).toEqual({ eligible: false })
  })
  it('refuses order and send with 451 before calling World', async () => {
    const headers = { 'x-vercel-ip-country': 'GB' }
    expect((await order(req({ headers, url: '/api/world/order?amount=1' }))).status).toBe(451)
    expect((await send(req({ headers, method: 'POST', body: { transaction: 'x' } }))).status).toBe(451)
    expect((await order(req({ headers: {} }))).status).toBe(451)
    expect(calls).toHaveLength(0)
  })
  it('keeps events open to everyone', async () => {
    expect((await events(req({ headers: { 'x-vercel-ip-country': 'US' }, url: '/api/world/events?status=active' }))).status).toBe(200)
  })
})

describe('forwarded parameters', () => {
  it('passes only the allow-listed order parameters and adds the compute limit', async () => {
    await order(req({ url: '/api/world/order?inputMint=a&outputMint=b&amount=5&userPublicKey=u&destinationTokenAccount=d&transactionVersion=v0&evil=1&x-api-key=nope' }))
    const sent = new URL(calls[0].url)
    expect(sent.origin).toBe('https://quote-api.world.xyz')
    expect(Object.fromEntries(sent.searchParams)).toEqual({ inputMint: 'a', outputMint: 'b', amount: '5', userPublicKey: 'u', destinationTokenAccount: 'd', transactionVersion: 'v0', dynamicComputeUnitLimit: 'true' })
  })
  it('passes only the allow-listed event parameters', async () => {
    await events(req({ url: '/api/world/events?status=active&withNestedMarkets=true&seriesTicker=S&q=arsenal&other=1' }))
    const sent = new URL(calls[0].url)
    expect(sent.origin).toBe('https://api.world.xyz')
    expect(sent.pathname).toBe('/api/v1/events')
    expect(Object.fromEntries(sent.searchParams)).toEqual({ status: 'active', withNestedMarkets: 'true', seriesTicker: 'S', q: 'arsenal' })
  })
  it('wraps send as a JSON-RPC call with the documented options', async () => {
    await send(req({ method: 'POST', body: { transaction: 'BASE64' } }))
    expect(calls[0].url).toBe('https://lander.world.xyz')
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ jsonrpc: '2.0', id: 1, method: 'sendTransaction', params: ['BASE64', { encoding: 'base64', skipPreflight: true }] })
    expect((await send(req({ method: 'POST', body: {} }))).status).toBe(400)
    expect((await send(req({ method: 'GET' }))).status).toBe(405)
  })
})

describe('the key', () => {
  it('goes only in the request header to World and never in any reply', async () => {
    const replies = [
      await events(req({ url: '/api/world/events' })),
      await order(req({ url: '/api/world/order?amount=1' })),
      await send(req({ method: 'POST', body: { transaction: 'x' } })),
      await eligibility(req({})),
      await order(req({ headers: {} })),
    ]
    for (const r of replies) expect(JSON.stringify(r)).not.toContain(KEY)
    for (const c of calls) {
      expect(c.url).not.toContain(KEY)
      expect((c.init.headers as Record<string, string>)['x-api-key']).toBe(KEY)
    }
  })
  it('answers plainly when it is not set, and passes World errors through', async () => {
    delete process.env.WORLD_API_KEY
    expect((await events(req({}))).status).toBe(503)
    process.env.WORLD_API_KEY = KEY
    vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: 'route_not_found' }), { status: 404 }))
    expect(await order(req({}))).toEqual({ status: 404, json: { error: 'route_not_found' } })
    vi.stubGlobal('fetch', async () => { throw new Error('timeout') })
    expect((await events(req({}))).status).toBe(504)
  })
})

describe('market by mint', () => {
  const MINT = '3qAyUJoiZgZYPxLLAXYU4ZKUGcfvBK3DQBgYgDaNqNVF'
  it('asks World for the market of an outcome mint, with the key, for a visitor anywhere', async () => {
    const out = await market(req({ url: `/api/world/market?mint=${MINT}&other=1`, headers: { 'x-vercel-ip-country': 'US' } }))
    expect(out.status).toBe(200)
    expect(calls).toHaveLength(1)
    expect(calls[0].url).toBe(`https://api.world.xyz/api/v1/market/by-mint/${MINT}`)
    expect((calls[0].init.headers as Record<string, string>)['x-api-key']).toBe(KEY)
  })
  it('refuses anything that is not an address, and other methods', async () => {
    for (const bad of ['', 'abc', '../events', `${MINT}/x`, '0OIl'.repeat(10)]) {
      expect((await market(req({ url: `/api/world/market?mint=${encodeURIComponent(bad)}` }))).status).toBe(400)
    }
    expect((await market(req({ method: 'POST', url: `/api/world/market?mint=${MINT}` }))).status).toBe(405)
    expect(calls).toHaveLength(0)
  })
})
