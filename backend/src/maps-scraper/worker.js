/**
 * In-process worker for the Social Panel's Google Maps Scraper.
 *
 * One job at a time (Google throttles parallel scrapes), state and rows live in Postgres:
 *  - picks the oldest `pending` job, marks it `working`
 *  - runs the Maps search in a headless Chrome (optionally across a 3x3 city grid),
 *    inserting rows as result batches arrive
 *  - enriches business websites (emails, socials, ad pixels) and applies filters
 *  - handles Google's "unusual traffic" page with bounded backoff retries
 *  - honours cancellation (job row status set to `cancelled`)
 */
import db from '../config/db.js';
import { BACKOFF_SECONDS, SOCIAL_COLUMNS } from './constants.js';
import { launchBrowser, preparePage } from './browser.js';
import { collect, sleep } from './maps.js';
import { enrichRows } from './enrich.js';
import { startMapsEmailSweeper } from '../services/mapsEmailSweeper.js';
import { autoSaveMapsJob } from '../services/mapsSaveService.js';
import { inBbox } from './geocode.js';
import { placeKey, toRow, toNumber, intentScore, isSocialUrl, TECH_FIELDS } from './parse.js';

const WORKER_KEY = '__ucsMapsScraperWorker';
const MAX_CONCURRENT_JOBS = (() => {
  const raw = Number(process.env.MAPS_SCRAPER_CONCURRENCY);
  if (!Number.isFinite(raw)) return 3;
  return Math.min(10, Math.max(1, Math.trunc(raw)));
})();
const BACKOFF_MS = (() => {
  const raw = String(process.env.MAPS_SCRAPER_BACKOFF_SECONDS || '').trim();
  if (!raw) return BACKOFF_SECONDS.map((s) => s * 1000);
  const parsed = raw.split(',').map((v) => Number(v.trim())).filter((v) => Number.isFinite(v) && v >= 0);
  return parsed.length ? parsed.map((s) => s * 1000) : BACKOFF_SECONDS.map((s) => s * 1000);
})();

function log(jobId, ...args) {
  console.log(`[maps-scraper ${String(jobId).slice(0, 8)}]`, ...args);
}

async function getJobStatus(jobId) {
  try {
    const { rows } = await db._pool.query('SELECT status FROM maps_scrape_jobs WHERE id = $1', [jobId]);
    return rows.length ? rows[0].status : 'deleted';
  } catch {
    return 'working';
  }
}

