import ExcelJS from 'exceljs';
import db from '../config/db.js';
import {
  extractorOwnerScope,
  folderVisibilitySql,
  leadVisibilitySql,
  ownerIdOf,
} from '../utils/socialAccess.js';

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

async function loadTeamMembers() {
  const { rows } = await db._pool.query(`
    SELECT id::text AS id, name, email, login_id, department
      FROM workers
     WHERE is_active IS NOT FALSE
       AND COALESCE(employment_status, 'active') <> 'terminated'
       AND COALESCE(is_digital_head, FALSE) = FALSE
       AND (
         lower(COALESCE(department, '')) LIKE '%social%'
         OR lower(COALESCE(department, '')) LIKE '%media%'
         OR lower(COALESCE(department, '')) LIKE '%digital%'
       )
       AND lower(COALESCE(department, '')) NOT LIKE '%develop%'
     ORDER BY name ASC
  `);
  const members = rows.map((row) => ({
    id: String(row.id),
    name: row.name || row.email || row.login_id || 'Team member',
    email: row.email || null,
    department: row.department || null,
  }));
  const seen = new Set(members.map((m) => m.id));
  try {
    const usersResult = await db._pool.query(`
      SELECT id::text AS id, name, email, department, role
        FROM users
       WHERE is_active IS NOT FALSE
         AND lower(COALESCE(role, '')) IN ('social', 'digital')
       ORDER BY name ASC
    `);
    for (const row of usersResult.rows) {
      const id = String(row.id);
      if (seen.has(id)) continue;
      members.push({
        id,
        name: row.name || row.email || 'Team member',
        email: row.email || null,
        department: row.department || row.role || null,
      });
    }
  } catch { /* workers roster is enough */ }
  return members;
}

/** Folder the caller can manage (owner or full-access/head). */
async function loadManageableFolder(req, res, id) {
  if (!UUID_RE.test(id)) {
    res.status(404).json({ message: 'Folder not found.' });
    return null;
  }
  const ownerScope = await extractorOwnerScope(req.user);
  const params = [id, WORKSPACE];
  let ownerClause = '';
  if (ownerScope) {
    params.push(ownerScope);
    ownerClause = ` AND owner_user_id = $${params.length}`;
  }
  const { rows } = await db._pool.query(
    `SELECT id, name, owner_user_id FROM extractor_folders
      WHERE id = $1 AND workspace_id = $2${ownerClause}`,
    params,
  );
  if (!rows[0]) {
    res.status(404).json({ message: 'Folder not found.' });
    return null;
  }
  return { folder: rows[0], ownerScope };
}

export const listFolders = async (req, res) => {
  const ownerScope = await extractorOwnerScope(req.user);
  const params = [WORKSPACE];
  let folderClause = '';
  let leadClause = '';
  if (ownerScope) {
    params.push(ownerScope);
    const p = `$${params.length}`;
    folderClause = `AND ${folderVisibilitySql('f', p)}`;
    leadClause = `AND ${leadVisibilitySql('l', p)}`;
  }
  const { rows } = await db._pool.query(
    `SELECT f.id, f.name, f.created_by, f.owner_user_id, f.created_at, f.updated_at,
            w.name AS owner_name,
            (SELECT COUNT(*)::int FROM extractor_folder_members fm WHERE fm.folder_id = f.id) AS shared_count,
            COUNT(l.id)::int AS lead_count
       FROM extractor_folders f
       LEFT JOIN workers w ON w.id::text = f.owner_user_id
       LEFT JOIN extractor_leads l
         ON l.folder_id = f.id AND l.workspace_id = f.workspace_id ${leadClause}
      WHERE f.workspace_id = $1 ${folderClause}
      GROUP BY f.id, w.name
      ORDER BY f.created_at DESC`,
    params,
  );
  return res.json({
    folders: rows.map((row) => mapFolder(row, {
      canManage: !ownerScope || String(row.owner_user_id || '') === ownerScope,
    })),
  });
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
    throw error;
  }
};

export const renameFolder = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Folder not found.' });
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ message: 'Folder name is required.' });
  const ownerScope = await extractorOwnerScope(req.user);
  const params = [id, WORKSPACE, name];
  let ownerClause = '';
  if (ownerScope) {
    params.push(ownerScope);
    ownerClause = ` AND owner_user_id = $${params.length}`;
  }
  try {
    const { rows } = await db._pool.query(
      `UPDATE extractor_folders
          SET name = $3, updated_at = NOW()
        WHERE id = $1 AND workspace_id = $2${ownerClause}
        RETURNING id, name, created_by, owner_user_id, created_at, updated_at`,
      params,
    );
    if (!rows[0]) return res.status(404).json({ message: 'Folder not found.' });
    return res.json({ folder: mapFolder({ ...rows[0], lead_count: 0 }) });
  } catch (error) {
    if (error?.code === '23505') {
      return res.status(409).json({ message: `You already have a folder named "${name}".` });
    }
    return res.status(500).json({ message: error?.message || 'Could not rename the folder.' });
  }
};

