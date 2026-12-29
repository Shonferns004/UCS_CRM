# WaEmp — shared WhatsApp workspace for teams

One WhatsApp number, a whole team in one familiar inbox. WaEmp adds a **landing page, admin console, employee database logins and a full WhatsApp-style workspace** on top of the main UCS CRM backend, using [Baileys](https://github.com/WhiskeySockets/Baileys) for the WhatsApp Web (linked-device) connection.

> Not affiliated with WhatsApp or Meta. Use it responsibly and in line with WhatsApp's terms for your number.

---

## Where it lives (no separate server)

WaEmp runs **inside the main UCS CRM backend** — there is no second Express process and no SQLite sidecar.

| Piece | Location |
| --- | --- |
| Frontend (React + Vite) | `others/wa_emp/client/` |
| Backend module (routes, Baileys, Socket.IO, DB) | `backend/src/waEmp/` |
| API base | `/api/wa-emp` (mounted in `backend/src/index.js`) |
| Socket.IO | `/wa-emp-socket` (dedicated path on the main HTTP server) |
| Frontend URL | `/wa-emp` (built from `others/wa_emp/client/dist`) |
| Database | Main CRM Postgres — tables prefixed `wa_emp_*` |
| Runtime files | `others/wa_emp/data/` (Baileys auth + media, git-ignored; outside the backend folder so nodemon never restarts on Baileys JSON writes) |

WaEmp uses its own HMAC-derived JWT secret so a WaEmp **admin** token can never be replayed against the CRM API (and vice-versa). Password changes, suspensions and deletions bump a token version and force-disconnect live sockets immediately.

---

## What the flow looks like

1. **Admin signs in** at `/wa-emp/login/admin`. On a fresh database the seeded admin is `admin@waemp.local` / `Admin@12345` (override with `WA_EMP_ADMIN_EMAIL` / `WA_EMP_ADMIN_PASSWORD` in `backend/.env`). The login page shows a "Fill credentials" hint only while the default password is still active.
2. **Admin opens WhatsApp** in the console and clicks **Generate QR code**. Baileys opens a linked-device session, the QR is generated locally and pushed over `/wa-emp-socket` **only to admin sockets**. Scan it with WhatsApp → Linked devices → Link a device.
3. **Admin adds employees** from the Employees tab. The Add employee dialog pulls from the main database's `workers` table: search by name, login ID, employee ID or department, pick a person and their **name, login ID, phone and department fill in automatically** (inactive workers can be shown with a toggle; test workers are hidden, and already-added ones are marked "Added"). By default the WaEmp login reuses that employee's existing CRM password hash, so they sign in with their existing login ID + password. The admin can also set a custom WaEmp password or generate one. Manual entry is still available. Edit, suspend/reactivate, reset password (with generated password + copy) or delete. Sessions are revoked immediately.
4. **Employees sign in** at `/wa-emp/login/employee`. If WhatsApp is linked they land in the full WhatsApp-style workspace: shared chats, media, groups, contacts, real-time updates, replies, reactions, receipts and more. If WhatsApp is not linked yet, they get a friendly "waiting for the admin" screen that updates live once the admin scans.

### WhatsApp-style workspace

- **Rail:** Chats, Calls, Status, Channels, Communities, Settings + profile.
- **Chat list:** search, All / Unread / Groups filters, pinned + muted indicators, unread badges, last-message ticks, "New chat" picker (synced contacts or any phone number with country code).
- **Chat screen:** WhatsApp-like header/thread/composer styling, date chips, system messages, incoming/outgoing bubbles with tails, sender colours, quoted replies, forwarded link text, ticks (sent / delivered / read / played), starred markers.
- **Message types:** text (with clickable links), images (lazy load, shimmer, lightbox + download), videos, voice notes (custom waveform player with seek + speed), audio files, documents (download), stickers, locations (Open in Maps), contacts (`wa.me` links), polls (read-only).
- **Actions:** reply, react (quick emoji tray + toggle own reaction), star, copy text, delete for me / delete for everyone (own messages, when WhatsApp allows), jump to latest, load older, search in chat.
- **Composer:** auto-growing input, Enter to send, Shift+Enter newline, emoji picker (5 groups, ~300 emoji), attach picker with preview + caption (photos/videos, documents, audio, up to 24 MB by default), in-browser voice recording (WebM/OGG; sent as a WhatsApp PTT only when the browser records Ogg/Opus), typing presence to WhatsApp.
- **Chat info drawer:** about, media counts, group participants with admin badges, mute (workspace-local), clear chat (workspace-local), close chat.
- **Other views:** Calls (event log), Status (viewer for synced status updates; read-only), Channels (read-only chat), Communities (groups list), Settings (profile, change password, connection status, admin-console shortcut).
- **Realtime:** new messages, status/ticks, reactions, edits to chats, clearing/deleting, contacts and group metadata, presence/typing, call events and history-sync progress.

### Deliberate limits (shown honestly in the UI)

- Starting voice/video calls and posting new statuses are **not** supported from the web workspace — call buttons explain this; Calls/Status are views over synced data/events.
- One linked WhatsApp number per deployment.
- Channels/broadcast lists are read-only.
- Sending to WhatsApp depends on the linked phone staying reachable periodically (WhatsApp may ask the linked device to re-authenticate).
- "Mute" and "Clear chat" apply to this workspace only; they do not change your phone's WhatsApp data.

---

## Running it

### 1. Backend dependencies (already added to `backend/package.json`)

From the repo root:

```bash
cd backend
npm install
```

New packages added for WaEmp: `@whiskeysockets/baileys@7.0.0-rc14`, `qrcode`, `pino`. The main backend already had Express, Socket.IO, bcryptjs, jsonwebtoken, multer, express-rate-limit and pg.

WaEmp boots automatically from `backend/src/index.js`:

- `ensureWaEmpSchema()` creates the `wa_emp_*` tables and seeds the first admin.
- `initWaEmp(server)` attaches `/wa-emp-socket` and resumes any saved WhatsApp session.
- If WaEmp fails to start it logs an error and **never takes the main CRM backend down**.

Optional settings live in `backend/.env` — see the WaEmp section in `backend/.env.example`.

### 2. Build / serve the frontend through the main backend

```bash
cd others/wa_emp
npm install --prefix client
npm run build
```

Then start (or keep running) the main backend, e.g. `cd backend && npm run dev` (nodemon) or `npm start`, and open:

```
http://localhost:5000/wa-emp
```

`/wa-emp/*` is served from `others/wa_emp/client/dist`; deep links such as `/wa-emp/admin` and `/wa-emp/login/employee` fall back to the SPA. If the dist folder is missing, rebuild it (the main backend mounts it when present; restart the backend after the first build).

### 3. Frontend dev mode (optional)

```bash
cd others/wa_emp
npm run dev
```

Open `http://localhost:5178/wa-emp/`. Vite proxies `/api` and `/wa-emp-socket` (WebSocket) to the main backend on `http://localhost:5000`, so there is still **only one backend**.

---

## Verification checklist

1. `GET http://localhost:5000/api/wa-emp/health` returns `{ ok: true, ... }`.
2. Open `/wa-emp` → landing page → **Admin sign in** → use demo credentials (or fill via the hint) → admin console.
3. **WhatsApp tab → Generate QR code** → QR appears and refreshes; scan with the phone to connect. On connect, the session is saved in `others/wa_emp/data/baileys_auth` and the workspace starts syncing history.
4. **Employees tab → Add employee** → copy the email/password from the confirmation dialog.
5. Sign out and sign in at `/wa-emp/login/employee` with that employee. With WhatsApp linked you get the inbox and a full-screen WhatsApp-style UI; without a link you get the waiting screen.
6. Suspend the employee from the admin console — their open workspace redirects to login and further sign-in is blocked.

To cleanly stop using a number: **Admin → WhatsApp → Disconnect**. This unlinks the device, deletes the local Baileys session and clears synced workspace chats/media/calls.

---

## Data & backup

- **Postgres (main CRM DB):** `wa_emp_users` (with `source_worker_id` linking directory-picked employees to `workers.id`), `wa_emp_chats`, `wa_emp_messages`, `wa_emp_reactions`, `wa_emp_contacts`, `wa_emp_calls`.
- **Employee directory source:** read-only lookup of `workers` (`name`, `login_id`, `phone`, `department`, `employee_id`, `is_active`, password hash copied only when adding without a custom password). Password hashes are never sent to the browser. The hash is copied at add time — if the CRM password is changed later, reset the employee's password in WaEmp (or remove and re-add them) to pick up the new one.
- **History sync:** messages are normalized, cleaned (NUL/invalid UTF-8 safe) and bulk-inserted in chunks of 100 inside savepoints, so one malformed message can never roll back an entire sync chunk. Chat previews are rebuilt from the newest synced message per chat.
- **Filesystem (`others/wa_emp/data/`, git-ignored):** `baileys_auth/` (linked-device credentials — treat as sensitive) and `media/` (downloaded inbound media + copies of sent attachments). This folder sits outside `backend/` on purpose: nodemon watches `.json` files under `backend/`, and Baileys writes hundreds of auth JSON files while pairing, which used to restart the backend mid-scan.
- Back up both if you want to preserve the workspace; media is fetched lazily from WhatsApp the first time an older inbound attachment is opened.
- Inbound media is downloaded on demand; media already expired on WhatsApp shows an unobtrusive "unavailable" state.

## Files worth knowing

```
backend/src/waEmp/
  config.js            env + paths + HMAC-derived JWT secret
  db.js                auto-schema (wa_emp_* tables) + admin seed + tx helper
  auth.js              JWT issue/verify, requireAuth / requireAdmin / media auth
  store.js             Postgres persistence + serializers + contacts/calls
  router.js            /api/wa-emp router + JSON error mapping
  socket.js            dedicated /wa-emp-socket Socket.IO auth + rooms
  init.js              boot hook called from backend/src/index.js
  whatsapp/
    normalize.js       Baileys WAMessage → flat app message (all message types)
    manager.js         Baileys session lifecycle, events, sends, media, reactions
  routes/
    auth.js            /auth/info, /login, /me, /change-password
    admin.js           /admin/overview, /admin/directory, /admin/employees*, /admin/whatsapp*
    workspace.js       /chats*, /media, /contacts, /calls, /status-updates, /channels, /groups
others/wa_emp/client/
  vite.config.js       base "/wa-emp/", proxy to main backend :5000
  src/pages/           LandingPage, LoginPage, AdminPage, WorkspacePage
  src/components/      admin/*, workspace/* (rail, chat list, chat window, bubbles, composer, drawer, side views)
  src/styles/          base, landing, auth, admin, workspace
```

---

## Hosting the frontend on Vercel

WaEmp's frontend can be hosted standalone on Vercel while the backend stays on the shared CRM server used by the attendance app and the rest of the suite.

1. Import this repo in Vercel and set **Root Directory** to `others/wa_emp/client` (framework auto-detects as Vite; `vercel.json` handles SPA rewrites).
2. No env vars are required: a root-hosted build (`VERCEL=1` → `base "/"`) automatically calls the shared backend:
   - API: `https://win-13itdvn82hk.tail703dea.ts.net/api/wa-emp`
   - Socket.IO: `https://win-13itdvn82hk.tail703dea.ts.net` (path `/wa-emp-socket`)
3. To point at a different backend, set `VITE_WAEMP_API_URL` and `VITE_WAEMP_SOCKET_URL` in Vercel (see `others/wa_emp/client/.env.production.example`).
4. **Backend requirement:** the shared backend must be running this repo's backend code (with `/api/wa-emp` mounted and `X-WA-Account` in CORS allowed headers) for the deployed frontend to work. It's already embedded in `backend/src/index.js` — deploy that backend to the shared host like any CRM backend update.

When built inside the CRM (`VITE_BASE` unset, served at `/wa-emp`), the client keeps using relative same-origin URLs, so existing in-repo hosting is unchanged.

## Main backend hooks added

Only a handful of lines were added to `backend/src/index.js`:

- imports for `waEmpRouter`, `ensureWaEmpSchema` and the static `waEmpDist` path;
- `app.use('/api/wa-emp', waEmpRouter)`;
- `/wa-emp` static + SPA fallback, mounted before the FRO catch-all (and `wa-emp` excluded from that catch-all regex);
- `ensureWaEmpSchema()` during boot;
- `initWaEmp(server)` after `initRealtime(server)` (inside try/catch so CRM boot is unaffected).
