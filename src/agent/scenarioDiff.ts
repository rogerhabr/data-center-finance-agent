// What a proposed change would do, before anybody agrees to it.
//
// This is the approval surface, and it is the one affordance the research found in no
// surveyed product: every agentic tool reviewed shows a user *what the agent wants to do*
// — a diff of inputs, a list of edits, a plan. None of them shows *what would happen*.
// For a finance model that distinction is the whole thing. "Set PUE to 1.25" tells a
// reader nothing they can act on; "this moves minimum DSCR from 1.11 to 1.19 and equity
// IRR down two points" is the decision.
//
// It is nearly free here only because the engine is deterministic and pure: run it twice,
// on a copy, and compare. Nothing is committed, nothing is cached, and the scenario the
// user is looking at is untouched until they say yes.
import { runModel } from '../engine/model.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import type { RefFormat } from './valueRef.js';

/** One input the change would move. */
export interface InputChange {
  section: string;
  field: string;
  before: unknown;
  after: unknown;
}

/**
 * One headline the change would move.
 *
 * `before` and `after` are nullable because the engine returns null for a quantity it
 * cannot work out, and a delta against an unknown is unknown — not zero, and not an
 * improvement. The direction carries that explicitly so a renderer cannot accidentally
 * draw an arrow for a number nobody has.
 */
export interface MetricDelta {
  key: string;
  label: string;
  format: RefFormat;
  before: number | null;
  after: number | null;
  delta: number | null;
  direction: 'up' | 'down' | 'flat' | 'unknown';
  /** True when a bigger number is worse — cost, payback, PUE. */
  lowerIsBetter: boolean;
}

export interface ScenarioDiff {
  changes: InputChange[];
  metrics: MetricDelta[];
  /**
   * Set when the proposed scenario could not be run at all.
   *
   * A change that breaks the engine must be shown as broken, not as a diff with
   * plausible-looking numbers on one side. Approving something that cannot be computed
   * is the one outcome this surface exists to prevent.
   */
  error: string | null;
}

/**
 * The headlines a lender argues about.
 *
 * Deliberately short. A diff that lists forty metrics is a report, and a reviewer scanning
 * a report does not notice the one that moved. Each entry says which direction is good,
 * because "DSCR fell" and "cost fell" are not the same news and a renderer should not have
 * to know finance to colour them.
 */
export const DIFF_METRICS: ReadonlyArray<{
  key: keyof ModelResults & string;
  label: string;
  format: RefFormat;
  lowerIsBetter: boolean;
}> = [
  { key: 'equityIrrWithTvPct', label: 'Equity IRR', format: 'percent', lowerIsBetter: false },
  { key: 'projectNpv', label: 'Project NPV', format: 'usd', lowerIsBetter: false },
  { key: 'minDscr', label: 'Minimum DSCR', format: 'ratio', lowerIsBetter: false },
  { key: 'minInterestCover', label: 'Minimum interest cover', format: 'ratio', lowerIsBetter: false },
  { key: 'equityMoic', label: 'Equity MOIC', format: 'ratio', lowerIsBetter: false },
  { key: 'yieldOnCostPct', label: 'Yield on cost', format: 'percent', lowerIsBetter: false },
  {
    key: 'levelisedCostUsdPerKwMonth',
    label: 'Levelised cost',
    format: 'number',
    lowerIsBetter: true,
  },
  { key: 'effectivePue', label: 'Effective PUE', format: 'ratio', lowerIsBetter: true },
  { key: 'equityPaybackYears', label: 'Equity payback', format: 'years', lowerIsBetter: true },
];

/**
 * A finite number, or null. Anything else the engine produced is not a figure.
 *
 * Exported because NaN and Infinity are states the engine does not reach on any input a
 * test can reasonably construct, and a rule that cannot be exercised is a rule nobody has
 * checked. Testing it directly is honest; pretending an end-to-end case covers it is not.
 */
