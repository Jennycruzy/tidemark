import { describe, expect, it } from 'vitest'
import { callsIn, rpc } from './rpc'

const req = (body: unknown, method = 'POST') => ({ method, url: '/api/rpc', headers: {}, body })
const answer = (status: number, json: unknown) => ({ status, json: async () => json }) as Response

describe('the app’s Solana connection', () => {
  it('lets through only the calls the app makes', () => {
    expect(callsIn({ jsonrpc: '2.0', id: 1, method: 'getAccountInfo' })).toHaveLength(1)
    expect(callsIn([{ method: 'getSlot' }, { method: 'getBalance' }])).toHaveLength(2)
    expect(callsIn({ method: 'requestAirdrop' })).toBeNull()
    expect(callsIn([{ method: 'getSlot' }, { method: 'getClusterNodes' }])).toBeNull()
    expect(callsIn('hello')).toBeNull()
  })

  it('refuses anything but a POST of such a call', async () => {
    expect((await rpc(req({ method: 'getSlot' }, 'GET'))).status).toBe(405)
    expect((await rpc(req({ method: 'getClusterNodes' }))).status).toBe(400)
  })

  it('asks the next endpoint when one refuses, fails or is rate limited', async () => {
    const asked: string[] = []
    const fetchFn = (async (url: string) => {
      asked.push(url)
      if (url === 'a') return answer(403, null)
      if (url === 'b') return answer(200, { error: { code: 429 } })
      if (url === 'c') throw new Error('down')
      return answer(200, { jsonrpc: '2.0', id: 1, result: 7 })
    }) as unknown as typeof fetch
    const out = await rpc(req({ jsonrpc: '2.0', id: 1, method: 'getSlot' }), fetchFn, ['a', 'b', 'c', 'd'])
    expect(asked).toEqual(['a', 'b', 'c', 'd'])
    expect(out).toEqual({ status: 200, json: { jsonrpc: '2.0', id: 1, result: 7 } })
  })

  it('says so when no endpoint answers', async () => {
    const out = await rpc(req({ method: 'getSlot' }), (async () => answer(500, null)) as unknown as typeof fetch, ['a'])
    expect(out.status).toBe(502)
  })
})
