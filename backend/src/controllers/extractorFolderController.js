import ExcelJS from 'exceljs';
import db from '../config/db.js';

const WORKSPACE = 'default';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function cleanName(value) {
  return String(value || '').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function mapFolder(row) {
  if (!row) return null;
  return {
    id: row.id,
    name: row.name,
    leadCount: Number(row.lead_count) || 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export const listFolders = async (_req, res) => {
  const { rows } = await db._pool.query(
    `SELECT f.id, f.name, f.created_at, f.updated_at,
            COUNT(l.id)::int AS lead_count
       FROM extractor_folders f
       LEFT JOIN extractor_leads l
         ON l.folder_id = f.id AND l.workspace_id = f.workspace_id
      WHERE f.workspace_id = $1
      GROUP BY f.id
      ORDER BY f.created_at DESC`,
    [WORKSPACE],
  );
  return res.json({ folders: rows.map(mapFolder) });
};

export const createFolder = async (req, res) => {
  const name = cleanName(req.body?.name);
  if (!name) return res.status(400).json({ message: 'Folder name is required.' });
  try {
    const { rows } = await db._pool.query(
      `INSERT INTO extractor_folders (workspace_id, name, created_by)
       VALUES ($1, $2, $3)
       RETURNING id, name, created_at, updated_at`,
      [WORKSPACE, name, req.user?.email || req.user?.name || null],
    );
    return res.status(201).json({ folder: mapFolder({ ...rows[0], lead_count: 0 }) });
  } catch (error) {
    if (error?.code === '23505') {
      return res.status(409).json({ message: `A folder named "${name}" already exists.` });
    }
    throw error;
  }
};

export const deleteFolder = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Folder not found.' });
  const { rowCount } = await db._pool.query(
    `DELETE FROM extractor_folders WHERE id = $1 AND workspace_id = $2`,
    [id, WORKSPACE],
  );
  if (!rowCount) return res.status(404).json({ message: 'Folder not found.' });
  return res.json({ deleted: true });
};

export const exportFolderXlsx = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Folder not found.' });

  const folderResult = await db._pool.query(
    `SELECT id, name FROM extractor_folders WHERE id = $1 AND workspace_id = $2`,
    [id, WORKSPACE],
  );
  const folder = folderResult.rows[0];
  if (!folder) return res.status(404).json({ message: 'Folder not found.' });

  const { rows: leads } = await db._pool.query(
    `SELECT display_name, phone_e164, phone_raw, email, category, category_label, address,
            website, phone_region_city, phone_region_state, lead_status, verification_status,
            captured_at, source_names, source_url, last_batch_id
       FROM extractor_leads
      WHERE workspace_id = $1 AND folder_id = $2
      ORDER BY captured_at DESC NULLS LAST, id`,
    [WORKSPACE, id],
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
