import db from '../config/db.js';
import { extractorOwnerScope } from '../utils/socialAccess.js';
import {
  clearUserGeminiKey,
  createAiScrapeJob,
  deleteUserGeminiKey,
  getAiScrapeJob,
  getUserGeminiKeyById,
  listUserGeminiKeys,
  maskGeminiKey,
  runAiScrapeJob,
  saveUserGeminiKey,
  verifyGeminiKey,
} from '../services/aiScrapperService.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function cleanStr(value, max = 200) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

function mapJob(row, { includeResults = false } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    keyword: row.keyword || '',
    businessType: row.business_type || '',
    state: row.state || '',
    district: row.district || '',
    city: row.city || '',
    targetCount: Number(row.target_count) || 0,
    folderId: row.folder_id || null,
    savedFolderId: row.saved_folder_id || null,
    geminiKeyId: row.gemini_key_id || null,
    useSystemGemini: row.use_system_gemini === true,
    status: row.status || 'pending',
    stage: row.stage || 'queued',
    progress: row.progress || {},
    foundCount: Number(row.found_count) || 0,
    savedCount: Number(row.saved_count) || 0,
    error: row.error || null,
    createdBy: row.user_name || '',
    createdAt: row.created_at,
    startedAt: row.started_at || null,
    finishedAt: row.finished_at || null,
    ...(includeResults ? { results: Array.isArray(row.results) ? row.results : [] } : {}),
  };
}

function userIdOf(req) {
  return req.user?.id ?? req.user?.userId ?? req.user?.email ?? null;
}

function aiScrapperModel() {
  return String(process.env.GEMINI_AI_SCRAPER_MODEL || process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite').trim();
}

async function configView(req) {
  const userId = userIdOf(req);
  const keys = userId ? await listUserGeminiKeys(userId).catch(() => []) : [];
  const systemKey = String(process.env.GEMINI_API_KEY || '').trim();
  return {
    configured: Boolean(systemKey || keys.length),
    source: keys.length ? 'user' : systemKey ? 'system' : 'missing',
    systemConfigured: Boolean(systemKey),
    keys: keys.map((row) => ({
      id: row.id,
      name: row.name,
      maskedKey: maskGeminiKey(row.gemini_api_key),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    })),
    model: aiScrapperModel(),
  };
}

export const getAiScrapperConfig = async (req, res) => {
  return res.json(await configView(req));
};

export const saveAiScrapperConfig = async (req, res) => {
  try {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ message: 'Login is required to save a Gemini API key.' });
    const name = String(req.body?.name ?? req.body?.keyName ?? '').trim();
    const raw = String(req.body?.apiKey ?? req.body?.geminiApiKey ?? '').trim();
    if (!name) return res.status(400).json({ message: 'Give this Gemini key a name.' });
    const check = await verifyGeminiKey(raw);
    if (!check.ok) return res.status(400).json({ message: check.message || 'That Gemini API key could not be verified.' });
    const saved = await saveUserGeminiKey(userId, { name, apiKey: raw });
    return res.json({ ...(await configView(req)), saved: true, savedKeyId: saved.id });
  } catch (error) {
    return res.status(error?.status || 500).json({ message: error?.message || 'Could not save the Gemini API key.' });
  }
};

export const deleteAiScrapperConfig = async (req, res) => {
  try {
    const userId = userIdOf(req);
    if (!userId) return res.status(401).json({ message: 'Login is required to remove a Gemini API key.' });
    const keyId = String(req.params.keyId || '').trim();
    if (keyId) {
      if (!UUID_RE.test(keyId)) return res.status(400).json({ message: 'Invalid Gemini key id.' });
      await deleteUserGeminiKey(userId, keyId);
    } else {
      await clearUserGeminiKey(userId);
    }
    return res.json(await configView(req));
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not remove the Gemini API key.' });
  }
};

export const listAiScrapeJobs = async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 25));
  const params = [limit];
  let clause = '';
  if (ownerScope) {
    params.push(ownerScope);
    clause = ` WHERE user_id = $${params.length}`;
  }
  const { rows } = await db._pool.query(
    `SELECT * FROM ai_scrape_jobs${clause} ORDER BY created_at DESC LIMIT $1`,
    params,
  );
  return res.json({ jobs: rows.map((row) => mapJob(row)) });
};

export const getAiScrapperJob = async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!UUID_RE.test(id)) return res.status(400).json({ message: 'Invalid job id.' });
  const job = await getAiScrapeJob(id);
  if (!job) return res.status(404).json({ message: 'AI scrape job not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(job.user_id || '') !== ownerScope) {
    return res.status(404).json({ message: 'AI scrape job not found.' });
  }
  return res.json({ job: mapJob(job, { includeResults: true }) });
};

export const createAiScrapperJob = async (req, res) => {
  try {
    const body = req.body || {};
    const businessType = cleanStr(body.businessType, 160);
    const state = cleanStr(body.state, 120);
    const district = cleanStr(body.district, 120);
    const city = cleanStr(body.city, 120);
    const targetCount = Math.min(100, Math.max(1, Math.trunc(Number(body.targetCount) || 10)));
    const folderId = cleanStr(body.folderId, 64);
    if (!businessType) return res.status(400).json({ message: 'Enter a business type to search for.' });
    if (!city) return res.status(400).json({ message: 'Select a city or area.' });
    if (!UUID_RE.test(folderId)) return res.status(400).json({ message: 'Select a folder to save the leads.' });

    const ownerScope = await extractorOwnerScope(req.user);
    const folderParams = [folderId];
    let folderClause = '';
    if (ownerScope) {
      folderParams.push(ownerScope);
      folderClause = ` AND owner_user_id = $${folderParams.length}`;
    }
    const folder = await db._pool.query(
      `SELECT id FROM extractor_folders WHERE id = $1::uuid AND workspace_id = 'default'${folderClause}`,
      folderParams,
    );
    if (!folder.rows[0]) return res.status(400).json({ message: 'The selected folder was not found.' });

    const geminiKeyId = cleanStr(body.geminiKeyId, 64);
    const useSystemGemini = body.useSystemGemini === true;
    if (geminiKeyId) {
      if (!UUID_RE.test(geminiKeyId)) return res.status(400).json({ message: 'Invalid Gemini key selection.' });
      const keyRow = await getUserGeminiKeyById(userIdOf(req), geminiKeyId);
      if (!keyRow) return res.status(400).json({ message: 'The selected Gemini API key was not found. Choose another saved key.' });
    }

    const job = await createAiScrapeJob({
      userId: userIdOf(req),
      userName: req.user?.name || req.user?.email || '',
      businessType,
      state,
      district,
      city,
      targetCount,
      folderId,
      geminiKeyId: geminiKeyId || null,
      useSystemGemini,
    });
    runAiScrapeJob(job.id).catch((error) => {
      console.error(`[ai-scrapper ${String(job.id).slice(0, 8)}]`, error?.message || error);
    });
    return res.status(201).json({ job: mapJob(job, { includeResults: true }) });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not start the AI scrape.' });
  }
};

export const deleteAiScrapperJob = async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!UUID_RE.test(id)) return res.status(400).json({ message: 'Invalid job id.' });
  const job = await getAiScrapeJob(id);
  if (!job) return res.status(404).json({ message: 'AI scrape job not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  if (ownerScope && String(job.user_id || '') !== ownerScope) {
    return res.status(404).json({ message: 'AI scrape job not found.' });
  }
  await db._pool.query('DELETE FROM ai_scrape_jobs WHERE id = $1::uuid', [id]);
  return res.json({ deleted: true, id });
};
