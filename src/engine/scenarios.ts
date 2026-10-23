import { runModel } from './model.js';
import {
  METRIC_FORMATS,
  METRIC_LABELS,
  applyAxis,
  metricValue,
  solveForTarget,
  AXIS_LABELS,
  type SensitivityAxis,
  type SensitivityMetric,
} from './sensitivity.js';
import type { Basis } from './provenance.js';
import type { CriteriaInputs, ModelInputs } from './types.js';

/**
 * Named scenarios: the missing middle between a one-way sweep and a two-way grid.
 *
 * `sensitivity.ts` moves one assumption at a time and `sensitivityPack.ts` crosses
 * two. Neither answers the question a credit committee actually asks, which is
 * "what happens if several things go against us at once" — and nothing goes wrong
 * one variable at a time. A grid of price against capex tells you the corner cell
 * is bad; it does not tell you whether that corner is a world anybody expects.
 *
 * `sensitivityPack.ts` has claimed since it was written that the pack carries
 * "named combination scenarios". It did not. That comment is now true.
 *
 * **The problem this file has to solve honestly.** A scenario is a set of numbers:
 * price down 8%, capex up 5%, rate up 200bp. Under rule 1 of the working rules,
 * each of those is a quantity and needs a basis, and "downside case" is not one.
 * A scenario deck whose move sizes were invented is exactly the artefact the rules
 * exist to prevent, because it looks like analysis and is arithmetic over guesses.
 *
 * So there are two kinds of scenario here and the difference is the point:
 *
 * - **Assumed scenarios** move an axis by a stated amount, and every move carries
 *   its own `Provenance`-shaped basis. Where a market observation sets the size it
 *   is cited; where nothing does, the move says `estimated` and the UI and the
 *   workbook say so beside the number.
 * - **Break-even scenarios** assume no magnitude at all. They ask the engine to
 *   solve for the move that puts a named metric exactly on its threshold — the
 *   price at which cover reaches the covenant, the capex index at which the return
 *   reaches the hurdle. Those are `derived`: the derivation is a bisection over the
 *   model, reproducible to the tolerance, and there is nothing in them to dispute
 *   except the threshold, which the user set.
 *
 * The break-even half is the half that cannot be argued with, which is why it is
 * here rather than only the assumed half that every scenario deck ships.
 */

/** How a move gets from the case's own value to the scenario's value. */
export type MoveKind =
  /** Multiply the case's value. `amount` is the factor: 1.055 is +5.5%. */
  | 'factor'
  /** Add to the case's value, in the axis's own units. +4.25 on a rate in %. */
  | 'delta'
  /** Replace the case's value outright. */
  | 'absolute';

/**
 * One assumption moved, with the authority for the size of the move.
 *
 * The fields past `amount` are the whole reason this is a record rather than a
 * tuple. A move of 5.5% on the capex index is a number in the model and therefore
 * needs to say where 5.5 came from, in the same shape every other reference value
 * in this repository uses.
 */
export interface ScenarioMove {
  axis: SensitivityAxis;
  kind: MoveKind;
  amount: number;
  basis: Basis;
  /** The publication, named precisely enough to find the figure in it. */
  source: string;
  /** Which table, what was done to it; for a derived move, the arithmetic. */
  method: string;
  verified: boolean;
  /** Where to go to settle it. Required on anything unverified. */
  verifyAt?: string;
}

/** A metric driven to a threshold, instead of an assumed move size. */
export interface BreakEven {
  axis: SensitivityAxis;
  metric: SensitivityMetric;
  /** Reads the threshold off the case's own criteria, so the user owns it. */
  target: (criteria: CriteriaInputs) => number;
  /** What the threshold is, for the label. */
  targetLabel: string;
  /** Search bracket for the bisection, in the axis's units. */
  bracket: [number, number];
}

