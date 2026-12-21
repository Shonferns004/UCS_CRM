import ExcelJS from 'exceljs';
import db from '../config/db.js';
import {
  extractorOwnerScope,
  folderVisibilitySql,
  leadVisibilitySql,
  ownerIdOf,
} from '../utils/socialAccess.js';
import { csvSafe } from '../maps-scraper/parse.js';

const WORKSPACE = 'default';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function cleanName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function mapFolder(row, { canManage = true } = {}) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    leadCount: Number(row.lead_count) || 0,
    ownerId: row.owner_user_id || null,
    ownerName: row.owner_name || null,
    createdBy: row.created_by || null,
    sharedCount: Number(row.shared_count) || 0,
    canManage: canManage === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const listFolders = async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  // Digital admin / head / admins see every folder; team members see only
  // folders they created themselves.
  const params = [WORKSPACE];
  let folderClause = '';
  if (ownerScope) {
    params.push(ownerScope);
    folderClause = ` AND f.owner_user_id = $${params.length}`;
  }
  const { rows } = await db._pool.query(
    `SELECT f.id, f.name, f.created_by, f.owner_user_id, f.created_at, f.updated_at,
            w.name AS owner_name,
            (SELECT COUNT(*)::int FROM extractor_folder_members fm WHERE fm.folder_id = f.id) AS shared_count,
            COUNT(l.id)::int AS lead_count
       FROM extractor_folders f
       LEFT JOIN workers w ON w.id::text = f.owner_user_id
       LEFT JOIN extractor_leads l
         ON l.folder_id = f.id AND l.workspace_id = f.workspace_id
      WHERE f.workspace_id = $1${folderClause}
      GROUP BY f.id, w.name
      ORDER BY f.created_at DESC, f.id DESC`,
    params,
  );
  return res.json({
    folders: rows.map((row) => mapFolder(row, {
      canManage: !ownerScope || String(row.owner_user_id || '') === ownerScope,
    })),
  });
};

