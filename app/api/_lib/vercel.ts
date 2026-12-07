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

/** Wraps a handler for the host's Node runtime. */
export function adapt(handler: (req: ApiRequest) => Promise<ApiResponse>) {
  return async (req: NodeReq, res: NodeRes) => {
    const out = await handler({ method: req.method ?? 'GET', url: req.url ?? '/', headers: req.headers, body: req.body })
    res.setHeader('Cache-Control', 'no-store')
    res.status(out.status).json(out.json)
  }
}
