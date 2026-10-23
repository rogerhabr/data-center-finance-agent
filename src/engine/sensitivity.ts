import { runModel } from './model.js';
import { REGIONS } from './reference.js';
import type { ModelInputs, ModelResults } from './types.js';

/**
 * The four return measures a proposal of this kind is expected to quote. Keeping
 * "with TV" and "without TV" as separate metrics rather than a footnote is the
 * whole point: a case can look strong on one and fail on the other.
 */
export type SensitivityMetric =
  | 'unlevered-no-tv'
  | 'unlevered-with-tv'
  | 'levered-no-tv'
  | 'levered-with-tv'
  | 'min-dscr'
  | 'development-yield';

export const METRIC_LABELS: Record<SensitivityMetric, string> = {
  'unlevered-no-tv': 'Unlevered IRR (without TV)',
  'unlevered-with-tv': 'Unlevered IRR (with TV)',
  'levered-no-tv': 'Levered IRR (without TV)',
  'levered-with-tv': 'Levered IRR (with TV)',
  'min-dscr': 'Minimum DSCR',
  'development-yield': 'Development yield',
};

/** Number format to use when the metric is written to a cell. */
export const METRIC_FORMATS: Record<SensitivityMetric, string> = {
  'unlevered-no-tv': '0.0"%"',
  'unlevered-with-tv': '0.0"%"',
  'levered-no-tv': '0.0"%"',
  'levered-with-tv': '0.0"%"',
  'min-dscr': '0.00"x"',
  'development-yield': '0.0"%"',
};

/**
 * How close a solve has to get, in each metric's own units.
 *
 * One tolerance cannot serve all six, because they are not on one scale. A return
 * is quoted in percentage points and runs from roughly -60 to 30, so 0.01 is a
 * basis point and far finer than anybody reads. A cover ratio runs from about 0.5
 * to 2 and is quoted to two decimals, so 0.01 is a whole displayed digit: a solve
 * for "the price at which cover reaches 1.20" was landing at 1.1902 and reporting
 * success, which is a different number on the page.
 *
 * So the tolerance is keyed by the metric that determines it, in one place. A
 * tenth of the last displayed digit, which is the standard worth holding: the
 * residual cannot change what a reader sees.
 */
export const METRIC_SOLVE_TOLERANCE: Record<SensitivityMetric, number> = {
  'unlevered-no-tv': 0.01,
  'unlevered-with-tv': 0.01,
  'levered-no-tv': 0.01,
  'levered-with-tv': 0.01,
  // Displayed to 2dp as a multiple, so a tenth of that.
  'min-dscr': 0.001,
  'development-yield': 0.01,
};

export function metricValue(results: ModelResults, metric: SensitivityMetric): number | null {
  switch (metric) {
    case 'unlevered-no-tv':
      return results.projectIrrNoTvPct;
    case 'unlevered-with-tv':
      return results.projectIrrWithTvPct;
    case 'levered-no-tv':
      return results.equityIrrNoTvPct;
    case 'levered-with-tv':
      return results.equityIrrWithTvPct;
    case 'min-dscr':
      return results.minDscr;
    case 'development-yield':
      return results.developmentYieldPct;
  }
}

/** Inputs the grid axes can vary. Both axes are chosen by the user. */
export type SensitivityAxis = 'lease-price' | 'yield-on-cost' | 'lease-term' | 'capex-index' | 'interest-rate' | 'exit-multiple' | 'gearing';

export const AXIS_LABELS: Record<SensitivityAxis, string> = {
  'lease-price': 'Lease price ($/kW/month)',
  'yield-on-cost': 'Yield on cost (%)',
  // Same field as "Lease term" on the Assumptions stage. Two names for one
  // quantity sends people looking for a field that does not exist.
  'lease-term': 'Lease term (years)',
  'capex-index': 'Capex index (x)',
  'interest-rate': 'Interest rate (%)',
  'exit-multiple': 'Exit EBITDA multiple (x)',
  gearing: 'Gearing (%)',
};

/** Applies one axis value to a copy of the inputs. */
export function applyAxis(
  inputs: ModelInputs,
  axis: SensitivityAxis,
  value: number,
): ModelInputs {
  switch (axis) {
    case 'lease-price':
      return {
        ...inputs,
        commercial: { ...inputs.commercial, pricingMode: 'price', priceUsdPerKwMonth: value },
      };
    // Switches the case into yield mode, so the rate re-derives from the capex
    // base in every cell — which is how the yield is actually negotiated.
    case 'yield-on-cost':
      return {
        ...inputs,
        commercial: { ...inputs.commercial, pricingMode: 'yield', targetYieldOnCostPct: value },
      };
    case 'lease-term':
      // The exit cannot outlive the lease, so it moves with the term unless the
      // user has already set an earlier exit. Without this the grid would value
      // a vacant building on every short-tenor column and read as nonsense.
      return {
        ...inputs,
        commercial: { ...inputs.commercial, leaseTermYears: value },
        finance: {
          ...inputs.finance,
          exitYear: inputs.finance.exitYear >= 1 ? Math.min(inputs.finance.exitYear, value) : 0,
        },
        technical: {
          ...inputs.technical,
          horizonYears: Math.max(inputs.technical.horizonYears, value),
        },
      };
    case 'capex-index':
      return { ...inputs, cost: { ...inputs.cost, regionalCostIndex: value } };
    case 'interest-rate':
      return { ...inputs, finance: { ...inputs.finance, interestRatePct: value } };
    case 'exit-multiple':
      return { ...inputs, finance: { ...inputs.finance, exitEbitdaMultiple: value } };
    case 'gearing':
      return { ...inputs, finance: { ...inputs.finance, gearingPct: value } };
  }
}

