// Forwards Meta webhook traffic that arrives on the existing ngrok tunnel
// (ngrok http 4000) to this repo's backend on port 5000. The "Infotech Waa"
// Meta app (used by ActiScore, Acti Sports and events, Acticos Infotech) has
// its callback URL set to <ngrok>/webhooks/whatsapp, without the /api prefix
// this backend serves, so map that path too.
import http from 'node:http';

const LISTEN_PORT = Number(process.env.WEBHOOK_RELAY_PORT || 4000);
const BACKEND = String(process.env.WEBHOOK_RELAY_TARGET || 'http://127.0.0.1:5000').replace(/\/$/, '');

function mapPath(pathname) {
  if (pathname === '/webhooks/whatsapp') return '/api/webhooks/whatsapp';
  if (pathname === '/webhooks/meta') return '/api/webhooks/meta';
  return pathname;
}

const server = http.createServer((req, res) => {
  const incoming = new URL(req.url || '/', 'http://localhost');
  const target = new URL(mapPath(incoming.pathname) + incoming.search, BACKEND);
  const chunks = [];
  req.on('data', (chunk) => chunks.push(chunk));
  req.on('end', () => {
    const body = Buffer.concat(chunks);
    const headers = { ...req.headers, host: target.host };
    headers['content-length'] = String(body.length);
    const upstream = http.request(
      {
        hostname: target.hostname,
        port: target.port || 80,
        path: target.pathname + target.search,
        method: req.method,
        headers,
      },
      (up) => {
        res.writeHead(up.statusCode || 502, up.headers);
        up.pipe(res);
      },
    );
    upstream.on('error', (error) => {
      console.error(`[webhook-relay] ${req.method} ${req.url} -> ${target.href} failed: ${error.message}`);
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'text/plain' });
      res.end('Bad Gateway');
    });
    upstream.end(body);
    console.log(`[webhook-relay] ${req.method} ${req.url} -> ${target.href} (${body.length} bytes)`);
  });
});

server.listen(LISTEN_PORT, '127.0.0.1', () => {
  console.log(`[webhook-relay] listening on http://127.0.0.1:${LISTEN_PORT} -> ${BACKEND}`);
});
