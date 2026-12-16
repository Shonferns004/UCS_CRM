-- Extractor email validation.
-- email_valid NULL = not checked yet; true = syntax + domain mail server OK;
-- false = invalid syntax, disposable domain, or domain has no mail server.

ALTER TABLE extractor_leads
  ADD COLUMN IF NOT EXISTS email_valid BOOLEAN;

ALTER TABLE extractor_leads
  ADD COLUMN IF NOT EXISTS email_validated_at TIMESTAMPTZ;

ALTER TABLE extractor_leads
  ADD COLUMN IF NOT EXISTS email_validation_reason TEXT;

CREATE INDEX IF NOT EXISTS extractor_leads_email_valid_idx
  ON extractor_leads (workspace_id, email_valid)
  WHERE email IS NOT NULL AND email <> '';
