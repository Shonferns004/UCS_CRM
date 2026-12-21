import { Router } from 'express';
import { authenticateRole } from '../middleware/authMiddleware.js';
import {
  createFolder,
  deleteFolder,
  deleteFolderLead,
  exportFolderLeads,
  listFolderLeads,
  listFolders,
  listSubcategories,
  renameFolder,
} from '../controllers/mapsFolderController.js';

const router = Router();
const guard = authenticateRole('accounts', 'super_admin', 'social', 'digital');

// Folder lead lists change as scrapes auto-save and as leads are deleted; never
// let the browser/proxy show a stale saved list.
router.use((_req, res, next) => {
  res.set('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.set('Pragma', 'no-cache');
  next();
});

const safe = (fn) => (req, res, next) =>
  Promise.resolve(fn(req, res, next)).catch((err) => {
    console.error('maps folders api:', err?.message || err);
    if (!res.headersSent) res.status(500).json({ message: err?.message || 'Internal error' });
  });

router.get('/', guard, safe(listFolders));
router.post('/', guard, safe(createFolder));
router.get('/subcategories', guard, safe(listSubcategories));
router.get('/:id/leads/export', guard, safe(exportFolderLeads));
router.get('/:id/leads', guard, safe(listFolderLeads));
router.delete('/:id/leads/:leadId', guard, safe(deleteFolderLead));
router.patch('/:id', guard, safe(renameFolder));
router.delete('/:id', guard, safe(deleteFolder));

export default router;
