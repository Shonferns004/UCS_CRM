// Narrow public bridge for the OpenWA gateway.
//
// The gateway fetches media/receipt files and calls the AI scope guard and receipt
// lookup. Those routes must be reachable from the gateway host, but the whole CRM
// must NOT be exposed. This proxy forwards only the four OpenWA routes below, and
// is published with `tailscale funnel 8090`.
//
//   tailscale funnel --bg 8090
//
// Start:  node whatsapp/scripts/openwa-media-proxy.mjs
// Target: the CRM backend on http://127.0.0.1:5000

import http from 'node:http';

const TARGET = process.env.OPENWA_PROXY_TARGET || 'http://127.0.0.1:5000';
const PORT = Number(process.env.OPENWA_PROXY_PORT || 8090);

const routes = [
  { method: 'POST', re: /^\/api\/openwa-plugin-scope\/check$/ },
  { method: 'POST', re: /^\/api\/openwa-receipts\/lookup$/ },
  { method: 'GET', re: /^\/api\/openwa-receipts\/file\/[a-f0-9]+$/ },
  { method: 'GET', re: /^\/api\/openwa-media-library\/file\/[a-f0-9]+$/ },
];

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const path = url.pathname;

  if (req.method === 'GET' && path === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true }));
    return;
  }

  if (!routes.some((route) => route.method === req.method && route.re.test(path))) {
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: 'Not found' }));
    return;
  }

  try {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = chunks.length ? Buffer.concat(chunks) : undefined;
    const upstream = await fetch(TARGET + path + url.search, {
      method: req.method,
      headers: {
        'Content-Type': req.headers['content-type'] || 'application/json',
        'X-AI-Guard-Key': req.headers['x-ai-guard-key'] || '',
      },
      body,
    });
    const buffer = Buffer.from(await upstream.arrayBuffer());
    console.log(new Date().toISOString(), req.method, path, upstream.status);
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': upstream.headers.get('cache-control') || 'no-store',
    });
    res.end(buffer);
  } catch (error) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ message: error?.message || 'Proxy error' }));
  }
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`openwa-media-proxy listening on ${PORT} -> ${TARGET}`);
});