const KEYWORD_STOP = new Set([
  'the', 'and', 'for', 'with', 'near', 'in', 'at', 'of', 'to', 'a', 'an', 'me', 'my',
  'best', 'top', 'good', 'great', 'cheap', 'affordable', 'budget', 'luxury', 'trusted',
  'local', 'list', 'price', 'cost', 'nearby', 'nearme',
  'service', 'servic', 'services', 'shop', 'shops', 'store', 'stores', 'stor',
  'center', 'centre', 'company', 'companies', 'firm', 'firms', 'agency', 'agencies',
  'class', 'classes', 'course', 'courses',
]);
const KEYWORD_ALIASES = {
  gym: ['gym', 'fitness'],
  fitness: ['fitness', 'gym'],
  dentist: ['dentist', 'dental'],
  dental: ['dental', 'dentist'],
  doctor: ['doctor', 'clinic', 'hospital', 'physician'],
  physician: ['physician', 'doctor', 'clinic'],
  clinic: ['clinic', 'hospital', 'medical', 'doctor'],
  hospital: ['hospital', 'clinic', 'medical'],
  medical: ['medical', 'pharmacy', 'chemist', 'clinic', 'hospital'],
  hotel: ['hotel', 'lodging', 'resort', 'guest'],
  restaurant: ['restaurant', 'cafe', 'diner', 'eatery', 'food'],
  cafe: ['cafe', 'coffee'],
  coffee: ['coffee', 'cafe'],
  salon: ['salon', 'parlour', 'parlor', 'beauty'],
  parlour: ['parlour', 'parlor', 'salon', 'beauty'],
  parlor: ['parlor', 'parlour', 'salon', 'beauty'],
  pharmacy: ['pharmacy', 'chemist', 'medical'],
  chemist: ['chemist', 'pharmacy', 'medical'],
  bakery: ['bakery', 'bake', 'cake'],
  lab: ['lab', 'laboratory'],
  laboratory: ['laboratory', 'lab'],
  ca: ['chartered', 'accountant', 'ca'],
  advocate: ['advocate', 'lawyer', 'legal'],
  lawyer: ['lawyer', 'advocate', 'legal'],
};
const SCHOOL_CATEGORIES = new Set([
  'preschool', 'kindergarten school', 'nursery school', 'montessori preschool', 'montessori school',
  'primary school', 'elementary school', 'middle school', 'secondary school', 'high school',
  'higher secondary school', 'general education school', 'international school', 'cbse school',
  'icse school', 'state board school', 'charter school', 'combined primary and secondary school',
  "girls' high school", 'boarding school', 'catholic school', 'waldorf school',
  'special education school', 'school for the deaf', 'school', 'school center', 'school center',
  'private educational institution', 'vocational secondary school', 'foreign languages program school',
  'k-12 school', 'government school', 'technical school', 'public school', 'college', 'junior college',
  'law college', 'polytechnic college',
]);
const BROAD_EDUCATION_CATEGORIES = new Set(['educational institution', 'education center']);
const SCHOOL_TITLE_RE = /\b(school|preschool|pre[- ]?school|playschool|nursery|kindergarten|montessori|vidyalaya|vidya\s*mandir|vidya\s*niketan|balvatika|pathshala|gurukul|convent|college)\b/i;
const NON_SCHOOL_TITLE_RE = /(driving|motor\s*training|print|computer|abacus|tutorial|tuition|coaching|classes|institute|academy|film|vfx|multimedia|animation|design|art\b|dance|music|beauty|salon|makeup|make-up|gym|fitness|sports?|football|martial|combat|swimming|bar\b|culinary|cooking|hotel|management|software|erp|clinic|diagnostic|lab\b|medical|health|arogya|yoga|meditation|theat(?:er|re)|uniform|book|stationery|hardware|accessor|repair|garage|liquor|wine|ice\s*cream|restaurant|mall|shop|store|playground|turf|complex|hostel|dormitory|apartment|station|museum|acting|travel|tourism|aviation|iit|neet|gate|exam|toppers?|digital|marketing|hall|recreation|riding|real\s*estate)/i;
const STATION_ACRONYMS = new Set(['cst', 'csmt']);
const NON_K12_SCHOOL_MODIFIERS = new Set([
  'driving', 'motor', 'motorcycle', 'music', 'dance', 'drama', 'art', 'beauty',
  'bartending', 'cooking', 'culinary', 'fashion', 'martial', 'sports', 'swimming',
  'ballet', 'language', 'computer', 'business', 'horse', 'riding', 'real', 'estate',
  'coaching', 'training', 'tuition', 'aviation', 'photography',
]);

function normalizeKeywordToken(token) {
  let t = String(token || '').toLowerCase().trim();
  if (!t) return '';
  if (t.endsWith('ies') && t.length > 4) t = `${t.slice(0, -3)}y`;
  else if (t.endsWith('es') && t.length > 4) t = t.slice(0, -2);
  else if (t.endsWith('s') && t.length > 3) t = t.slice(0, -1);
  return t;
}

function isSchoolCategoryRow(row) {
  const category = String(
    row?.category_label ?? row?.categoryLabel ?? row?.category ?? row?.categories ?? '',
  ).trim().toLowerCase().replace(/\s+/g, ' ');
  const title = String(row?.title || '');
  if (BROAD_EDUCATION_CATEGORIES.has(category)) {
    return SCHOOL_TITLE_RE.test(title) && !NON_SCHOOL_TITLE_RE.test(title);
  }
  if (SCHOOL_CATEGORIES.has(category)) return true;
  if (!category) return SCHOOL_TITLE_RE.test(title) && !NON_SCHOOL_TITLE_RE.test(title);
  return false;
}

