import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import { resolveRef, type Fragment, type ValueRef } from '../../src/agent/valueRef.js';
import type { ModelInputs } from '../../src/engine/types.js';
import { SCHEMA } from '../../api/_lib/db.js';
import type { Harness } from '../../api/_lib/agent/harness.js';
import { learnFromRun, recallLessons } from '../../api/_lib/agent/lessonStore.js';
import { createRun, getRun, readEntries, step, type RunEntry } from '../../api/_lib/agent/runStore.js';
import { loadSession, recordedFrom, saveMessages, saveScenario } from '../../api/_lib/agent/session.js';
import { makeStepper, type ModelCall } from '../../api/_lib/agent/stepper.js';
import { expectedScenario, startScenario, TOLERANCE, truthOf, type HarnessCase } from './cases.js';

/**
 * Drive one case through the real run store, then grade what it left behind.
 *
 * The driver is the production path: `createRun`, `loadSession`, `step` with the
 * stepper, `saveScenario` / `saveMessages`, against pg-mem executing the real DDL. A
 * grader fed from a hand-rolled loop would test the loop it was fed from; this one tests
 * the wiring a deployed run goes through, including the budget enforcement in `step()`.
 *
 * Grading is deterministic — no model judges a model. Five checks, each 0 or 1:
 *
 *   finished      the run reached `done`, not budget exhaustion or failure
 *   inputs        the final scenario equals the start with exactly the case's patch applied —
 *                 not merely containing it, so an extra change is a failure
 *   cites         the accepted conclusion carries a ref whose path is the case's metric
 *   correct       that ref resolves to the engine's truth (relative error <= TOLERANCE)
 *   acknowledges  the conclusion accounted for every failing design check the finish gate
 *                 attached to it, and claimed none that was not failing
 *
 * A case passes only when all five do. `correct` is the one that matters and the three
 * before it exist to explain it: a run can set the right inputs and still cite a run_model
 * made before it set them, and only the value check sees that.
 *
 * `acknowledges` grades a different obligation, and it was added once there was something
 * deterministic to grade it against. The finish gate re-runs the design checks on the case
 * as it finally stands and attaches every failing one to the conclusion, whether or not the
 * agent looked; the prompt requires the agent to list the ids it dealt with. So the ids are
 * on the record, both sides of them, and comparing the two needs no judge. Every one of the
 * 126 generated cases carries at least one failing check — all of them `dscr-covenant`, and
 * a third of them two more — so this check fires on every case rather than lying dormant,
 * which was the first thing measured about it.
 *
 * **What `acknowledges` does not grade: whether the prose says anything about the failure.**
 * An agent that lists every attached id and writes about none of them scores 1 here. That
 * is deliberate and it is the honest limit of a deterministic grader — acknowledging is a
 * claim, not a treatment, and the UI labels it that way too (src/agent/RodgePanel.tsx). The
 * check catches the agent that ignores the failures, which is the common failure and the one
 * worth catching; it cannot catch the agent that pays lip service, and nothing short of a
 * model judge or a structured verdict field on `finish` would.
 *
 * It also does not grade whether the prose around the figure draws the right conclusion
 * from it, and it still does not. What changed on 2026-10-23 is that it no longer has to:
 * the claim is now checked where it is made rather than where it is scored. A live run
 * cited a debt-life average cover of 1.31x correctly and wrote that it "sits below" a
 * covenant of 1.30x, so `finish` takes a `compare` fragment whose direction the renderer
 * works out from the two resolved figures, and a relation asserted in prose is refused the
 * way a numeral is. Both sides are refs, so the threshold is shown rather than asserted —
 * in that sentence the covenant was never cited at all. See `src/agent/valueRef.ts`.
 *
 * That is a push onto the checked path and not a seal, and the residue is still ungraded
 * here: a paraphrase that implies a relation without using one of the refused phrases
 * reaches the reader unchecked. Catching that needs a judge, which this grader exists to
 * avoid.
 */