export interface SensitivityRequest {
  metric: SensitivityMetric;
  columnAxis: SensitivityAxis;
  columns: number[];
  rowAxis: SensitivityAxis;
  rows: number[];
}

export interface SensitivityGrid {
  metric: SensitivityMetric;
  metricLabel: string;
  columnAxis: SensitivityAxis;
  columnLabel: string;
  columns: number[];
  rowAxis: SensitivityAxis;
  rowLabel: string;
  rows: Array<{ value: number; cells: Array<number | null> }>;
  /** Value of the metric at the unmodified inputs, for reference. */
  base: number | null;
}

/**
 * Runs the model once per cell. The engine is pure and takes about a millisecond
 * per run, so an 11 x 4 grid is well under a frame — no need for workers or
 * memoisation, and a straightforward implementation is worth more here.
 */
export function runSensitivity(
  inputs: ModelInputs,
  request: SensitivityRequest,
): SensitivityGrid {
  const rows = request.rows.map((rowValue) => {
    const withRow = applyAxis(inputs, request.rowAxis, rowValue);
    return {
      value: rowValue,
      cells: request.columns.map((columnValue) => {
        const cellInputs = applyAxis(withRow, request.columnAxis, columnValue);
        return metricValue(runModel(cellInputs), request.metric);
      }),
    };
  });

  return {
    metric: request.metric,
    metricLabel: METRIC_LABELS[request.metric],
    columnAxis: request.columnAxis,
    columnLabel: AXIS_LABELS[request.columnAxis],
    columns: request.columns,
    rowAxis: request.rowAxis,
    rowLabel: AXIS_LABELS[request.rowAxis],
    rows,
    base: metricValue(runModel(inputs), request.metric),
  };
}

/**
 * Solves for the axis value at which the metric first reaches `target`, by
 * bisection over the given bracket. Returns null when the target is not crossed
 * inside the bracket — the honest answer to "what price clears 15%?" is sometimes
 * "no price in this range".
 *
 * **Two tolerances, because there are two quantities.** `tolerance` is in the
 * metric's units — percentage points of IRR, or multiples of cover. `axisTolerance`
 * is in the axis's units: dollars per kW per month, or a cost index. One number did
 * both jobs and the units are unrelated, so whichever quantity happened to have the
 * coarser scale ended the search. On the capex index, whose whole useful range is
 * 0.9 to 1.3, `hi - lo < 0.01` fires after nine bisections and stopped the solve at
 * an equity IRR of 14.97 against a target of 15.00 — a residual twenty times the
 * metric tolerance that was asked for, reported as if it were the answer. The axis
 * default is now relative to the bracket, so it scales with whatever is being
 * solved rather than assuming a scale.
 */
export function solveForTarget(
  inputs: ModelInputs,
  axis: SensitivityAxis,
  metric: SensitivityMetric,
  target: number,
  bracket: [number, number],
  tolerance = METRIC_SOLVE_TOLERANCE[metric],
  axisTolerance = Math.abs(bracket[1] - bracket[0]) * 1e-6,
): number | null {
  const evaluate = (value: number): number | null =>
    metricValue(runModel(applyAxis(inputs, axis, value)), metric);

  // An endpoint can be undefined rather than extreme — at a low enough price
  // there is no real IRR at all. Walk inward to the first value that produces
  // one instead of giving up, so a target that is reachable can still be found.
  const [outerLo, outerHi] = bracket;
  const step = (outerHi - outerLo) / 64;
  let lo = outerLo;
  let hi = outerHi;
  let fLo = evaluate(lo);
  while (fLo === null && lo < hi) {
    lo += step;
    fLo = evaluate(lo);
  }
  let fHi = evaluate(hi);
  while (fHi === null && hi > lo) {
    hi -= step;
    fHi = evaluate(hi);
  }
  if (fLo === null || fHi === null) return null;
  if ((fLo - target) * (fHi - target) > 0) return null;

  for (let i = 0; i < 60; i += 1) {
    const mid = (lo + hi) / 2;
    const fMid = evaluate(mid);
    if (fMid === null) return null;
    if (Math.abs(fMid - target) < tolerance || hi - lo < axisTolerance) return mid;
    if ((fLo - target) * (fMid - target) <= 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/** Sensible starting axis values derived from the current case. */
export function defaultColumns(inputs: ModelInputs, axis: SensitivityAxis): number[] {
  switch (axis) {
    case 'lease-price': {
      // A spread around the entered price. With no price yet the spread would
      // collapse to eight zeros and every cell in the grid would read n/a, so
      // fall back to the market reference for the region — a ladder that says
      // something is worth more than one that is arithmetically honest and
      // entirely blank.
      const entered = inputs.commercial.priceUsdPerKwMonth;
      // Null falls back the same way a zero did: the comment above is the reasoning and it
      // is unchanged by the rate becoming nullable. An absent rate and a rate of nothing
      // both leave the ladder with nothing to spread around.
      const base =
        entered !== null && entered > 0
          ? entered
          : REGIONS[inputs.technical.region].priceUsdPerKwMonth;
      return [0.85, 0.95, 1.0, 1.05, 1.1, 1.15, 1.2, 1.3].map(
        (f) => Math.round(base * f * 2) / 2,
      );
    }
    case 'yield-on-cost':
      return [8.5, 9, 9.5, 10, 10.5, 11, 11.5, 12];
    case 'lease-term':
      return [5, 7, 10, 12, 15, 20];
    case 'capex-index':
      return [0.9, 1.0, 1.1, 1.2, 1.3];
    case 'interest-rate':
      return [4, 5, 6, 7, 8, 9, 10];
    case 'exit-multiple':
      return [5, 8, 10, 12, 15, 18, 20];
    case 'gearing':
      return [0, 40, 50, 60, 65, 70, 75, 80];
  }
}
