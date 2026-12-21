import fs from 'fs';
import ExcelJS from 'exceljs';
import { State as GeoState, City as GeoCity } from 'country-state-city';
import { getDistricts as getIndiaDistricts } from 'india-location-kit';
import db from '../config/db.js';
import { extractorOwnerScope, folderVisibilitySql, leadVisibilitySql, ownerIdOf } from '../utils/socialAccess.js';
import { TECH_COLUMNS, SOCIAL_COLUMNS, LEAD_COLUMNS } from '../maps-scraper/constants.js';
import { csvSafe } from '../maps-scraper/parse.js';
import { geocodeCity, gridCells, normaliseLatLon } from '../maps-scraper/geocode.js';
import { maskProxy, parseProxy } from '../maps-scraper/browser.js';
import { ingestCaptureBatch, newBatchId, normaliseBatch, WORKSPACE } from '../extractor/ingest.js';
import { getValidationProgressByJob } from '../services/mapsValidationProgress.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const EXTRA_CITIES = {
  MH: [
    'Dahisar', 'Dahisar East', 'Dahisar West', 'Borivali', 'Borivali East', 'Borivali West',
    'Kandivali', 'Kandivali East', 'Kandivali West', 'Malad', 'Malad East', 'Malad West',
    'Goregaon', 'Goregaon East', 'Goregaon West', 'Jogeshwari', 'Jogeshwari East', 'Jogeshwari West',
    'Andheri', 'Andheri East', 'Andheri West', 'Bandra', 'Bandra East', 'Bandra West',
    'Kurla', 'Ghatkopar', 'Ghatkopar East', 'Ghatkopar West', 'Powai', 'Vikhroli',
    'Mulund', 'Mulund East', 'Mulund West', 'Bhandup', 'Chembur', 'Dadar', 'Worli', 'Colaba',
    'Thane', 'Thane East', 'Thane West', 'Navi Mumbai', 'Panvel', 'Mira Road', 'Bhayandar',
    'Mahalaxmi', 'Mahalakshmi', 'Haji Ali', 'Lower Parel', 'Parel', 'Tardeo', 'Worli', 'Colaba',
    'Dadar', 'Fort', 'Byculla', 'Marine Lines', 'Girgaon', 'Kalbadevi', 'Malabar Hill', 'Mahim',
    'Matunga', 'Sewri', 'Wadala', 'Dharavi', 'Mazagaon', 'Churchgate', 'Charni Road', 'Grant Road',
    'Mumbai Central', 'Bandra Kurla Complex', 'BKC',
  ],
};

const RAILWAY_STATIONS_BY_STATE = JSON.parse(
  fs.readFileSync(new URL('../maps-scraper/railwayStations.json', import.meta.url), 'utf8'),
);
const RAILWAY_STATIONS_BY_CODE = new Map();
for (const [stateCode, list] of Object.entries(RAILWAY_STATIONS_BY_STATE)) {
  for (const [name, code, district, lat, lon] of list) {
    RAILWAY_STATIONS_BY_CODE.set(code, { name, code, district, lat, lon, stateCode });
  }
}

const INDIA_STATE_NAMES = Object.fromEntries(
  GeoState.getStatesOfCountry('IN').map((state) => [state.isoCode, state.name]),
);

function stationDisplayName(value) {
  const keepUpper = new Set(['CST', 'CSMT', 'LTT', 'BCT', 'BDTS', 'PH']);
  return String(value || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => {
      const upper = word.toUpperCase();
      if (keepUpper.has(upper)) return upper;
      if (upper === 'JN' || upper === 'JN.') return 'Jn';
      return upper.charAt(0) + upper.slice(1).toLowerCase();
    })
    .join(' ');
}

let cachedLocations = null;
export const listLocations = async (_req, res) => {
  try {
    if (!cachedLocations) {
      const states = GeoState.getStatesOfCountry('IN').map((s) => ({ code: s.isoCode, name: s.name }));
      const citiesByState = {};
      const districtsByState = {};
      const districtCodeAlias = { CT: 'CG', DH: 'DN', OR: 'OD', UT: 'UK' };
      for (const state of states) {
        const names = GeoCity.getCitiesOfState('IN', state.code)
          .map((c) => String(c.name || '').trim())
          .filter(Boolean);
        const merged = [...new Set([...names, ...(EXTRA_CITIES[state.code] || [])])];
        citiesByState[state.code] = merged.sort((a, b) => a.localeCompare(b));
        try {
          const districtCode = districtCodeAlias[state.code] || state.code;
          const districts = (getIndiaDistricts(districtCode) || [])
            .map((d) => String(d.name || '').trim())
            .filter(Boolean);
          districtsByState[state.code] = [...new Set(districts)].sort((a, b) => a.localeCompare(b));
        } catch {
          districtsByState[state.code] = [];
        }
      }
      const stationsByState = {};
      for (const [stateCode, list] of Object.entries(RAILWAY_STATIONS_BY_STATE)) {
        stationsByState[stateCode] = list.map(([name, code, district]) => [name, code, district || '']);
      }
      cachedLocations = { states, citiesByState, districtsByState, stationsByState };
    }
    return res.json(cachedLocations);
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not load locations.' });
  }
};