function cleanCategory(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

async function getVisibleFolder(req, res, { notFound = 'Folder not found.' } = {}) {
  const id = String(req.params.id || '').trim();
  if (!UUID_RE.test(id)) {
    res.status(400).json({ message: 'Invalid folder id.' });
    return null;
  }
  const folderRes = await db._pool.query(
    `SELECT f.id, f.name, f.owner_user_id, w.name AS owner_name,
            (SELECT COUNT(*)::int FROM extractor_leads l
              WHERE l.folder_id = f.id AND l.workspace_id = f.workspace_id) AS lead_count
       FROM extractor_folders f
       LEFT JOIN workers w ON w.id::text = f.owner_user_id
      WHERE f.id = $1 AND f.workspace_id = $2`,
    [id, WORKSPACE],
  );
  const folder = folderRes.rows[0];
  const viewerScope = await extractorOwnerScope(req.user);
  if (!folder || (viewerScope && String(folder.owner_user_id || '') !== viewerScope)) {
    res.status(404).json({ message: notFound });
    return null;
  }
  return { folder, viewerScope };
}

function cleanSearch(value) {
  return String(value || '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120);
}

function folderLeadWhere(folderId, viewerScope, category = '', search = '') {
  const params = [folderId, WORKSPACE];
  let clause = 'folder_id = $1 AND workspace_id = $2';
  if (viewerScope) {
    params.push(viewerScope);
    clause += ` AND ${leadVisibilitySql('', `$${params.length}`)}`;
  }
  if (category) {
    params.push(category);
    clause += ` AND COALESCE(NULLIF(BTRIM(category_label), ''), 'Uncategorized') = $${params.length}`;
  }
  if (search) {
    params.push(`%${search.replace(/[%_\\]/g, '\\$&')}%`);
    const p = `$${params.length}`;
    clause += ` AND (COALESCE(display_name, '') ILIKE ${p} OR COALESCE(phone_e164, '') ILIKE ${p}
      OR COALESCE(phone_raw, '') ILIKE ${p} OR COALESCE(email, '') ILIKE ${p}
      OR COALESCE(category_label, '') ILIKE ${p} OR COALESCE(address, '') ILIKE ${p}
      OR COALESCE(website, '') ILIKE ${p})`;
  }
  return { clause, params };
}

export const listFolderLeads = async (req, res) => {
  const visible = await getVisibleFolder(req, res);
  if (!visible) return undefined;
  const { folder, viewerScope } = visible;
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 200));
  const category = cleanCategory(req.query.category);
  const search = cleanSearch(req.query.search);
  const baseWhere = folderLeadWhere(folder.id, viewerScope);
  const filteredWhere = folderLeadWhere(folder.id, viewerScope, category, search);
  const leadsParams = [...filteredWhere.params, limit];
  const [leadsRes, catsRes, allRes] = await Promise.all([
    db._pool.query(
      `SELECT id, display_name, phone_e164, phone_raw, email, email_valid, email_status,
              whatsapp_valid, website, category_label, address, captured_at,
              COUNT(*) OVER()::int AS total_count
         FROM extractor_leads
        WHERE ${filteredWhere.clause}
        ORDER BY captured_at DESC NULLS LAST, created_at DESC
        LIMIT $${leadsParams.length}`,
      leadsParams,
    ),
    db._pool.query(
      `SELECT COALESCE(NULLIF(BTRIM(category_label), ''), 'Uncategorized') AS name,
              COUNT(*)::int AS count
         FROM extractor_leads
        WHERE ${baseWhere.clause}
        GROUP BY 1
        ORDER BY count DESC, name ASC`,
      baseWhere.params,
    ),
    db._pool.query(
      `SELECT COUNT(*)::int AS n FROM extractor_leads WHERE ${baseWhere.clause}`,
      baseWhere.params,
    ),
  ]);
  const { rows } = leadsRes;
  return res.json({
    folder: mapFolder({ ...folder, created_at: null, updated_at: null, created_by: null }, { canManage: !viewerScope || String(folder.owner_user_id || '') === viewerScope }),
    total: rows[0]?.total_count || 0,
    allTotal: allRes.rows[0]?.n || 0,
    category: category || '',
    search: search || '',
    categories: catsRes.rows.map((row) => ({ name: row.name, count: Number(row.count) || 0 })),
    leads: rows.map((r) => ({
      id: r.id,
      name: r.display_name || '',
      phone: r.phone_e164 || r.phone_raw || '',
      email: r.email || '',
      emailValid: r.email_valid,
      emailStatus: r.email_status || '',
      whatsappValid: r.whatsapp_valid,
      website: r.website || '',
      category: r.category_label || '',
      address: r.address || '',
      capturedAt: r.captured_at || null,
    })),
  });
};

export const deleteFolderLead = async (req, res) => {
  const visible = await getVisibleFolder(req, res);
  if (!visible) return undefined;
  const leadId = String(req.params.leadId || '').trim();
  if (!UUID_RE.test(leadId)) return res.status(400).json({ message: 'Invalid lead id.' });
  const { folder, viewerScope } = visible;
  const where = folderLeadWhere(folder.id, viewerScope);
  const params = [leadId, ...where.params];
  const clause = where.clause.replace(/\$(\d+)/g, (_, n) => `$${Number(n) + 1}`);
  const deleted = await db._pool.query(
    `DELETE FROM extractor_leads WHERE id = $1 AND ${clause} RETURNING id`,
    params,
  );
  if (!deleted.rows[0]) return res.status(404).json({ message: 'Lead not found in this folder.' });
  return res.json({ deleted: true, leadId: deleted.rows[0].id, folderId: folder.id });
};

