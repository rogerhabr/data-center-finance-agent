import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import { resolveRef, type Fragment, type ValueRef } from '../../src/agent/valueRef';
import type { ModelInputs } from '../../src/engine/types';
import { SCHEMA } from '../../api/_lib/db';
import type { Harness } from '../../api/_lib/agent/harness';
import { createRun, getRun, readEntries, step, type RunEntry } from '../../api/_lib/agent/runStore';
import { loadSession, recordedFrom, saveMessages, saveScenario } from '../../api/_lib/agent/session';
import { makeStepper, type ModelCall } from '../../api/_lib/agent/stepper';
import { expectedScenario, startScenario, TOLERANCE, truthOf, type HarnessCase } from './cases';

/**
 * Drive one case through the real run store, then grade what it left behind.
 *
 * The driver is the production path: `createRun`, `loadSession`, `step` with the
 * stepper, `saveScenario` / `saveMessages`, against pg-mem executing the real DDL. A
 * grader fed from a hand-rolled loop would test the loop it was fed from; this one tests
 * the wiring a deployed run goes through, including the budget enforcement in `step()`.
 *
 * Grading is deterministic — no model judges a model. Four checks, each 0 or 1:
 *
 *   finished  the run reached `done`, not budget exhaustion or failure
 *   inputs    the final scenario equals the start with exactly the case's patch applied —
 *             not merely containing it, so an extra change is a failure
 *   cites     the accepted conclusion carries a ref whose path is the case's metric
 *   correct   that ref resolves to the engine's truth (relative error <= TOLERANCE)
 *
 * A case passes only when all four do. `correct` is the one that matters and the one the
 * others exist to explain: a run can set the right inputs and still cite a run_model made
 * before it set them, and only the value check sees that.
 *
 * What it does not grade: whether the prose around the figure draws the right conclusion
 * from it. A sentence saying "clears the covenant" next to a correctly cited figure that
 * does not is scored as correct. That needs either a structured verdict field on finish —
 * a tool-schema change, ruled out of scope — or a model judge, which this grader exists
 * to avoid.
 */

/**
 * Same engine, same inputs, same code: the cited value and the truth should be the same
 * float. TOLERANCE (cases.ts, one copy: the generator's "moves" gate is defined against
 * it) only absorbs a JSON round-trip through the store, which preserves doubles exactly in
 * practice; it is not a modelling tolerance.
 */
export { TOLERANCE };

export type CheckName = 'finished' | 'inputs' | 'cites' | 'correct';
export const CHECKS: CheckName[] = ['finished', 'inputs', 'cites', 'correct'];

export interface CaseResult {
  id: string;
  split: HarnessCase['split'];
  status: string;
  checks: Record<CheckName, boolean>;
  pass: boolean;
  truth: number | null;
  cited: number | null;
  stepsUsed: number;
  stepBudget: number;
  refusedConclusions: number;
  refusedTools: number;
  failure: string | null;
}

export async function freshPool(): Promise<Pool> {
  const pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await pool.query(SCHEMA);
  return pool;
}

/** Key order is not meaningful in a scenario; compare canonically. */
function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v as object)
        .sort()
        .map((k) => [k, canonical((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}

export function sameScenario(a: ModelInputs, b: ModelInputs): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

/** The last accepted conclusion's fragments, or null if the run never finished one. */
export function conclusionOf(entries: readonly RunEntry[]): Fragment[] | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const p = entries[i].payload as { conclusion?: unknown; fragments?: unknown } | null;
    if (entries[i].kind === 'note' && p?.conclusion && Array.isArray(p.fragments)) {
      return p.fragments as Fragment[];
    }
  }
  return null;
}

export function grade(
  c: HarnessCase,
  run: { status: string; scenario: ModelInputs; entries: readonly RunEntry[] },
): Pick<CaseResult, 'checks' | 'pass' | 'truth' | 'cited'> {
  const truth = truthOf(c);
  const fragments = conclusionOf(run.entries) ?? [];
  const target = fragments
    .map((f) => ('ref' in f ? (f.ref as ValueRef) : null))
    .find((r): r is ValueRef => r !== null && r.path === c.metric);

  let cited: number | null = null;
  if (target) {
    const resolved = resolveRef(target, recordedFrom(run.entries));
    if (resolved.ok) cited = resolved.value;
  }

  const correct =
    truth !== null &&
    cited !== null &&
    Math.abs(cited - truth) <= TOLERANCE * Math.max(1, Math.abs(truth));

  const checks: Record<CheckName, boolean> = {
    finished: run.status === 'done',
    inputs: sameScenario(run.scenario, expectedScenario(c)),
    cites: target !== undefined,
    correct,
  };
  return { checks, pass: CHECKS.every((k) => checks[k]), truth, cited };
}

const OWNER = 'harness-eval';

/** Run one case to a terminal state (or a gate, which autonomous mode never raises). */
export async function runCase(
  pool: Pool,
  c: HarnessCase,
  harness: Harness,
  call: ModelCall,
): Promise<CaseResult> {
  const created = await createRun(pool, {
    ownerOid: OWNER,
    ownerEmail: `${OWNER}@local`,
    goal: c.goal,
    mode: 'autonomous',
    scenario: startScenario(c),
    stepBudget: harness.stepBudget,
  });

  for (;;) {
    const current = await getRun(pool, created.runId, OWNER);
    if (!current || ['done', 'failed', 'cancelled', 'awaiting_approval'].includes(current.status)) break;

    const session = await loadSession(pool, current);
    const before = session.messages.length;
    const result = await step(
      pool,
      created.runId,
      OWNER,
      makeStepper({
        call,
        scenario: session.scenario,
        recorded: session.recorded,
        messages: session.messages,
        harness,
      }),
    );
    if (!result.ok) break;
    await saveScenario(pool, created.runId, session.scenario);
    await saveMessages(pool, created.runId, session.messages, before);
  }

  const final = await getRun(pool, created.runId, OWNER);
  if (!final) throw new Error(`Run ${created.runId} vanished.`);
  const entries = await readEntries(pool, created.runId, 0, 2000);
  const scenario = (final.scenario as ModelInputs | null) ?? startScenario(c);
  const graded = grade(c, { status: final.status, scenario, entries });

  return {
    id: c.id,
    split: c.split,
    status: final.status,
    ...graded,
    stepsUsed: final.stepCount,
    stepBudget: final.stepBudget,
    refusedConclusions: entries.filter((e) => (e.payload as { rejected?: unknown })?.rejected === 'finish').length,
    refusedTools: entries.filter((e) => (e.payload as { refused?: unknown })?.refused).length,
    failure: final.failure,
  };
}
