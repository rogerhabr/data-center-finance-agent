import { Pool } from 'pg';

/**
 * One pool per warm serverless instance. Vercel reuses the module between
 * invocations, so creating a pool per request would exhaust Postgres connections
 * long before it exhausted anything else.
 */
let pool: Pool | null = null;

export function db(): Pool {
  if (!pool) {
    const connectionString = process.env.POSTGRES_URL;
    if (!connectionString) throw new Error('POSTGRES_URL is not configured.');
    pool = new Pool({
      connectionString,
      max: 3,
      idleTimeoutMillis: 10_000,
      connectionTimeoutMillis: 8_000,
      ssl: connectionString.includes('localhost') ? undefined : { rejectUnauthorized: true },
    });
  }
  return pool;
}

/**
 * Schema. `models` is what a user sees and can delete; `model_versions` is the
 * append-only record behind it and is never deleted by a user action, so the
 * corpus survives someone tidying up their own workspace.
 */
const SCHEMA = `
CREATE TABLE IF NOT EXISTS models (
  id            TEXT PRIMARY KEY,
  owner_oid     TEXT NOT NULL,
  owner_email   TEXT NOT NULL,
  name          TEXT NOT NULL,
  inputs        JSONB NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS models_owner_name_idx
  ON models (owner_oid, lower(name));

CREATE INDEX IF NOT EXISTS models_owner_idx ON models (owner_oid, updated_at DESC);

CREATE TABLE IF NOT EXISTS model_versions (
  version_id    BIGSERIAL PRIMARY KEY,
  model_id      TEXT NOT NULL,
  model_name    TEXT NOT NULL,
  owner_oid     TEXT NOT NULL,
  owner_email   TEXT NOT NULL,
  owner_name    TEXT NOT NULL,
  app_version   TEXT,
  saved_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  inputs        JSONB NOT NULL,
  results       JSONB,
  checks        JSONB
);

CREATE INDEX IF NOT EXISTS versions_model_idx ON model_versions (model_id, saved_at DESC);

-- Who else may open a model. Keyed on email rather than object id because an
-- invitation is written before that person has ever signed in, and their oid
-- does not exist until they do.
CREATE TABLE IF NOT EXISTS model_shares (
  model_id      TEXT NOT NULL,
  invited_email TEXT NOT NULL,
  invited_by    TEXT NOT NULL,
  invited_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (model_id, invited_email)
);

CREATE INDEX IF NOT EXISTS shares_email_idx ON model_shares (invited_email);
CREATE INDEX IF NOT EXISTS versions_owner_idx ON model_versions (owner_email, saved_at DESC);
CREATE INDEX IF NOT EXISTS versions_saved_idx ON model_versions (saved_at DESC);

-- Audits are append-only like versions, and pinned to the version they read, so
-- a finding can always be traced to the exact numbers it was about.
CREATE TABLE IF NOT EXISTS model_audits (
  audit_id      BIGSERIAL PRIMARY KEY,
  model_id      TEXT NOT NULL,
  version_id    BIGINT NOT NULL,
  requested_by  TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  model         TEXT NOT NULL,
  report        JSONB NOT NULL,
  integrity     JSONB NOT NULL,
  usage         JSONB
);

CREATE INDEX IF NOT EXISTS audits_model_idx ON model_audits (model_id, created_at DESC);
`;

let ready: Promise<void> | null = null;

/** Idempotent bootstrap, awaited once per warm instance. */
export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = db()
      .query(SCHEMA)
      .then(() => undefined)
      .catch((error) => {
        // A failed bootstrap must not be cached as success, or every later
        // request on this instance queries tables that were never created.
        ready = null;
        throw error;
      });
  }
  return ready;
}
