import { Router } from 'express';
import { trackEmailOpen } from '../controllers/bulkEmailController.js';

// Public open-tracking pixel embedded in bulk emails. No auth by design.
const router = Router();

router.get('/email-open/:logId', trackEmailOpen);

export default router;
