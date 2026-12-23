import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import {
  createAiScrapperJob,
  deleteAiScrapperConfig,
  deleteAiScrapperJob,
  getAiScrapperConfig,
  getAiScrapperJob,
  getAiScrapperSummary,
  listAiScrapeJobs,
  saveAiScrapperConfig,
} from '../controllers/aiScrapperController.js';

const router = Router();
const guard = authenticateRole('accounts', 'super_admin', 'admin', 'social', 'digital');

router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  next();
});

const safe = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('ai-scrapper api:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ message: err?.message || 'Internal error' });
  });

router.get('/config', guard, safe(getAiScrapperConfig));
router.put('/config', guard, safe(saveAiScrapperConfig));
router.delete('/config', guard, safe(deleteAiScrapperConfig));
router.delete('/config/:keyId', guard, safe(deleteAiScrapperConfig));
router.get('/summary', guard, safe(getAiScrapperSummary));
router.get('/jobs', guard, safe(listAiScrapeJobs));
router.post('/jobs', guard, safe(createAiScrapperJob));
router.get('/jobs/:id', guard, safe(getAiScrapperJob));
router.delete('/jobs/:id', guard, safe(deleteAiScrapperJob));

export default router;
