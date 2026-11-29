# UCS CRM — THIS PC RESTART RUNBOOK

Machine: **this Windows PC (192.168.1.100)** — no other PC, no remote DB.

Do it in this order: **1 → 2 → 3 → 4**, then the checklist.

---

## 1. Start the CRM services

Double-click:

```
C:\Users\Administrator\Desktop\UCS_CRM\start.bat
```

Starts: Dashboard `9999`, Webhook `9000`, Backend `5000`, Frontend `5173`.

Verify in PowerShell:

```powershell
Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in 5000,5173,9000,9999 } | Select-Object LocalPort,OwningProcess
curl.exe http://localhost:5000/api/health
```

URLs on this PC:

- CRM: `http://192.168.1.100:5173`
- API: `http://192.168.1.100:5000/api`
- Dashboard: `http://localhost:9999`

---

## 2. Tailscale tunnel (already set up on this PC)

Check:

```powershell
tailscale serve status
```

Expected:

```
Funnel on: https://win-13itdvn82hk.tail703dea.ts.net
|-- / proxy http://127.0.0.1:5000
```

If off:

```powershell
tailscale funnel --bg 5000
```

---

## 3. OCR service + Worker proxy

PowerShell from the project root:

```powershell
$k = ((Select-String -Path .\backend\.env -Pattern '^INDRA_OCR_KEY=').Line -split '=',2)[1].Trim()
Set-Location .\ocr\deploy\proxy
.\start-local.ps1 -ApiKey $k
```

It starts OCR on `localhost:8010`, reuses/starts cloudflared, updates `TARGET_URL` in `wrangler.jsonc`, and redeploys the Worker.

OCR browser page (open **once** with `?key=` to set the 30-day cookie, otherwise scan gives `Missing or invalid X-OCR-Key header`):

```
https://ucs-ocr-proxy.priyankshah-dev.workers.dev/?key=<INDRA_OCR_KEY>
```

Local UI without key: `http://localhost:8010`

Verify:

```powershell
curl.exe https://ucs-ocr-proxy.priyankshah-dev.workers.dev/api/status
```

Expect `"state":"ready"`.

If the tunnel is stale:

```powershell
Stop-Process -Name cloudflared -Force
# then re-run the start-local.ps1 commands above
```

If wrangler says "Not authenticated": `npx wrangler login`.

---

## 4. Chrome extension token (valid 24 hours)

On this PC, after restart / next day:

1. CRM → **Accounts → Extractor → Extension Setup** → download fresh zip.
2. Unzip → `config.js` → copy the `"token": "eyJ..."` value.
3. Extension side panel:
   - **API Base** = `http://localhost:5000`
   - **CRM token** = paste → **Save token**
4. **Test connection** → must show `Backend ready. ...`
5. Held rows retry in ~60 s — do not re-run all 30 pages.

---

## Checklist

- [ ] `start.bat` done; ports 5000 / 5173 / 9000 / 9999 listening
- [ ] `tailscale serve status` shows Funnel on
- [ ] OCR script done; Worker `/api/status` ready
- [ ] OCR browser page opened once with `?key=`
- [ ] Extension fresh token + Test connection OK

---

## Fixes on this PC

| Symptom | Fix |
| --- | --- |
| `No tunnel URL after 90s` | Script now reads stderr too; kill `cloudflared` and rerun script. |
| `Missing X-OCR-Key header` | Open OCR URL once with `?key=`, or use `http://localhost:8010`. |
| `wrangler fetch failed` | Account id pinned in script; if auth expired: `npx wrangler login`. |
| Extension 401 | Token expired (24 h): fresh zip → paste new token → Save token. |
| `python` not found | `C:\Users\Administrator\Downloads\python-3.14.10-amd64.exe` (tick Add Python to PATH). |

Keep this file private — it references credentials.
