// A fork-only stand-in for the swap aggregator's address, used by the keeper process in the rehearsal: it forwards every
// call to the real aggregator and, on a quote, restricts the venues to the ones whose pools live on chain (a fork cannot
// reproduce a venue that prices from an off-chain feed). Usage: node jupiter-proxy.ts <port> "<venue,venue>"
import { createServer } from "node:http";

const [port, dexes] = [Number(process.argv[2]), process.argv[3] ?? ""];
const UPSTREAM = "https://lite-api.jup.ag";
createServer(async (req, res) => {
  try {
    let path = req.url ?? "/";
    if (dexes && path.includes("/swap/v1/quote?") && !path.includes("dexes=")) path += `&dexes=${encodeURIComponent(dexes)}`;
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const up = await fetch(`${UPSTREAM}${path}`, { method: req.method, headers: { "content-type": req.headers["content-type"] ?? "application/json" }, body });
    res.writeHead(up.status, { "content-type": up.headers.get("content-type") ?? "application/json" });
    res.end(Buffer.from(await up.arrayBuffer()));
  } catch (e) {
    res.writeHead(502);
    res.end(String(e));
  }
}).listen(port, "127.0.0.1");
