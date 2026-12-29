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
      /*
       * LOAD-BEARING, NOT BOILERPLATE. TLS is configured here and deliberately NOT left to
       * `sslmode` in the URL. Production logs this 24 times since Sep 2026: today
       * `sslmode=require` is an alias for verify-full, but in pg v9 / pg-connection-string v3 it
       * takes libpq semantics, where `require` encrypts and verifies nothing - any host that
       * answers, with any certificate. An explicit option is not reinterpreted by a parser
       * upgrade, so a dependency bump cannot silently downgrade the connection that carries the
       * append-only audit log. Pinned by api/_lib/__tests__/dbTls.test.ts; do not "simplify" this
       * to rely on the connection string.
       */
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
/**
 * The DDL, exported so tests execute the real statements rather than a copy.
 *
 * A second copy of a schema in a test file is the same defect as a second copy
 * of a number: they diverge, and the test then passes against a table that no
 * deployment has. Exporting it costs nothing and means a column added here is
 * immediately present everywhere it is asserted on.
 */
export const SCHEMA = `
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

-- Live benchmark values, fetched from the bodies that publish them.
--
-- One row per metric per geography per source, replaced on each refresh. The
-- table is a cache with provenance, never a source of truth: every row records
-- the period the data describes, the publisher and the moment it was pulled, and
-- anything missing here falls back to the reference tables compiled into the
-- build. A read never fails a model.
CREATE TABLE IF NOT EXISTS benchmark_values (
  metric      TEXT NOT NULL,
  scope       TEXT NOT NULL,
  scope_id    TEXT NOT NULL,
  value       DOUBLE PRECISION NOT NULL,
  unit        TEXT NOT NULL,
  as_of       TEXT NOT NULL,
  source_id   TEXT NOT NULL,
  source      TEXT NOT NULL,
  source_url  TEXT NOT NULL,
  fetched_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (metric, scope, scope_id, source_id)
);

CREATE INDEX IF NOT EXISTS benchmark_metric_idx ON benchmark_values (metric, scope_id);

-- What each refresh did, so a source that has been quietly failing for a month
-- is visible as a run of failures rather than as a value that stopped moving.
CREATE TABLE IF NOT EXISTS benchmark_refreshes (
  id         BIGSERIAL PRIMARY KEY,
  source_id  TEXT NOT NULL,
  ok         BOOLEAN NOT NULL,
  values_in  INTEGER NOT NULL DEFAULT 0,
  error      TEXT,
  ran_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS benchmark_refresh_idx ON benchmark_refreshes (source_id, ran_at DESC);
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

-- Integrity identities run on every save, stored with the version they judged.
ALTER TABLE model_versions ADD COLUMN IF NOT EXISTS integrity JSONB;

-- Where an audit came from (a person's click, or the nightly batch), and what
-- the owner made of it. A finding nobody triages is a finding nobody acts on;
-- dismissals are also the only measure of the reviewer's false-alarm rate on
-- real cases.
ALTER TABLE model_audits ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual';
ALTER TABLE model_audits ADD COLUMN IF NOT EXISTS triage JSONB NOT NULL DEFAULT '{}'::jsonb;

-- Nightly audits go through the Message Batches API: submitted one night,
-- collected the next. One row per batch, with the versions it covers, so a
-- version is never submitted twice while a batch holding it is still open.
CREATE TABLE IF NOT EXISTS audit_batches (
  batch_id      TEXT PRIMARY KEY,
  submitted_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  version_ids   BIGINT[] NOT NULL,
  collected_at  TIMESTAMPTZ,
  outcome       JSONB
);

-- ----------------------------------------------------------------- agent runs
--
-- A run is a row, not a process.
--
-- vercel.json caps every function at maxDuration 60, so an agent loop cannot
-- live inside a request and survive. Instead the run's whole state is here, and
-- a function advances it one step per invocation — driven by the browser while
-- someone is watching, or by a cron tick when nobody is. That also makes a
-- human-in-the-loop wait free: a run parked on an approval is a row, costing
-- nothing until someone answers it.
--
-- status is the state machine:
--   queued             created, never stepped
--   running            a step is in flight, or the last one asked for another
--   awaiting_approval  parked on a gate; resumes when a decision is recorded
--   done | failed | cancelled   terminal, and never stepped again
--
-- lease_token and lease_until stop two steppers advancing the same run,
-- which is a real risk the moment both a browser and a cron tick can drive it.
-- A lease is taken by the step that claims the row and released when it commits;
-- if the function dies mid-step the lease simply expires and the run is
-- claimable again, with no cleanup to run and nothing wedged.
--
-- step_budget is enforced rather than advisory. An agent that loops is the
-- failure mode every source warned about, and a budget checked only in the
-- prompt is not a budget.
--
-- engine_rev records which build of the engine a run's numbers came from, for
-- the same reason the fuzz campaign is keyed to an engine hash: figures measured
-- against two different engines must never be read as one population. NULL means
-- the deployment did not expose a revision, which is unknown, not "current".
CREATE TABLE IF NOT EXISTS agent_runs (
  run_id        TEXT PRIMARY KEY,
  owner_oid     TEXT NOT NULL,
  owner_email   TEXT NOT NULL,
  model_id      TEXT,
  goal          TEXT NOT NULL,
  mode          TEXT NOT NULL,
  status        TEXT NOT NULL,
  step_count    INTEGER NOT NULL DEFAULT 0,
  step_budget   INTEGER NOT NULL,
  engine_rev    TEXT,
  scenario      JSONB,
  failure       TEXT,
  lease_token   TEXT,
  lease_until   TIMESTAMPTZ,
  steer_cursor  BIGINT NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS agent_runs_owner_idx ON agent_runs (owner_oid, updated_at DESC);
-- Supports the cron tick picking up runs nobody is watching.
CREATE INDEX IF NOT EXISTS agent_runs_claimable_idx ON agent_runs (status, lease_until);

-- Append-only, and the only record of what the run actually did.
--
-- Deduplicated on (run_id, uuid) rather than on content, so a retried append
-- after a timeout cannot double-write. That contract — append, load, dedup by
-- entry uuid — is lifted from the one published session-store design aimed at
-- stateless hosts, and it is what makes a step safe to retry at all.
--
-- step is stamped on every entry so the timeline can be grouped by step
-- without joining back to a counter that has since moved on.
CREATE TABLE IF NOT EXISTS agent_run_entries (
  seq         BIGSERIAL PRIMARY KEY,
  run_id      TEXT NOT NULL,
  uuid        TEXT NOT NULL,
  kind        TEXT NOT NULL,
  step        INTEGER NOT NULL,
  payload     JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_entries_uuid_idx ON agent_run_entries (run_id, uuid);

-- What the CONVERSATION agent did, where the conversation agent cannot reach it.
--
-- The rubric wants an audit log that is append-only and outside the agent's own write scope.
-- Rodge's ledger is in the browser's localStorage, which the agent writes, rewrites and -
-- since the retention work - can erase on request. That is the right home for what it holds,
-- and it is not an audit log.
--
-- THE SPLIT, WHICH IS THE WHOLE DESIGN. Moving the ledger here wholesale was the stated plan
-- and it was wrong, because it would have put the reader's own spoken sentences into an
-- append-only store the moment after a Forget it button was shipped for them. The two records
-- answer different questions:
--
--   localStorage  what was SAID and not understood   the parser's bug report, for the
--                                                    improvement loop; kept 30 days; erasable
--   here          what the agent DID about it        which input it set, to what, and when;
--                                                    append-only; the agent cannot rewrite it
--
-- So no utterance is written here. Not as a column, not inside the payload. An audit log does
-- not need to know what somebody said in order to prove what was done - and a log holding
-- spoken sentences forever is a worse answer to privacy than no log at all.
--
-- Append-only by construction: the module over this table has INSERT and SELECT and no UPDATE
-- or DELETE anywhere. The browser reaches it through one action that only appends, so the
-- agent genuinely cannot rewrite its own history, which is the requirement. It is not enforced
-- by a database role, because this deployment has a single connection string - stated here
-- rather than implied, since a reader of the audit should know which of the two it is.
CREATE TABLE IF NOT EXISTS conversation_audit (
  seq          BIGSERIAL PRIMARY KEY,
  owner_oid    TEXT NOT NULL,
  owner_email  TEXT NOT NULL,
  -- The browser's own conversation id, so one conversation's turns read as a sequence.
  convo_id     TEXT NOT NULL,
  -- The turn within that conversation, as the browser counted it.
  turn         INTEGER NOT NULL,
  -- 'write' | 'skip' | 'close' - what the agent did, never what prompted it.
  kind         TEXT NOT NULL,
  -- The input path it set, or '' where it set none. NOT NULL with a default rather than
  -- nullable, so the dedup index below keys on plain columns: the first draft used
  -- COALESCE(path, '') in the index AND in ON CONFLICT, which is valid Postgres probably -
  -- and "probably", about a construct that only ever runs in production, is not a basis for
  -- an audit log. The empty string carries the same meaning and needs no qualifier.
  path         TEXT NOT NULL DEFAULT '',
  -- The value it set, as the engine would hold it. The value IS the action.
  value        JSONB,
  -- The agenda either side of the turn, so a reader can see what the turn bought.
  owed_before  INTEGER,
  owed_after   INTEGER,
  region       TEXT,
  -- The build that did it, so a turn's behaviour ties to the code that produced it.
  engine_rev   TEXT,
  at           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS convo_audit_owner_idx ON conversation_audit (owner_oid, at DESC);
CREATE INDEX IF NOT EXISTS convo_audit_convo_idx ON conversation_audit (convo_id, turn);
CREATE UNIQUE INDEX IF NOT EXISTS convo_audit_turn_idx ON conversation_audit (convo_id, turn, kind, path);

CREATE INDEX IF NOT EXISTS agent_entries_run_idx ON agent_run_entries (run_id, seq);

-- The model transcript, kept apart from the entries.
--
-- Two tables rather than one because they are read by different things and at
-- different rates: the entries are what a person watches, the messages are what
-- the next request re-sends to the model. Mixing them would mean loading a whole
-- transcript to draw a timeline.
CREATE TABLE IF NOT EXISTS agent_run_messages (
  seq         BIGSERIAL PRIMARY KEY,
  run_id      TEXT NOT NULL,
  uuid        TEXT NOT NULL,
  role        TEXT NOT NULL,
  content     JSONB NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS agent_messages_uuid_idx ON agent_run_messages (run_id, uuid);
CREATE INDEX IF NOT EXISTS agent_messages_run_idx ON agent_run_messages (run_id, seq);

-- The client a case belongs to, for knowledge isolation. A column, not a field in
-- \`inputs\`: collaborators write \`inputs\`, and a collaborator who could re-tag a case
-- could read another client's knowledge. Only the owner sets it. NULL is unassigned.
ALTER TABLE models ADD COLUMN IF NOT EXISTS client TEXT;

-- The knowledge base. See src/knowledge/types.ts for the two layers. The CHECKs are the
-- rules that must hold however a row is written: a client entry names its client, and
-- nothing captured from a case is ever shared. src/knowledge/rules.ts applies the same
-- rules with reasons a submitter can act on; these make them true of the table itself.
CREATE TABLE IF NOT EXISTS knowledge_entries (
  id               BIGSERIAL PRIMARY KEY,
  kind             TEXT NOT NULL CHECK (kind IN ('figure', 'statement')),
  title            TEXT NOT NULL,
  scope_kind       TEXT NOT NULL CHECK (scope_kind IN ('shared', 'client')),
  client           TEXT,
  origin_kind      TEXT NOT NULL CHECK (origin_kind IN ('direct', 'case')),
  origin_model_id  TEXT,
  region           TEXT,
  path             TEXT,
  value            DOUBLE PRECISION,
  unit             TEXT,
  statement        TEXT,
  topics           JSONB NOT NULL DEFAULT '[]'::jsonb,
  basis            TEXT NOT NULL CHECK (basis IN ('published', 'derived', 'estimated')),
  derivation       TEXT,
  source           JSONB NOT NULL,
  valid_until      TIMESTAMPTZ NOT NULL,
  status           TEXT NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected', 'superseded')),
  submitted_by     TEXT NOT NULL,
  submitted_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  decided_by       TEXT,
  decided_at       TIMESTAMPTZ,
  decision_note    TEXT,
  superseded_by    BIGINT,
  CHECK (scope_kind = 'shared' OR (client IS NOT NULL AND client <> '')),
  CHECK (scope_kind = 'client' OR client IS NULL),
  CHECK (origin_kind = 'direct' OR scope_kind = 'client')
);

CREATE INDEX IF NOT EXISTS knowledge_status_path_idx ON knowledge_entries (status, path);
CREATE INDEX IF NOT EXISTS knowledge_client_idx ON knowledge_entries (client);

-- What previous runs showed, per owner.
--
-- Rodge's memory of his own behaviour, as distinct from his memory of the world: a figure
-- belongs in knowledge_entries with a basis and a provenance trail, and nothing numeric
-- lives here at all. A row is derived from a finished run's record by src/agent/lessons.ts
-- and never composed by the model, for the same reason the model may not write a numeral.
--
-- Keyed by owner, kind and field so a repeat counts rather than accumulating rows: the
-- interesting quantity is how often a mistake recurs, and a table that grew a row per run
-- would answer that question only by being scanned.
CREATE TABLE IF NOT EXISTS agent_lessons (
  owner_oid  TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('reached-outside-the-goal', 'conclusion-refused', 'clean-finish')),
  field      TEXT NOT NULL DEFAULT '',
  seen       INTEGER NOT NULL DEFAULT 0 CHECK (seen >= 0),
  first_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (owner_oid, kind, field)
);

CREATE INDEX IF NOT EXISTS agent_lessons_owner_idx ON agent_lessons (owner_oid, seen DESC);

-- Every submission and decision, append-only: who did what to which entry, and why.
CREATE TABLE IF NOT EXISTS knowledge_events (
  seq        BIGSERIAL PRIMARY KEY,
  entry_id   BIGINT NOT NULL,
  at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  actor      TEXT NOT NULL,
  action     TEXT NOT NULL,
  note       TEXT
);

CREATE INDEX IF NOT EXISTS knowledge_events_entry_idx ON knowledge_events (entry_id, seq);
`;

