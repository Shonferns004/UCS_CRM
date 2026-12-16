import db from '../config/db.js';

const WORKSPACE = 'default';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

let schemaPromise = null;
function ensureCompaniesTable() {
  if (!schemaPromise) {
    schemaPromise = db._pool.query(`
      CREATE TABLE IF NOT EXISTS social_companies (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        workspace_id TEXT NOT NULL DEFAULT 'default',
        name TEXT NOT NULL,
        code TEXT,
        contact_name TEXT,
        email TEXT,
        phone TEXT,
        website TEXT,
        notes TEXT,
        is_active BOOLEAN NOT NULL DEFAULT TRUE,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).catch((err) => { schemaPromise = null; throw err; });
  }
  return schemaPromise;
}

const clean = (value, max = 200) => {
  const s = String(value ?? '').replace(/\s+/g, ' ').trim();
  return s ? s.slice(0, max) : null;
};

function mapCompany(row) {
  return {
    id: row.id,
    name: row.name,
    code: row.code || '',
    contactName: row.contact_name || '',
    email: row.email || '',
    phone: row.phone || '',
    website: row.website || '',
    notes: row.notes || '',
    isActive: row.is_active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapNgo(row) {
  return {
    id: row.id,
    name: row.name,
    code: row.code || '',
    address: row.address || '',
    isActive: row.is_active !== false,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

/* ------------------------------ Companies ------------------------------ */

export const listCompanies = async (_req, res) => {
  try {
    await ensureCompaniesTable();
    const { rows } = await db._pool.query(
      `SELECT * FROM social_companies WHERE workspace_id = $1 ORDER BY created_at DESC, name ASC`,
      [WORKSPACE],
    );
    return res.json({ companies: rows.map(mapCompany) });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'Could not load companies.' });
  }
};

export const createCompany = async (req, res) => {
  try {
    await ensureCompaniesTable();
    const name = clean(req.body?.name);
    if (!name) return res.status(400).json({ message: 'Company name is required.' });
    const code = clean(req.body?.code, 40) || name.toUpperCase().replace(/[^A-Z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 30) || null;
    const { rows } = await db._pool.query(
      `INSERT INTO social_companies
         (workspace_id, name, code, contact_name, email, phone, website, notes)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING *`,
      [
        WORKSPACE,
        name,
        code,
        clean(req.body?.contactName ?? req.body?.contact_name),
        clean(req.body?.email),
        clean(req.body?.phone, 40),
        clean(req.body?.website, 300),
        clean(req.body?.notes, 1000),
      ],
    );
    return res.status(201).json({ company: mapCompany(rows[0]) });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'Could not add company.' });
  }
};

export const updateCompany = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Company not found.' });
  try {
    await ensureCompaniesTable();
    const name = clean(req.body?.name);
    if (!name) return res.status(400).json({ message: 'Company name is required.' });
    const { rows } = await db._pool.query(
      `UPDATE social_companies
          SET name = $2, code = $3,
              contact_name = COALESCE($4, contact_name), email = COALESCE($5, email),
              phone = COALESCE($6, phone), website = COALESCE($7, website),
              notes = COALESCE($8, notes), is_active = $9, updated_at = NOW()
        WHERE id = $1 AND workspace_id = $10
        RETURNING *`,
      [
        id,
        name,
        clean(req.body?.code, 40),
        clean(req.body?.contactName ?? req.body?.contact_name),
        clean(req.body?.email),
        clean(req.body?.phone, 40),
        clean(req.body?.website, 300),
        clean(req.body?.notes, 1000),
        req.body?.isActive !== false,
        WORKSPACE,
      ],
    );
    if (!rows[0]) return res.status(404).json({ message: 'Company not found.' });
    return res.json({ company: mapCompany(rows[0]) });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'Could not update company.' });
  }
};

export const deleteCompany = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'Company not found.' });
  try {
    await ensureCompaniesTable();
    const { rowCount } = await db._pool.query(
      `DELETE FROM social_companies WHERE id = $1 AND workspace_id = $2`,
      [id, WORKSPACE],
    );
    if (!rowCount) return res.status(404).json({ message: 'Company not found.' });
    return res.json({ deleted: true });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'Could not delete company.' });
  }
};

/* ------------------------------ NGOs ------------------------------ */

export const listSocialNgos = async (_req, res) => {
  try {
    const { rows } = await db._pool.query(
      `SELECT id, name, code, address, is_active, created_at, updated_at
         FROM ngos
        ORDER BY created_at ASC NULLS LAST, name ASC`,
    );
    return res.json({ ngos: rows.map(mapNgo) });
  } catch (err) {
    return res.status(500).json({ message: err?.message || 'Could not load NGOs.' });
  }
};

async function uniqueNgoCode(base) {
  const root = String(base || 'NGO').toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, 12) || 'NGO';
  for (let i = 0; i < 100; i += 1) {
    const candidate = i === 0 ? root : `${root}${i + 1}`;
    const { rows } = await db._pool.query(
      `SELECT 1 FROM ngos WHERE UPPER(code) = $1 LIMIT 1`,
      [candidate],
    );
    if (!rows[0]) return candidate;
  }
  return `${root}${Date.now().toString(36).toUpperCase().slice(-4)}`;
}

export const createSocialNgo = async (req, res) => {
  try {
    const name = clean(req.body?.name);
    if (!name) return res.status(400).json({ message: 'NGO name is required.' });
    const providedCode = clean(req.body?.code, 24);
    const code = providedCode ? providedCode.toUpperCase() : await uniqueNgoCode(name);
    const existing = await db._pool.query(
      `SELECT id FROM ngos WHERE UPPER(code) = $1 OR lower(name) = lower($2) LIMIT 1`,
      [code, name],
    );
    if (existing.rows[0]) {
      return res.status(409).json({ message: `An NGO with this ${existing.rows[0] ? 'code or name' : 'name'} already exists.` });
    }
    const { rows } = await db._pool.query(
      `INSERT INTO ngos (name, code, address, is_active, created_at, updated_at)
       VALUES ($1, $2, $3, $4, NOW(), NOW())
       RETURNING id, name, code, address, is_active, created_at, updated_at`,
      [name, code, clean(req.body?.address, 500), req.body?.isActive !== false],
    );
    return res.status(201).json({ ngo: mapNgo(rows[0]) });
  } catch (err) {
    if (err?.code === '23505') return res.status(409).json({ message: 'An NGO with this code already exists.' });
    return res.status(500).json({ message: err?.message || 'Could not add NGO.' });
  }
};

export const updateSocialNgo = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'NGO not found.' });
  try {
    const name = clean(req.body?.name);
    if (!name) return res.status(400).json({ message: 'NGO name is required.' });
    const code = clean(req.body?.code, 24);
    if (!code) return res.status(400).json({ message: 'NGO code is required.' });
    const { rows } = await db._pool.query(
      `UPDATE ngos
          SET name = $2, code = $3, address = $4, is_active = $5,
              updated_at = NOW()
        WHERE id = $1
        RETURNING id, name, code, address, is_active, created_at, updated_at`,
      [id, name, code.toUpperCase(), clean(req.body?.address, 500), req.body?.isActive !== false],
    );
    if (!rows[0]) return res.status(404).json({ message: 'NGO not found.' });
    return res.json({ ngo: mapNgo(rows[0]) });
  } catch (err) {
    if (err?.code === '23505') return res.status(409).json({ message: 'An NGO with this code already exists.' });
    return res.status(500).json({ message: err?.message || 'Could not update NGO.' });
  }
};

export const deleteSocialNgo = async (req, res) => {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return res.status(404).json({ message: 'NGO not found.' });
  try {
    const { rowCount } = await db._pool.query(`DELETE FROM ngos WHERE id = $1`, [id]);
    if (!rowCount) return res.status(404).json({ message: 'NGO not found.' });
    return res.json({ deleted: true });
  } catch (err) {
    if (err?.code === '23503') {
      return res.status(409).json({ message: 'This NGO is used by existing records. Mark it inactive instead of deleting.' });
    }
    return res.status(500).json({ message: err?.message || 'Could not delete NGO.' });
  }
};
