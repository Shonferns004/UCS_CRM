import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import {
  listCompanies,
  createCompany,
  updateCompany,
  deleteCompany,
  listSocialNgos,
  createSocialNgo,
  updateSocialNgo,
  deleteSocialNgo,
} from '../controllers/socialSettingsController.js';

const router = Router();
const guard = authenticateRole('accounts', 'admin', 'super_admin', 'social', 'digital');

router.get('/companies', guard, listCompanies);
router.post('/companies', guard, createCompany);
router.put('/companies/:id', guard, updateCompany);
router.delete('/companies/:id', guard, deleteCompany);

router.get('/ngos', guard, listSocialNgos);
router.post('/ngos', guard, createSocialNgo);
router.put('/ngos/:id', guard, updateSocialNgo);
router.delete('/ngos/:id', guard, deleteSocialNgo);

export default router;
