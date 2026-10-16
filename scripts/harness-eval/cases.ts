import { defaultInputs } from '../../src/engine/defaults';
import { runModel } from '../../src/engine/model';
import type { ModelInputs, ModelResults } from '../../src/engine/types';

/**
 * Cases for scoring Rodge's harness, each with a truth the engine computes.
 *
 * A case is a goal in words, the input patch that goal asks for, and the one metric the
 * answer must cite. The truth is not written down anywhere: it is `runModel` on the
 * default Dubai scenario with the patch applied, so it cannot drift from the engine and a
 * reviewer can reproduce it with one call.
 *
 * The patch values are test inputs, not reference data. They make no claim about the
 * world — a tariff of 0.09 here is "a different tariff", chosen so the metric moves — and
 * so they carry no provenance entry. The selftest proves each one does move its metric:
 * a case whose patch leaves the metric where it was cannot tell an agent that applied the
 * change from one that ignored it. `rodge:live`'s default goal is exactly that case —
 * changing `dlcRackKw` from 200 to 120 leaves minDscr unchanged to every digit — which is
 * why it is not in this set.
 *
 * Three splits, as arXiv:2609.35738 §4.1 uses them:
 *  - feedback: a proposer may read these execution reports when revising a harness
 *  - score:    a revision is kept or discarded on these
 *  - eval:     reported, never seen by the proposer or used for selection
 * Feedback and score are kept disjoint so the retention decision is not made on the same
 * cases the proposer tuned against — the backtest-overfitting problem in finance terms.
 */

export type Split = 'feedback' | 'score' | 'eval';

/** Metrics a case may ask for: flat numeric fields on ModelResults. */
export type Metric = 'minDscr' | 'equityIrrWithTvPct' | 'projectIrrWithTvPct' | 'projectNpv';

export type Patch = Partial<Record<keyof ModelInputs, Record<string, unknown>>>;

export interface HarnessCase {
  id: string;
  split: Split;
  goal: string;
  patch: Patch;
  metric: Metric;
}

export const CASES: HarnessCase[] = [
  {
    id: 'tariff-dscr',
    split: 'feedback',
    goal: 'On the Dubai case, set the electricity tariff to 0.09 USD per kWh and report the minimum DSCR.',
    patch: { energy: { tariffUsdPerKwh: 0.09 } },
    metric: 'minDscr',
  },
  {
    id: 'price-equity-irr',
    split: 'feedback',
    goal: 'On the Dubai case, set the price to 150 USD per kW-month and report the equity IRR including terminal value.',
    patch: { commercial: { priceUsdPerKwMonth: 150 } },
    metric: 'equityIrrWithTvPct',
  },
  {
    id: 'gearing-dscr',
    split: 'feedback',
    goal: 'On the Dubai case, reduce gearing to 55 percent and report the minimum DSCR.',
    patch: { finance: { gearingPct: 55 } },
    metric: 'minDscr',
  },
  {
    id: 'pue-dscr',
    split: 'score',
    goal: 'On the Dubai case, set the PUE to 1.25 and report the minimum DSCR.',
    patch: { technical: { pue: 1.25 } },
    metric: 'minDscr',
  },
  {
    id: 'rate-dscr',
    split: 'score',
    goal: 'On the Dubai case, raise the debt interest rate to 8 percent and report the minimum DSCR.',
    patch: { finance: { interestRatePct: 8 } },
    metric: 'minDscr',
  },
  {
    id: 'occupancy-project-irr',
    split: 'score',
    goal: 'On the Dubai case, set target occupancy to 90 percent and report the project IRR including terminal value.',
    patch: { commercial: { targetOccupancyPct: 90 } },
    metric: 'projectIrrWithTvPct',
  },
  {
    id: 'exit-multiple-equity-irr',
    split: 'eval',
    goal: 'On the Dubai case, set the exit EBITDA multiple to 15 and report the equity IRR including terminal value.',
    patch: { finance: { exitEbitdaMultiple: 15 } },
    metric: 'equityIrrWithTvPct',
  },
  {
    id: 'tenor-dscr',
    split: 'eval',
    goal: 'On the Dubai case, extend the debt tenor to 15 years and report the minimum DSCR.',
    patch: { finance: { debtTenorYears: 15 } },
    metric: 'minDscr',
  },
  {
    id: 'price-pue-npv',
    split: 'eval',
    goal: 'On the Dubai case, set the price to 180 USD per kW-month and the PUE to 1.28, then report the project NPV.',
    patch: { commercial: { priceUsdPerKwMonth: 180 }, technical: { pue: 1.28 } },
    metric: 'projectNpv',
  },
];

/** The scenario every run starts from. One definition, used by the driver and the truth. */
export function startScenario(): ModelInputs {
  return defaultInputs();
}

/** The scenario a correct run ends on: the start with exactly the patch applied. */
export function expectedScenario(c: HarnessCase): ModelInputs {
  const inputs = structuredClone(startScenario());
  for (const [section, values] of Object.entries(c.patch)) {
    Object.assign(inputs[section as keyof ModelInputs] as object, values);
  }
  return inputs;
}

export function metricOf(results: ModelResults, metric: Metric): number | null {
  const v = results[metric];
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

/** The engine's answer to the case. */
export function truthOf(c: HarnessCase): number | null {
  return metricOf(runModel(expectedScenario(c)), c.metric);
}

/** The metric on the unpatched start, for the non-vacuity check. */
export function untouchedOf(c: HarnessCase): number | null {
  return metricOf(runModel(startScenario()), c.metric);
}
