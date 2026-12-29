import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';

/**
 * The durable half of the agent: a run is a row, and a step is a transaction.
 *
 * Nothing here reasons. This module owns only the properties that have to hold
 * however the agent behaves — that two steppers cannot advance one run, that a
 * retried append cannot double-write, that a budget is enforced rather than
 * suggested, and that a terminal run stays terminal. The reasoning plugs in as
 * a `Stepper`, so those properties are testable without a model in the loop.
 */

export type RunMode = 'supervised' | 'autonomous';

export type RunStatus =
  | 'queued'
  | 'running'
  | 'awaiting_approval'
  | 'done'
  | 'failed'
  | 'cancelled';

/** Statuses from which no further step may be taken, ever. */
export const TERMINAL: readonly RunStatus[] = ['done', 'failed', 'cancelled'];

export const isTerminal = (status: RunStatus): boolean => TERMINAL.includes(status);

/**
 * What an entry records. Kinds are open to extension but closed to meaning: a
 * reader must be able to render a timeline knowing only these.
 */
export type EntryKind =
  | 'plan'
  | 'tool_call'
  | 'tool_result'
  | 'approval_request'
  | 'approval'
  | 'steer'
  | 'note'
  | 'error';

export interface NewEntry {
  kind: EntryKind;
  payload: unknown;
  /**
   * Supplied by the caller when the entry must be idempotent across a retry —
   * a tool call, say, whose id is already stable. Generated when omitted, which
   * means a retry of *that* entry writes twice, so omit it only for entries
   * where that is harmless.
   */
  uuid?: string;
}

export interface RunEntry {
  seq: number;
  uuid: string;
  kind: EntryKind;
  step: number;
  payload: unknown;
  createdAt: string;
}

export interface AgentRun {
  runId: string;
  ownerOid: string;
  ownerEmail: string;
  modelId: string | null;
  goal: string;
  mode: RunMode;
  status: RunStatus;
  stepCount: number;
  stepBudget: number;
  engineRev: string | null;
  scenario: unknown;
  failure: string | null;
  steerCursor: number;
  createdAt: string;
  updatedAt: string;
}

/** What one step decided. The step itself never writes; the store commits it. */
export type StepOutcome =
  | { kind: 'progress'; entries: NewEntry[] }
  | { kind: 'awaiting_approval'; entries: NewEntry[] }
  | { kind: 'done'; entries: NewEntry[] }
  | { kind: 'failed'; error: string; entries: NewEntry[] };

export interface StepContext {
  run: AgentRun;
  /** Steering messages queued since the last step, in order. Possibly empty. */
  steers: string[];
}

export type Stepper = (ctx: StepContext) => Promise<StepOutcome>;

/** How long a claimed run stays claimed. Longer than maxDuration, so a step
 *  killed by the platform cannot have its lease outlive the function by much,
 *  and shorter than any human attention span, so a wedged run frees itself. */
export const LEASE_MS = 90_000;

export const DEFAULT_STEP_BUDGET = 40;

const rowToRun = (r: Record<string, unknown>): AgentRun => ({
  runId: r.run_id as string,
  ownerOid: r.owner_oid as string,
  ownerEmail: r.owner_email as string,
  modelId: (r.model_id as string | null) ?? null,
  goal: r.goal as string,
  mode: r.mode as RunMode,
  status: r.status as RunStatus,
  stepCount: Number(r.step_count),
  stepBudget: Number(r.step_budget),
  engineRev: (r.engine_rev as string | null) ?? null,
  scenario: r.scenario ?? null,
  failure: (r.failure as string | null) ?? null,
  steerCursor: Number(r.steer_cursor),
  createdAt: (r.created_at as Date).toISOString(),
  updatedAt: (r.updated_at as Date).toISOString(),
});

export interface CreateRunInput {
  ownerOid: string;
  ownerEmail: string;
  goal: string;
  mode: RunMode;
  modelId?: string | null;
  scenario?: unknown;
  stepBudget?: number;
  engineRev?: string | null;
}