export const deleteFolder = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Folder not found.' });
  const ownerScope = await extractorOwnerScope(req.user);
  const client = await db._pool.connect();
  try {
    await client.query('BEGIN');
    const folderParams = [id, WORKSPACE];
    let folderOwnerClause = '';
    if (ownerScope) {
      folderParams.push(ownerScope);
      folderOwnerClause = ` AND owner_user_id = $${folderParams.length}`;
    }
    const found = await client.query(
      `SELECT id FROM extractor_folders WHERE id = $1 AND workspace_id = $2${folderOwnerClause} FOR UPDATE`,
      folderParams,
    );
    if (!found.rows[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ message: 'Folder not found.' });
    }

    // Deleting a folder deletes every lead filed in it (and its batch
    // membership), so no orphaned leads remain in the workspace.
    const leadParams = [id, WORKSPACE];
    const leadWhere = 'l.workspace_id = $2 AND l.folder_id = $1';
    await client.query(
      `DELETE FROM extractor_capture_batch_items bi
        WHERE bi.row_hash IN (SELECT l.row_hash FROM extractor_leads l WHERE ${leadWhere})`,
      leadParams,
    );
    const deletedLeads = await client.query(
      `DELETE FROM extractor_leads l WHERE ${leadWhere}`,
      leadParams,
    );
    await client.query(
      `DELETE FROM extractor_folders WHERE id = $1 AND workspace_id = $2`,
      [id, WORKSPACE],
    );
    await client.query('COMMIT');
    await db._pool.query(
      'UPDATE maps_scrape_jobs SET saved_folder_id = NULL WHERE saved_folder_id = $1',
      [id],
    ).catch(() => { /* optional bookkeeping */ });
    return res.json({ deleted: true, deletedLeads: deletedLeads.rowCount ?? 0 });
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { /* ignore */ }
    return res.status(500).json({ message: error?.message || 'Could not delete the folder.' });
  } finally {
    client.release();
  }
};

/* ------------------------- Folder access grants ------------------------- */

export const getFolderMembers = async (req, res) => {
  try {
    const loaded = await loadManageableFolder(req, res, String(req.params.id || ''));
    if (!loaded) return undefined;
    const { folder, ownerScope } = loaded;
    const [team, grants] = await Promise.all([
      loadTeamMembers(),
      db._pool.query(
        'SELECT user_id FROM extractor_folder_members WHERE folder_id = $1',
        [folder.id],
      ),
    ]);
    const ownerId = String(folder.owner_user_id || '');
    const members = team.filter((m) => m.id !== ownerId && m.id !== ownerScope);
    return res.json({
      folder: {
        id: folder.id,
        name: folder.name,
        ownerId: folder.owner_user_id || null,
      },
      members,
      grantee_ids: grants.rows.map((row) => String(row.user_id)),
    });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not load folder access.' });
  }
};

export const setFolderMembers = async (req, res) => {
  try {
    const loaded = await loadManageableFolder(req, res, String(req.params.id || ''));
    if (!loaded) return undefined;
    const { folder } = loaded;
    const raw = Array.isArray(req.body?.user_ids) ? req.body.user_ids : [];
    const requested = [...new Set(raw.map((id) => String(id ?? '').trim()).filter(Boolean))];

    if (requested.length) {
      const team = await loadTeamMembers();
      const allowed = new Set(team.map((m) => String(m.id)));
      const ownerId = String(folder.owner_user_id || '');
      const invalid = requested.filter((id) => id === ownerId || !allowed.has(id));
      if (invalid.length) {
        return res.status(400).json({ message: 'Select only Social/Digital team members.' });
      }
    }

    const client = await db._pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('DELETE FROM extractor_folder_members WHERE folder_id = $1', [folder.id]);
      for (const userId of requested) {
        await client.query(
          `INSERT INTO extractor_folder_members (folder_id, user_id, granted_by)
           VALUES ($1, $2, $3)
           ON CONFLICT (folder_id, user_id) DO NOTHING`,
          [folder.id, userId, ownerIdOf(req.user)],
        );
      }
      await client.query('COMMIT');
    } catch (error) {
      try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      throw error;
    } finally {
      client.release();
    }

    return res.json({ ok: true, grantee_ids: requested });
  } catch (error) {
    return res.status(500).json({ message: error?.message || 'Could not save folder access.' });
  }
};

