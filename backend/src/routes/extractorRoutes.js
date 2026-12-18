import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import {
  collectCaptures,
  deleteBatch,
  deleteLead,
  downloadExtension,
  exportLeads,
  addAiKeyword,
  addAiKeywordsBulk,
  deleteAiKeyword,
  getAiSettings,
  leadStats,
  listBatches,
  listCategories,
  listLeads,
  runAiTagging,
  status,
  targetProgress,
  suggestExtractorSearches,
  updateLead,
} from '../controllers/extractorController.js';
import {
  cancelRun,
  createRun,
  deleteRun,
  finishRun,
  getRun,
  heartbeatRun,
  listRuns,
  pollRun,
  releaseRun,
  updateProgress,
} from '../controllers/extractorRunsController.js';
import {
  discover,
  saveDiscovered,
} from '../controllers/extractorDiscoverController.js';
import {
  emailStatus,
  emailValidationStatusController,
  findEmails,
  validateEmails,
} from '../controllers/extractorEmailController.js';
import { extractorReport } from '../controllers/extractorReportController.js';
import {
  createFolder,
  deleteFolder,
  exportFolderXlsx,
  getFolderMembers,
  listFolders,
  listSubcategories,
  renameFolder,
  setFolderMembers,
} from '../controllers/extractorFolderController.js';
import {
  phoneValidationStats,
  validatePhoneNumbers,
} from '../controllers/extractorPhoneController.js';

const router = Router();
const guard = authenticateRole('accounts', 'super_admin', 'social', 'digital');

/**
 * Express 4 does not catch rejected async handlers: one DB or OSM failure
 * would take the whole API down. New extractor endpoints are wrapped so a
 * failure becomes a JSON 500 instead.
 */
const safe = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('extractor api:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ message: err?.message || 'Internal error' });
  });

// Capture ingest (called by the Chrome extension with the user's CRM token).
router.post('/captures/batch', guard, safe(collectCaptures));

// Capture runs: queued from the panel, claimed and driven by the extension.
// `/runs/poll` must come before `/runs/:id` so Express does not treat "poll"
// as an id.
router.post('/runs/poll', guard, safe(pollRun));
router.post('/runs/:id/heartbeat', guard, safe(heartbeatRun));
router.post('/runs/:id/progress', guard, safe(updateProgress));
router.post('/runs/:id/release', guard, safe(releaseRun));
router.post('/runs/:id/finish', guard, safe(finishRun));
router.get('/runs', guard, safe(listRuns));
router.post('/runs', guard, safe(createRun));
router.get('/runs/:id', guard, safe(getRun));
router.post('/runs/:id/cancel', guard, safe(cancelRun));
router.delete('/runs/:id', guard, safe(deleteRun));

// Lead folders: create/select during capture, filter leads, download Excel.
router.get('/folders', guard, safe(listFolders));
router.get('/subcategories', guard, safe(listSubcategories));
router.post('/folders', guard, safe(createFolder));
router.patch('/folders/:id', guard, safe(renameFolder));
router.get('/folders/:id/members', guard, safe(getFolderMembers));
router.put('/folders/:id/members', guard, safe(setFolderMembers));
router.get('/folders/:id/export.xlsx', guard, safe(exportFolderXlsx));
router.delete('/folders/:id', guard, safe(deleteFolder));

// Extractor activity report (runs, keywords, unique contacts, email sends).
router.get('/report', guard, safe(extractorReport));

// Auto-run helpers: valid email / WhatsApp-valid counts since run start, and
// next search suggestions while a stop-at target is still not reached.
router.get('/target-progress', guard, safe(targetProgress));
router.post('/ai/suggest-searches', guard, safe(suggestExtractorSearches));

// WhatsApp number validation: checks every lead phone against Meta contacts.
router.get('/phones/validation', guard, safe(phoneValidationStats));
router.post('/phones/validate', guard, safe(validatePhoneNumbers));

// Website email finder: fills missing emails from the lead's own website.
router.get('/emails/status', guard, safe(emailStatus));
router.post('/emails/find', guard, safe(findEmails));
router.get('/emails/validate/status', guard, safe(emailValidationStatusController));
router.post('/emails/validate', guard, safe(validateEmails));

// Free OpenStreetMap discovery (no key, no billing).
router.get('/discover', guard, safe(discover));
router.post('/discover/save', guard, safe(saveDiscovered));

// Reads for the Accounts panel.
router.get('/leads', guard, listLeads);
router.get('/leads/stats', guard, leadStats);
router.get('/leads/categories', guard, listCategories);
router.get('/leads/export', guard, exportLeads);
router.patch('/leads/:id', guard, updateLead);
router.delete('/leads/:id', guard, deleteLead);

router.get('/batches', guard, listBatches);
router.delete('/batches/:batchId', guard, deleteBatch);

// AI tagging: vocabulary, queue counts and manual runs.
router.get('/ai/settings', guard, getAiSettings);
router.post('/ai/keywords', guard, addAiKeyword);
router.post('/ai/keywords/bulk', guard, addAiKeywordsBulk);
router.delete('/ai/keywords/:id', guard, deleteAiKeyword);
router.post('/ai/run', guard, runAiTagging);

// Extension package + health.
router.get('/extension.zip', guard, downloadExtension);
router.get('/status', guard, status);
// The extension's "Test connection" probes without needing panel semantics.
router.get('/health', guard, status);

export default router;
