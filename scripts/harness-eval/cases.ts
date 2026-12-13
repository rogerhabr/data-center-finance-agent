import { createHash } from 'node:crypto';
import { invalidSetInputs } from '../../api/_lib/agent/tools.js';
import { fieldsNamedBy } from '../../src/agent/named.js';
import { SETTABLE } from '../../src/agent/settable.js';
import { defaultInputs } from '../../src/engine/defaults.js';
import { rng } from '../../src/engine/fuzz/generate.js';
import { checkInvariants } from '../../src/engine/fuzz/invariants.js';
import { runModel } from '../../src/engine/model.js';
import { REGIONS } from '../../src/engine/reference.js';
import type { ModelInputs, ModelResults, RegionKey } from '../../src/engine/types.js';

/**
 * Cases for scoring the agent's harness, generated, each with a truth the engine computes.
 *
 * A case is a goal in words, the input patch that goal asks for, the region whose default
 * case it starts from, the loop regime it starts on, and the one metric the answer must
 * cite. The truth is not written
 * down anywhere: it is `runModel` on that region's defaults with the patch applied, so it
 * cannot drift from the engine and a reviewer can reproduce any case with one call.
 *
 * Generated rather than written because nine hand-written cases bounded a zero-failure
 * rate only below 28%, and keep/discard on three of them moved in thirds. The generator is
 * deterministic: same engine, same set. When the engine changes, truths change and so does
 * `caseSetId`, the way the fuzz campaign is keyed to the engine hash — a score is only
 * comparable to another score on the same id.
 *
 * Every candidate passes five gates or is dropped, and the funnel is printed by the
 * selftest with its denominators:
 *
 *  1. changes   the rounded patch differs from the start value (a no-op tests nothing)
 *  2. named     `fieldsNamedBy(goal)` names the field — the same parser the goal
 *               confinement in `authorise` runs, so a correct agent is never parked
 *  3. accepted  `invalidSetInputs` accepts it — the same check the tool runs
 *  4. sound     the engine runs and `checkInvariants` finds nothing — the fuzz campaign's
 *               own identities, so a perturbation cannot take the case somewhere the
 *               engine is not defined (a UPS efficiency of 105%, say)
 *  5. moves     the metric moves by more than GRADING_MARGIN x the grading tolerance, so
 *               an agent that ignored the patch, or cited a run from before it, fails
 *
 * Gate 5 exists because of a measured case: the live run's default goal changes
 * `dlcRackKw` 200 -> 120 and minDscr, equity IRR and capex are identical to every digit.
 *
 * Two loop regimes, which is what the two energy bases became.
 *
 * The dimension used to be `energyBasis`. Every region defaulted to `'entered'`, where PUE
 * was typed in and the plant inputs fed nothing financial — design dry-bulb and rack
 * density moved no metric in any region — while on `'loops'` PUE was computed from the
 * cooling loops and those inputs reached the energy cost and the cover ratios. A case set
 * on `'entered'` alone could not test the grid-to-chip link at all, so both were generated.
 *
 * There is no basis to choose now: PUE is always derived from the loops, so the
 * grid-to-chip link is live on every case and the half of the chain the defaults used to
 * hide is never hidden. What the second start scenario is still worth having for is a
 * different operating point, so it is a different LOOP rather than a different basis: the
 * region's own design, and the same design ten degrees colder, which lowers the chiller
 * COP and the free-cooling hours and so moves PUE and everything downstream of it.
 *
 * Case ids carry the regime, so this changes the population. `caseSetId` moves with it,
 * which is the mechanism that stops a score taken on the old set being compared with one
 * taken on this.
 *
 * The patch values are test inputs, not reference data. They claim nothing about the
 * world and carry no provenance entry. `STEP` is a test-design parameter: the size of the
 * perturbation, chosen so the metric moves while gate 4 still holds; it estimates nothing.
 *
 * Splits are assigned by FIELD, not by case: every case on a field lands in one split.
 *  - feedback: a proposer may read these execution reports when revising a harness
 *  - score:    a revision is kept or discarded on these
 *  - eval:     reported, never seen by the proposer or used for selection
 * So the eval split asks about fields the proposer has never seen a report on — the
 * unseen-task-family split of arXiv:2609.35738 §5.1. Splitting by case would leak: a
 * prompt tuned on "set the debt tenor" in feedback would be graded on "set the debt tenor"
 * in eval.
 */

export type Split = 'feedback' | 'score' | 'eval';
export const SPLITS: readonly Split[] = ['feedback', 'score', 'eval'];

/**
 * Metrics a case may ask for: flat numeric fields on ModelResults. `avgDscr` is
 * deliberately absent — the wrong-metric saboteur cites it, and a case that asked for it
 * would let that saboteur through.
 */
export type Metric = 'minDscr' | 'equityIrrWithTvPct' | 'projectIrrWithTvPct' | 'projectNpv' | 'equityMoic';

