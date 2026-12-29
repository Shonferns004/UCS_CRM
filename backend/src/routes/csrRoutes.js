import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import {
  createDraftHandler,
  deleteDraftHandler,
  discover,
  discoverStatus,
  enrichEmailsHandler,
  fetchProfile,
  getReport,
  listDraftsHandler,
  overview,
  saveProfile,
  screenerEmailsStart,
  screenerEmailsStatus,
  screenerEmailsStop,
  screenerOverview,
  screenerSaveToFolder,
  screenerStatus,
  screenerStop,
  screenerSync,
  syncReports,
  updateDraftHandler,
} from '../controllers/csrController.js';

const router = Router();
const guard = authenticateRole('accounts', 'super_admin', 'admin', 'social', 'digital');

router.get('/overview', guard, overview);
router.get('/profile', guard, fetchProfile);
router.put('/profile', guard, saveProfile);
router.post('/sync', guard, syncReports);
router.post('/discover', guard, discover);
router.get('/discover/status', guard, discoverStatus);
router.post('/enrich-emails', guard, enrichEmailsHandler);
router.get('/screener', guard, screenerOverview);
router.post('/screener/sync', guard, screenerSync);
router.get('/screener/status', guard, screenerStatus);
router.post('/screener/stop', guard, screenerStop);
router.post('/screener/emails', guard, screenerEmailsStart);
router.get('/screener/emails/status', guard, screenerEmailsStatus);
router.post('/screener/emails/stop', guard, screenerEmailsStop);
router.post('/screener/folders/save', guard, screenerSaveToFolder);
router.get('/reports/:id', guard, getReport);
router.get('/drafts', guard, listDraftsHandler);
router.post('/reports/:id/draft', guard, createDraftHandler);
router.put('/drafts/:id', guard, updateDraftHandler);
router.delete('/drafts/:id', guard, deleteDraftHandler);

export default router;