export const exportFolderLeads = async (req, res) => {
  const visible = await getVisibleFolder(req, res);
  if (!visible) return undefined;
  const { folder, viewerScope } = visible;
  const category = cleanCategory(req.query.category);
  const search = cleanSearch(req.query.search);
  const where = folderLeadWhere(folder.id, viewerScope, category, search);
  const { rows } = await db._pool.query(
    `SELECT display_name, phone_e164, phone_raw, whatsapp_valid, email, email_valid,
            email_status, website, category_label, address, captured_at
       FROM extractor_leads
      WHERE ${where.clause}
      ORDER BY captured_at DESC NULLS LAST, created_at DESC`,
    where.params,
  );
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UCS CRM';
  workbook.created = new Date();
  const sheet = workbook.addWorksheet('Folder Leads');
  sheet.columns = [
    { header: 'Business name', key: 'name', width: 34 },
    { header: 'Phone', key: 'phone', width: 18 },
    { header: 'WhatsApp', key: 'whatsapp', width: 14 },
    { header: 'Email', key: 'email', width: 30 },
    { header: 'Email valid', key: 'emailValid', width: 14 },
    { header: 'Website', key: 'website', width: 30 },
    { header: 'Category', key: 'category', width: 24 },
    { header: 'Address', key: 'address', width: 42 },
  ];
  for (const row of rows) {
    sheet.addRow({
      name: csvSafe(row.display_name || ''),
      phone: csvSafe(row.phone_e164 || row.phone_raw || ''),
      whatsapp: row.whatsapp_valid === true ? 'Valid' : row.whatsapp_valid === false ? 'Not on WA' : 'Pending',
      email: csvSafe(row.email || ''),
      emailValid: row.email_valid === true ? 'Valid' : row.email_valid === false ? 'Invalid' : 'Pending',
      website: csvSafe(row.website || ''),
      category: csvSafe(row.category_label || ''),
      address: csvSafe(row.address || ''),
    });
  }
  sheet.getRow(1).font = { bold: true };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  const buffer = await workbook.xlsx.writeBuffer();
  const base = `folder-${String(folder.name || 'leads').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50) || 'leads'}-${String(folder.id).slice(0, 8)}`;
  const filename = `${category ? `${base}-${category.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || 'category'}` : base}.xlsx`;
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  return res.send(Buffer.from(buffer));
};

export const listSubcategories = async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  const folderId = String(req.query.folderId || '').trim();
  const params = [WORKSPACE];
  let where = `workspace_id = $1 AND category_label IS NOT NULL AND btrim(category_label) <> ''`;
  if (folderId === 'none') {
    where += ' AND folder_id IS NULL';
  } else if (folderId && UUID_RE.test(folderId)) {
    params.push(folderId);
    where += ` AND folder_id = $${params.length}`;
  }
  if (ownerScope) {
    params.push(ownerScope);
    where += ` AND ${leadVisibilitySql('', `$${params.length}`)}`;
  }
  const { rows } = await db._pool.query(
    `SELECT category_label AS name, COUNT(*)::int AS count
       FROM extractor_leads
      WHERE ${where}
      GROUP BY category_label
      ORDER BY count DESC, category_label ASC`,
    params,
  );
  return res.json({
    subcategories: rows.map((row) => ({ name: row.name, count: Number(row.count) || 0 })),
  });
};

export const createFolder = async (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ message: 'Folder name is required.' });
  const ownerId = ownerIdOf(req.user);
  try {
    const { rows } = await db._pool.query(
      `INSERT INTO extractor_folders (workspace_id, name, created_by, owner_user_id)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, created_by, owner_user_id, created_at, updated_at`,
      [WORKSPACE, name, req.user?.email || req.user?.name || null, ownerId],
    );
    return res.status(201).json({ folder: mapFolder({ ...rows[0], lead_count: 0 }) });
  } catch (error) {
    if (error?.code === '23505') {
      return res.status(409).json({ message: `You already have a folder named "${name}".` });
    }
    return res.status(500).json({ message: error?.message || 'Could not create the folder.' });
  }
};