function asInt(v, fallback, lo, hi) {
  const n = Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(hi, Math.max(lo, Math.trunc(n)));
}

function asBool(v, fallback = false) {
  if (v === undefined || v === null) return fallback;
  if (typeof v === 'boolean') return v;
  if (v === 'true' || v === '1' || v === 1) return true;
  if (v === 'false' || v === '0' || v === 0) return false;
  return fallback;
}

function cleanStr(v, max = 200) {
  return String(v ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function slugify(s) {
  return String(s || 'maps-leads').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'maps-leads';
}

function publicParams(params = {}) {
  const out = {
    depth: params.depth,
    grid: params.grid || 1,
    zoom: params.zoom,
    email: params.email !== false,
    socials: params.socials !== false,
    tech: Boolean(params.tech),
    deepEmails: params.deepEmails !== false,
    crawlWebsite: params.crawlWebsite !== false,
    verifyEmails: params.verifyEmails !== false,
    emailTargetPercent: Number.isFinite(Number(params.emailTargetPercent)) ? Number(params.emailTargetPercent) : 80,
    minRating: params.minRating || 0,
    minReviews: params.minReviews || 0,
    hasPhone: Boolean(params.hasPhone),
    noWebsite: Boolean(params.noWebsite),
    hasEmail: Boolean(params.hasEmail),
    state: params.state || '',
    district: params.district || '',
    lang: params.lang || 'en',
    country: params.country || '',
    maxTime: params.maxTime || 300,
    proxy: params.proxy ? maskProxy(params.proxy) : '',
  };
  return out;
}

function mapJob(row, validation = null) {
  if (!row) return null;
  const params = row.params || {};
  return {
    id: row.id,
    keyword: row.keyword,
    businessType: row.business_type || '',
    city: row.city || '',
    lat: row.lat || '',
    lon: row.lon || '',
    status: row.status,
    stage: row.stage,
    progress: row.progress || {},
    error: row.error || null,
    rowCount: Number(row.row_count) || 0,
    savedFolderId: row.saved_folder_id || null,
    targetFolderId: row.target_folder_id || null,
    savedAt: row.saved_at || null,
    createdBy: row.user_name || '',
    createdAt: row.created_at,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    validation: validation || null,
    params: publicParams(params),
  };
}

async function getJobRow(jobId) {
  if (!UUID_RE.test(String(jobId || ''))) return null;
  const { rows } = await db._pool.query('SELECT * FROM maps_scrape_jobs WHERE id = $1', [jobId]);
  return rows[0] || null;
}

async function getVisibleJobRow(req, jobId) {
  const job = await getJobRow(jobId);
  if (!job) return null;
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(job.user_id || '') !== ownerScope) return null;
  return job;
}

async function getSummary(jobId) {
  const { rows } = await db._pool.query(
    `SELECT COUNT(*)::int AS total,
            COUNT(*) FILTER (WHERE emails IS NOT NULL AND emails <> '')::int AS with_email,
            COUNT(*) FILTER (WHERE phone IS NOT NULL AND phone <> '')::int AS with_phone,
            COUNT(*) FILTER (WHERE website IS NOT NULL AND website <> '')::int AS with_website,
            COUNT(*) FILTER (WHERE website IS NULL OR website = '')::int AS no_website,
            COUNT(*) FILTER (WHERE instagram <> '' OR facebook <> '' OR linkedin <> ''
                               OR tiktok <> '' OR youtube <> '' OR x <> '')::int AS with_social,
            COUNT(*) FILTER (WHERE email_host IS NOT NULL AND email_host <> '')::int AS with_email_host,
            COUNT(*) FILTER (WHERE email_valid IS TRUE)::int AS with_valid_email
       FROM maps_scrape_job_rows
      WHERE job_id = $1 AND filtered_out = FALSE`,
    [jobId],
  );
  const r = rows[0] || {};
  return {
    total: r.total || 0,
    withEmail: r.with_email || 0,
    withValidEmail: r.with_valid_email || 0,
    withPhone: r.with_phone || 0,
    withWebsite: r.with_website || 0,
    noWebsite: r.no_website || 0,
    withSocial: r.with_social || 0,
  };
}

// ── Creates ────────────────────────────────────────────────────────────────
export const createJob = async (req, res) => {
  const body = req.body || {};
  const businessType = cleanStr(body.businessType, 120);
  let city = cleanStr(body.city, 120);
  let state = cleanStr(body.state, 80);
  let district = cleanStr(body.district, 100);
  const keywordInput = cleanStr(body.keyword, 300);
  if (!businessType && !keywordInput) {
    return res.status(400).json({ message: 'Enter a business type (what to search for).' });
  }
  if (!city && (body.lat === undefined || body.lat === '' || body.lon === undefined || body.lon === '')) {
    return res.status(400).json({ message: 'Enter a city or area (where to search).' });
  }

  const depth = asInt(body.depth, 5, 1, 25);
  const grid = asInt(body.grid, 1, 1, 5);
  const lang = cleanStr(body.lang, 2).toLowerCase() || 'en';
  const country = cleanStr(body.country, 2).toLowerCase();
  if (!/^[a-z]{2}$/.test(lang)) return res.status(400).json({ message: 'Language must be a 2-letter code such as en.' });
  if (country && !/^[a-z]{2}$/.test(country)) return res.status(400).json({ message: 'Country must be a 2-letter code such as in.' });

  let proxy = '';
  if (body.proxy && String(body.proxy).trim()) {
    try {
      parseProxy(String(body.proxy).trim());
      proxy = String(body.proxy).trim();
    } catch (err) {
      return res.status(400).json({ message: err.message });
    }
  }

  let lat = '';
  let lon = '';
  let bbox = null;
  let stationCode = '';
  const stationKeyMatch = /^station:([A-Za-z0-9_-]{1,16})$/i.exec(city);
  if (stationKeyMatch) {
    const station = RAILWAY_STATIONS_BY_CODE.get(stationKeyMatch[1].toUpperCase());
    if (!station) {
      return res.status(400).json({ message: 'That railway station could not be found. Pick it again from the city list.' });
    }
    stationCode = station.code;
    state = state || INDIA_STATE_NAMES[station.stateCode] || '';
    district = district || station.district || '';
    city = `${stationDisplayName(station.name)} Railway Station`;
    lat = String(station.lat);
    lon = String(station.lon);
    bbox = [
      Math.max(-90, station.lat - 0.03),
      Math.min(90, station.lat + 0.03),
      Math.max(-180, station.lon - 0.035),
      Math.min(180, station.lon + 0.035),
    ];
  } else if (city) {
    let geo = null;
    try { geo = await geocodeCity(city, { state, district }); } catch (err) {
      return res.status(502).json({ message: `City lookup failed: ${err?.message || err}. Try again or choose another city.` });
    }
    if (!geo) {
      return res.status(400).json({ message: `Could not find the city "${city}"${state ? ` in ${state}` : ''}. Choose a city from the list or try a nearby city.` });
    }
    lat = geo.lat;
    lon = geo.lon;
    bbox = geo.bbox;
  } else {
    const coords = normaliseLatLon(body.lat, body.lon);
    if (!coords) return res.status(400).json({ message: 'Invalid coordinates. Provide lat (-90..90) and lon (-180..180).' });
    lat = coords.lat;
    lon = coords.lon;
  }

  let cells = [];
  if (grid > 1) {
    if (!bbox) {
      return res.status(400).json({ message: 'Wider coverage needs a city with a resolvable boundary. Try a clearer city name or use grid 1.' });
    }
    cells = gridCells(bbox, grid);
  }

  const keyword = keywordInput || (city ? `${businessType} in ${city}` : businessType);
  if (!/^[a-z]{2}$/.test(lang)) return res.status(400).json({ message: 'Invalid language.' });

  const hasEmail = asBool(body.hasEmail, false);
  const email = hasEmail ? true : asBool(body.email, true);

  // Destination Extractor folder chosen before starting the scrape: results
  // are auto-saved there when the run finishes.
  let targetFolderId = null;
  const rawFolderId = cleanStr(body.folderId, 64);
  if (!rawFolderId) {
    return res.status(400).json({ message: 'Select a folder to save the leads before starting the scrape.' });
  }
  {
    if (!UUID_RE.test(rawFolderId)) {
      return res.status(400).json({ message: 'Select a valid folder to save the leads.' });
    }
    const ownerScope = await extractorOwnerScope(req.user);
    const folderParams = [rawFolderId, WORKSPACE];
    let folderClause = '';
    if (ownerScope) {
      folderParams.push(ownerScope);
      folderClause = ` AND f.owner_user_id = $${folderParams.length}`;
    }
    const folderFound = await db._pool.query(
      `SELECT f.id FROM extractor_folders f WHERE f.id = $1 AND f.workspace_id = $2${folderClause}`,
      folderParams,
    );
    if (!folderFound.rows[0]) return res.status(400).json({ message: 'The selected folder was not found.' });
    targetFolderId = folderFound.rows[0].id;
  }

  const params = {
    businessType,
    state,
    district,
    stationCode,
    depth,
    grid,
    zoom: asInt(body.zoom, 15, 3, 21),
    email,
    socials: asBool(body.socials, true),
    tech: asBool(body.tech, false),
    deepEmails: asBool(body.deepEmails, true),
    crawlWebsite: asBool(body.crawlWebsite, true),
    verifyEmails: asBool(body.verifyEmails, true),
    emailTargetPercent: Math.max(0, Math.min(100, Math.round(Number(body.emailTargetPercent ?? 80) || 0))),
    minRating: Math.max(0, Math.min(5, Number(body.minRating) || 0)),
    minReviews: Math.max(0, Math.trunc(Number(body.minReviews) || 0)),
    hasPhone: asBool(body.hasPhone, false),
    noWebsite: asBool(body.noWebsite, false),
    hasEmail,
    lang,
    country,
    maxTime: asInt(body.maxTime, Math.max(300, depth * 60), 30, 3600),
    proxy,
    bbox: grid > 1 ? bbox : null,
    cells: grid > 1 ? cells : [],
  };

  const userId = req.user?.id ?? req.user?.userId ?? req.user?.email ?? null;
  const userName = req.user?.name || req.user?.email || '';
  const { rows } = await db._pool.query(
    `INSERT INTO maps_scrape_jobs (user_id, user_name, keyword, business_type, city, lat, lon, params, target_folder_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,$9::uuid)
     RETURNING *`,
    [userId ? String(userId) : null, String(userName).slice(0, 200), keyword, businessType || keyword, city || '', lat, lon, JSON.stringify(params), targetFolderId],
  );
  return res.status(201).json({ job: mapJob(rows[0]) });
};

// ── Reads ──────────────────────────────────────────────────────────────────
export const listJobs = async (req, res) => {
  const limit = asInt(req.query.limit, 25, 1, 100);
  const ownerScope = await extractorOwnerScope(req.user);
  const { rows } = await db._pool.query(
    `SELECT * FROM maps_scrape_jobs
      WHERE ($2::text IS NULL OR user_id = $2)
      ORDER BY created_at DESC LIMIT $1`,
    [limit, ownerScope],
  );
  const validationByJob = await getValidationProgressByJob(rows.map((row) => row.id));
  return res.json({
    jobs: rows.map((row) => mapJob(row, validationByJob.get(String(row.id)) || null)),
  });
};

export const getJob = async (req, res) => {
  const row = await getVisibleJobRow(req, req.params.id);
  if (!row) return res.status(404).json({ message: 'Job not found.' });
  const [summary, validationByJob] = await Promise.all([
    getSummary(row.id),
    getValidationProgressByJob([row.id]),
  ]);
  return res.json({ job: mapJob(row, validationByJob.get(String(row.id)) || null), summary });
};

export const getSummaryStats = async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  const params = [ownerScope];
  const todaySql = "(date_trunc('day', now() AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata')";
  const [jobsRes, rowsRes, leadsRes] = await Promise.all([
    db._pool.query(`SELECT COUNT(*)::int AS jobs,
                           COUNT(*) FILTER (WHERE status IN ('pending','working'))::int AS active,
                           COUNT(*) FILTER (WHERE saved_at IS NOT NULL)::int AS saved,
                           COUNT(*) FILTER (WHERE created_at >= ${todaySql})::int AS today_jobs,
                           COUNT(*) FILTER (WHERE created_at >= ${todaySql} AND status IN ('pending','working'))::int AS today_active,
                           COUNT(*) FILTER (WHERE created_at >= ${todaySql} AND saved_at IS NOT NULL)::int AS today_saved
                      FROM maps_scrape_jobs
                     WHERE ($1::text IS NULL OR user_id = $1)`, params),
    db._pool.query(
      `SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE r.emails <> '')::int AS with_email,
              COUNT(*) FILTER (WHERE r.phone <> '')::int AS with_phone,
              COUNT(*) FILTER (WHERE r.website = '')::int AS no_website,
              COUNT(*) FILTER (WHERE r.instagram <> '' OR r.facebook <> '' OR r.linkedin <> ''
                                 OR r.tiktok <> '' OR r.youtube <> '' OR r.x <> '')::int AS with_social,
              COUNT(*) FILTER (WHERE r.created_at >= ${todaySql})::int AS today_total,
              COUNT(*) FILTER (WHERE r.created_at >= ${todaySql} AND r.emails <> '')::int AS today_with_email,
              COUNT(*) FILTER (WHERE r.created_at >= ${todaySql} AND r.phone <> '')::int AS today_with_phone,
              COUNT(*) FILTER (WHERE r.created_at >= ${todaySql} AND r.website = '')::int AS today_no_website,
              COUNT(*) FILTER (WHERE r.created_at >= ${todaySql} AND (r.instagram <> '' OR r.facebook <> '' OR r.linkedin <> ''
                                 OR r.tiktok <> '' OR r.youtube <> '' OR r.x <> ''))::int AS today_with_social
         FROM maps_scrape_job_rows r
         JOIN maps_scrape_jobs j ON j.id = r.job_id
        WHERE r.filtered_out = FALSE
          AND ($1::text IS NULL OR j.user_id = $1)`, params),
    db._pool.query(
      `WITH maps_leads AS (
         SELECT DISTINCT l.id, l.phone_e164, l.email, l.email_valid, l.whatsapp_valid, l.captured_at
           FROM extractor_capture_batches b
           JOIN extractor_capture_batch_items bi
             ON bi.batch_id = b.batch_id AND bi.workspace_id = b.workspace_id
           JOIN extractor_leads l
             ON l.row_hash = bi.row_hash AND l.workspace_id = bi.workspace_id
          WHERE b.workspace_id = $1
            AND b.session_id LIKE 'maps-%'
            AND ($2::text IS NULL OR ${leadVisibilitySql('l', '$2')})
       )
       SELECT COUNT(*)::int AS total,
              COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '')::int AS with_phone,
              COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS TRUE)::int AS wa_valid,
              COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS FALSE)::int AS wa_invalid,
              COUNT(*) FILTER (WHERE phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS NULL)::int AS wa_unchecked,
              COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '')::int AS with_email,
              COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND email_valid IS TRUE)::int AS email_valid,
              COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND email_valid IS FALSE)::int AS email_invalid,
              COUNT(DISTINCT lower(email)) FILTER (WHERE email IS NOT NULL AND email <> '' AND email_valid IS NULL)::int AS email_unchecked,
              COUNT(*) FILTER (WHERE captured_at >= ${todaySql})::int AS today_total,
              COUNT(*) FILTER (WHERE captured_at >= ${todaySql} AND phone_e164 IS NOT NULL AND phone_e164 <> '')::int AS today_with_phone,
              COUNT(*) FILTER (WHERE captured_at >= ${todaySql} AND phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS TRUE)::int AS today_wa_valid,
              COUNT(*) FILTER (WHERE captured_at >= ${todaySql} AND phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS FALSE)::int AS today_wa_invalid,
              COUNT(*) FILTER (WHERE captured_at >= ${todaySql} AND phone_e164 IS NOT NULL AND phone_e164 <> '' AND whatsapp_valid IS NULL)::int AS today_wa_unchecked,
              COUNT(DISTINCT lower(email)) FILTER (WHERE captured_at >= ${todaySql} AND email IS NOT NULL AND email <> '')::int AS today_with_email,
              COUNT(DISTINCT lower(email)) FILTER (WHERE captured_at >= ${todaySql} AND email IS NOT NULL AND email <> '' AND email_valid IS TRUE)::int AS today_email_valid,
              COUNT(DISTINCT lower(email)) FILTER (WHERE captured_at >= ${todaySql} AND email IS NOT NULL AND email <> '' AND email_valid IS FALSE)::int AS today_email_invalid,
              COUNT(DISTINCT lower(email)) FILTER (WHERE captured_at >= ${todaySql} AND email IS NOT NULL AND email <> '' AND email_valid IS NULL)::int AS today_email_unchecked
         FROM maps_leads`,
      [WORKSPACE, ownerScope],
    ),
  ]);
  const j = jobsRes.rows[0] || {};
  const r = rowsRes.rows[0] || {};
  const m = leadsRes.rows[0] || {};
  return res.json({
    jobs: j.jobs || 0,
    activeJobs: j.active || 0,
    totalLeads: r.total || 0,
    withEmail: r.with_email || 0,
    withPhone: r.with_phone || 0,
    noWebsite: r.no_website || 0,
    withSocial: r.with_social || 0,
    savedJobs: j.saved || 0,
    savedLeads: m.total || 0,
    savedWithPhone: m.with_phone || 0,
    whatsappValid: m.wa_valid || 0,
    whatsappInvalid: m.wa_invalid || 0,
    whatsappUnchecked: m.wa_unchecked || 0,
    savedWithEmail: m.with_email || 0,
    validEmails: m.email_valid || 0,
    invalidEmails: m.email_invalid || 0,
    uncheckedEmails: m.email_unchecked || 0,
    today: {
      jobs: j.today_jobs || 0,
      activeJobs: j.today_active || 0,
      totalLeads: r.today_total || 0,
      withEmail: r.today_with_email || 0,
      withPhone: r.today_with_phone || 0,
      noWebsite: r.today_no_website || 0,
      withSocial: r.today_with_social || 0,
      savedJobs: j.today_saved || 0,
      savedLeads: m.today_total || 0,
      savedWithPhone: m.today_with_phone || 0,
      whatsappValid: m.today_wa_valid || 0,
      whatsappInvalid: m.today_wa_invalid || 0,
      whatsappUnchecked: m.today_wa_unchecked || 0,
      savedWithEmail: m.today_with_email || 0,
      validEmails: m.today_email_valid || 0,
      invalidEmails: m.today_email_invalid || 0,
      uncheckedEmails: m.today_email_unchecked || 0,
    },
  });
};