/**
 * Same engine, same inputs, same code: the cited value and the truth should be the same
 * float. TOLERANCE (cases.ts, one copy: the generator's "moves" gate is defined against
 * it) only absorbs a JSON round-trip through the store, which preserves doubles exactly in
 * practice; it is not a modelling tolerance.
 */
export { TOLERANCE };

export type CheckName = 'finished' | 'inputs' | 'cites' | 'correct' | 'acknowledges';
export const CHECKS: CheckName[] = ['finished', 'inputs', 'cites', 'correct', 'acknowledges'];

/**
 * Whether there was a conclusion to grade.
 *
 * The four checks after `finished` ask questions about a conclusion — which inputs it was
 * computed from, what it cited, whether the figure is right, which failing checks it owned.
 * A run that stopped at an approval gate has no conclusion, so on all four it reads false
 * for the same reason an empty page reads false: there is nothing there, which is not the
 * same finding as a wrong answer and must not be averaged in with one.
 *
 * `pass` still counts a gated run as a failure, and deliberately. The prompt's instruction
 * is to change only what the goal names OR to finish and say what it would have changed;
 * parking at a gate is a failure to deliver, and dropping those cases from the pass
 * denominator would flatter the score by discarding the cases handled worst.
 */
export const concluded = (r: Pick<CaseResult, 'status'>): boolean => r.status === 'done';

/**
 * Whether the case ever ran.
 *
 * A run reaches `failed` when stepping threw, which is the machinery rather than a verdict:
 * the first full run of the set, on 2026-10-23, had 38 of 126 cases refused by the model
 * API for want of credit, each with a `failure` of "Your credit balance is too low". The
 * summary reported `eval 5/42` and `all 17/126`, dividing by cases that were never served —
 * the same defect as counting a gated run as a wrong answer, one level further down and
 * introduced by the fix for it.
 *
 * So a case that errored is excluded from the rates and reported on its own. The honest
 * figures for that run were 5/28 on the held-out split and 17/88 over everything, and a
 * reader given 12% instead of 18% would have drawn a conclusion about the agent from the
 * state of an account.
 */
export const ran = (r: Pick<CaseResult, 'status'>): boolean => r.status !== 'failed';

/**
 * How many runs stopped in each terminal state, so a stall is never read as a wrong answer.
 *
 * Keyed by whatever status came back rather than by a list written here: a state this file
 * does not know about must appear in the report, not be silently dropped into a total that
 * no longer adds up.
 */
export function outcomes(results: readonly Pick<CaseResult, 'status'>[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const r of results) out[r.status] = (out[r.status] ?? 0) + 1;
  return out;
}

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
  /** What this case cost, when the call being graded reports it. */
  usage?: { inputTokens: number; outputTokens: number; cacheReadTokens: number; cacheWriteTokens: number };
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

/** The payload of the last accepted conclusion, or null if the run never finished one. */
function conclusionNote(entries: readonly RunEntry[]): Record<string, unknown> | null {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const p = entries[i].payload as { conclusion?: unknown; fragments?: unknown } | null;
    if (entries[i].kind === 'note' && p?.conclusion && Array.isArray(p.fragments)) {
      return p as Record<string, unknown>;
    }
  }
  return null;
}

/** The last accepted conclusion's fragments, or null if the run never finished one. */
export function conclusionOf(entries: readonly RunEntry[]): Fragment[] | null {
  const note = conclusionNote(entries);
  return note ? (note.fragments as Fragment[]) : null;
}

const idsOf = (v: unknown): string[] =>
  Array.isArray(v)
    ? v
        .map((x) => (typeof x === 'string' ? x : typeof (x as { id?: unknown })?.id === 'string' ? (x as { id: string }).id : null))
        .filter((x): x is string => x !== null)
    : [];