export async function createRun(pool: Pool, input: CreateRunInput): Promise<AgentRun> {
  const runId = randomUUID();
  const budget = Math.max(1, Math.floor(input.stepBudget ?? DEFAULT_STEP_BUDGET));
  const { rows } = await pool.query(
    `INSERT INTO agent_runs
       (run_id, owner_oid, owner_email, model_id, goal, mode, status, step_budget, engine_rev, scenario)
     VALUES ($1, $2, $3, $4, $5, $6, 'queued', $7, $8, $9)
     RETURNING *`,
    [
      runId,
      input.ownerOid,
      input.ownerEmail,
      input.modelId ?? null,
      input.goal,
      input.mode,
      budget,
      input.engineRev ?? null,
      input.scenario === undefined ? null : JSON.stringify(input.scenario),
    ],
  );
  return rowToRun(rows[0]);
}

/**
 * One run, scoped to its owner.
 *
 * The owner is matched in the query rather than checked after loading, so there
 * is no path where a run is read and then found to belong to someone else.
 */
export async function getRun(
  pool: Pool,
  runId: string,
  ownerOid: string,
): Promise<AgentRun | null> {
  const { rows } = await pool.query(
    `SELECT * FROM agent_runs WHERE run_id = $1 AND owner_oid = $2`,
    [runId, ownerOid],
  );
  return rows.length ? rowToRun(rows[0]) : null;
}

export async function listRuns(pool: Pool, ownerOid: string, limit = 25): Promise<AgentRun[]> {
  const { rows } = await pool.query(
    `SELECT * FROM agent_runs WHERE owner_oid = $1 ORDER BY updated_at DESC LIMIT $2`,
    [ownerOid, Math.min(100, Math.max(1, limit))],
  );
  return rows.map(rowToRun);
}

/** Entries after `afterSeq`, oldest first. The timeline is read incrementally. */
export async function readEntries(
  pool: Pool,
  runId: string,
  afterSeq = 0,
  limit = 500,
): Promise<RunEntry[]> {
  const { rows } = await pool.query(
    `SELECT seq, uuid, kind, step, payload, created_at
       FROM agent_run_entries
      WHERE run_id = $1 AND seq > $2
      ORDER BY seq
      LIMIT $3`,
    [runId, afterSeq, Math.min(2000, Math.max(1, limit))],
  );
  return rows.map((r) => ({
    seq: Number(r.seq),
    uuid: r.uuid as string,
    kind: r.kind as EntryKind,
    step: Number(r.step),
    payload: r.payload,
    createdAt: (r.created_at as Date).toISOString(),
  }));
}

/**
 * Append entries, ignoring any whose uuid this run has already recorded.
 *
 * `ON CONFLICT DO NOTHING` is the whole idempotency story. A step that times out
 * after writing is retried by the next tick, and the second attempt's entries
 * land on the same uuids and are dropped — so a retry is cheap rather than
 * corrupting. Returns how many rows were actually new, which the tests assert on
 * because "it did not error" does not distinguish an insert from a silent drop.
 */
export async function appendEntries(
  pool: Pool,
  runId: string,
  step: number,
  entries: readonly NewEntry[],
): Promise<number> {
  let written = 0;
  for (const entry of entries) {
    // RETURNING rather than rowCount. A conflicting insert returns no row, which
    // is unambiguous; rowCount is not, and at least one Postgres implementation
    // reports 1 for a row it did not write. Counting what came back cannot
    // disagree with what is in the table.
    const { rows } = await pool.query(
      `INSERT INTO agent_run_entries (run_id, uuid, kind, step, payload)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (run_id, uuid) DO NOTHING
       RETURNING uuid`,
      [runId, entry.uuid ?? randomUUID(), entry.kind, step, JSON.stringify(entry.payload ?? null)],
    );
    written += rows.length;
  }
  return written;
}

/**
 * Take the lease, or return null because somebody else holds it.
 *
 * The guard is in the WHERE clause, so the claim is atomic against another
 * instance doing the same thing a millisecond later. A terminal run is excluded
 * here rather than checked by the caller, which is what makes "a terminal run is
 * never stepped again" a property of the store instead of a convention.
 */
export async function claim(
  pool: Pool,
  runId: string,
  leaseMs = LEASE_MS,
): Promise<{ run: AgentRun; leaseToken: string } | null> {
  const token = randomUUID();
  // The expiry is computed here and passed as a timestamp rather than built with
  // SQL interval arithmetic. It keeps the statement portable, and it makes the
  // value visible to a reader of this function instead of hidden in a dialect.
  const until = new Date(Date.now() + Math.max(1_000, leaseMs));
  const { rows } = await pool.query(
    `UPDATE agent_runs
        SET status = 'running',
            lease_token = $2,
            lease_until = $3,
            updated_at = now()
      WHERE run_id = $1
        AND status IN ('queued', 'running')
        AND (lease_until IS NULL OR lease_until < now())
      RETURNING *`,
    [runId, token, until],
  );
  return rows.length ? { run: rowToRun(rows[0]), leaseToken: token } : null;
}

