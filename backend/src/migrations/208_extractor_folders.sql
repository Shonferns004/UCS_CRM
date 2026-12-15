-- Extractor lead folders.
-- Operators create/select a folder when queuing a capture; leads captured by
-- that run are assigned to the folder. Also applied idempotently on boot by
-- ensureExtractorSchema.

CREATE TABLE IF NOT EXISTS extractor_folders (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id  TEXT NOT NULL DEFAULT 'default',
  name          TEXT NOT NULL,
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE extractor_leads
  ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES extractor_folders(id) ON DELETE SET NULL;

ALTER TABLE extractor_capture_runs
  ADD COLUMN IF NOT EXISTS folder_id UUID REFERENCES extractor_folders(id) ON DELETE SET NULL;

CREATE UNIQUE INDEX IF NOT EXISTS extractor_folders_unique_name_idx
  ON extractor_folders (workspace_id, lower(name));

CREATE INDEX IF NOT EXISTS extractor_leads_folder_idx
  ON extractor_leads (workspace_id, folder_id);

CREATE INDEX IF NOT EXISTS extractor_capture_runs_folder_idx
  ON extractor_capture_runs (folder_id);