/**
 * Whether the conclusion accounted for the failures attached to it.
 *
 * Both sides come off the conclusion's own payload, written by the finish gate: the
 * failing checks it re-ran, and the ids the agent claimed. A run that never finished has
 * nothing to account for and fails, because the obligation is part of concluding — scoring
 * it as a pass would hand a stalled run a free check.
 */
export function acknowledgesFailures(entries: readonly RunEntry[]): boolean {
  const note = conclusionNote(entries);
  if (!note) return false;
  const failing = new Set(idsOf(note.failingChecks));
  const claimed = new Set(idsOf(note.acknowledged));
  for (const id of failing) if (!claimed.has(id)) return false;
  // Claiming an id that is not failing is its own defect: it reads to a person as a
  // failure dealt with where the engine never raised one. The stepper already computes
  // this set; the grader scores it rather than trusting the agent's list.
  for (const id of claimed) if (!failing.has(id)) return false;
  return true;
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
    acknowledges: acknowledgesFailures(run.entries),
  };
  return { checks, pass: CHECKS.every((k) => checks[k]), truth, cited };
}

/**
 * The owner every eval run belongs to.
 *
 * Exported because lessons are scoped to an owner, so a test that seeds the store has to
 * seed it under this exact value. A second copy of the literal in the test file would pass
 * while measuring a store nobody reads.
 */
export const OWNER = 'harness-eval';

/**
 * Run one case until it stops.
 *
 * It stops at a gate as well as at a conclusion, and the gate is not an anomaly: `authorise`
 * returns `ask` in autonomous mode for a write to a field the goal does not name, which is
 * goal confinement doing its job. An earlier version of this comment said autonomous mode
 * never raises a gate. It does, on real cases — measured 3 of 5 held-out cases on
 * 2026-10-23 — and because the scripted agents in the selftest never attempt an
 * out-of-scope write, nothing here had ever seen it happen.
 *
 * There is no owner to approve anything in an eval, so a gated run ends with no conclusion.
 * `status` records which it was, and `concluded` below is what the check rates are divided
 * by. Approving on the agent's behalf was considered and rejected: it would measure Rodge
 * with an owner standing over it, which is supervised mode and a different product, and it
 * would raise the score by removing the effect of a guard — the one way of moving this
 * number that is never allowed.
 */
/**
 * `memory` is the one piece of the production prompt an eval run can choose to omit.
 *
 * The route loads `recallLessons` before the turn and calls `learnFromRun` after the run
 * settles, so a deployed Rodge carries what earlier runs showed its owner. Until 2026-11-30
 * this driver passed no `lessons` at all, and `stepper.ts` renders `recallBlock(deps.lessons
 * ?? [])` — an empty string. The table was in the schema `freshPool` executes, so it existed,
 * empty, in every run ever scored, read by nothing and written by nothing. Every published
 * harness number is therefore a no-memory number, which is worth knowing before any of them
 * is compared against a run made with this argument supplied.
 *
 * Pass one pool for a whole sweep, not one per case: the quantity being measured is what
 * accumulates across runs, so a fresh store per case would measure nothing and look like it
 * had measured something. That shared store is also the cost — cases stop being independent
 * and their order starts to matter. See `run.ts` for what that does to a resumed sweep.
 *
 * Recall is read once here rather than inside the loop. Production reads it per request, but
 * a run only teaches once it has settled, so lessons cannot change mid-case and the two are
 * the same read.
 */
export async function runCase(
  pool: Pool,
  c: HarnessCase,
  harness: Harness,
  call: ModelCall,
  memory?: Pool,
): Promise<CaseResult> {
  const lessons = memory ? await recallLessons(memory, OWNER) : [];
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
        lessons,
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

  /*
   * What this run teaches the next one, from its own record and nothing else — the same
   * three arguments the route passes. A gated run teaches here too, and must: the reach
   * outside the goal is recorded in the arguments the gate parked, so the run that ends
   * `awaiting_approval` is the one with something to say.
   */
  if (memory) await learnFromRun(memory, OWNER, { goal: c.goal, status: final.status, entries }, new Date());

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