export type ScenarioId =
  | 'base'
  | 'market-cost-escalation'
  | 'market-price-growth'
  | 'rate-cycle-repeat'
  | 'combined-downside'
  | 'breakeven-price-to-covenant'
  | 'breakeven-capex-to-hurdle'
  | 'breakeven-rate-to-covenant';

export interface Scenario {
  id: ScenarioId;
  label: string;
  /** What this scenario asserts about the world, in a sentence a lender reads. */
  narrative: string;
  moves: readonly ScenarioMove[];
  /** Set instead of `moves` when the engine solves for the move. */
  breakEven?: BreakEven;
}

/*
 * Move sizes, and what each one rests on.
 *
 * Every figure below was surfaced by `WebSearch` and attributed to a named
 * publication, and in no case could the publication itself be opened: the egress
 * policy here resolves only github.com and raw.githubusercontent.com, so
 * reports.turnerandtownsend.com, www.cbre.com and www.federalreserve.gov all fail
 * at DNS. Under the working rules that makes each one `estimated`,
 * `verified: false`, with `verifyAt` naming the page that settles it — not
 * `published`, because nobody here has seen the page. The attribution is recorded
 * in `method` so the remaining work is mechanical rather than a fresh search.
 */

const CAPEX_ESCALATION_FACTOR = 1.055;
const PRICE_GROWTH_FACTOR = 1.065;
const RATE_CYCLE_DELTA_PCT = 4.25;

const CAPEX_ESCALATION: ScenarioMove = {
  axis: 'capex-index',
  kind: 'factor',
  amount: CAPEX_ESCALATION_FACTOR,
  basis: 'estimated',
  source:
    'Turner & Townsend, Data Centre Construction Cost Index 2025-2026 — attributed, not read',
  method:
    'One further year of construction cost escalation at the rate the index last reported. ' +
    'WebSearch attributed a 5.5% year-on-year rise in cost per watt for a traditional ' +
    'air-cooled data centre to the 2025 index, against 9.0% in the 2024 edition, across 52 ' +
    'markets. Applied as a 1.055 factor on the regional cost index. The host is unreachable ' +
    'from this sandbox so the figure is unconfirmed; if the real number is the 2024 9.0% the ' +
    'move understates escalation by a third.',
  verified: false,
  verifyAt:
    'https://reports.turnerandtownsend.com/data-centre-construction-cost-index-2025/data-centre-cost-trends',
};

const PRICE_GROWTH: ScenarioMove = {
  axis: 'lease-price',
  kind: 'factor',
  amount: PRICE_GROWTH_FACTOR,
  basis: 'estimated',
  source: 'CBRE, North America Data Center Trends H2 2025 — attributed, not read',
  method:
    'One further year of colocation rate growth at the rate last reported. WebSearch ' +
    'attributed a 6.5% year-on-year rise in the average asking rate for a 250-500 kW ' +
    'requirement across primary North American markets, to about $196/kW/month, a fourth ' +
    'consecutive annual increase, with 3-10 MW requirements up 12.5%. Applied as a 1.065 ' +
    'factor. Two cautions a reader should have: the figure is North American and the model ' +
    'prices Gulf and European markets, and the larger-requirement 12.5% is the more relevant ' +
    'band for a case of this size, so on its own terms this is the conservative half of the ' +
    'published pair. Unconfirmed — cbre.com does not resolve here.',
  verified: false,
  verifyAt: 'https://www.cbre.com/insights/books/north-america-data-center-trends-h2-2025',
};

const RATE_CYCLE: ScenarioMove = {
  axis: 'interest-rate',
  kind: 'delta',
  amount: RATE_CYCLE_DELTA_PCT,
  basis: 'estimated',
  source: 'FOMC 2022 tightening cycle — attributed, not read',
  method:
    'The most recent completed tightening cycle, repeated from where this case sits. ' +
    'WebSearch attributed seven increases in calendar 2022 to the FOMC: 25bp in March, 50bp ' +
    'in May, 75bp at each of four meetings from June to November, and 50bp in December. ' +
    'Those steps sum to 25+50+300+50 = 425bp, which matches the reported cumulative total ' +
    'and the stated end range of 4.25-4.50%, so the arithmetic is self-checking even ' +
    'unconfirmed. Applied as +4.25 percentage points on the loan margin-inclusive rate. ' +
    'This is deliberately a severe case: it is a repeat of the sharpest cycle in forty ' +
    'years, not a forecast.',
  verified: false,
  verifyAt: 'https://www.federalreserve.gov/monetarypolicy/openmarket.htm',
};

