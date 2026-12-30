// Remote Config storage. Kept separate from feature flags: config keys are typed app settings, published as
// immutable per-environment snapshots. Public config keys are stored only as SHA-256 hashes.

export const REMOTE_CONFIG_SCHEMA = `
CREATE TABLE IF NOT EXISTS config_keys (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  key TEXT NOT NULL,
  type TEXT NOT NULL CHECK (type IN ('boolean', 'string', 'number', 'json')),
  default_value TEXT NOT NULL,
  description TEXT,
  archived INTEGER NOT NULL DEFAULT 0,
  revision INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, key)
);

CREATE TABLE IF NOT EXISTS config_envs (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  env TEXT NOT NULL CHECK (env IN ('development', 'preview', 'production')),
  active_version INTEGER NOT NULL DEFAULT 0 CHECK (active_version >= 0),
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, env)
);

-- Snapshot holds the complete JSON: version plus values {key: {type, value, enabled}}. Rows are append-only
-- and immutable; rollbacks publish a new version that copies an older snapshot.
CREATE TABLE IF NOT EXISTS config_versions (
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  env TEXT NOT NULL CHECK (env IN ('development', 'preview', 'production')),
  version INTEGER NOT NULL CHECK (version >= 1),
  snapshot TEXT NOT NULL,
  message TEXT,
  rollback_of INTEGER,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (app_id, env, version)
);

CREATE TRIGGER IF NOT EXISTS config_versions_immutable
BEFORE UPDATE ON config_versions
BEGIN
  SELECT RAISE(ABORT, 'config versions are immutable');
END;

CREATE TABLE IF NOT EXISTS config_public_keys (
  id TEXT PRIMARY KEY,
  app_id TEXT NOT NULL REFERENCES apps(id) ON DELETE CASCADE,
  env TEXT NOT NULL CHECK (env IN ('development', 'preview', 'production')),
  key_hash TEXT NOT NULL UNIQUE,
  name TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  revoked_at INTEGER,
  revoked_by TEXT
);
CREATE INDEX IF NOT EXISTS config_public_keys_lookup ON config_public_keys(key_hash) WHERE revoked_at IS NULL;
CREATE INDEX IF NOT EXISTS config_public_keys_app_env ON config_public_keys(app_id, env);
`;