function buildRowFilters(jobId, query) {
  const where = [`job_id = $1`, `filtered_out = FALSE`];
  const params = [jobId];
  const push = (value) => { params.push(value); return `$${params.length}`; };

  const q = cleanStr(query.q, 120);
  if (q) {
    const p = push(`%${q}%`);
    where.push(`(COALESCE(title,'') ILIKE ${p} OR COALESCE(address,'') ILIKE ${p} OR COALESCE(category,'') ILIKE ${p} OR COALESCE(phone,'') ILIKE ${p} OR COALESCE(emails,'') ILIKE ${p} OR COALESCE(website,'') ILIKE ${p})`);
  }
  if (asBool(query.hasEmail, false)) where.push(`emails <> ''`);
  if (asBool(query.hasPhone, false)) where.push(`phone <> ''`);
  if (asBool(query.noWebsite, false)) where.push(`website = ''`);
  if (asBool(query.withWebsite, false)) where.push(`website <> ''`);
  if (asBool(query.hasSocial, false)) where.push(`(instagram <> '' OR facebook <> '' OR linkedin <> '' OR tiktok <> '' OR youtube <> '' OR x <> '')`);
  const minRating = Number(query.minRating);
  if (Number.isFinite(minRating) && minRating > 0) {
    where.push(`(CASE WHEN review_rating ~ '^[0-9]+(\\.[0-9]+)?$' THEN review_rating::numeric ELSE 0 END) >= ${push(minRating)}`);
  }
  const minReviews = Math.trunc(Number(query.minReviews));
  if (Number.isFinite(minReviews) && minReviews > 0) {
    where.push(`(CASE WHEN review_count ~ '^[0-9]+$' THEN review_count::int ELSE 0 END) >= ${push(minReviews)}`);
  }
  return { whereSql: where.join(' AND '), params };
}

