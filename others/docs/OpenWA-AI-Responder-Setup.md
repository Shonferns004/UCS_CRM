# OpenWA AI Responder — receipts, Library and where things run

## Where the stack lives

Everything the WhatsApp bot needs is on the gateway host **100.111.12.17**:

- OpenWA gateway: `http://127.0.0.1:3002`
- CRM backend: `http://127.0.0.1:5000`
- CRM frontend: `http://127.0.0.1:5173`
- PostgreSQL: `127.0.0.1:5432` (`ucs_crm`)

The AI plugin therefore uses **loopback** URLs. No laptop, tunnel or proxy is
part of the live path:

```
scopeGuardUrl      = ""                                      (scope guard disabled)
receiptLookupUrl   = http://127.0.0.1:5000/api/openwa-receipts/lookup
media library URLs = http://127.0.0.1:5000/api/openwa-media-library/file/<token>
```

## Plugin patch

The stock AI Responder 0.1.9 only sends the system prompt. The patched build in
`whatsapp/data/plugins/ai-responder/` adds:

- `[[SEND_RECEIPT]]` / `[[SEND_RECEIPT:YYYY-MM-DD]]` → real PDFs from
  `/api/openwa-receipts/lookup` (max 2);
- `[[SEND_MEDIA:<key>]]` → the file selected from the Library index;
- no scope-guard call (config leaves `scopeGuardUrl` empty).

`manifest.json` allows the config hosts the plugin may call:

```json
"net": {
  "allow": ["localhost", "127.0.0.1", "[::1]"],
  "allowConfigHosts": ["apiBaseUrl", "scopeGuardUrl", "receiptLookupUrl"]
}
```

Deploy an update through the gateway API (zip paths must use `/`):

```
POST /api/plugins/ai-responder/update
{ "url": "https://<host>/plugin.zip#sha256=<sha256>" }
```

The update keeps the plugin's config, prompts and enabled state.

## Receipt PDFs on the server

`buildReceiptPdf` first renders `client/dist` in headless Chrome. A server
without Chrome or a built client cannot use that path, and the OpenWA receipt
route then answers "could not prepare the receipt PDF".

On that server set this in `backend/.env` and restart the backend:

```
RECEIPT_PDF_ALLOW_FALLBACK=true
```

The fallback is the built-in pdfkit receipt (same fields and statutory text,
different visual layout). Installing Chrome and a built `client/dist` restores
the browser template.

## Optional: running the CRM on another machine

Only needed if the backend is moved off the gateway host. The gateway refuses
private addresses in its SSRF guard, so expose just the four OpenWA routes over
a public HTTPS URL:

```
node whatsapp/scripts/openwa-media-proxy.mjs     # 8090 -> 127.0.0.1:5000
tailscale funnel --bg 8090                       # https://<node>.<tailnet>.ts.net
```

The proxy forwards only:

- `POST /api/openwa-plugin-scope/check`
- `POST /api/openwa-receipts/lookup`
- `GET  /api/openwa-receipts/file/<token>`
- `GET  /api/openwa-media-library/file/<token>`

Then set `OPENWA_MEDIA_LIBRARY_BASE_URL` to that public URL before saving the
plugin config.