/**
 * The reverse of the published price trend, as the downside leg.
 *
 * Deliberately not a new number. Inventing a decline — "say price falls 10%" — is
 * the move this file exists to avoid, and no source surfaced here reports a
 * declining rate: CBRE's figure is a fourth consecutive annual *rise*. So the
 * downside applies the published growth factor in reverse, which keeps the
 * magnitude tied to an observed figure and makes the asymmetry explicit rather
 * than smuggled in. The real downside risk in this asset class is a supply
 * response, and nobody has published its size.
 */
const PRICE_REVERSAL: ScenarioMove = {
  axis: 'lease-price',
  kind: 'factor',
  amount: 1 / PRICE_GROWTH_FACTOR,
  basis: 'derived',
  source: 'Reciprocal of the CBRE-attributed growth factor above',
  method:
    `1 / ${PRICE_GROWTH_FACTOR} = ${(1 / PRICE_GROWTH_FACTOR).toFixed(4)}, so a year of the ` +
    'reported growth taken back off. It inherits the unconfirmed status of the figure it ' +
    'inverts. No source surfaced here reports a falling colocation rate, so the size of a ' +
    'genuine decline is unknown; this is the observed move run backwards, not a forecast ' +
    'of one. Settle it against a published downturn — the 2015-2019 period, when wholesale ' +
    'rates were widely reported as flat to declining, is where to look.',
  verified: false,
  verifyAt: 'A published series of colocation rates across a period of falling prices.',
};

export const SCENARIOS: readonly Scenario[] = [
  {
    id: 'base',
    label: 'Base case',
    narrative: 'The case exactly as entered. Every column to the right is a move from here.',
    moves: [],
  },
  {
    id: 'market-price-growth',
    label: 'Rate growth continues',
    narrative:
      'Colocation rates rise one more year at the pace last reported, and nothing else moves.',
    moves: [PRICE_GROWTH],
  },
  {
    id: 'market-cost-escalation',
    label: 'Cost escalation continues',
    narrative:
      'Construction costs escalate one more year at the pace last reported, and the rate ' +
      'achieved does not follow.',
    moves: [CAPEX_ESCALATION],
  },
  {
    id: 'rate-cycle-repeat',
    label: 'Rate cycle repeats',
    narrative:
      'The 2022 tightening cycle happens again from where this case sits, at the gearing ' +
      'already sized.',
    moves: [RATE_CYCLE],
  },
  {
    id: 'combined-downside',
    label: 'Combined downside',
    narrative:
      'All three go the wrong way at once: costs escalate, the rate achieved gives back a ' +
      'year of growth, and the rate cycle repeats. This is the column a credit committee ' +
      'reads first.',
    moves: [CAPEX_ESCALATION, PRICE_REVERSAL, RATE_CYCLE],
  },
  {
    id: 'breakeven-price-to-covenant',
    label: 'Price to covenant',
    narrative:
      'The rate at which minimum cover falls exactly to the DSCR covenant. Nothing is ' +
      'assumed about the market — the engine solves for it.',
    moves: [],
    breakEven: {
      axis: 'lease-price',
      metric: 'min-dscr',
      target: (c) => c.lockupDscr,
      targetLabel: 'lock-up DSCR',
      // Wide enough to bracket the covenant from either side on any shipped case:
      // the lowest regional reference rate is well inside this, and the top is far
      // above the highest. A bracket that does not contain the crossing returns
      // null, which is reported rather than hidden.
      bracket: [10, 600],
    },
  },
  {
    id: 'breakeven-capex-to-hurdle',
    label: 'Capex to hurdle',
    narrative:
      'The cost index at which the levered return falls exactly to the equity hurdle. ' +
      'Again solved, not assumed.',
    moves: [],
    breakEven: {
      axis: 'capex-index',
      metric: 'levered-with-tv',
      target: (c) => c.minEquityIrrPct,
      targetLabel: 'equity IRR floor',
      bracket: [0.5, 4],
    },
  },
  {
    id: 'breakeven-rate-to-covenant',
    label: 'Rate to covenant',
    narrative: 'The interest rate at which minimum cover falls exactly to the DSCR covenant.',
    moves: [],
    breakEven: {
      axis: 'interest-rate',
      metric: 'min-dscr',
      target: (c) => c.lockupDscr,
      targetLabel: 'lock-up DSCR',
      bracket: [0.5, 40],
    },
  },
];

