import { Router } from 'express';
import { authenticate } from '../middleware/authMiddleware.js';
import { requireSocialManager } from '../utils/socialAccess.js';
import {
  getAccess,
  getTeam,
  listAccessAccounts,
  setAccountMembers,
} from '../controllers/socialAccessController.js';

const router = Router();
router.use(authenticate);

router.get('/access', getAccess);

router.get('/team', requireSocialManager, getTeam);
router.get('/accounts', requireSocialManager, listAccessAccounts);
router.put('/accounts/:type/:id/members', requireSocialManager, setAccountMembers);

export default router;