function orderByFor(query, job) {
  const sort = String(query.sort || '').toLowerCase();
  if (sort === 'rating') return `(CASE WHEN review_rating ~ '^[0-9]+(\\.[0-9]+)?$' THEN review_rating::numeric ELSE 0 END) DESC, position ASC`;
  if (sort === 'reviews') return `(CASE WHEN review_count ~ '^[0-9]+$' THEN review_count::int ELSE 0 END) DESC, position ASC`;
  if (sort === 'name') return `title ASC`;
  if (sort === 'intent' || (!sort && job?.params?.tech)) return `COALESCE(intent_score, -1) DESC, position ASC`;
  return `position ASC`;
}

const ROW_SELECT = `id, position, title, phone, emails, email_valid, email_status, email_host, website, category, address, review_rating,
  review_count, instagram, facebook, linkedin, tiktok, youtube, x, fb_pixel, google_ads_tag,
  analytics, bing_ads, linkedin_insight, tiktok_pixel, cms, mobile_friendly, intent_score,
  email_host, latitude, longitude, place_id, data_id, link, plus_code, categories,
  complete_address, open_hours, status`;

export const getRows = async (req, res) => {
  const job = await getVisibleJobRow(req, req.params.id);
  if (!job) return res.status(404).json({ message: 'Job not found.' });
  const page = asInt(req.query.page, 1, 1, 100000);
  const pageSize = asInt(req.query.pageSize, 25, 1, 100);
  const { whereSql, params } = buildRowFilters(job.id, req.query);
  const orderBy = orderByFor(req.query, job);
  const [countRes, rowsRes, summary, validationByJob] = await Promise.all([
    db._pool.query(`SELECT COUNT(*)::int AS n FROM maps_scrape_job_rows WHERE ${whereSql}`, params),
    db._pool.query(
      `SELECT ${ROW_SELECT} FROM maps_scrape_job_rows WHERE ${whereSql} ORDER BY ${orderBy} LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
      [...params, pageSize, (page - 1) * pageSize],
    ),
    getSummary(job.id),
    getValidationProgressByJob([job.id]),
  ]);
  return res.json({
    job: mapJob(job, validationByJob.get(String(job.id)) || null),
    rows: rowsRes.rows,
    total: countRes.rows[0]?.n || 0,
    page,
    pageSize,
    summary,
  });
};

// ── Export (CSV / Excel) ───────────────────────────────────────────────────
const EXPORT_HEADERS = {
  title: 'Business name', phone: 'Phone', emails: 'Emails', website: 'Website', category: 'Category',
  address: 'Address', review_rating: 'Rating', review_count: 'Reviews',
  instagram: 'Instagram', facebook: 'Facebook', linkedin: 'LinkedIn', tiktok: 'TikTok',
  youtube: 'YouTube', x: 'X', fb_pixel: 'Meta Pixel', google_ads_tag: 'Google Ads Tag',
  analytics: 'Analytics', bing_ads: 'Bing Ads', linkedin_insight: 'LinkedIn Insight',
  tiktok_pixel: 'TikTok Pixel', cms: 'CMS / Platform', mobile_friendly: 'Mobile Friendly',
  intent_score: 'Intent Score', email_host: 'Email Host', latitude: 'Latitude',
  longitude: 'Longitude', place_id: 'Place ID', link: 'Google Maps Link',
};

function exportColumns(job) {
  const params = job.params || {};
  const cols = [...LEAD_COLUMNS, ...SOCIAL_COLUMNS];
  if (params.tech) cols.push(...TECH_COLUMNS);
  if (params.verifyEmails) cols.push('email_host');
  cols.push('latitude', 'longitude', 'place_id', 'link');
  return cols;
}

function csvCell(v) {
  const s = csvSafe(v ?? '');
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export const exportRows = async (req, res) => {
  const job = await getVisibleJobRow(req, req.params.id);
  if (!job) return res.status(404).json({ message: 'Job not found.' });
  const format = String(req.query.format || 'csv').toLowerCase() === 'xlsx' ? 'xlsx' : 'csv';
  const { whereSql, params } = buildRowFilters(job.id, req.query);
  const orderBy = orderByFor(req.query, job);
  const { rows } = await db._pool.query(
    `SELECT ${ROW_SELECT} FROM maps_scrape_job_rows WHERE ${whereSql} ORDER BY ${orderBy}`,
    params,
  );
  const cols = exportColumns(job);
  const base = `maps-${slugify(job.keyword)}-${String(job.id).slice(0, 8)}`;

  if (format === 'csv') {
    const lines = [cols.map((c) => csvCell(EXPORT_HEADERS[c] || c)).join(',')];
    for (const r of rows) lines.push(cols.map((c) => csvCell(r[c])).join(','));
    const body = `\uFEFF${lines.join('\r\n')}\r\n`;
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${base}.csv"`);
    return res.send(body);
  }

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UCS CRM';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Maps Leads');
  const widths = { title: 34, phone: 16, emails: 30, website: 30, category: 20, address: 38, review_rating: 9, review_count: 10, link: 30, place_id: 28 };
  sheet.columns = cols.map((c) => ({
    header: EXPORT_HEADERS[c] || c,
    key: c,
    width: widths[c] || (c.length > 12 ? 16 : 12),
  }));
  for (const r of rows) {
    const out = {};
    for (const c of cols) out[c] = csvSafe(r[c] ?? '');
    sheet.addRow(out);
  }
  const headerRow = sheet.getRow(1);
  headerRow.font = { bold: true };
  const buffer = await workbook.xlsx.writeBuffer();
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${base}.xlsx"`);
  return res.send(Buffer.from(buffer));
};

