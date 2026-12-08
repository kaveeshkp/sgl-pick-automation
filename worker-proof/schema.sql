-- SGL test database. Additive, repeatable schema; no existing tables are replaced.
PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS sgl_jobs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  job_number TEXT NOT NULL DEFAULT '',
  route TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'outbound', 'final')),
  metadata_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(metadata_json)),
  review_json TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(review_json)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS sgl_jobs_owner_updated ON sgl_jobs(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS sgl_files (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES sgl_jobs(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('request', 'inventory', 'master', 'outbound', 'allocation', 'final')),
  filename TEXT NOT NULL,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 26214400),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  part_count INTEGER NOT NULL CHECK (part_count > 0 AND part_count <= 35),
  status TEXT NOT NULL DEFAULT 'uploading' CHECK (status IN ('uploading', 'ready')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
CREATE INDEX IF NOT EXISTS sgl_files_job_role ON sgl_files(job_id, role);

CREATE TABLE IF NOT EXISTS sgl_file_parts (
  file_id TEXT NOT NULL REFERENCES sgl_files(id) ON DELETE CASCADE,
  part_number INTEGER NOT NULL CHECK (part_number >= 0 AND part_number < 35),
  data_base64 TEXT NOT NULL CHECK (length(data_base64) > 0 AND length(data_base64) <= 1024000),
  PRIMARY KEY (file_id, part_number)
);
