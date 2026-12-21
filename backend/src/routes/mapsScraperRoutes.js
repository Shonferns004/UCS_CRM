import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import { extractorOwnerScope } from '../utils/socialAccess.js';
import { emailValidationStatus } from '../extractor/emailValidator.js';
import {
  cancelJob,
  createJob,
  deleteJob,
  exportRows,
  getJob,
  getRows,
  getSummaryStats,
  listJobs,
  listLocations,
  saveToFolder,
} from '../controllers/mapsScraperController.js';

// In-process Google Maps scraper for the Social Media panel (and admins).
// No external engine: the worker runs inside this backend using headless Chrome.
const router = Router();
const guard = authenticateRole('super_admin', 'admin', 'social', 'digital');

// Live job state must never be served from browser/proxy cache (the CRM's global
// default is a 10 s private cache, which showed deleted jobs for a few seconds).
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  next();
});

const safe = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('maps-scraper api:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ message: err?.message || 'Internal error' });
  });

router.get('/summary', guard, safe(getSummaryStats));
router.get('/locations', guard, safe(listLocations));
router.get('/jobs', guard, safe(listJobs));
router.get('/emails/validate/status', guard, safe(async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  return res.json(await emailValidationStatus(ownerScope));
}));
router.post('/jobs', guard, safe(createJob));
router.get('/jobs/:id', guard, safe(getJob));
router.get('/jobs/:id/rows', guard, safe(getRows));
router.get('/jobs/:id/export', guard, safe(exportRows));
router.post('/jobs/:id/save-to-folder', guard, safe(saveToFolder));
router.post('/jobs/:id/cancel', guard, safe(cancelJob));
router.delete('/jobs/:id', guard, safe(deleteJob));

export default router;
