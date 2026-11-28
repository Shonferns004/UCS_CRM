import { Router } from 'express';
import db from '../config/db.js';
import { authenticate, authenticateRole } from '../middleware/authMiddleware.js';
import {
  ADMIN_ROLE_LIST,
  assignLead,
  ignoreLead,
  listLeads,
  stationsForNumber,
  syncAllGatewayChats,
} from '../services/whatsappChatScope.js';

// The admin-only Leads queue.
//
// A chat the automatic donor matcher could not place stays with `station = NULL`
// and is never shown to a station user. It appears here, below Plugins, and an
// admin assigns it to one of the stations that own the receiving number.
const router = Router();
const requireAdmin = authenticateRole(...ADMIN_ROLE_LIST);

router.use(authenticate, requireAdmin);

// GET /count — sidebar badge. Cheap: one indexed count.
router.get('/count', async (_req, res) => {
  try {
    const { rows } = await db._pool.query(
      `SELECT COUNT(*)::int AS total
         FROM whatsapp_chats
        WHERE station IS NULL
          AND is_group = false
          AND ignored_at IS NULL
          AND COALESCE(last_message_at, 0) > EXTRACT(EPOCH FROM now() - interval '2 days')::bigint`,
    );
    return res.json({ total: rows[0]?.total || 0 });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Could not count leads' });
  }
});

// POST /sync — pull every gateway session's chat list into the registry and try
// the donor matcher again. Returns what was scanned and any session that failed.
router.post('/sync', async (_req, res) => {
  try {
    const result = await syncAllGatewayChats();
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Could not sync WhatsApp chats' });
  }
});

// GET /stations?numberId= — the stations that own a number, for the assign dialog.
router.get('/stations', async (req, res) => {
  const numberId = String(req.query.numberId || '').trim();
  if (!numberId) return res.status(400).json({ message: 'numberId is required' });
  try {
    const stations = await stationsForNumber(numberId);
    return res.json({ stations });
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Could not load stations' });
  }
});

// GET / — unassigned chats, newest activity first.
router.get('/', async (req, res) => {
  try {
    const result = await listLeads({
      limit: req.query.limit,
      offset: req.query.offset,
      includeIgnored: String(req.query.includeIgnored || '') === '1',
      includeAll: String(req.query.all || '') === '1',
    });
    return res.json(result);
  } catch (error) {
    return res.status(500).json({ message: error.message || 'Could not load leads' });
  }
});

// POST /:id/assign — { ngoId, station }. The chat leaves this queue and appears
// in that station's inbox on its next chat-list poll.
router.post('/:id/assign', async (req, res) => {
  try {
    const chat = await assignLead({
      chatId: req.params.id,
      ngoId: req.body?.ngoId,
      station: req.body?.station,
      userId: req.user?.id || null,
    });
    return res.json({ chat });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message || 'Could not assign the lead' });
  }
});

// POST /:id/ignore — hide a chat that is not a real lead (spam, wrong number).
router.post('/:id/ignore', async (req, res) => {
  try {
    const chat = await ignoreLead({ chatId: req.params.id, ignored: req.body?.ignored !== false });
    return res.json({ chat });
  } catch (error) {
    return res.status(error.status || 500).json({ message: error.message || 'Could not update the lead' });
  }
});

export default router;