/**
 * Steering, queued rather than pre-empting.
 *
 * Every system surveyed that offers both streaming steering and stateless
 * execution offers them as alternatives, not together. So a steer is an entry
 * the next step reads at its own boundary, and the UI must say "queued" rather
 * than implying the agent stops mid-thought. Describing it accurately is part
 * of the design, not a limitation to paper over.
 */
export async function queueSteer(pool: Pool, runId: string, text: string): Promise<void> {
  await pool.query(
    `INSERT INTO agent_run_entries (run_id, uuid, kind, step, payload)
     SELECT $1, $2, 'steer', step_count, $3::jsonb FROM agent_runs WHERE run_id = $1`,
    [runId, randomUUID(), JSON.stringify({ text })],
  );
}

/** Steers queued since the cursor, which only a committed step advances. */
async function pendingSteers(
  pool: Pool,
  runId: string,
  cursor: number,
): Promise<{ texts: string[]; cursor: number }> {
  const { rows } = await pool.query(
    `SELECT seq, payload FROM agent_run_entries
      WHERE run_id = $1 AND kind = 'steer' AND seq > $2
      ORDER BY seq`,
    [runId, cursor],
  );
  const texts = rows
    .map((r) => (r.payload as { text?: unknown } | null)?.text)
    .filter((t): t is string => typeof t === 'string');
  const next = rows.length ? Number(rows[rows.length - 1].seq) : cursor;
  return { texts, cursor: next };
}

export type StepResult =
  | { ok: true; run: AgentRun; wrote: number }
  | { ok: false; reason: 'busy' | 'terminal' | 'not_found' | 'budget_exhausted'; run: AgentRun | null };

/**
 * Advance one run by exactly one step.
 *
 * The order matters and is the reason this is not inlined into the handler:
 * claim, then read steers, then reason, then commit in a single statement that
 * also releases the lease. A failure anywhere before the commit leaves the row
 * exactly as it was, with a lease that expires on its own.
 *
 * The budget is checked after the claim and before the stepper, so an exhausted
 * run cannot spend one more step by racing. Exhaustion is a failure, not a
 * quiet stop: a run that was told to do something and did not finish has not
 * succeeded, and reporting it as `done` would be the agent-layer version of
 * printing an absent measurement as a number.
 */
export async function step(
  pool: Pool,
  runId: string,
  ownerOid: string,
  stepper: Stepper,
): Promise<StepResult> {
  const existing = await getRun(pool, runId, ownerOid);
  if (!existing) return { ok: false, reason: 'not_found', run: null };
  if (isTerminal(existing.status)) return { ok: false, reason: 'terminal', run: existing };

  const claimed = await claim(pool, runId);
  if (!claimed) return { ok: false, reason: 'busy', run: existing };
  const { run, leaseToken } = claimed;

  if (run.stepCount >= run.stepBudget) {
    const failed = await commit(pool, runId, leaseToken, run.stepCount, {
      kind: 'failed',
      error: `Step budget of ${run.stepBudget} exhausted before the run finished.`,
      entries: [
        {
          kind: 'error',
          payload: {
            reason: 'budget_exhausted',
            stepBudget: run.stepBudget,
            stepCount: run.stepCount,
          },
        },
      ],
    });
    return { ok: false, reason: 'budget_exhausted', run: failed ?? run };
  }

  const { texts, cursor } = await pendingSteers(pool, runId, run.steerCursor);

  let outcome: StepOutcome;
  try {
    outcome = await stepper({ run, steers: texts });
  } catch (error) {
    /* The message goes in the ENTRY as well as on the run. The first version kept it only on
     * the run record, and the reader is shown the ledger — so every thrown step reached the
     * screen as "The run stopped on an error." with the reason sitting in a column nobody
     * reads. A production agent that fails without saying why cannot be maintained, and this
     * is the same silence that let APEX reject orders for three months. */
    const why = error instanceof Error ? error.message : 'The step threw.';
    /*
     * Said out loud on the server as well, because until now it was not said anywhere a
     * maintainer looks. The reason reached the database and the reader's ledger and nothing
     * else: seven days of runtime errors on this project contained one pg SSL warning and no
     * trace of a failed run at all, so a report of "the run stopped on an error" could not be
     * investigated after the fact. The other model-reply paths - extract, position,
     * requirements - have logged their unusable replies all along; this one was the gap.
     *
     * The message and the run id only. The case itself is the reader's, some of it under
     * NDA, and belongs in the database rather than in a log line.
     */
    console.error(`[run ${runId}] step ${run.stepCount + 1} threw: ${why}`);
    outcome = {
      kind: 'failed',
      error: why,
      entries: [{ kind: 'error', payload: { thrown: true, error: why } }],
    };
  }

  const nextStep = run.stepCount + 1;
  const wrote = await appendEntries(pool, runId, nextStep, outcome.entries);
  const committed = await commit(pool, runId, leaseToken, nextStep, outcome, cursor);
  if (!committed) return { ok: false, reason: 'busy', run };
  return { ok: true, run: committed, wrote };
}

