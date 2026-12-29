# CSR discovery proof-of-concept (local only)

No manual data entry: seeds → find CSR/annual-report PDFs → extract with Gemini → store index → rank against an NGO profile.

## Files

| File | Purpose |
| --- | --- |
| `lib.mjs` | Shared fetch (ego(lite) or HTTP), PDF download, Gemini extraction |
| `run.mjs` | One URL → structured CSR JSON (quick single-page test) |
| `auto.mjs` | **No seeds:** DuckDuckGo searches (via ego(lite)) built from the NGO profile → direct PDF results → filter → extract → update `output/index.json` |
| `discover.mjs` | Seeded companies → fetch CSR pages → follow links → rank PDF links → extract top report(s) → update `output/index.json` |
| `rank.mjs` | Scores `output/index.json` against `ngo-profile.json` → `output/ranked.json` |
| `seeds.json` | Company seeds: `[{ "company": "...", "urls": ["https://..."] }]` |
| `ngo-profile.json` | Editable NGO sectors/states used for ranking |
| `output/` | Per-run JSON files, `index.json`, `ranked.json` |

## Pipeline

1. **Find reports**
   - `auto.mjs`: builds DuckDuckGo queries from `ngo-profile.json` sectors (`annual CSR report 2024-25 filetype:pdf India`, sector-specific queries), searches through ego(lite), decodes result redirects to direct PDF URLs, filters aggregator/publication PDFs (factbook/handbook/survey/directory…), skips URLs already in the index.
   - `discover.mjs`: for manually seeded companies, opens the CSR page, follows `--follow=N` related links on the same site, scores `.pdf` links (CSR report +6, annual report +3, sustainability/ESG/BRSR +2, recent year bonus, policy/notice penalties).
