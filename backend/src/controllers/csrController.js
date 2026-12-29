import {
  createDraft,
  deleteDraft,
  getProfile,
  getReportById,
  getReportWithDrafts,
  listAllDrafts,
  listRankedReports,
  syncIndexToDb,
  updateDraft,
  updateProfile,
} from '../csr/store.js';
import { generateDraftContent, isDraftAiConfigured } from '../csr/drafts.js';
import { enrichMissingEmails } from '../csr/emails.js';
import { getDiscoveryJob, startDiscovery } from '../csr/runner.js';
import { ownerIdOf } from '../utils/socialAccess.js';
import {
  getScreenerEmailJob,
  getScreenerJob,
  getScreenerOverview,
  getScreenerSummary,
  saveScreenerCompaniesToFolder,
  startScreenerEmailEnrichment,
  startScreenerSync,
  stopScreenerEmailJob,
  stopScreenerSync,
} from '../csr/screener.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value);
}

function errorMessage(error) {
  return error?.message || 'Unexpected error';
}

/** GET /api/csr/overview — syncs the local index, then returns profile + ranked reports + job state. */
export const overview = async (req, res) => {
  try {
    let syncResult = null;
    let syncError = null;
    try {
      syncResult = await syncIndexToDb();
    } catch (err) {
      syncError = errorMessage(err);
    }
    const { profile, ranked } = await listRankedReports();
    return res.json({
      profile,
      ranked,
      sync: syncResult,
      syncError,
      discovery: getDiscoveryJob(),
      ai: {
        configured: isDraftAiConfigured(),
        model: String(process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim(),
      },
    });
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** GET /api/csr/profile */
export const fetchProfile = async (req, res) => {
  try {
    return res.json(await getProfile());
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** PUT /api/csr/profile */
export const saveProfile = async (req, res) => {
  try {
    const { ngo_name, sectors, states } = req.body || {};
    if (ngo_name !== undefined && typeof ngo_name !== 'string') {
      return res.status(400).json({ message: 'ngo_name must be a string' });
    }
    if (sectors !== undefined && !Array.isArray(sectors)) {
      return res.status(400).json({ message: 'sectors must be an array' });
    }
    if (states !== undefined && !Array.isArray(states)) {
      return res.status(400).json({ message: 'states must be an array' });
    }
    return res.json(await updateProfile({ ngo_name, sectors, states }));
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** POST /api/csr/sync */
export const syncReports = async (req, res) => {
  try {
    return res.json(await syncIndexToDb());
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** POST /api/csr/discover */
export const discover = async (req, res) => {
  try {
    const { maxQueries, maxCompanies } = req.body || {};
    const result = startDiscovery({ maxQueries, maxCompanies });
    return res.status(result.started ? 202 : 200).json(result);
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** GET /api/csr/discover/status */
export const discoverStatus = async (req, res) => {
  return res.json(getDiscoveryJob());
};

/** GET /api/csr/reports/:id */
export const getReport = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return res.status(400).json({ message: 'Invalid report id' });
    const data = await getReportWithDrafts(req.params.id);
    if (!data) return res.status(404).json({ message: 'Report not found' });
    return res.json(data);
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

// Screener pools are private per user: every screener endpoint is scoped to the
// signed-in user's own id (super_admin is id 0 -> "0").
const callerOwnerId = (req) => ownerIdOf(req.user) || '';

/** GET /api/csr/screener — the caller's own scraped companies + their summary + their job. */
export const screenerOverview = async (req, res) => {
  try {
    return res.json(await getScreenerOverview({ ownerUserId: callerOwnerId(req) }));
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** POST /api/csr/screener/sync — start the caller's own Screener scan (limit 0 = all from sitemap).
 *  `folderId` selects the destination folder: results auto-save there after the scan. */
export const screenerSync = async (req, res) => {
  try {
    const { limit, refreshDays, folderId } = req.body || {};
    const result = await startScreenerSync({
      limit,
      refreshDays,
      folderId,
      ownerUserId: callerOwnerId(req),
      user: req.user,
    });
    return res.status(result.started ? 202 : 200).json(result);
  } catch (error) {
    return res.status(error?.status || 500).json({ message: errorMessage(error) });
  }
};

/** GET /api/csr/screener/status — caller's live job state + their live summary counts. */
export const screenerStatus = async (req, res) => {
  try {
    const owner = callerOwnerId(req);
    const [job, summary] = await Promise.all([
      Promise.resolve(getScreenerJob(owner)),
      getScreenerSummary(owner),
    ]);
    return res.json({ ...job, summary });
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** POST /api/csr/screener/stop */
export const screenerStop = async (req, res) => {
  const owner = callerOwnerId(req);
  return res.json({ stopped: stopScreenerSync(owner), job: getScreenerJob(owner) });
};

/** POST /api/csr/screener/emails — start website email lookup for the caller's own eligible/soon companies. */
export const screenerEmailsStart = async (req, res) => {
  try {
    const { limit, recheck } = req.body || {};
    const result = startScreenerEmailEnrichment({ limit, recheck, ownerUserId: callerOwnerId(req) });
    return res.status(result.started ? 202 : 200).json(result);
  } catch (error) {
    return res.status(error?.status || 500).json({ message: errorMessage(error) });
  }
};

/** GET /api/csr/screener/emails/status */
export const screenerEmailsStatus = async (req, res) => {
  return res.json(getScreenerEmailJob(callerOwnerId(req)));
};

/** POST /api/csr/screener/emails/stop */
export const screenerEmailsStop = async (req, res) => {
  const owner = callerOwnerId(req);
  return res.json({ stopped: stopScreenerEmailJob(owner), job: getScreenerEmailJob(owner) });
};

/** POST /api/csr/screener/folders/save — save eligible/soon companies into an extractor folder for Bulk Email / WhatsApp. */
export const screenerSaveToFolder = async (req, res) => {
  try {
    const { folderId, folderName, ids, scope } = req.body || {};
    const result = await saveScreenerCompaniesToFolder({
      folderId,
      folderName,
      ids,
      scope,
      user: req.user,
    });
    return res.json(result);
  } catch (error) {
    return res.status(error?.status || 500).json({ message: errorMessage(error) });
  }
};

/** POST /api/csr/enrich-emails — scan company websites for missing contact emails. */
export const enrichEmailsHandler = async (req, res) => {
  try {
    const rawLimit = Number(req.body?.limit);
    const limit = Number.isFinite(rawLimit) ? Math.max(1, Math.min(50, Math.round(rawLimit))) : 25;
    const result = await enrichMissingEmails({ limit });
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** GET /api/csr/drafts — every generated email/proposal draft with company info. */
export const listDraftsHandler = async (req, res) => {
  try {
    return res.json({ drafts: await listAllDrafts() });
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** POST /api/csr/reports/:id/draft — generates an email or proposal draft with Gemini. */
export const createDraftHandler = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return res.status(400).json({ message: 'Invalid report id' });
    const type = String(req.body?.type || 'email').toLowerCase();
    if (!['email', 'proposal'].includes(type)) {
      return res.status(400).json({ message: "type must be 'email' or 'proposal'" });
    }
    if (!isDraftAiConfigured()) {
      return res.status(503).json({ message: 'GEMINI_API_KEY is not configured in backend/.env' });
    }
    const report = await getReportById(req.params.id);
    if (!report) return res.status(404).json({ message: 'Report not found' });

    const profile = await getProfile();
    const input = {
      projectName: req.body?.projectName,
      projectSummary: req.body?.projectSummary,
      askAmount: req.body?.askAmount,
      contactName: req.body?.contactName,
      contactEmail: req.body?.contactEmail,
      contactPhone: req.body?.contactPhone,
    };
    const content = await generateDraftContent({ type, report, profile, input });
    const draft = await createDraft({
      report_id: report.id,
      type,
      subject: content.subject,
      body: content.body,
      meta: { input, model: String(process.env.GEMINI_MODEL || 'gemini-3.1-flash-lite').trim() },
    });
    return res.status(201).json({ draft });
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** PUT /api/csr/drafts/:id */
export const updateDraftHandler = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return res.status(400).json({ message: 'Invalid draft id' });
    const { subject, body, status } = req.body || {};
    if (body !== undefined && typeof body !== 'string') {
      return res.status(400).json({ message: 'body must be a string' });
    }
    if (subject !== undefined && typeof subject !== 'string') {
      return res.status(400).json({ message: 'subject must be a string' });
    }
    const draft = await updateDraft(req.params.id, { subject, body, status });
    if (!draft) return res.status(404).json({ message: 'Draft not found' });
    return res.json({ draft });
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};

/** DELETE /api/csr/drafts/:id */
export const deleteDraftHandler = async (req, res) => {
  try {
    if (!isUuid(req.params.id)) return res.status(400).json({ message: 'Invalid draft id' });
    const removed = await deleteDraft(req.params.id);
    if (!removed) return res.status(404).json({ message: 'Draft not found' });
    return res.json({ message: 'Draft deleted' });
  } catch (error) {
    return res.status(500).json({ message: errorMessage(error) });
  }
};