/** Reads the axis's current value off a case, so a factor or delta has something to act on. */
export function axisValue(inputs: ModelInputs, axis: SensitivityAxis): number | null {
  switch (axis) {
    case 'lease-price':
      return inputs.commercial.priceUsdPerKwMonth;
    case 'yield-on-cost':
      return inputs.commercial.targetYieldOnCostPct;
    case 'lease-term':
      return inputs.commercial.leaseTermYears;
    case 'capex-index':
      return inputs.cost.regionalCostIndex;
    case 'interest-rate':
      return inputs.finance.interestRatePct;
    case 'exit-multiple':
      return inputs.finance.exitEbitdaMultiple;
    case 'gearing':
      return inputs.finance.gearingPct;
  }
}

/**
 * The value a move lands on, or null when the case has nothing to move.
 *
 * Null is the answer, not zero. A factor on an unentered price is not a price of
 * nothing — it is undefined, and the whole sentinel fix in this repository exists
 * because `0` kept standing in for "unset" and getting multiplied. A scenario that
 * quietly reported a 6.5% uplift on an absent rate would be the same defect in a
 * new place.
 */
export function movedValue(inputs: ModelInputs, move: ScenarioMove): number | null {
  if (move.kind === 'absolute') return move.amount;
  const current = axisValue(inputs, move.axis);
  if (current === null) return null;
  return move.kind === 'factor' ? current * move.amount : current + move.amount;
}

/** Applies every move in a scenario, in order. Null-valued moves are skipped. */
export function applyScenario(
  inputs: ModelInputs,
  scenario: Scenario,
): { inputs: ModelInputs; skipped: ScenarioMove[] } {
  let out = inputs;
  const skipped: ScenarioMove[] = [];
  for (const move of scenario.moves) {
    const value = movedValue(out, move);
    if (value === null) {
      skipped.push(move);
      continue;
    }
    out = applyAxis(out, move.axis, value);
  }
  return { inputs: out, skipped };
}

/** One metric under one scenario. */
export interface ScenarioCell {
  metric: SensitivityMetric;
  value: number | null;
  /** Change from the base column. Null when either end is null. */
  delta: number | null;
  /** Why the value is absent, when it is. */
  unknownBecause?: string;
}

export interface ScenarioColumn {
  scenario: Scenario;
  cells: ScenarioCell[];
  /**
   * What the solve produced, on a break-even column.
   *
   * `value` null with a reason set means the threshold is not crossed anywhere in
   * the bracket, which is a finding and not a failure: "no price in this range
   * clears the covenant" is the honest answer and the one worth printing.
   */
  solved?: {
    axis: SensitivityAxis;
    axisLabel: string;
    value: number | null;
    target: number;
    targetLabel: string;
    /** Move from the case's own value to the solved one, as a percentage. */
    movePct: number | null;
    /**
     * What the metric actually came out at, against `target`.
     *
     * Printed rather than assumed equal to the target. A bisection converges to a
     * tolerance, not to a point, and a column headed "price to covenant" that
     * quietly carries a cover of 1.19 against a covenant of 1.20 is a number a
     * reviewer will check and find wrong. Carrying the achieved value next to the
     * target makes the residual the reader's to judge.
     */
    achieved: number | null;
    unknownBecause?: string;
  };
  /** Moves that could not be applied because the case has not priced that axis. */
  skipped: ScenarioMove[];
}