export function asFigure(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/**
 * Treat a move smaller than this as flat.
 *
 * Floating-point arithmetic makes an unrelated input nudge the twelfth decimal of every
 * metric, and a diff that flags nine metrics as "changed" when one input moved is a diff
 * nobody reads. The threshold is relative, because an NPV in hundreds of millions and a
 * DSCR near one cannot share an absolute one.
 */
const RELATIVE_EPSILON = 1e-9;

/** Exported for the same reason as `asFigure`: the thresholds need exercising directly. */
export function direction(
  before: number | null,
  after: number | null,
): { delta: number | null; direction: MetricDelta['direction'] } {
  if (before === null || after === null) return { delta: null, direction: 'unknown' };
  const delta = after - before;
  const scale = Math.max(Math.abs(before), Math.abs(after), 1);
  if (Math.abs(delta) <= scale * RELATIVE_EPSILON) return { delta: 0, direction: 'flat' };
  return { delta, direction: delta > 0 ? 'up' : 'down' };
}

export interface ProposedChange {
  section: string;
  values: Record<string, unknown>;
}

/**
 * Apply a proposed change to a copy and report what it would do.
 *
 * `base` is never touched. That is the property the name promises and the one worth
 * testing hardest: a preview that quietly mutated the live scenario would commit the
 * change at the moment it offered to show it, and the gate would be theatre.
 */
export function diffScenario(
  base: ModelInputs,
  proposed: ProposedChange,
  /**
   * The engine. Injectable only so the failure path can be reached: an engine that throws
   * is a state no input constructs on demand, and the branch that turns a throw into a
   * visible error is the one that stops a broken change being approved.
   */
  run: (inputs: ModelInputs) => ModelResults = runModel,
): ScenarioDiff {
  const after = structuredClone(base) as ModelInputs;
  const section = after[proposed.section as keyof ModelInputs] as unknown as
    | Record<string, unknown>
    | undefined;

  if (!section || typeof section !== 'object') {
    return {
      changes: [],
      metrics: [],
      error: `There is no "${proposed.section}" section to change.`,
    };
  }

  const current = base[proposed.section as keyof ModelInputs] as unknown as Record<
    string,
    unknown
  >;

  /*
   * A field the section does not have is a broken change, not a change worth nothing.
   *
   * Writing an unrecognised key onto the clone and running the engine anyway produces the
   * most misleading output this surface can produce: every headline flat, verdict
   * `neutral`, which reads as "this change is safe, it does nothing" when the truth is
   * that nothing was changed because the field does not exist. `technical.pue` made that
   * reachable — it was a real field until PUE became derived, and it is the first field an
   * agent reaches for.
   *
   * `invalidSetInputs` already refuses this upstream of the only production caller, so
   * this is the second of two guards rather than the only one. It is here because the
   * failure mode is silent: if the upstream guard is ever relaxed or bypassed, the symptom
   * is not an error but a confident flat diff, and nobody looks twice at those.
   *
   * Tested by key presence, not by value. A nullable field holds null, never undefined,
   * so `in` asks the question that matters — is this field declared — rather than whether
   * it happens to be filled in.
   */
  const unknown = Object.keys(proposed.values).filter((field) => !(field in current));
  if (unknown.length) {
    return {
      changes: [],
      metrics: [],
      error: `There is no "${unknown.join('", "')}" to change on ${proposed.section}.`,
    };
  }

  const changes: InputChange[] = [];
  for (const [field, value] of Object.entries(proposed.values)) {
    changes.push({ section: proposed.section, field, before: current[field], after: value });
    section[field] = value;
  }

  let beforeResults: ModelResults;
  let afterResults: ModelResults;
  try {
    beforeResults = run(base);
    afterResults = run(after);
  } catch (error) {
    return {
      changes,
      metrics: [],
      error: error instanceof Error ? error.message : 'The engine could not run this change.',
    };
  }

  const metrics = DIFF_METRICS.map(({ key, label, format, lowerIsBetter }) => {
    const b = asFigure((beforeResults as unknown as Record<string, unknown>)[key]);
    const a = asFigure((afterResults as unknown as Record<string, unknown>)[key]);
    const { delta, direction: dir } = direction(b, a);
    return { key, label, format, before: b, after: a, delta, direction: dir, lowerIsBetter };
  });

  return { changes, metrics, error: null };
}

/**
 * Is this change good news, bad news, or neither?
 *
 * Only ever a summary of the metrics that actually moved. A change with nothing moving is
 * `neutral` rather than `better`, because "no effect" and "an improvement" are different
 * answers and a gate that conflates them teaches a reviewer to click through.
 */
export function verdictOf(diff: ScenarioDiff): 'better' | 'worse' | 'mixed' | 'neutral' | 'unknown' {
  if (diff.error) return 'unknown';
  const moved = diff.metrics.filter((m) => m.direction === 'up' || m.direction === 'down');
  if (moved.length === 0) {
    // Everything unknown is not the same as nothing moving.
    return diff.metrics.every((m) => m.direction === 'unknown') ? 'unknown' : 'neutral';
  }
  const good = moved.filter((m) => (m.direction === 'up') !== m.lowerIsBetter).length;
  if (good === moved.length) return 'better';
  if (good === 0) return 'worse';
  return 'mixed';
}