function keywordGroups(text) {
  return String(text || '')
    .split(/[,;|\r\n]+/)
    .map((part) => {
      // Ignore a trailing place phrase typed inside the keyword field
      // ("best gyms in Mumbai" -> "best gyms").
      const withoutPlace = part.replace(/\b(?:in|near|at|around|within)\b[\s\S]*$/i, ' ').trim();
      const raw = (withoutPlace || part)
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter(Boolean)
        .map(normalizeKeywordToken)
        .filter((token) => token.length >= 2);
      const filtered = raw.filter((token) => !KEYWORD_STOP.has(token));
      return filtered.length ? filtered : raw;
    })
    .filter((tokens) => tokens.length > 0);
}

function keywordWords(row) {
  const text = [
    row?.title,
    row?.category,
    row?.categories,
    row?.category_label,
    row?.categoryLabel,
  ].map((v) => String(v || '').toLowerCase()).join(' ');
  return { text, words: text.match(/[a-z0-9]+/g) || [] };
}

function keywordTokenMatches(token, haystack) {
  const candidates = KEYWORD_ALIASES[token] || [token];
  return candidates.some((candidate) => {
    const c = String(candidate || '').toLowerCase();
    if (!c) return false;
    if (haystack.words.includes(c)) return true;
    if (c.length >= 4) {
      if (haystack.words.some((word) => word === c || (word.length >= 4 && (word.startsWith(c) || c.startsWith(word))))) return true;
      if (haystack.words.some((word) => word.startsWith(c.slice(0, 4)))) return true;
      if (haystack.text.includes(c)) return true;
    }
    return false;
  });
}

function rowMatchesKeyword(row, businessType) {
  const groups = keywordGroups(businessType);
  if (!groups.length) return true;
  const allSchoolGroups = groups.length > 0 && groups.every((tokens) => tokens.includes('school')
    && !tokens.some((token) => NON_K12_SCHOOL_MODIFIERS.has(token)));
  if (allSchoolGroups) return isSchoolCategoryRow(row);
  const haystack = keywordWords(row);
  return groups.some((tokens) => {
    if (tokens.length === 1 && tokens[0] === 'school' && !isSchoolCategoryRow(row)) return false;
    return tokens.every((token) => keywordTokenMatches(token, haystack));
  });
}

function failsPreFilter(row, params) {
  const num = (v) => toNumber(v);
  if (params.strictKeyword !== false && !rowMatchesKeyword(row, params.businessType)) return true;
  if (params.minRating && num(row.review_rating) < params.minRating) return true;
  if (params.minReviews && toNumber(row.review_count, (x) => parseInt(x, 10)) < params.minReviews) return true;
  if (params.noWebsite && row.website) return true;
  if (params.hasPhone && !row.phone) return true;
  return false;
}

async function insertRow(jobId, position, row, filteredOut) {
  const raw = JSON.stringify(row);
  const { rows } = await db._pool.query(
    `INSERT INTO maps_scrape_job_rows
       (job_id, position, input_id, title, phone, emails, website, category, address,
        review_rating, review_count, latitude, longitude, place_id, data_id, link, plus_code,
        categories, complete_address, open_hours, status, filtered_out, raw)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23)
     RETURNING id`,
    [
      jobId, position, row.input_id || '', row.title || '', row.phone || '', row.emails || '',
      row.website || '', row.category || '', row.address || '', row.review_rating || '',
      row.review_count || '', row.latitude || '', row.longitude || '', row.place_id || '',
      row.data_id || '', row.link || '', row.plus_code || '', row.categories || '',
      row.complete_address || '', row.open_hours || '', row.status || '', Boolean(filteredOut), raw,
    ],
  );
  return rows[0]?.id;
}