2. **Extract** — tries candidates in score order. PDFs are first text-extracted locally with `pdfjs-dist` (up to 200 MB, handles reports that used to be skipped by the old 15 MB inline limit); only PDFs with no extractable text fall back to inline Gemini input (≤15 MB). Gemini returns strict JSON schema (company, CIN, FY, CSR obligation/spend in INR, sectors, states, implementing agencies, company emails, focus summary, evidence quotes, confidence), saved per run and upserted into `output/index.json` (dedupe by source PDF URL). Failed/aggregator URLs go into `output/attempted.json` so future runs skip them.
   - **Company emails** — extracted from the report text + deterministic scan (preferring the company's own domain, CSR/company-secretary/info mailboxes); if the report has none, the company website's CSR/contact pages are scanned (plain HTTP, then ego(lite) fallback). Only public addresses are used; nothing is guessed.
3. **Rank** — `rank.mjs` matches company sectors/states/summary against `ngo-profile.json`, adds spend + confidence points, writes `output/ranked.json` with reasons and source URL.

## Prerequisites

- `GEMINI_API_KEY` in `backend/.env` (already set). Optional `GEMINI_MODEL`.
- **ego(lite)** installed and onboarded (verified with 0.6.6.28 / usage guide v2.3.1). Keep ego(lite) running while jobs run. If `ego-browser` is not on PATH in the current terminal, `lib.mjs` auto-detects it under `C:/Program Files/Citro Labs/ego lite/Application/<version>/ego-browser.exe`.

## Run

```powershell
# 1a) automatic discovery — no seeds (searches DuckDuckGo via ego(lite), extracts top PDFs)
node backend/scripts/csr-proof/auto.mjs --max-queries=2 --max-companies=2
node backend/scripts/csr-proof/auto.mjs --dry-run                 # just list candidates
node backend/scripts/csr-proof/auto.mjs --query="CSR report 2024-25 healthcare filetype:pdf India"

# 1b) seeded discovery — specific companies
node backend/scripts/csr-proof/discover.mjs --mode=ego --max-pdfs=1

# preview PDF candidates without calling Gemini
node backend/scripts/csr-proof/discover.mjs --mode=ego --dry-run

# validate extraction for one URL directly
node backend/scripts/csr-proof/run.mjs --mode=ego "https://www.tatamotors.com/sustainability/csr/"

# 2) rank stored companies against your NGO profile
node backend/scripts/csr-proof/rank.mjs
```

Options: `--seed-file=seeds.json`, `--only=<company substring>`, `--follow=0|1..`, `--max-pdfs=N`, `--mode=auto|ego|http`.

## Verified runs

**Automatic (`auto.mjs --max-queries=1 --max-companies=2`, ego(lite) → DuckDuckGo → Gemini):**
- Query `annual CSR report 2024-25 filetype:pdf India` → 42 links → 8 usable PDF candidates
- Auto-skipped 3 PDFs over 15 MB (Toyota 22.9 MB, NPCIL 16.8 MB, csrindia 18.3 MB)
- Extracted **Freudenberg-NOK Private Limited** (FY 2024-25, CSR spend ₹0.49 cr, 0.19 MB PDF)
- Extracted **Synopsys India** (FY 2024-25, education/environment/skill development/women empowerment, 3.79 MB PDF)
- `rank.mjs` output across 3 indexed companies:
  - **100** Tata Motors Limited — FY 2023-24 — ₹21.59 cr
  - **85** Synopsys India — FY 2024-25 — spend not stated
  - **82.5** Freudenberg-NOK Private Limited — FY 2024-25 — ₹48.9 lakh

**Seeded (`discover.mjs --mode=ego --max-pdfs=1`) for Tata Motors Limited:**
- ego(lite) fetched https://www.tatamotors.com/sustainability/csr/ → 53 links, followed CSR archive page
- 9 PDF candidates; scoring picked `Annual-CSR-Report-2024-2025.pdf` first, then `Annual-CSR-Report-2023-24.pdf`
- 2024-25 PDF is 119.3 MB → skipped (inline Gemini input limit); 2023-24 (13.1 MB) extracted:
  - Tata Motors Limited, FY 2023-24, CSR spend **₹21.59 crore** (`215900000`), confidence 100%
  - sectors: healthcare, education, skill development, environment, rural development, women empowerment
  - states: Jharkhand, Maharashtra, Uttarakhand, Gujarat, Uttar Pradesh, Karnataka
  - 11 implementing agencies
- `rank.mjs` scored it **100** against the sample profile, reasons and source URL saved to `output/ranked.json`.

## CRM integration (Accounts panel)

The proof scripts are wired into the local CRM backend and frontend:

- **DB tables** (`ensureCsrSchema.js` on boot, `backend/src/migrations/205_csr.sql`):
  - `csr_profile` — single row: NGO name, sectors, states (editable in UI, seeded with defaults)
  - `csr_reports` — one row per source PDF (`source_url` unique), synced from `output/index.json`
  - `csr_outreach` — generated email / proposal drafts per report (editable, status draft/reviewed/sent)
- **API** (`/api/csr/*`, guarded by `accounts`, `super_admin`, `admin`, `social`, `digital` JWT):
  - `GET /api/csr/overview` — syncs index, returns profile + ranked reports + job state
  - `GET /api/csr/profile`, `PUT /api/csr/profile`
  - `POST /api/csr/sync`
  - `POST /api/csr/discover` — starts `auto.mjs` (`maxQueries`, `maxCompanies`) in the background
  - `GET /api/csr/discover/status` — job status + log lines
  - `GET /api/csr/reports/:id` — report + drafts
  - `GET /api/csr/drafts` — all emails/proposals with company + company emails
  - `POST /api/csr/reports/:id/draft` — Gemini email/proposal draft (optional projectName, projectSummary, askAmount, contact fields)
  - `PUT /api/csr/drafts/:id`, `DELETE /api/csr/drafts/:id`
  - `POST /api/csr/enrich-emails` — backfills missing company emails from the source PDF, company website, then ego(lite) fallback; `csr_reports.company_emails` / `email_source` updated.
- **Sending email** — each email draft has a "Send this email" box: company email (dropdown of found addresses or manual entry), sender selector (from existing Bulk Email senders), Send button. It calls the existing `POST /api/accounts/bulk-email/send` (`source: 'csr'`), so campaigns appear in Bulk Email logs and respect sender daily limits/unsubscribe. The draft status is marked `sent` when queued. Social-panel users only see senders assigned to them in Social Access; if none are assigned, the button shows "No sender available".
- **Frontend** — **CSR Finder** is available in two places: Accounts panel → Modules → CSR Finder (`/accounts/csr-finder`), and Social Media panel sidebar → CSR Finder (`/social/csr-finder`). Same page: run discovery (up to 25 queries, up to 100 companies per run, 3-hour job timeout), edit NGO profile, ranked list, report detail with evidence quotes, generate/edit/copy/delete email and proposal drafts. An **Emails & proposals** section lists every saved draft with company, type, status, subject and full body.
- **Screener CSR Finder (current page) — private per user** — every row in `csr_eligible_companies` has `owner_user_id` (the user whose scan scraped it). `GET /api/csr/screener`, `/status`, `/sync`, `/stop`, `/emails*` and `/folders/save` are all scoped to the signed-in user: each user only sees/counts their own scraped companies (`summary` = all time, `summary.today` = scraped today IST), runs their own scan (per-user Tickertape cursor `tickertape_cursor:<userId>`), and can only save their own un-filed companies. Saving to a folder sets `folder_id`/`folder_saved_at`, so the company disappears from the scraped list and is not offered for saving again. Legacy rows scraped before per-user pools belong to super admin (`owner_user_id = '0'`); companies already in folders were backfilled on migration (`csr_owner_migration_v1`).
- **Drafting resilience** — Gemini draft calls retry once on timeout/429/5xx (150 s per attempt); client waits up to 330 s.
- **Large batches** — each DuckDuckGo query yields ~10 results, so 100 companies needs several queries and repeat runs; `pdfjs-dist` now handles PDFs over 15 MB (verified: Toyota 22.94 MB → 89,083 text chars extracted).
- **Auto schedule** — off by default. Set `CSR_AUTO_ENABLED=true` (optional `CSR_AUTO_CRON`, `CSR_AUTO_MAX_QUERIES`, `CSR_AUTO_MAX_COMPANIES`) in `backend/.env`; backend must be running on the same Windows PC as ego(lite).
- **Where drafts go** — saved in `csr_outreach`; copy from the panel into Bulk Email (auto-sending to Bulk Email is not wired yet).

### Verified integration
- Schema ensured + index synced: 3 reports; later runner run extracted PFC Consulting Ltd (FY 2024-25, ₹2.37 cr) and synced 4 total.
- API HTTP test: overview 200 (ranked 3, ai configured true), no-token 401, invalid report id 400, report detail 200 with evidence quotes.
- Draft test: Gemini generated Tata Motors email draft, stored, status updated to `reviewed`, fetched in detail, deleted.
- Runner test: `startDiscovery({ maxQueries: 1, maxCompanies: 1 })` emitted log lines, skipped 5 oversized/failed PDFs, extracted PFC Consulting, synced to DB.
- Client build: `npm run build` in `client/` succeeded with the new CSR Finder page.
- Email discovery test: `enrichMissingEmails` found public emails for 5 of 7 indexed reports (e.g. Toyota `tkm.csr@toyota-kirloskar.co.in`, Tata Motors `vc.kulkarni@tatamotors.com`, Sansera `info@sansera.in`, CSR India `info1@csrindia.org`, Synopsys feedback addresses). Senders API: accounts/super_admin sees 29 senders; a social-role test user sees 0 (needs assigned senders in Social Access).

## Screener eligibility scraper (Section 135)

Finds companies that meet CSR eligibility thresholds — responses to "Screener won't give CSR spending data, I just want eligible companies";

- **Criteria checked** (latest annual figures from Screener company pages): Turnover/Revenue ≥ ₹1,000 Cr **OR** Net Profit ≥ ₹5 Cr **OR** Net Worth (Equity Capital + Reserves) ≥ ₹500 Cr.
- **Soon eligible (`near_eligible`)** — not eligible today, but:
  - any metric is **within 50%** of its threshold (Turnover ≥ ₹500 Cr, Net Profit ≥ ₹2.5 Cr, Net Worth ≥ ₹250 Cr), OR
  - positive growth (CAGR over last up to 3 annual columns, capped at 50%/yr) projects crossing a threshold **within 3 years** (`years_to_eligibility` stores the best estimate).
  - `near_eligibility_basis[]` explains each reason, e.g. "Turnover growing ~22%/yr could cross ₹1,000 Cr in ~3 yr (now ₹600 Cr)".
- **Combined sources (one scan, one list):**
  - **Screener.in**: `https://www.screener.in/sitemap.xml` → company sitemap pages (~7,762 public pages) → `/company/<SYMBOL>/` pages, parsed from HTML (Sales/Revenue, Net Profit, Equity+Reserves).
  - **Tickertape**: bulk query `POST https://api.tickertape.in/screener/query` (sorted by market cap desc, 100 companies/request, ~6,100 listed companies) returning `incTrev` (turnover), `incNinc` (net profit), `balTeq` (net worth) in ₹ Cr. Runs first in each scan; a cursor in `csr_scan_meta` (`tickertape_cursor`: offset/total/completedAt) advances by the batch size per run; completed lists are skipped for 7 days unless "Re-check" is ticked. Tickertape has no background history in this API, so soon-eligible there uses the 50% band (no growth projection) and FY is labelled as the latest completed FY.
  - **Dedup/merge**: both sources write to the same `csr_eligible_companies` rows via a unified upsert keyed by symbol / normalized company name (corporate suffixes ignored). One row per company; `source` becomes e.g. `screener.in+tickertape`, `screener_url` keeps the Screener link and `tickertape_url` keeps the Tickertape link. Financial fields are only overwritten when incoming data is not stale and not older by FY.
- **Exclusions (stored with `exclusion_reason`, not listed as eligible):**
  - **Stale data** — latest annual column older than the current or previous FY end year (as of Dec 2026: only `FY2024-25` / `FY2025-26` count; e.g. a company whose Screener data stops at `FY2015-16` is rejected).
  - **Non-company entities** — names containing Trust / REIT / InvIT / Fund / ETF (e.g. Digital Fibre Infrastructure Trust) are not companies under the Companies Act.
  - **Merged / inactive entities** — Screener names marked `(Merged)` etc.
  - FY label conversion: Screener column `Mar 2026` → `FY2025-26` (April 2025–March 2026).
- **Pacing**: one request at a time, randomized 4-6s gap (`SCREENER_MIN_DELAY_MS` / `SCREENER_MAX_DELAY_MS`), stops immediately on HTTP 403/429 and keeps progress; resume later. Full sitemap run ≈ 11 hours; run in batches (default 25 per click) — each run skips companies checked in the last 7 days and continues with the next ones.
- **Parser** (`backend/src/csr/screener.js`): handles `Sales` and bank `Revenue` rows, P&L latest annual column (skips TTM), Balance Sheet Net Worth = Equity Capital + Reserves for the matching year column, Indian number formats; stores all checked companies in `csr_eligible_companies` (eligible flag + `eligibility_basis[]` + figures + source URL).
- **Company website + email discovery** (for eligible / soon-eligible companies only):
  - The Screener page's `Website` link is saved in `csr_eligible_companies.website` during the scan.
  - **Find company emails** job (`POST /api/csr/screener/emails` `{ limit, recheck }`; progress via `GET /api/csr/screener/emails/status`; stop via `POST /api/csr/screener/emails/stop`): for each eligible/soon company uses the saved website, or searches DuckDuckGo (`<company> official website` via ego) when missing, visits the homepage + CSR/contact pages (plain HTTP, then ego fallback) and stores public emails in `company_emails` with `email_source` (`website` / `website-ego`) and `email_checked_at`. Companies with no public email are still marked checked so they are not retried unless "Re-check" is ticked.
  - **Which emails are accepted**: on the homepage, same-domain addresses plus public-provider addresses (gmail / yahoo / rediffmail / outlook / hotmail / icloud / proton / zoho …) whose local part matches a company-name token or role mailbox. On contact / CSR / investor / compliance subpages, **every valid public email is collected** (including share transfer agent / registrar inboxes) and all are stored/displayed — up to 8 per company (e.g. Mansoon: `mansoontradingltd@gmail.com` + `info@adroitcoportate.com`).
  - Plain HTTP first; if a page returns a JS-cookie/bot challenge (e.g. HTTP 409 with a cookie script on `contactus.php`), ego(lite) renders it and the email is found there.
  - **Broken TLS certificate fallback**: small company sites with misconfigured cert chains (browser shows "Not secure", e.g. `venturaguaranty.com`) fail normal fetch with `UNABLE_TO_GET_ISSUER_CERT_LOCALLY`. For public company pages only, the scanner retries with `https.get` + `rejectUnauthorized: false` (no credentials are sent) and parses the contact page.
- **Summary cards + folders (for Bulk Email & Bulk WhatsApp):**
  - Cards (AI Scrapper style): **Total Companies Scanned** (eligible/soon breakdown), **Valid Emails** (total emails found, % companies covered), **WhatsApp Valid** (mobile numbers found + validated on WhatsApp).
  - Summary fields: `total`, `eligible`, `near_eligible`, `target_total`, `with_email`, `emails_total`, `with_phone`, `whatsapp_valid`, `last_fetched`.
  - Phone numbers: website scan also extracts Indian mobile numbers into `csr_eligible_companies.phones[]` (stored as `91XXXXXXXXXX`).
  - **Save to folder**: `POST /api/csr/screener/folders/save` `{ folderId?, folderName?, ids?, scope? }` copies selected companies (or all eligible/near via `scope`) into the shared **extractor folders** (`extractor_folders` / `extractor_leads`, same folders used by AI Scrapper and the folder dropdowns in Bulk Email and Bulk WhatsApp):
    - one lead row per company email (`email_valid = true`, `email_status = 'found'`, `category_label = 'CSR Eligible' | 'CSR Soon Eligible'`, `source_names = ['Screener CSR']`)
    - mobile numbers attached on first lead + extra phone rows (`phone_line_type = 'mobile'`, `phone_e164 = +91…`, `email_valid` null), queued via `scheduleWhatsAppValidation()` so Bulk WhatsApp picks them up when a WhatsApp session is connected
    - row hash = `sha1('screener-csr:<companyId>:email:<email>|phone:<digits>')`, folder/owner copied from the chosen folder so social-restricted users see their own folders
    - returns `{ folder, companies, companiesSaved, saved, skipped, phoneLeads }`
  - **API**: `GET /api/csr/screener` (`companies` eligible + `near_companies` soon-eligible + summary + job + `email_job`; rows include `source`, `screener_url`, `tickertape_url`, `website`, `company_emails`, `phones`, `email_checked_at`), `POST /api/csr/screener/sync` `{ limit, refreshDays }` (limit 0 = all; applies per source; refreshDays 0 re-checks everything), `GET /api/csr/screener/status`, `POST /api/csr/screener/stop`.
- **UI — page "CSR Finder"** (Screener-scraper page, styled like AI Scrapper; replaces the old CSR Finder reports page):
  - Accounts panel → Modules → **CSR Finder** (`/accounts/csr-finder`)
  - Social panel sidebar → **CSR Finder** (`/social/csr-finder`)
  - Old CSR Finder page (CSR reports/drafts UI) removed; `/screener-csr` routes removed.
  - **No separate "Find company emails" button**: when a Screener scan finishes, `queueAutoEmailLookup()` automatically starts the email/mobile lookup for newly eligible/soon-eligible companies with `email_checked_at IS NULL`; the page shows scan + auto email-lookup status and a combined log.
  - Page has (AI Scrapper layout using `.social-mp`, `.mp-kpis`, `.mp-kpi`, `.mp-card`, `.mp-folders-card`, `.mp-folder-card`, `.mp-pill`, `.mp-btn` styles): header with badge, KPI cards, scan form card, eligible companies card, folders card.
  - Scan form: batch size, "Re-check companies already scanned" checkbox, Sync/Stop/Reload, Show log (combines scan log + automatic email-lookup log), live status for both scan and auto email lookup.
  - Results: tabs **Eligible now** and **Soon eligible**, filter box, Select all shown, per-company checkboxes, company cards with Turnover/Net Profit/Net Worth, basis pills, "~N yrs to eligibility", Screener links, **all emails** links, **Phone** mobiles, "No public email found" / "Not searched yet".
  - **Folders card**: existing folders shown as clickable folder cards (same as AI Scrapper), new folder name input, **Save selected (N)** or **Save all eligible/soon eligible**. Saved leads are immediately selectable in **Bulk Email → Saved Leads → folder** and **Bulk WhatsApp → Saved Leads → folder**.

### Verified
- Parser tests: TCS standalone (FY2025-26, Turnover ₹220,938 Cr, Net Profit ₹49,096 Cr, Net Worth ₹84,676 Cr — eligible on all 3), TCS consolidated, HDFC Bank (Revenue ₹307,522 Cr, Net Profit ₹74,671 Cr, Net Worth ₹562,901 Cr — eligible on all 3).
- Live `startScreenerSync({ limit: 3 })` test (1.0-1.4s pacing override): loaded sitemaps (7,762 unique company pages), checked 3 pages, saved to DB, job `done`.
- API test: `GET /api/csr/screener` 200 with summary/thresholds/job; status 200; stop 200. Client build succeeded.
- Near-eligibility tests: band cases (Turnover ₹600 Cr, Net Profit ₹3 Cr) → near true; growth case (₹400→₹600 Cr) → crosses ₹1,000 Cr in ~2 yr; far case (₹360→₹400 Cr) → not near. Live 1-company sync wrote `near_eligible` columns; overview returns `near_companies`.
- New page build: `ScreenerCsr.jsx` compiled and wired into Accounts + Social panels; CSR Finder no longer contains any Screener UI.
- Stale/entity fix: live parser check excluded Digital Fibre Infrastructure Trust (REIT/InvIT) and Chettinad Cement (FY2015-16 stale). Existing 220 checked rows cleaned: 188 excluded (mostly old/merged/delisted small companies), leaving 2 eligible (Mansoon Trading, Ventura Guaranty — net profit ≥ ₹5 Cr) and 2 soon-eligible (Bentley Commercial, Asutosh Enterprises — net profit near ₹5 Cr).
- Email lookup test (multi-email + TLS fallback): all 5 eligible/near companies now have emails — Mansoon `mansoontradingltd@gmail.com | info@adroitcoportate.com` (via ego fallback), Ventura Guaranty `corporate@ventura1.com | investor@bigshareonline.com | marketing@bigshareonline.com | sudha.ganapathy@ventura1.com` (via TLS fallback on ContactUs.aspx), Punctual Trading `punctualtradingltd@gmail.com`, Bentley Commercial `bentleycomplaints@gmail.com | rnt.helpdesk@in.mpms.mufg.com`, Asutosh `asutosh@asutosh.co.in | kolkata@in.mpms.mufg.com`.
- Folders test: saving all 5 companies into a temp folder created **11 extractor leads** (one per email, `email_valid=true`, source `Screener CSR`, labels `CSR Eligible`/`CSR Soon Eligible`); Bulk Email recipients query for that folder returned all **11** recipients. Synthetic phone test confirmed mobile numbers attach as `phone_e164=+91…`, `phone_line_type=mobile`; summary cards reported `with_email`, `emails_total`, `with_phone`, `whatsapp_valid`. Temp folder/leads cleaned up afterwards. Current 5 companies have no public mobile numbers on their sites, so WhatsApp Valid stays 0 until companies with mobile numbers are found/queued.
- Auto email test: marked one eligible company (`Denso India Ltd`) `email_checked_at = NULL`, ran a tiny fast-paced Screener scan; at scan completion `queueAutoEmailLookup()` automatically started the email lookup job (total 1, status running), the company was checked for emails and `email_checked_at` was set again — no manual button.
- Combined scan test (`limit=1`): Tickertape phase loaded Reliance Industries (₹10,86,181 Cr turnover, ₹80,775 Cr net profit, ₹10,85,866 Cr net worth — eligible), Screener phase checked 1 sitemap page; auto email lookup then found `info@ril.com` + `infosecurity.alerts@zmail.ril.com` from reliance website; one merged card with `source=tickertape` and Tickertape link; `tickertape_cursor` offset saved (1/6100). Client build succeeded.

## Limits / next steps

- **PDFs over ~15 MB** (like the Tata Motors FY25 report at 119 MB) are skipped; add a local PDF text extractor (e.g. `pdfjs-dist`) or Gemini File API to handle them.
- **Search-based discovery is the current automatic source** (DuckDuckGo via ego(lite)); ranking order can miss companies that only publish CSR data inside a full annual report. Adding BSE/NSE filing feeds or MCA CSR data would broaden coverage later.
- **Storage** — scripts still write `output/index.json` (source of truth for the worker); the CRM API syncs it into `csr_reports`. Scheduled runs need the backend + ego(lite) running on the same local PC.
- **Outreach sending** — drafts are saved and copyable; one-click send through the existing Bulk Email module is not wired yet.
- **Scheduler is opt-in** — `CSR_AUTO_ENABLED=true`; each run spends Gemini tokens.
- **Screener data** is personal/non-commercial research use per Screener's terms; no CAPTCHA bypass and no parallel bursts. Full sitemap scan takes ~11h; run in batches or overnight.
- Only fetch public, ToS-friendly pages. Don't use it to bypass logins or CAPTCHAs. Keep `sourceUrl` + `evidence_quotes` for verification before outreach.
