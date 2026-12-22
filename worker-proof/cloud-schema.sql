CREATE TABLE IF NOT EXISTS sgl_accounts (
 id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
 password_hash TEXT NOT NULL, role TEXT NOT NULL CHECK(role IN ('admin','operator')),
 status TEXT NOT NULL CHECK(status IN ('pending','approved','rejected','disabled'))
);
CREATE TABLE IF NOT EXISTS sgl_sessions (
 digest TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES sgl_accounts(id),
 csrf TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sgl_sessions_user ON sgl_sessions(user_id);
CREATE INDEX IF NOT EXISTS sgl_sessions_expiry ON sgl_sessions(expires);
CREATE TABLE IF NOT EXISTS sgl_auth_attempts (
 key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS sgl_access_audit (
 id TEXT PRIMARY KEY, actor_id TEXT NOT NULL, target_id TEXT NOT NULL,
 action TEXT NOT NULL, created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sgl_operation_summaries (
  owner_id TEXT NOT NULL,
  draft_id TEXT NOT NULL,
  job_id TEXT NOT NULL,
  flow TEXT NOT NULL,
  route TEXT NOT NULL,
  status TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (owner_id, draft_id)
);
CREATE INDEX IF NOT EXISTS sgl_operation_lookup ON sgl_operation_summaries(flow, job_id);

CREATE TABLE IF NOT EXISTS sgl_request_mappings (
  flow TEXT NOT NULL,
  signature TEXT NOT NULL,
  columns_json TEXT NOT NULL,
  PRIMARY KEY (flow, signature, columns_json)
);