let ready: Promise<void> | null = null;

/**
 * The lock every instance takes before touching the schema.
 *
 * Any constant will do; it only has to be the same one everywhere. Written out rather
 * than hashed from a string so it is greppable in `pg_locks` when somebody is looking at
 * a stuck bootstrap.
 */
export const SCHEMA_LOCK = 8_421_577;

/**
 * Idempotent bootstrap, awaited once per warm instance and serialised across them.
 *
 * WHY THE LOCK. This runs thirty-three DDL statements as one implicit transaction, and
 * several of them — every `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` — take an
 * `AccessExclusiveLock` on their table whether or not there is anything to add. The
 * browser opens six API calls at once on first load, each of them reaches a cold
 * function, and each cold function runs this. Two of them holding locks from earlier
 * statements while reaching for the same table later is a deadlock, and Postgres picks
 * one and kills it:
 *
 *   error: deadlock detected
 *   Process 768 waits for AccessExclusiveLock on relation 24588; blocked by process 767.
 *   Process 767 waits for AccessExclusiveLock on relation 24588; blocked by process 768.
 *
 * Which reached the person as an intermittent 500 on the saved-models list — the page
 * loading with their work missing, and loading correctly on a retry, which is the
 * hardest shape of bug to report and the easiest to disbelieve.
 *
 * `pg_advisory_xact_lock` is held until the implicit transaction around this script ends
 * and is released whatever happens to it, crash included. The second instance waits for
 * the first rather than racing it, and finds every statement already satisfied.
 */
export function ensureSchema(): Promise<void> {
  if (!ready) {
    ready = db()
      // Prepended rather than run separately: it must be inside the same transaction as
      // the DDL, and a second `query` call would be a second transaction that releases
      // the lock before the script it was taken for has run.
      .query(`SELECT pg_advisory_xact_lock(${SCHEMA_LOCK});\n${SCHEMA}`)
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
