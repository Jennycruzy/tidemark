// Serves the api handlers on a local port for development.
//   WORLD_API_KEY=... DEV_COUNTRY=DE node --experimental-strip-types scripts/dev-api.mjs
import { createServer } from 'node:http'
import { register } from 'node:module'

// The handlers import each other by their compiled names (.js), which is what
// the host runs. Here the sources run directly, so .js resolves to .ts.
register(
  'data:text/javascript,' +
    encodeURIComponent(
      "export async function resolve(s, c, next) { try { return await next(s, c) } catch (e) { if (s.startsWith('.') && s.endsWith('.js')) return next(s.slice(0, -3) + '.ts', c); throw e } }",
    ),
)
const { events, market, order, send, eligibility } = await import('../api/_lib/world.ts')
const { funding } = await import('../api/_lib/funding.ts')

const routes = { '/api/world/events': events, '/api/world/market': market, '/api/world/order': order, '/api/world/send': send, '/api/world/eligibility': eligibility, '/api/phoenix/funding': funding }
const port = Number(process.env.PORT ?? 8787)

createServer(async (req, res) => {
  const path = new URL(req.url ?? '/', 'http://local').pathname
  const handler = routes[path]
  if (!handler) {
    res.writeHead(404).end('{}')
    return
  }
  let raw = ''
  for await (const chunk of req) raw += chunk
  let body
  try {
    body = raw ? JSON.parse(raw) : undefined
  } catch {
    body = undefined
  }
  const headers = { ...req.headers }
  if (process.env.DEV_COUNTRY) headers['x-vercel-ip-country'] = process.env.DEV_COUNTRY
  const out = await handler({ method: req.method ?? 'GET', url: req.url ?? '/', headers, body })
  res.writeHead(out.status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(out.json))
}).listen(port, () => console.log(`world api on http://localhost:${port}`))