export const exportFolderXlsx = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Folder not found.' });
  const ownerScope = await extractorOwnerScope(req.user);

  const folderParams = [id, WORKSPACE];
  let folderAccessClause = '';
  if (ownerScope) {
    folderParams.push(ownerScope);
    folderAccessClause = ` AND ${folderVisibilitySql('', `$${folderParams.length}`)}`;
  }
  const folderResult = await db._pool.query(
    `SELECT id, name FROM extractor_folders WHERE id = $1 AND workspace_id = $2${folderAccessClause}`,
    folderParams,
  );
  const folder = folderResult.rows[0];
  if (!folder) return res.status(404).json({ message: 'Folder not found.' });

  const leadParams = [WORKSPACE, id];
  let leadAccessClause = '';
  if (ownerScope) {
    leadParams.push(ownerScope);
    leadAccessClause = ` AND ${leadVisibilitySql('', `$${leadParams.length}`)}`;
  }
  const { rows: leads } = await db._pool.query(
    `SELECT display_name, phone_e164, phone_raw, email, category, category_label, address,
            website, phone_region_city, phone_region_state, lead_status, verification_status,
            captured_at, source_names, source_url, last_batch_id
       FROM extractor_leads
      WHERE workspace_id = $1 AND folder_id = $2${leadAccessClause}
      ORDER BY captured_at DESC NULLS LAST, id`,
    leadParams,
  );

  const fmt = (value) => {
    if (!value) return '';
    const d = new Date(value);
    if (Number.isNaN(d.getTime())) return String(value);
    return d.toLocaleString('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit',
    });
  };

  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UCS CRM';
  workbook.created = new Date();

  const sheet = workbook.addWorksheet('Leads');
  sheet.columns = [
    { header: 'Business name', key: 'name', width: 34 },
    { header: 'Phone (+91)', key: 'phone', width: 16 },
    { header: 'Phone raw', key: 'phoneRaw', width: 16 },
    { header: 'Email', key: 'email', width: 30 },
    { header: 'Category', key: 'category', width: 22 },
    { header: 'Address', key: 'address', width: 52 },
    { header: 'Website', key: 'website', width: 32 },
    { header: 'City', key: 'city', width: 16 },
    { header: 'State', key: 'state', width: 16 },
    { header: 'Status', key: 'status', width: 14 },
    { header: 'Verification', key: 'verification', width: 16 },
    { header: 'Captured at', key: 'captured', width: 20 },
    { header: 'Source', key: 'source', width: 16 },
    { header: 'Source URL', key: 'sourceUrl', width: 42 },
    { header: 'Batch ID', key: 'batch', width: 44 },
  ];

  for (const lead of leads) {
    sheet.addRow({
      name: lead.display_name,
      phone: lead.phone_e164 || '',
      phoneRaw: lead.phone_raw || '',
      email: lead.email || '',
      category: lead.category_label || lead.category || '',
      address: lead.address || '',
      website: lead.website || '',
      city: lead.phone_region_city || '',
      state: lead.phone_region_state || '',
      status: lead.lead_status || '',
      verification: lead.verification_status || '',
      captured: fmt(lead.captured_at),
      source: (lead.source_names || []).join(', '),
      sourceUrl: lead.source_url || '',
      batch: lead.last_batch_id || '',
    });
  }

  sheet.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  sheet.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B6B4E' } };
  sheet.views = [{ state: 'frozen', ySplit: 1 }];
  sheet.autoFilter = { from: 'A1', to: 'O1' };
  sheet.eachRow((row, index) => {
    if (index > 1) row.alignment = { vertical: 'top', wrapText: true };
  });

  const summary = workbook.addWorksheet('Summary');
  summary.columns = [
    { header: 'Folder', key: 'folder', width: 32 },
    { header: 'Leads', key: 'leads', width: 12 },
    { header: 'Exported at', key: 'exported', width: 24 },
  ];
  summary.addRow({ folder: folder.name, leads: leads.length, exported: fmt(new Date()) });
  summary.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  summary.getRow(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF5B6B4E' } };

  const buffer = await workbook.xlsx.writeBuffer();
  const safeName = folder.name.replace(/[^\w -]+/g, '').trim() || 'folder';
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="extractor-${safeName}.xlsx"; filename*=UTF-8''${encodeURIComponent(`extractor-${folder.name}.xlsx`)}`,
  );
  res.setHeader('Content-Length', buffer.length);
  return res.send(Buffer.from(buffer));
};