export const renameFolder = async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!UUID_RE.test(id)) return res.status(400).json({ message: 'Invalid folder id.' });
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ message: 'Folder name is required.' });
  const ownerScope = await extractorOwnerScope(req.user);
  try {
    const found = await db._pool.query(
      'SELECT id, owner_user_id FROM extractor_folders WHERE id = $1 AND workspace_id = $2',
      [id, WORKSPACE],
    );
    const folder = found.rows[0];
    if (!folder) return res.status(404).json({ message: 'Folder not found.' });
    if (ownerScope && String(folder.owner_user_id || '') !== ownerScope) {
      return res.status(403).json({ message: 'You can only rename your own folders.' });
    }
    const updated = await db._pool.query(
      `UPDATE extractor_folders
          SET name = $2, updated_at = NOW()
        WHERE id = $1 AND workspace_id = $3
        RETURNING id, name, created_by, owner_user_id, created_at, updated_at`,
      [id, name, WORKSPACE],
    );
    const { rows } = await db._pool.query(
      `SELECT f.id, f.name, f.created_by, f.owner_user_id, f.created_at, f.updated_at,
              w.name AS owner_name,
              (SELECT COUNT(*)::int FROM extractor_folder_members fm WHERE fm.folder_id = f.id) AS shared_count,
              (SELECT COUNT(*)::int FROM extractor_leads l WHERE l.folder_id = f.id AND l.workspace_id = f.workspace_id) AS lead_count
         FROM extractor_folders f
         LEFT JOIN workers w ON w.id::text = f.owner_user_id
        WHERE f.id = $1`,
      [updated.rows[0].id],
    );
    return res.json({ folder: mapFolder(rows[0], { canManage: true }) });
  } catch (error) {
    if (error?.code === '23505') {
      return res.status(409).json({ message: `You already have a folder named "${name}".` });
    }
    return res.status(500).json({ message: error?.message || 'Could not rename the folder.' });
  }
};

export const deleteFolder = async (req, res) => {
  const id = String(req.params.id || '').trim();
  if (!UUID_RE.test(id)) return res.status(400).json({ message: 'Invalid folder id.' });
  const ownerScope = await extractorOwnerScope(req.user);
  let client = null;
  try {
    const found = await db._pool.query(
      'SELECT id, name, owner_user_id FROM extractor_folders WHERE id = $1 AND workspace_id = $2',
      [id, WORKSPACE],
    );
    const folder = found.rows[0];
    if (!folder) return res.status(404).json({ message: 'Folder not found.' });
    if (ownerScope && String(folder.owner_user_id || '') !== ownerScope) {
      return res.status(403).json({ message: 'You can only delete your own folders.' });
    }
    const active = await db._pool.query(
      `SELECT COUNT(*)::int AS n FROM maps_scrape_jobs
        WHERE target_folder_id = $1 AND status IN ('pending', 'working')`,
      [id],
    );
    if ((active.rows[0]?.n || 0) > 0) {
      return res.status(409).json({ message: 'A scrape is still running into this folder. Wait for it to finish or stop it before deleting.' });
    }
    client = await db._pool.connect();
    await client.query('BEGIN');
    const removedLeads = await client.query(
      'DELETE FROM extractor_leads WHERE folder_id = $1 AND workspace_id = $2',
      [id, WORKSPACE],
    );
    await client.query(
      `UPDATE maps_scrape_jobs
          SET target_folder_id = NULL, saved_folder_id = NULL
        WHERE target_folder_id = $1 OR saved_folder_id = $1`,
      [id],
    );
    await client.query('DELETE FROM extractor_folders WHERE id = $1 AND workspace_id = $2', [id, WORKSPACE]);
    await client.query('COMMIT');
    return res.json({
      deleted: true,
      folderId: id,
      folderName: folder.name,
      leadsDeleted: removedLeads.rowCount || 0,
    });
  } catch (error) {
    if (client) { try { await client.query('ROLLBACK'); } catch { /* ignore */ } }
    return res.status(500).json({ message: error?.message || 'Could not delete the folder.' });
  } finally {
    if (client) client.release();
  }
};