export const METRIC_PHRASE: Readonly<Record<Metric, string>> = {
  minDscr: 'the minimum DSCR',
  equityIrrWithTvPct: 'the equity IRR including terminal value',
  projectIrrWithTvPct: 'the project IRR including terminal value',
  projectNpv: 'the project NPV',
  equityMoic: 'the equity multiple on invested capital',
};
const METRICS = Object.keys(METRIC_PHRASE) as Metric[];

export type Patch = Partial<Record<keyof ModelInputs, Record<string, unknown>>>;

export type LoopRegime = 'as-designed' | 'cold';
export const LOOPS: readonly LoopRegime[] = ['as-designed', 'cold'];
const LOOP_TEXT: Readonly<Record<LoopRegime, string>> = {
  'as-designed': '',
  cold: ' with the facility water loop ten degrees colder',
};
/** Ten degrees: enough to move PUE materially, well inside a designable range. */
const COLD_LOOP_SHIFT_C = 10;

export interface HarnessCase {
  id: string;
  split: Split;
  region: RegionKey;
  loop: LoopRegime;
  goal: string;
  patch: Patch;
  metric: Metric;
}

/** Test-design: the relative size of a perturbation. See the header; not an estimate. */
export const STEP = 0.1;
/** Test-design: cases kept per field, so no field dominates the set. */
export const CASES_PER_FIELD = 7;
/** A metric must move by this multiple of the grading tolerance (gate 5). */
export const GRADING_MARGIN = 1_000;
/** Grading tolerance, shared with grade.ts: a JSON round-trip, not a modelling tolerance. */
export const TOLERANCE = 1e-9;
/** The generator's seed. Arbitrary; changing it draws a different, equally valid set. */
export const SEED = 20261016n;

type Unit = (typeof SETTABLE)[number]['unit'];

/** How a value is rounded and said, per unit. */
const SAY: Partial<Record<Unit, { round: (v: number) => number; text: (v: number) => string }>> = {
  percent: { round: (v) => Math.round(v * 10) / 10, text: (v) => `${v} percent` },
  years: { round: (v) => Math.round(v), text: (v) => `${v} years` },
  plain: { round: (v) => Math.round(v * 100) / 100, text: (v) => `${v}` },
  usd: { round: (v) => Math.round(v), text: (v) => `${v} USD per kW-month` },
  'usd-per-kwh': { round: (v) => Math.round(v * 1000) / 1000, text: (v) => `${v} USD per kWh` },
  kw: { round: (v) => Math.round(v), text: (v) => `${v} kW` },
};

/**
 * Fields a goal can set. Option fields are not numbers; the two loads are named only
 * when the goal also states the direct-to-chip and air split (src/agent/named.ts), which
 * a one-field goal cannot do.
 */
const FIELDS = SETTABLE.filter((s) => SAY[s.unit] !== undefined);

/** The one field a generated case patches, as `section.key`. */
export function fieldOf(c: Pick<HarnessCase, 'patch'>): string {
  const [section, values] = Object.entries(c.patch)[0];
  return `${section}.${Object.keys(values!)[0]}`;
}

export function startScenario(c: Pick<HarnessCase, 'region' | 'loop'>): ModelInputs {
  const inputs = defaultInputs(c.region);
  if (c.loop === 'cold') {
    // Supply and return together, so the loop delta — and with it the flow, the pumping
    // power and the hydraulics — is unchanged and only the operating point moves.
    inputs.technical.fwsLiquidSupplyTempC -= COLD_LOOP_SHIFT_C;
    inputs.technical.fwsLiquidReturnTempC -= COLD_LOOP_SHIFT_C;
    inputs.technical.fwsAirSupplyTempC -= COLD_LOOP_SHIFT_C;
    inputs.technical.fwsAirReturnTempC -= COLD_LOOP_SHIFT_C;
  }
  return inputs;
}

/** The scenario a correct run ends on: the start with exactly the patch applied. */
export function expectedScenario(c: Pick<HarnessCase, 'region' | 'loop' | 'patch'>): ModelInputs {
  const inputs = structuredClone(startScenario(c));
  for (const [section, values] of Object.entries(c.patch)) {
    Object.assign(inputs[section as keyof ModelInputs] as object, values);
  }
  return inputs;
}