async function updateEnrichedRow(r) {
  const patch = {};
  patch.emails = r.emails || '';
  patch.phone = r.phone || '';
  patch.email_valid = r.email_valid ?? null;
  patch.email_status = r.email_status || null;
  patch.phone_source = r.phone_source || null;
  for (const c of SOCIAL_COLUMNS) patch[c] = r[c] || '';
  for (const c of TECH_FIELDS) patch[c] = r[c] || '';
  patch.intent_score = r.intent_score ?? null;
  patch.email_host = r.email_host || '';
  const { rows } = await db._pool.query(
    `UPDATE maps_scrape_job_rows
        SET emails=$2, instagram=$3, facebook=$4, linkedin=$5, tiktok=$6, youtube=$7, x=$8,
            fb_pixel=$9, google_ads_tag=$10, analytics=$11, bing_ads=$12, linkedin_insight=$13,
            tiktok_pixel=$14, cms=$15, mobile_friendly=$16, intent_score=$17, email_host=$18,
            phone=$19, email_valid=$20, email_status=$21,
            raw = raw || $22::jsonb
      WHERE id = $1`,
    [
      r.id, patch.emails, patch.instagram, patch.facebook, patch.linkedin, patch.tiktok,
      patch.youtube, patch.x, patch.fb_pixel, patch.google_ads_tag, patch.analytics,
      patch.bing_ads, patch.linkedin_insight, patch.tiktok_pixel, patch.cms,
      patch.mobile_friendly, patch.intent_score, patch.email_host,
      patch.phone, patch.email_valid, patch.email_status, JSON.stringify(patch),
    ],
  );
  return rows;
}

