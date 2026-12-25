-- BSCT certificate theme: Cinzel heading, Great Vibes recipient name,
-- Montserrat achievement/description, Lato labels, plus the updated
-- achievement line. Applied once via certificate_theme_seeds; the backend
-- bootstrap (src/bootstrap/ensureCertificateTheme.js) runs the same seeding
-- automatically because migrations are not auto-applied in this deployment.
CREATE TABLE IF NOT EXISTS certificate_theme_seeds (
  name       TEXT PRIMARY KEY,
  applied_at TIMESTAMPTZ DEFAULT NOW()
);

DO $$
DECLARE
  tpl RECORD;
BEGIN
  IF EXISTS (SELECT 1 FROM certificate_theme_seeds WHERE name = 'bsct-certificate-fonts-v1') THEN
    RETURN;
  END IF;
  IF NOT EXISTS (
    SELECT 1
      FROM certificate_templates t
      LEFT JOIN ngos n ON n.id = t.ngo_id
     WHERE t.file_format = 'image'
       AND (upper(trim(t.name)) = 'BSCT' OR upper(trim(COALESCE(n.name, ''))) = 'BSCT')
  ) THEN
    RETURN;
  END IF;

  FOR tpl IN
    SELECT t.id
      FROM certificate_templates t
      LEFT JOIN ngos n ON n.id = t.ngo_id
     WHERE t.file_format = 'image'
       AND (upper(trim(t.name)) = 'BSCT' OR upper(trim(COALESCE(n.name, ''))) = 'BSCT')
  LOOP
    UPDATE certificate_template_fields
       SET style = COALESCE(style, '{}'::jsonb) || '{"fontFamily":"Cinzel","fontWeight":700,"fontStyle":"normal","color":"#111111","textAlign":"center","placeholder":"CERTIFICATE OF APPRECIATION"}'::jsonb,
           field_type = 'text',
           default_value = CASE WHEN trim(COALESCE(default_value, '')) = '' THEN 'CERTIFICATE OF APPRECIATION' ELSE default_value END,
           display_name = CASE WHEN display_name ~* 'puropse' THEN 'Purpose' ELSE display_name END,
           updated_at = NOW()
     WHERE template_id = tpl.id AND field_key = 'purpose';

    UPDATE certificate_template_fields
       SET style = COALESCE(style, '{}'::jsonb) || '{"fontFamily":"Great Vibes","fontWeight":400,"fontStyle":"normal","fontSize":140,"lineHeight":1.15,"letterSpacing":0,"color":"#111111","textAlign":"center","autoFit":true,"minFontSize":42}'::jsonb,
           updated_at = NOW()
     WHERE template_id = tpl.id AND field_key = 'name';

    UPDATE certificate_template_fields
       SET style = COALESCE(style, '{}'::jsonb) || '{"fontFamily":"Montserrat","fontWeight":500,"fontStyle":"normal","fontSize":55,"letterSpacing":0,"color":"#111111","textAlign":"center"}'::jsonb,
           default_value = 'For outstanding achievement in lead generation at Being Sevak Charitable Trust.',
           updated_at = NOW()
     WHERE template_id = tpl.id AND field_key = 'text_field';

    UPDATE certificate_template_fields
       SET style = COALESCE(style, '{}'::jsonb) || '{"fontFamily":"Montserrat","fontWeight":400,"fontStyle":"normal","fontSize":64,"lineHeight":1.5,"letterSpacing":0,"color":"#111111","textAlign":"center"}'::jsonb,
           updated_at = NOW()
     WHERE template_id = tpl.id AND field_key = 'desc';

    UPDATE certificate_template_fields
       SET style = COALESCE(style, '{}'::jsonb) || '{"fontFamily":"Lato","fontWeight":500,"fontStyle":"normal","fontSize":50,"letterSpacing":0,"color":"#111111","textAlign":"center"}'::jsonb,
           updated_at = NOW()
     WHERE template_id = tpl.id AND field_key = 'date';

    UPDATE certificate_template_fields
       SET style = COALESCE(style, '{}'::jsonb) || '{"fontFamily":"Lato","fontWeight":500,"fontStyle":"normal","fontSize":60,"color":"#111111"}'::jsonb,
           updated_at = NOW()
     WHERE template_id = tpl.id AND field_key = 'default';
  END LOOP;

  INSERT INTO certificate_theme_seeds (name) VALUES ('bsct-certificate-fonts-v1')
  ON CONFLICT (name) DO NOTHING;
END $$;
