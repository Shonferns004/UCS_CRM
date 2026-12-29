import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import {
  getLead,
  getOverview,
  listLeads,
  syncLeads,
} from '../controllers/socialMasterLeadsController.js';

// Category-wise Master Lead Database for the Social Panel. Shared by the whole
// social/digital team plus admins (same access pattern as social leads report).
const router = Router();
const team = authenticateRole('super_admin', 'admin', 'social', 'digital');

router.get('/overview', team, getOverview);
router.get('/', team, listLeads);
router.get('/:id', team, getLead);
router.post('/sync', team, syncLeads);

export default router;
