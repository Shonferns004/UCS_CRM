import db from '../config/db.js';

// One-time BSCT certificate theme. The generic certificate editor stores styles
// per template field in the database, so the font direction for BSCT
// (Cinzel + Great Vibes + Montserrat + Lato) has to be written into that
// template once. A seed marker keeps the update idempotent and ensures later
// edits made from the Properties panel are never overwritten on the next boot.
const SEED_NAME = 'bsct-certificate-fonts-v1';
const SEED_PURPOSE_TEXT = 'bsct-purpose-text-v1';
const BSCT_DEFAULT_PURPOSE = 'CERTIFICATE OF APPRECIATION';
const NEW_ACHIEVEMENT = 'For outstanding achievement in lead generation at Being Sevak Charitable Trust.';
const OLD_ACHIEVEMENT_RE = /achieving\s+lead\s+generation\s+achievement\s+of\s+being\s+sevak/i;

// Name size scales the 42–48 px A4/print recommendation to this template's
// 3508px-wide (300 DPI) canvas: 46px × 3.04 ≈ 140px.
export const BSCT_FIELD_THEME = {
  purpose: {
    style: { fontFamily: 'Cinzel', fontWeight: 700, fontStyle: 'normal', color: '#111111', textAlign: 'center' },
  },
  name: {
    style: {
      fontFamily: 'Great Vibes',
      fontWeight: 400,
      fontStyle: 'normal',
      fontSize: 140,
      lineHeight: 1.15,
      letterSpacing: 0,
      color: '#111111',
      textAlign: 'center',
      autoFit: true,
      minFontSize: 42,
    },
  },
  text_field: {
    style: { fontFamily: 'Montserrat', fontWeight: 500, fontStyle: 'normal', fontSize: 55, letterSpacing: 0, color: '#111111', textAlign: 'center' },
    default_value: NEW_ACHIEVEMENT,
  },
  desc: {
    style: { fontFamily: 'Montserrat', fontWeight: 400, fontStyle: 'normal', fontSize: 64, lineHeight: 1.5, letterSpacing: 0, color: '#111111', textAlign: 'center' },
  },
  date: {
    style: { fontFamily: 'Lato', fontWeight: 500, fontStyle: 'normal', fontSize: 50, letterSpacing: 0, color: '#111111', textAlign: 'center' },
  },
  default: {
    style: { fontFamily: 'Lato', fontWeight: 500, fontStyle: 'normal', fontSize: 60, color: '#111111' },
  },
};

export async function ensureCertificateTheme() {
  await db._pool.query(
    `CREATE TABLE IF NOT EXISTS certificate_theme_seeds (
       name       TEXT PRIMARY KEY,
       applied_at TIMESTAMPTZ DEFAULT NOW()
     )`);
  const { rows: templates } = await db._pool.query(
    `SELECT t.id
       FROM certificate_templates t
       LEFT JOIN ngos n ON n.id = t.ngo_id
      WHERE t.file_format = 'image'
        AND (upper(trim(t.name)) = 'BSCT' OR upper(trim(COALESCE(n.name, ''))) = 'BSCT')`);
  // No BSCT template in this database yet — leave the seeds unmarked so they
  // can still be applied when the template is first created.
  if (!templates.length) return;

  const { rows: seeded } = await db._pool.query(
    `SELECT 1 FROM certificate_theme_seeds WHERE name = $1`, [SEED_NAME]);
  if (!seeded.length) {
    for (const tpl of templates) {
      const { rows: fields } = await db._pool.query(
        `SELECT id, field_key, display_name, default_value, style
           FROM certificate_template_fields
          WHERE template_id = $1`, [tpl.id]);
      for (const f of fields) {
        const patch = BSCT_FIELD_THEME[f.field_key];
        if (!patch) continue;
        const style = { ...(f.style || {}), ...patch.style };
        let nextDefault = f.default_value;
        if (patch.default_value !== undefined) nextDefault = patch.default_value;
        else if (f.field_key === 'text_field' && OLD_ACHIEVEMENT_RE.test(String(f.default_value || ''))) nextDefault = NEW_ACHIEVEMENT;
        const nextDisplay = f.field_key === 'purpose' && /puropse/i.test(String(f.display_name || '')) ? 'Purpose' : null;
        await db._pool.query(
          `UPDATE certificate_template_fields
              SET style = $1::jsonb,
                  default_value = $2,
                  display_name = COALESCE($4::text, display_name),
                  updated_at = NOW()
            WHERE id = $3`,
          [JSON.stringify(style), String(nextDefault ?? ''), f.id, nextDisplay]);
      }
    }
    await db._pool.query(
      `INSERT INTO certificate_theme_seeds (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`, [SEED_NAME]);
  }

  // Purpose on BSCT is free text (not a fixed dropdown) and is prefilled with
  // the standard certificate heading when no default was set.
  const { rows: purposeSeeded } = await db._pool.query(
    `SELECT 1 FROM certificate_theme_seeds WHERE name = $1`, [SEED_PURPOSE_TEXT]);
  if (!purposeSeeded.length) {
    for (const tpl of templates) {
      await db._pool.query(
        `UPDATE certificate_template_fields
            SET field_type = 'text',
                default_value = CASE WHEN trim(COALESCE(default_value, '')) = '' THEN $2 ELSE default_value END,
                style = COALESCE(style, '{}'::jsonb) || $3::jsonb,
                updated_at = NOW()
          WHERE template_id = $1 AND field_key = 'purpose'`,
        [tpl.id, BSCT_DEFAULT_PURPOSE, JSON.stringify({ placeholder: BSCT_DEFAULT_PURPOSE })]);
    }
    await db._pool.query(
      `INSERT INTO certificate_theme_seeds (name) VALUES ($1) ON CONFLICT (name) DO NOTHING`, [SEED_PURPOSE_TEXT]);
  }
}
