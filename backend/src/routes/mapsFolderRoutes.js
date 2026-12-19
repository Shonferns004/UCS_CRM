import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import { createFolder, deleteFolder, listFolderLeads, listFolders, listSubcategories, renameFolder } from '../controllers/mapsFolderController.js';

const router = Router();
const guard = authenticateRole('accounts', 'super_admin', 'social', 'digital');

const safe = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('maps folders api:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ message: err?.message || 'Internal error' });
  });

router.get('/', guard, safe(listFolders));
router.post('/', guard, safe(createFolder));
router.get('/:id/leads', guard, safe(listFolderLeads));
router.patch('/:id', guard, safe(renameFolder));
router.delete('/:id', guard, safe(deleteFolder));
router.get('/subcategories', guard, safe(listSubcategories));

export default router;