export interface ScenarioMatrix {
  metrics: SensitivityMetric[];
  metricLabels: string[];
  metricFormats: string[];
  columns: ScenarioColumn[];
}

/**
 * Every metric in the model, under every scenario.
 *
 * All six rather than the pack's two. The pack runs twenty grids and has to ration
 * cells; this is eight columns, so the full metric set costs nothing and the "a
 * case can look strong on one and fail on the other" point that `SensitivityMetric`
 * was written to make is only visible if both are on the page.
 */
export const MATRIX_METRICS: readonly SensitivityMetric[] = [
  'levered-with-tv',
  'levered-no-tv',
  'unlevered-with-tv',
  'unlevered-no-tv',
  'min-dscr',
  'development-yield',
];

export function scenarioMatrix(
  inputs: ModelInputs,
  scenarios: readonly Scenario[] = SCENARIOS,
  metrics: readonly SensitivityMetric[] = MATRIX_METRICS,
): ScenarioMatrix {
  const criteria = inputs.criteria;
  const baseResults = runModel(inputs);
  const baseValues = new Map<SensitivityMetric, number | null>(
    metrics.map((m) => [m, metricValue(baseResults, m)]),
  );

  const columns = scenarios.map((scenario): ScenarioColumn => {
    if (scenario.breakEven) {
      return breakEvenColumn(inputs, scenario, scenario.breakEven, criteria, metrics, baseValues);
    }

    const { inputs: moved, skipped } = applyScenario(inputs, scenario);
    const results = runModel(moved);
    return {
      scenario,
      skipped,
      cells: metrics.map((metric) => cell(metric, metricValue(results, metric), baseValues)),
    };
  });

  return {
    metrics: [...metrics],
    metricLabels: metrics.map((m) => METRIC_LABELS[m]),
    metricFormats: metrics.map((m) => METRIC_FORMATS[m]),
    columns,
  };
}

function cell(
  metric: SensitivityMetric,
  value: number | null,
  baseValues: Map<SensitivityMetric, number | null>,
): ScenarioCell {
  const base = baseValues.get(metric) ?? null;
  return {
    metric,
    value,
    delta: value === null || base === null ? null : value - base,
    ...(value === null
      ? {
          unknownBecause:
            'The model returns no value for this measure under this scenario — most often ' +
            'because the cash flows never turn positive, so there is no rate of return to ' +
            'report. It is not a return of zero.',
        }
      : {}),
  };
}

function breakEvenColumn(
  inputs: ModelInputs,
  scenario: Scenario,
  be: BreakEven,
  criteria: CriteriaInputs,
  metrics: readonly SensitivityMetric[],
  baseValues: Map<SensitivityMetric, number | null>,
): ScenarioColumn {
  const target = be.target(criteria);
  const current = axisValue(inputs, be.axis);
  const solvedValue = solveForTarget(inputs, be.axis, be.metric, target, be.bracket);

  if (solvedValue === null) {
    return {
      scenario,
      skipped: [],
      cells: metrics.map((metric) => ({
        metric,
        value: null,
        delta: null,
        unknownBecause: 'The solve did not find the threshold, so there is no case to report.',
      })),
      solved: {
        axis: be.axis,
        axisLabel: AXIS_LABELS[be.axis],
        value: null,
        target,
        targetLabel: be.targetLabel,
        movePct: null,
        achieved: null,
        unknownBecause:
          `${METRIC_LABELS[be.metric]} does not reach ${target} anywhere between ` +
          `${be.bracket[0]} and ${be.bracket[1]} on ${AXIS_LABELS[be.axis]}. That is a ` +
          'finding about this case, not a failure of the solve: either the threshold is ' +
          'already breached across the whole range, or it is never breached within it.',
      },
    };
  }

  const results = runModel(applyAxis(inputs, be.axis, solvedValue));
  return {
    scenario,
    skipped: [],
    cells: metrics.map((metric) => cell(metric, metricValue(results, metric), baseValues)),
    solved: {
      axis: be.axis,
      axisLabel: AXIS_LABELS[be.axis],
      value: solvedValue,
      target,
      targetLabel: be.targetLabel,
      achieved: metricValue(results, be.metric),
      movePct:
        current === null || current === 0 ? null : ((solvedValue - current) / current) * 100,
    },
  };
}