async function runJob(job) {
  const jobId = job.id;
  const params = job.params || {};
  const keyword = job.keyword;
  const lang = params.lang || 'en';
  const country = params.country || '';
  const depth = Math.max(1, Math.min(50, Number(params.depth) || 5));
  const email = params.email !== false;
  const socials = params.socials !== false;
  const tech = Boolean(params.tech);
  const deepEmails = params.deepEmails !== false;
  const verifyEmails = params.verifyEmails !== false;
  const crawlWebsite = params.crawlWebsite !== false;
  const rawEmailTarget = Number(params.emailTargetPercent);
  const emailTargetPercent = Number.isFinite(rawEmailTarget)
    ? Math.max(0, Math.min(100, Math.round(rawEmailTarget)))
    : 80;
  const maxTime = Math.max(30, Number(params.maxTime) || 300);
  const cells = Array.isArray(params.cells) && params.cells.length
    ? params.cells
    : [{ lat: job.lat, lon: job.lon, zoom: params.zoom || 15 }];
  const cellsTotal = cells.length;

  await db._pool.query('DELETE FROM maps_scrape_job_rows WHERE job_id = $1', [jobId]).catch(() => {});

  // Cancellation flag: refreshed from the DB at most every 1.5 s.
  const cancel = { value: false, lastCheck: 0 };
  const shouldStop = () => {
    if (cancel.value) return true;
    if (Date.now() - cancel.lastCheck > 1500) {
      cancel.lastCheck = Date.now();
      getJobStatus(jobId).then((st) => { if (st !== 'working') cancel.value = true; }).catch(() => {});
    }
    return cancel.value;
  };

  // Progress writer (throttled unless force).
  const progress = {
    stage: 'search', cells_total: cellsTotal, cells_done: 0, batches: 0, depth,
    places: 0, websites_done: 0, websites_total: 0, percent: 0,
  };
  let lastProgressWrite = 0;
  const computePercent = () => {
    if (progress.stage === 'done') return 100;
    if (progress.stage === 'websites') {
      const frac = progress.websites_total ? progress.websites_done / progress.websites_total : 1;
      return Math.min(99, Math.round(70 + frac * 28));
    }
    const cellFrac = progress.cells_total ? (progress.cells_done + Math.min(1, progress.batches / progress.depth)) / progress.cells_total : 0;
    return Math.min(70, Math.max(0, Math.round(cellFrac * 70)));
  };
  const writeProgress = async (force = false) => {
    if (!force && Date.now() - lastProgressWrite < 1500) return;
    lastProgressWrite = Date.now();
    progress.percent = computePercent();
    try {
      await db._pool.query(
        `UPDATE maps_scrape_jobs SET stage = $2, progress = $3::jsonb WHERE id = $1 AND status = 'working'`,
        [jobId, progress.stage, JSON.stringify(progress)],
      );
    } catch { /* progress is best effort */ }
  };
  const refreshRowCount = async () => {
    try {
      const { rows } = await db._pool.query(
        `SELECT COUNT(*)::int AS n FROM maps_scrape_job_rows WHERE job_id = $1 AND filtered_out = FALSE`,
        [jobId],
      );
      const n = rows[0]?.n || 0;
      progress.places = n;
      await db._pool.query(`UPDATE maps_scrape_jobs SET row_count = $2 WHERE id = $1 AND status = 'working'`, [jobId, n]);
      return n;
    } catch {
      return progress.places;
    }
  };

  let browserHandle = null;
  const seenKeys = new Set();
  let position = 0;
  let note = '';
  let blocked = false;
  let stoppedByUser = false;

  const waitUnlessStopped = async (ms) => {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (shouldStop()) return true;
      await sleep(Math.min(500, end - Date.now()));
    }
    return shouldStop();
  };

  try {
    const locale = country ? `${lang}-${String(country).toUpperCase()}` : lang;
    browserHandle = await launchBrowser({ lang: locale, proxy: params.proxy || null });
    const page = await preparePage(browserHandle.browser, {
      userAgent: browserHandle.userAgent,
      proxy: browserHandle.proxy,
    });
    log(jobId, `started: "${keyword}" depth=${depth} cells=${cellsTotal} email=${email} socials=${socials} tech=${tech}`);

    let cellIndex = 0;
    for (const cell of cells) {
      if (shouldStop()) { stoppedByUser = true; break; }
      cellIndex += 1;
      const zoom = Number(cell.zoom) || 15;
      const url = `https://www.google.com/maps/search/${encodeURIComponent(keyword)}${cell.lat ? `/@${cell.lat},${cell.lon},${zoom}z` : ''}?hl=${encodeURIComponent(lang)}${country ? `&gl=${encodeURIComponent(country)}` : ''}`;

      let attempts = 0;
      let cellOk = false;
      while (attempts <= BACKOFF_MS.length) {
        if (shouldStop()) { stoppedByUser = true; break; }
        attempts += 1;
        let stopReason = '';
        let hadFeed = false;

        const result = await collect(page, url, {
          depth,
          maxSeconds: Math.max(30, Math.floor(maxTime / cellsTotal)),
          stop: shouldStop,
          log: (...a) => log(jobId, ...a),
          onBatch: async (freshPlaces, batchCount) => {
            hadFeed = true;
            for (const place of freshPlaces) {
              if (shouldStop()) break;
              const key = placeKey(place);
              if (!key || seenKeys.has(key)) continue;
              seenKeys.add(key);
              const row = toRow(place, keyword);
              // Grid tiles leak results outside the city box; the kit clips them, so do we.
              const outOfBox = params.grid > 1 && Array.isArray(params.bbox) && !inBbox(row, params.bbox);
              const filtered = outOfBox || failsPreFilter(row, params);
              position += 1;
              try {
                await insertRow(jobId, position, row, filtered);
              } catch (err) {
                if (shouldStop()) return;
                log(jobId, 'row insert failed:', err?.message || err);
              }
            }
            progress.batches = Number(batchCount) || (progress.batches + 1);
            progress.places = seenKeys.size;
            await writeProgress(false);
          },
        });

        if (shouldStop()) { stoppedByUser = true; break; }

        const reason = result.reason || '';
        log(jobId, `cell ${cellIndex}/${cellsTotal} attempt ${attempts}: ${result.places.length} places, reason=${reason}`);

        if (reason === 'blocked') {
          if (attempts <= BACKOFF_MS.length) {
            const waitMs = BACKOFF_MS[attempts - 1];
            log(jobId, `blocked by Google; waiting ${Math.round(waitMs / 1000)}s before retry ${attempts}/${BACKOFF_MS.length}`);
            const stopped = await waitUnlessStopped(waitMs);
            if (stopped) { stoppedByUser = true; break; }
            continue;
          }
          blocked = true;
          stopReason = 'blocked';
        } else if (reason.startsWith('error:')) {
          if (attempts <= BACKOFF_MS.length) {
            const stopped = await waitUnlessStopped(5000);
            if (stopped) { stoppedByUser = true; break; }
            continue;
          }
          note = `Chrome could not load Google Maps (${reason.slice(6).trim()}). Check the server's internet connection${params.proxy ? ' and the proxy' : ''}.`;
        } else if (reason === 'no-feed' && attempts === 1 && !hadFeed && result.places.length === 0) {
          // A slow or interrupted first load: give it one more chance before reporting zero results.
          const stopped = await waitUnlessStopped(5000);
          if (stopped) { stoppedByUser = true; break; }
          continue;
        } else if (result.places.length === 0 && (reason === 'no-feed' || reason === 'end-of-list')) {
          note = note || 'Google returned no results for this search. Try a broader business type or a clearer city.';
        }

        cellOk = true;
        break;
      }

      if (stoppedByUser) break;
      if (blocked) break;
      progress.cells_done = cellIndex;
      progress.batches = 0;
      await refreshRowCount();
      // A cell finished; write progress even if cellOk false (error note set).
      await writeProgress(true);
      if (!cellOk && !note) note = 'The search stopped early.';
    }

    if (stoppedByUser) {
      await refreshRowCount();
      progress.stage = 'done';
      await writeProgress(true);
      await db._pool.query(
        `UPDATE maps_scrape_jobs SET status = 'cancelled', stage = 'done', finished_at = NOW(), progress = $2::jsonb WHERE id = $1 AND status = 'working'`,
        [jobId, JSON.stringify({ ...progress, percent: 100 })],
      ).catch(() => {});
      log(jobId, 'stopped');
      return;
    }

    if (blocked) {
      note = `Google answered with its unusual-traffic page; waited and retried ${BACKOFF_MS.length} time(s). The server IP may be temporarily rate-limited — add a proxy or try again later.`;
    }

    // ── Website enrichment pass ────────────────────────────────────────────
    const visibleCount = await refreshRowCount();
    if (email || socials || tech || crawlWebsite) {
      progress.stage = 'websites';
      await writeProgress(true);
      const { rows: allRows } = await db._pool.query(
        `SELECT id, title, phone, website, category, emails, latitude, longitude
           FROM maps_scrape_job_rows WHERE job_id = $1 AND filtered_out = FALSE ORDER BY position`,
        [jobId],
      );
      const enrichTargets = allRows.filter((r) => r.website && !isSocialUrl(r.website));
      progress.websites_total = enrichTargets.length;
      progress.websites_done = 0;
      await writeProgress(true);
      log(jobId, `enriching ${enrichTargets.length} website(s) across ${allRows.length} row(s)`);

      // enrichRows expects plain objects it can mutate; allRows share references.
      const stats = await enrichRows(allRows, {
        email, socials, tech, deepEmails, verifyEmails, crawlWebsite,
        stop: shouldStop,
        log: () => {},
        onProgress: (done) => {
          progress.websites_done = done;
          writeProgress(false);
        },
      });
      log(jobId, `websites done: ${stats.total} checked, ${stats.skippedNotTheirs} skipped (not the business's site)`);

      for (const r of allRows) {
        if (shouldStop()) { stoppedByUser = true; break; }
        try { await updateEnrichedRow(r); } catch (err) { log(jobId, 'row update failed:', err?.message || err); }
      }
      if (stoppedByUser) {
        await refreshRowCount();
        progress.stage = 'done';
        await writeProgress(true);
        await db._pool.query(
          `UPDATE maps_scrape_jobs SET status = 'cancelled', stage = 'done', finished_at = NOW(), progress = $2::jsonb WHERE id = $1 AND status = 'working'`,
          [jobId, JSON.stringify({ ...progress, percent: 100 })],
        ).catch(() => {});
        return;
      }
    }

    // ── Post-crawl filters ─────────────────────────────────────────────────
    if (params.hasEmail) {
      await db._pool.query(
        `UPDATE maps_scrape_job_rows SET filtered_out = TRUE
          WHERE job_id = $1 AND filtered_out = FALSE AND (emails IS NULL OR emails = '')`,
        [jobId],
      );
    }

    const finalCount = await refreshRowCount();
    let emailCoverage = 0;
    let verifiedCoverage = 0;
    try {
      const { rows: emailStats } = await db._pool.query(
        `SELECT COUNT(*)::int AS total,
                COUNT(*) FILTER (WHERE emails IS NOT NULL AND emails <> '')::int AS with_email,
                COUNT(*) FILTER (WHERE email_valid IS TRUE)::int AS valid_email
           FROM maps_scrape_job_rows
          WHERE job_id = $1 AND filtered_out = FALSE`,
        [jobId],
      );
      const e = emailStats[0] || {};
      const eTotal = e.total || 0;
      emailCoverage = eTotal ? Math.round(((e.with_email || 0) / eTotal) * 100) : 0;
      verifiedCoverage = eTotal ? Math.round(((e.valid_email || 0) / eTotal) * 100) : 0;
    } catch { /* coverage is reporting only */ }
    progress.email_percent = emailCoverage;
    progress.verified_email_percent = verifiedCoverage;
    progress.email_target = emailTargetPercent;

    if (finalCount === 0 && !note) {
      // Rows may have been found but every one was hidden by a filter or lay outside the city box.
      try {
        const { rows: countRows } = await db._pool.query(
          'SELECT COUNT(*)::int AS n FROM maps_scrape_job_rows WHERE job_id = $1', [jobId],
        );
        const collected = countRows[0]?.n || 0;
        if (collected > 0) {
          note = `Found ${collected} result(s), but none matched your filters or the searched city area. Try removing a filter or widening the city.`;
        }
      } catch { /* note is best effort */ }
    }
    if (emailTargetPercent > 0 && finalCount > 0 && emailCoverage < emailTargetPercent) {
      const warn = `Email coverage ${emailCoverage}% (verified ${verifiedCoverage}%) is below the ${emailTargetPercent}% target. Some businesses have no website or expose no email.`;
      note = note ? `${note} ${warn}` : warn;
    }

    let autoSaved = null;
    if (finalCount > 0 && job.target_folder_id) {
      progress.stage = 'saving';
      progress.percent = 99;
      await writeProgress(true);
      try {
        autoSaved = await autoSaveMapsJob(job);
        log(jobId, `auto-saved to folder "${autoSaved.folder.name}": ${autoSaved.result.accepted} new, ${autoSaved.result.updated} updated, ${autoSaved.result.skipped} already extracted, ${autoSaved.result.rejected} rejected`);
      } catch (saveError) {
        const msg = `Auto-save to folder failed: ${saveError?.message || saveError}`;
        log(jobId, msg);
        note = note ? `${note} ${msg}` : msg;
      }
    }
    progress.stage = 'done';
    progress.percent = 100;
    const failed = finalCount === 0 && Boolean(note);
    const status = failed ? 'failed' : 'ok';
    await db._pool.query(
      `UPDATE maps_scrape_jobs
          SET status = $2, stage = 'done', progress = $3::jsonb, row_count = $4,
              error = $5, finished_at = NOW()
        WHERE id = $1 AND status = 'working'`,
      [jobId, status, JSON.stringify(progress), finalCount, note || null],
    );
    log(jobId, `finished: ${status}, ${finalCount} row(s)${autoSaved ? ` · auto-saved to "${autoSaved.folder.name}"` : ''}${note ? ` — ${note}` : ''}`);
  } catch (err) {
    const message = err?.message || String(err);
    log(jobId, 'failed:', message);
    try {
      await db._pool.query(
        `UPDATE maps_scrape_jobs
            SET status = 'failed', stage = 'done', error = $2, finished_at = NOW(),
                progress = jsonb_set(progress, '{percent}', '100'::jsonb, true)
          WHERE id = $1 AND status = 'working'`,
        [jobId, message.slice(0, 1000)],
      );
    } catch { /* ignore */ }
  } finally {
    if (browserHandle) {
      try { await browserHandle.close(); } catch { /* ignore */ }
    }
  }
}