// ── Save to Extractor leads (shared with Bulk WhatsApp / Bulk Email) ────────
export const saveToFolder = async (req, res) => {
  const job = await getVisibleJobRow(req, req.params.id);
  if (!job) return res.status(404).json({ message: 'Job not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  const ownerId = ownerIdOf(req.user);
  if (['pending', 'working'].includes(job.status)) {
    return res.status(409).json({ message: 'This scrape is still running. Save once it finishes.' });
  }
  const { rows } = await db._pool.query(
    `SELECT title, phone, emails, website, category, address
       FROM maps_scrape_job_rows
      WHERE job_id = $1 AND filtered_out = FALSE
      ORDER BY position`,
    [job.id],
  );
  if (!rows.length) return res.status(400).json({ message: 'No rows to save in this scrape.' });

  let folder = null;
  const folderIdReq = String(req.body?.folderId || '').trim();
  if (UUID_RE.test(folderIdReq)) {
    const folderParams = [folderIdReq, WORKSPACE];
    let folderOwnerClause = '';
    if (ownerScope) {
      folderParams.push(ownerScope);
      folderOwnerClause = ` AND ${folderVisibilitySql('f', `$${folderParams.length}`)}`;
    }
    const found = await db._pool.query(
      `SELECT f.id, f.name FROM extractor_folders f WHERE f.id = $1 AND f.workspace_id = $2${folderOwnerClause}`,
      folderParams,
    );
    folder = found.rows[0] || null;
  }
  if (!folder) {
    const requested = cleanStr(req.body?.folderName, 80);
    const fallback = cleanStr(`${job.business_type || 'Google Maps'} ${job.city ? `- ${job.city}` : ''}`, 80);
    const name = (requested || fallback || `Google Maps - ${job.keyword}`).slice(0, 80);
    const lookupParams = [WORKSPACE, name];
    let lookupOwnerClause = '';
    if (ownerScope) {
      lookupParams.push(ownerScope);
      lookupOwnerClause = ` AND owner_user_id = $${lookupParams.length}`;
    }
    const existing = await db._pool.query(
      `SELECT id, name FROM extractor_folders
        WHERE workspace_id = $1 AND lower(name) = lower($2)${lookupOwnerClause}
        LIMIT 1`,
      lookupParams,
    );
    if (existing.rows[0]) {
      folder = existing.rows[0];
    } else {
      const created = await db._pool.query(
        `INSERT INTO extractor_folders (workspace_id, name, created_by, owner_user_id)
         VALUES ($1, $2, $3, $4)
         RETURNING id, name`,
        [WORKSPACE, name, req.user?.email || req.user?.name || null, ownerId],
      ).catch(async () => {
        const again = await db._pool.query(
          `SELECT id, name FROM extractor_folders
            WHERE workspace_id = $1 AND lower(name) = lower($2)${lookupOwnerClause}
            LIMIT 1`,
          lookupParams,
        );
        return again;
      });
      folder = created.rows[0];
    }
  }
  if (!folder) return res.status(500).json({ message: 'Could not create the Extractor folder.' });

  const startingEmail = (v) => String(v || '').split(',')[0].trim();
  const mapped = rows.map((r) => ({
    name: r.title,
    phone: r.phone,
    email: startingEmail(r.emails),
    website: r.website,
    address: r.address,
    categoryLabel: r.category,
    city: job.city || '',
    state: '',
  }));

  const totals = { accepted: 0, updated: 0, skipped: 0, duplicatesIgnored: 0, rejected: 0 };
  const rejectionCounts = new Map();
  const country = String(job.params?.country || 'IN').toUpperCase().slice(0, 2);
  const sourceUrl = `https://www.google.com/maps/search/${encodeURIComponent(job.keyword)}`;
  for (let i = 0; i < mapped.length; i += 200) {
    const chunk = mapped.slice(i, i + 200);
    const batch = normaliseBatch({
      batchId: newBatchId('maps'),
      sessionId: `maps-${job.id}`,
      sourceName: 'Google Maps',
      sourceUrl,
      folderId: folder.id,
      capturedAt: new Date().toISOString(),
      country,
      rows: chunk,
    }, 'Google Maps');
    const result = await ingestCaptureBatch({ batch, userId: ownerId });
    totals.accepted += result.accepted || 0;
    totals.updated += result.updated || 0;
    totals.skipped += result.skipped || 0;
    totals.duplicatesIgnored += result.duplicatesIgnored || 0;
    totals.rejected += result.rejected || 0;
    for (const rej of result.rejections || []) {
      const reason = String(rej?.reason || 'Rejected').replace(/\s+/g, ' ').slice(0, 120);
      rejectionCounts.set(reason, (rejectionCounts.get(reason) || 0) + 1);
    }
  }

  await db._pool.query(
    `UPDATE maps_scrape_jobs SET saved_folder_id = $2, saved_at = NOW() WHERE id = $1`,
    [job.id, folder.id],
  );

  const rejectedReasons = [...rejectionCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([reason, count]) => ({ reason, count }));

  return res.json({
    folder: { id: folder.id, name: folder.name },
    result: totals,
    rejectedReasons,
  });
};

// ── Cancel / Delete ────────────────────────────────────────────────────────
export const cancelJob = async (req, res) => {
  const job = await getVisibleJobRow(req, req.params.id);
  if (!job) return res.status(404).json({ message: 'Job not found.' });
  if (!['pending', 'working'].includes(job.status)) {
    return res.json({ job: mapJob(job) });
  }
  await db._pool.query(
    `UPDATE maps_scrape_jobs
        SET status = 'cancelled', finished_at = NOW()
      WHERE id = $1 AND status IN ('pending', 'working')`,
    [job.id],
  );
  const updated = await getJobRow(job.id);
  return res.json({ job: mapJob(updated) });
};

export const deleteJob = async (req, res) => {
  const job = await getVisibleJobRow(req, req.params.id);
  if (!job) return res.status(404).json({ message: 'Job not found.' });
  if (['pending', 'working'].includes(job.status)) {
    await db._pool.query(`UPDATE maps_scrape_jobs SET status = 'cancelled' WHERE id = $1`, [job.id]).catch(() => {});
  }
  await db._pool.query('DELETE FROM maps_scrape_jobs WHERE id = $1', [job.id]);
  return res.json({ deleted: true });
};
