import { Router } from 'express';
import crypto from 'crypto';
import db from '../config/db.js';
import { authenticateRole } from '../middleware/authMiddleware.js';

// Media library for the AI responder: the operator uploads files (QR code, leaflet…)
// with a title, keywords and caption. The CRM keeps the bytes and hands the gateway a
// public token URL, plus a small index in the plugin config so the model can choose one.
const router = Router();
const requireAdmin = authenticateRole('master', 'super_admin', 'accounts', 'admin');

const IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/webp', 'image/gif']);
const MAX_BYTES = 4 * 1024 * 1024;

function gatewayConfig() {
  return {
    baseUrl: String(process.env.OPENWA_GATEWAY_URL || process.env.OPENWA_URL || '').replace(/\/+$/, ''),
    apiKey: String(process.env.OPENWA_GATEWAY_API_KEY || process.env.OPENWA_API_KEY || ''),
  };
}

function publicBase() {
  return (
    String(process.env.OPENWA_MEDIA_LIBRARY_BASE_URL || '').replace(/\/+$/, '') ||
    `http://127.0.0.1:${process.env.PORT || 5000}`
  );
}

function slugify(value) {
  return (
    String(value || '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 40) || 'file'
  );
}

function fileUrl(token) {
  return `${publicBase()}/api/openwa-media-library/file/${token}`;
}

/** The index the model sees. Keys are stable slugs; duplicates get a numeric suffix. */
function buildEntries(rows) {
  const used = new Set();
  return rows.map((row) => {
    let key = slugify(row.title);
    let suffix = 2;
    while (used.has(key)) {
      key = `${slugify(row.title)}-${suffix}`;
      suffix += 1;
    }
    used.add(key);
    return {
      key,
      title: row.title,
      keywords: row.keywords || '',
      caption: row.caption || '',
      type: IMAGE_TYPES.has(row.mime_type) ? 'image' : 'file',
      url: fileUrl(row.token),
    };
  });
}

/**
 * Write the library index into the AI responder's config, per NGO. A session only sees
 * files for the NGOs that number serves (plus files marked "all NGOs"); a number serving
 * BSCT never offers the MANN leaflet.
 */
async function injectLibrary() {
  const { baseUrl, apiKey } = gatewayConfig();
  if (!baseUrl) return { ok: false, message: 'OpenWA gateway is not configured' };
  const headers = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
    ...(apiKey ? { 'X-API-Key': apiKey } : {}),
  };
  try {
    const { rows } = await db._pool.query(
      'SELECT title, keywords, caption, mime_type, token, ngo_id FROM whatsapp_media_library ORDER BY created_at ASC',
    );

    const pluginResponse = await fetch(`${baseUrl}/api/plugins/ai-responder`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!pluginResponse.ok) return { ok: false, message: `Gateway answered ${pluginResponse.status}` };
    const plugin = await pluginResponse.json();
    const sessionConfig = plugin?.sessionConfig || {};

    // Base config: only "all NGOs" files. Per-session overrides add that number's NGOs.
    const globalEntries = buildEntries(rows.filter((row) => !row.ngo_id));
    const saveBase = await fetch(`${baseUrl}/api/plugins/ai-responder/config`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({
        config: { ...(plugin?.config || {}), mediaLibrary: JSON.stringify(globalEntries) },
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!saveBase.ok) return { ok: false, message: `Gateway answered ${saveBase.status}` };

    const { rows: numbers } = await db._pool.query(
      'SELECT id, session_id FROM whatsapp_numbers WHERE session_id IS NOT NULL',
    );
    const { effectiveStationRows } = await import('../services/whatsappTeams.js');
    for (const number of numbers) {
      let ngoIds = new Set();
      try {
        const pairs = await effectiveStationRows({ numberId: number.id });
        ngoIds = new Set(pairs.map((pair) => String(pair.ngo_id)));
      } catch {
        ngoIds = new Set();
      }
      const entries = buildEntries(
        rows.filter((row) => !row.ngo_id || ngoIds.has(String(row.ngo_id))),
      );
      const override = {
        ...(sessionConfig[number.session_id] || {}),
        mediaLibrary: JSON.stringify(entries),
      };
      await fetch(
        `${baseUrl}/api/plugins/ai-responder/config/${encodeURIComponent(number.session_id)}`,
        {
          method: 'PUT',
          headers,
          body: JSON.stringify({ config: override }),
          signal: AbortSignal.timeout(8000),
        },
      ).catch(() => undefined);
    }

    return { ok: true, count: rows.length };
  } catch (error) {
    return { ok: false, message: error?.message || 'Gateway unreachable' };
  }
}

// GET / — the library, with the same keys the model sees. `?ngoId=` filters one NGO.
router.get('/', requireAdmin, async (req, res) => {
  const filter = String(req.query.ngoId || '').trim();
  try {
    const { rows } = await db._pool.query(
      `SELECT m.id, m.title, m.keywords, m.caption, m.mime_type, m.file_name, m.token,
              m.ngo_id, n.name AS ngo_name, m.created_at
         FROM whatsapp_media_library m
         LEFT JOIN ngos n ON n.id = m.ngo_id
        ORDER BY m.created_at DESC`,
    );
    const visible = filter
      ? rows.filter((row) => !row.ngo_id || String(row.ngo_id) === filter)
      : rows;
    const keys = new Map(
      buildEntries([...visible].reverse()).map((entry) => [entry.url, entry.key]),
    );
    return res.json({
      items: visible.map((row) => ({
        id: row.id,
        key: keys.get(fileUrl(row.token)) || null,
        title: row.title,
        keywords: row.keywords,
        caption: row.caption,
        mimeType: row.mime_type,
        fileName: row.file_name,
        ngoId: row.ngo_id,
        ngoName: row.ngo_name,
        url: fileUrl(row.token),
        createdAt: row.created_at,
      })),
    });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not load the media library' });
  }
});

// POST / — upload one file as JSON base64 (the panel reads the file, no multipart needed).
router.post('/', requireAdmin, async (req, res) => {
  const title = String(req.body?.title || '').trim();
  const keywords = String(req.body?.keywords || '').trim().slice(0, 300) || null;
  const caption = String(req.body?.caption || '').trim().slice(0, 300) || null;
  const fileName = String(req.body?.fileName || '').trim().slice(0, 200) || null;
  const declared = String(req.body?.mimeType || '').trim().toLowerCase();
  const raw = String(req.body?.base64 || '').replace(/^data:[^;]+;base64,/, '');
  const ngoId = String(req.body?.ngoId || '').trim() || null;

  if (!title) return res.status(400).json({ message: 'A title is required (the model uses it to pick the file).' });
  if (!raw) return res.status(400).json({ message: 'No file was uploaded.' });
  if (ngoId) {
    const { data: ngo } = await db.from('ngos').select('id').eq('id', ngoId).maybeSingle();
    if (!ngo) return res.status(400).json({ message: 'Unknown NGO for this file.' });
  }

  let data;
  try {
    data = Buffer.from(raw, 'base64');
  } catch {
    return res.status(400).json({ message: 'The file could not be decoded.' });
  }
  if (!data.length) return res.status(400).json({ message: 'The file is empty.' });
  if (data.length > MAX_BYTES) {
    return res.status(413).json({ message: `That file is ${(data.length / 1048576).toFixed(1)} MB; the limit is 4 MB.` });
  }

  const mime = declared || sniffImageMime(data);
  if (!mime || !(IMAGE_TYPES.has(mime) || mime === 'application/pdf')) {
    return res.status(415).json({ message: 'Only PNG, JPEG, WEBP, GIF or PDF files are supported.' });
  }
  if (mime.startsWith('image/') && !declared) {
    return res.status(415).json({ message: 'Could not recognise that image type.' });
  }

  const token = crypto.randomBytes(24).toString('hex');
  try {
    const { rows } = await db._pool.query(
      `INSERT INTO whatsapp_media_library
         (token, title, keywords, caption, mime_type, file_name, data, created_by, ngo_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       RETURNING id, title, keywords, caption, mime_type, file_name, token, ngo_id, created_at`,
      [token, title, keywords, caption, mime, fileName, data, req.user?.id || null, ngoId],
    );
    const injected = await injectLibrary();
    return res.status(201).json({ item: { ...rows[0], url: fileUrl(token) }, injected });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not save the file' });
  }
});

// DELETE /:id — remove a file and refresh the model's index.
router.delete('/:id', requireAdmin, async (req, res) => {
  try {
    await db._pool.query('DELETE FROM whatsapp_media_library WHERE id = $1', [req.params.id]);
    const injected = await injectLibrary();
    return res.json({ success: true, injected });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not remove the file' });
  }
});

// GET /file/:token — the gateway (and the panel preview) fetches the bytes here. No CRM
// login: the token is unguessable and the URL is only handed to the plugin.
router.get('/file/:token', async (req, res) => {
  try {
    const { rows } = await db._pool.query(
      'SELECT mime_type, data FROM whatsapp_media_library WHERE token = $1 LIMIT 1',
      [String(req.params.token || '')],
    );
    if (!rows[0]) return res.status(404).end();
    res.setHeader('Content-Type', rows[0].mime_type);
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.send(rows[0].data);
  } catch {
    return res.status(500).end();
  }
});

function sniffImageMime(buffer) {
  if (buffer.length > 8 && buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return 'image/png';
  }
  if (buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'image/jpeg';
  if (buffer.length > 12 && buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') {
    return 'image/webp';
  }
  if (buffer.length > 6 && buffer.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buffer.length > 4 && buffer.toString('ascii', 0, 4) === '%PDF') return 'application/pdf';
  return '';
}

export default router;