async function tick() {
  const worker = globalThis[WORKER_KEY];
  if (!worker || worker.ticking) return;
  worker.ticking = true;
  let claimed = [];
  let client = null;
  try {
    // Claim up to the remaining parallel slots atomically. The advisory lock
    // keeps multiple backend instances sharing the database from exceeding
    // the global concurrency limit together.
    client = await db._pool.connect();
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('maps_scraper_claim'))");
    const activeRes = await client.query(
      "SELECT COUNT(*)::int AS n FROM maps_scrape_jobs WHERE status = 'working'",
    );
    const slots = Math.max(0, MAX_CONCURRENT_JOBS - (activeRes.rows[0]?.n || 0));
    if (slots > 0) {
      const { rows } = await client.query(
        `WITH picked AS (
           SELECT id FROM maps_scrape_jobs
            WHERE status = 'pending'
            ORDER BY created_at ASC
            LIMIT $1
            FOR UPDATE SKIP LOCKED
         )
         UPDATE maps_scrape_jobs j
            SET status = 'working', stage = 'search', started_at = NOW(), finished_at = NULL,
                error = NULL, progress = '{}'::jsonb
           FROM picked
          WHERE j.id = picked.id
          RETURNING j.*`,
        [slots],
      );
      claimed = rows;
    }
    await client.query('COMMIT');
  } catch (err) {
    if (client) { try { await client.query('ROLLBACK'); } catch { /* ignore */ } }
    console.error('[maps-scraper] worker tick failed:', err?.message || err);
    claimed = [];
  } finally {
    if (client) client.release();
    worker.ticking = false;
  }
  for (const job of claimed) {
    runJob(job).catch((err) => {
      console.error(`[maps-scraper ${String(job.id).slice(0, 8)}] run failed:`, err?.message || err);
    });
  }
}

