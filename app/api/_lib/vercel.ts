import type { ApiRequest, ApiResponse } from './world.ts'

interface NodeReq {
  method?: string
  url?: string
  headers: ApiRequest['headers']
  body?: unknown
}
interface NodeRes {
  status(code: number): NodeRes
  setHeader(name: string, value: string): void
  json(body: unknown): void
}

/** Wraps a handler for the host's Node runtime. Replies are never stored unless `cache` says how a good one may be. */
export function adapt(handler: (req: ApiRequest) => Promise<ApiResponse>, cache?: string) {
  return async (req: NodeReq, res: NodeRes) => {
    const out = await handler({ method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers, body: req.body })
    res.setHeader('Cache-Control', cache && out.status === 200 ? cache : 'no-store')
    res.status(out.status).json(out.json)
  }
}