/**
 * Every move in the scenario set, for the provenance audit and the UI to quote.
 *
 * The audit enumerates reference values; these are reference values that happen to
 * live in a scenario definition rather than in `reference.ts`, and leaving them out
 * of the register would mean the one place in the model where market figures are
 * applied wholesale was the one place not enumerated.
 */
export function scenarioMoves(
  scenarios: readonly Scenario[] = SCENARIOS,
): Array<{ scenario: Scenario; move: ScenarioMove }> {
  return scenarios.flatMap((scenario) => scenario.moves.map((move) => ({ scenario, move })));
}

/** Distinct moves, keyed on axis and amount, so a move shared by two columns counts once. */
export function distinctScenarioMoves(
  scenarios: readonly Scenario[] = SCENARIOS,
): ScenarioMove[] {
  const seen = new Map<string, ScenarioMove>();
  for (const { move } of scenarioMoves(scenarios)) {
    const key = `${move.axis}|${move.kind}|${move.amount}`;
    if (!seen.has(key)) seen.set(key, move);
  }
  return [...seen.values()];
}

/**
 * A move, written the way a reader can retype it.
 *
 * One function, because there were three copies — the table on screen, the
 * workbook sheet and the provenance label — and they disagreed on the first thing
 * that mattered: the downside price leg is `1 / 1.065`, and printed raw it reads
 * `x0.9389671361502347`. Sixteen digits of a factor derived from one published
 * figure to two significant digits is a false claim about precision, and a reader
 * who retypes it is doing arithmetic the source does not support.
 *
 * Four decimals, which is finer than any of these moves needs and still shows the
 * reciprocal as the distinct number it is. The stored value is never rounded; only
 * what is shown.
 */
export function describeMove(move: ScenarioMove): string {
  const amount = Number(move.amount.toFixed(4));
  if (move.kind === 'factor') return `x${amount}`;
  if (move.kind === 'delta') return `${amount >= 0 ? '+' : ''}${amount}`;
  return `= ${amount}`;
}

/**
 * The scenario moves as provenance entries, for the register and the audit.
 *
 * These are market figures applied wholesale to a case, which makes them exactly
 * the kind of value `audit:provenance` exists to enumerate. Leaving them out would
 * have meant the one file in the model that applies published market movements was
 * the one file the register did not cover, and the count the audit prints would
 * have understated what the model stands on.
 *
 * Emitted from the move definitions rather than written out again beside them:
 * two copies of one quantity diverge, and a provenance entry that disagrees with
 * the constant it describes is worse than no entry.
 */
export function scenarioProvenance(
  scenarios: readonly Scenario[] = SCENARIOS,
): Array<{
  id: string;
  label: string;
  basis: Basis;
  source: string;
  method: string;
  verified: boolean;
  verifyAt?: string;
}> {
  return scenarioMoves(scenarios).map(({ scenario, move }) => ({
    id: `scenarios.${scenario.id}.${move.axis}`,
    label: `${scenario.label}: ${AXIS_LABELS[move.axis]} ${describeMove(move)}`,
    basis: move.basis,
    source: move.source,
    method: move.method,
    verified: move.verified,
    ...(move.verifyAt ? { verifyAt: move.verifyAt } : {}),
  }));
}
