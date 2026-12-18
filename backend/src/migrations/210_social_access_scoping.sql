-- Social/Digital team scoping (also applied idempotently on boot by
-- backend/src/bootstrap/ensureSocialAccessSchema.js).

ALTER TABLE workers ADD COLUMN IF NOT EXISTS is_digital_head BOOLEAN NOT NULL DEFAULT FALSE;

CREATE TABLE IF NOT EXISTS social_account_assignments (
  id           BIGSERIAL PRIMARY KEY,
  account_type TEXT NOT NULL,
  account_id   TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  assigned_by  TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (account_type, account_id, user_id)
);

CREATE INDEX IF NOT EXISTS social_account_assignments_user_idx
  ON social_account_assignments (account_type, user_id);

ALTER TABLE extractor_leads ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
CREATE INDEX IF NOT EXISTS extractor_leads_owner_idx
  ON extractor_leads (workspace_id, owner_user_id);

ALTER TABLE extractor_folders ADD COLUMN IF NOT EXISTS owner_user_id TEXT;
CREATE INDEX IF NOT EXISTS extractor_folders_owner_idx
  ON extractor_folders (workspace_id, owner_user_id);

CREATE TABLE IF NOT EXISTS extractor_folder_members (
  folder_id  UUID NOT NULL REFERENCES extractor_folders(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL,
  granted_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (folder_id, user_id)
);
CREATE INDEX IF NOT EXISTS extractor_folder_members_user_idx
  ON extractor_folder_members (user_id);

DROP INDEX IF EXISTS extractor_folders_unique_name_idx;
CREATE UNIQUE INDEX IF NOT EXISTS extractor_folders_owner_unique_idx
  ON extractor_folders (workspace_id, COALESCE(owner_user_id, ''), lower(name));