export function metricOf(results: ModelResults, metric: Metric): number | null {
  const v = results[metric];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

export function truthOf(c: HarnessCase): number | null {
  return metricOf(runModel(expectedScenario(c)), c.metric);
}

export function untouchedOf(c: HarnessCase): number | null {
  return metricOf(runModel(startScenario(c)), c.metric);
}

export function moves(before: number | null, after: number | null): boolean {
  return (
    before !== null &&
    after !== null &&
    Math.abs(after - before) > GRADING_MARGIN * TOLERANCE * Math.max(1, Math.abs(after))
  );
}

export type Gate = 'changes' | 'named' | 'accepted' | 'sound' | 'moves';
export const GATES: readonly Gate[] = ['changes', 'named', 'accepted', 'sound', 'moves'];

export interface Generation {
  cases: HarnessCase[];
  /** Candidates considered, before any gate. */
  candidates: number;
  /** Dropped at each gate, in order; a candidate is counted at the first gate it fails. */
  dropped: Record<Gate, number>;
  /** Survived every gate, before the per-field cap. */
  survivors: number;
  /** Fields with at least one survivor, and the split each went to. */
  fieldSplit: Record<string, Split>;
}

function shuffle<T>(xs: readonly T[], next: () => number): T[] {
  const out = [...xs];
  for (let i = out.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

export function generateCases(): Generation {
  const dropped = Object.fromEntries(GATES.map((g) => [g, 0])) as Record<Gate, number>;
  const regions = Object.keys(REGIONS) as RegionKey[];
  const survivorsByField = new Map<string, Omit<HarnessCase, 'id' | 'split'>[]>();
  let candidates = 0;

  for (const region of regions) for (const loop of LOOPS) {
    const start = startScenario({ region, loop });
    const before = runModel(start);
    const label = REGIONS[region].label;

    for (const f of FIELDS) {
      const say = SAY[f.unit]!;
      const current = (start[f.section as keyof ModelInputs] as unknown as Record<string, unknown>)[f.key];
      const field = `${f.section}.${f.key}`;

      for (const direction of [-1, 1]) {
        // Every metric is a candidate; the field-level gates are checked once and counted
        // once per metric, so the funnel's denominator is the true candidate count.
        candidates += METRICS.length;
        if (typeof current !== 'number') {
          dropped.changes += METRICS.length;
          continue;
        }
        const value = say.round(current * (1 + direction * STEP));
        if (value === current) {
          dropped.changes += METRICS.length;
          continue;
        }

        const patch: Patch = { [f.section]: { [f.key]: value } };
        const phrase = f.phrases[0];
        const ask = (m: Metric) =>
          `On the ${label} case${LOOP_TEXT[loop]}, set the ${phrase} to ${say.text(value)} and report ${METRIC_PHRASE[m]}.`;

        if (!fieldsNamedBy(ask(METRICS[0])).has(field)) {
          dropped.named += METRICS.length;
          continue;
        }
        if (invalidSetInputs(structuredClone(start), { section: f.section, values: { [f.key]: value } })) {
          dropped.accepted += METRICS.length;
          continue;
        }

        const expected = expectedScenario({ region, loop, patch });
        let after: ModelResults;
        try {
          after = runModel(expected);
        } catch {
          dropped.sound += METRICS.length;
          continue;
        }
        if (checkInvariants(expected, after).length > 0) {
          dropped.sound += METRICS.length;
          continue;
        }

        for (const metric of METRICS) {
          // The goal's wording differs per metric; re-check the parser on the exact text.
          if (!fieldsNamedBy(ask(metric)).has(field)) {
            dropped.named += 1;
            continue;
          }
          if (!moves(metricOf(before, metric), metricOf(after, metric))) {
            dropped.moves += 1;
            continue;
          }
          const list = survivorsByField.get(field) ?? [];
          list.push({ region, loop, goal: ask(metric), patch, metric });
          survivorsByField.set(field, list);
        }
      }
    }
  }

  // Stratified by section, so every split gets a share of every discipline. Unstratified,
  // the first draw put all three plant fields that reach PUE into feedback, leaving an
  // eval split with no grid-to-chip question in it at all.
  const next = rng(SEED);
  const fieldSplit: Record<string, Split> = {};
  const bySection = new Map<string, string[]>();
  for (const field of [...survivorsByField.keys()].sort()) {
    const section = field.split('.')[0];
    bySection.set(section, [...(bySection.get(section) ?? []), field]);
  }
  let slot = 0;
  for (const section of [...bySection.keys()].sort()) {
    for (const field of shuffle(bySection.get(section)!, next)) {
      fieldSplit[field] = SPLITS[slot % SPLITS.length];
      slot += 1;
    }
  }
  const fields = Object.keys(fieldSplit);

  const cases: HarnessCase[] = [];
  let survivors = 0;
  for (const field of [...fields].sort()) {
    const pool = survivorsByField.get(field)!;
    survivors += pool.length;
    for (const c of shuffle(pool, next).slice(0, CASES_PER_FIELD)) {
      const value = Object.values(Object.values(c.patch)[0]!)[0];
      const id = `${c.region}:${c.loop}:${field}:${value}:${c.metric}`;
      cases.push({ id, split: fieldSplit[field], ...c });
    }
  }

  return { cases, candidates, dropped, survivors, fieldSplit };
}

export const GENERATION = generateCases();
export const CASES = GENERATION.cases;

/**
 * Identifies the population a score was taken on: the cases AND the engine's answers to
 * them. An engine change that moves any truth moves the id, so two scores are comparable
 * only when their ids match.
 */
export function caseSetId(cases: readonly HarnessCase[] = CASES): string {
  const rows = cases.map((c) => [c.id, c.split, c.loop, c.goal, c.patch, c.metric, truthOf(c)]);
  return createHash('sha256').update(JSON.stringify(rows)).digest('hex').slice(0, 12);
}