export function startMapsScraperWorker() {
  if (globalThis[WORKER_KEY]?.started) return;
  const worker = { started: true, ticking: false, timer: null };
  globalThis[WORKER_KEY] = worker;

  // A job left mid-run by a restart goes back in the queue and runs again from the start.
  db._pool.query(
    `UPDATE maps_scrape_jobs
        SET status = 'pending', stage = 'queued', error = NULL, progress = '{}'::jsonb, started_at = NULL
      WHERE status = 'working'`,
  ).then((res) => {
    if (res?.rowCount) console.log(`[maps-scraper] re-queued ${res.rowCount} interrupted job(s)`);
  }).catch((err) => console.error('[maps-scraper] requeue failed:', err?.message || err));

  // Validate any email rows left without a status (for instance jobs processed
  // by an older worker version) and keep the statuses filled in the background.
  startMapsEmailSweeper();

  worker.timer = setInterval(() => { tick().catch(() => {}); }, 2500);
  if (worker.timer.unref) worker.timer.unref();
  const soon = setTimeout(() => { tick().catch(() => {}); }, 1200);
  if (soon.unref) soon.unref();
  console.log(`[maps-scraper] worker started (up to ${MAX_CONCURRENT_JOBS} parallel scrapes)`);
}

export const __test__ = { failsPreFilter, rowMatchesKeyword, computePercentForTest: null, intentScore };