const STATUS_FOR: Record<StepOutcome['kind'], RunStatus> = {
  progress: 'running',
  awaiting_approval: 'awaiting_approval',
  done: 'done',
  failed: 'failed',
};

/**
 * Write the step's result and drop the lease, in one statement.
 *
 * Guarded on `lease_token` so a step whose lease expired mid-flight — because
 * the platform paused the function, say — cannot overwrite the work of whoever
 * claimed the run after it. It returns null in that case and the caller reports
 * `busy`, which is true: someone else has it.
 */
async function commit(
  pool: Pool,
  runId: string,
  leaseToken: string,
  stepCount: number,
  outcome: StepOutcome,
  steerCursor?: number,
): Promise<AgentRun | null> {
  const { rows } = await pool.query(
    `UPDATE agent_runs
        SET status = $3,
            step_count = $4,
            failure = $5,
            steer_cursor = COALESCE($6, steer_cursor),
            lease_token = NULL,
            lease_until = NULL,
            updated_at = now()
      WHERE run_id = $1 AND lease_token = $2
      RETURNING *`,
    [
      runId,
      leaseToken,
      STATUS_FOR[outcome.kind],
      stepCount,
      outcome.kind === 'failed' ? outcome.error : null,
      steerCursor ?? null,
    ],
  );
  return rows.length ? rowToRun(rows[0]) : null;
}

/**
 * Record a decision on a gate and release the run, or end it.
 *
 * A rejection is `cancelled`, not `failed`: the agent did what was asked and a
 * person said no. Conflating the two would make the failure count useless as a
 * measure of how often the agent is wrong.
 */
export async function decide(
  pool: Pool,
  runId: string,
  ownerOid: string,
  approved: boolean,
  note: string | null,
  decidedBy: string,
): Promise<AgentRun | null> {
  const run = await getRun(pool, runId, ownerOid);
  if (!run || run.status !== 'awaiting_approval') return null;

  await appendEntries(pool, runId, run.stepCount, [
    { kind: 'approval', payload: { approved, note, decidedBy } },
  ]);

  const { rows } = await pool.query(
    `UPDATE agent_runs
        SET status = $2, updated_at = now(),
            failure = CASE WHEN $2 = 'cancelled' THEN 'Rejected at an approval gate.' ELSE failure END
      WHERE run_id = $1 AND status = 'awaiting_approval'
      RETURNING *`,
    [runId, approved ? 'queued' : 'cancelled'],
  );
  return rows.length ? rowToRun(rows[0]) : null;
}

/** Stop a run. Idempotent, and refuses to resurrect a terminal one. */
export async function cancel(
  pool: Pool,
  runId: string,
  ownerOid: string,
  reason: string,
): Promise<AgentRun | null> {
  const { rows } = await pool.query(
    `UPDATE agent_runs
        SET status = 'cancelled', failure = $3, lease_token = NULL, lease_until = NULL,
            updated_at = now()
      WHERE run_id = $1 AND owner_oid = $2 AND status NOT IN ('done', 'failed', 'cancelled')
      RETURNING *`,
    [runId, ownerOid, reason],
  );
  return rows.length ? rowToRun(rows[0]) : null;
}
