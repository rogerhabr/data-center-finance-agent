import { exitModelYear } from './exit.js';
import type { CriteriaInputs, ModelInputs, ModelResults, PeriodResult,
  CoverDenominator,
} from './types.js';

/**
 * The financing criteria a project is actually judged against.
 *
 * A credit committee does not read a model, it reads a covenant table: every
 * ratio, the threshold it has to clear, and whether it clears it. The model
 * already computed most of these numbers and had nowhere to put them, so they
 * were scattered across a returns panel and a checks list and never presented
 * as what they are — one test that the structure either passes or does not.
 *
 * Nothing here is a new assumption about the project. Every value is read off
 * the cash flows the rest of the model produced; the only inputs are the
 * thresholds, which are a policy about what is acceptable rather than a claim
 * about what is true.
 */

/** Where a criterion comes from, so the table can be grouped the way it is argued. */
export type CriterionGroup = 'cover' | 'leverage' | 'structure' | 'return';

export const GROUP_LABEL: Record<CriterionGroup, string> = {
  cover: 'Cover ratios',
  leverage: 'Leverage',
  structure: 'Structure',
  return: 'Return',
};

/** Which way the test runs: a floor to clear, or a ceiling not to exceed. */
export type CriterionSense = 'min' | 'max';

export type CriterionStatus = 'pass' | 'fail' | 'marginal' | 'n/a';

export interface Criterion {
  id: string;
  group: CriterionGroup;
  label: string;
  /** What the ratio means, in one line, for whoever is reading it cold. */
  basis: string;
  /** The computed figure. Null when the case cannot produce one. */
  value: number | null;
  threshold: number;
  sense: CriterionSense;
  /** Suffix for display: 'x', '%', 'years'. */
  unit: string;
  status: CriterionStatus;
  /** Why it reads the way it does. */
  detail: string;
}

/** Per-year cover, the series a lender's base case is presented on. */
export interface CoverYear {
  year: number;
  dscr: number | null;
  icr: number | null;
  /**
   * What the ratios below divided by, exposed rather than recomputed.
   *
   * The covenant sheet needs this number to cache beside its formula, and it
   * derived its own version for a while — which is how the two came to disagree.
   * One definition, computed once, read by everyone who needs it.
   */
  opening: number;
  llcr: number | null;
  plcr: number | null;
  debtBalance: number;
  cfads: number;
}

export interface FinancingPosition {
  cover: CoverYear[];
  /** Year the facility is actually repaid: its schedule, or the sale, whichever comes first. */
  loanMaturityYear: number;
  /** Year the amortisation schedule alone would have cleared it. */
  scheduledMaturityYear: number;
  /** True when the schedule outlives the project and the sale clears the balance. */
  repaidAtExit: boolean;
  /** Last year the project runs: the exit if there is one, else the horizon. */
  projectEndYear: number;
  /** Years of project life beyond the debt. Lenders price the tail. */
  reserveTailYears: number;
  /** Principal-weighted average life of the facility, in years. */
  weightedAverageLifeYears: number | null;
  /** Debt as drawn, over funded cost. The gearing actually achieved. */
  gearingAchievedPct: number;
  minIcr: number | null;
  /** Loan life cover at the first year the facility is outstanding. */
  llcrAtClose: number | null;
  minLlcr: number | null;
  minPlcr: number | null;
  criteria: Criterion[];
  /** True when nothing is borrowed, so every cover ratio is moot. */
  ungeared: boolean;
}

/**
 * Present value of a run of cash flows at `ratePct`, discounted a full year each.
 *
 * The cover ratios are struck on the debt rate rather than a cost of capital:
 * the question a lender is asking is whether the cash covers *their* money, so
 * it is their money's price that discounts it.
 */
function pv(flows: number[], ratePct: number): number {
  const r = ratePct / 100;
  return flows.reduce((acc, f, i) => acc + f / Math.pow(1 + r, i + 1), 0);
}

const finite = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

/**
 * The cover series, year by year.
 *
 * LLCR and PLCR are the two a board asks for by name and the two most often got
 * wrong. Both divide the present value of the cash available for debt service by
 * the debt outstanding at the same moment — the difference is only how far the
 * numerator looks: LLCR to the last year the loan is outstanding, PLCR to the
 * end of the project. PLCR is therefore never below LLCR, and the gap between
 * them is the tail the lender is not lending against.
 *
 * The reserve counts in the numerator. It is cash already set aside for exactly
 * this purpose, and leaving it out understates cover by the whole balance.
 */
/**
 * Below this, a debt balance is a rounding artefact rather than money.
 *
 * Used as the divisor guard on the cover ratios. Deliberately a dollar and not
 * an epsilon: the question is not whether the number is distinguishable from
 * zero in floating point, it is whether there is a loan to write a covenant
 * against.
 */
export const MATERIAL_DEBT_USD = 1;

export function coverSeries(
  periods: readonly PeriodResult[],
  interestRatePct: number,
  projectEndYear: number,
  coverDenominator: CoverDenominator = 'atPeriodStart',
): CoverYear[] {
  // Capped at the project end. The facility is repaid out of the sale, so a
  // loan whose amortisation schedule runs past the exit does not actually run
  // past it — and measuring the loan life over a longer window than the project
  // life put PLCR below LLCR in every single year, which cannot happen.
  const maturity = Math.min(scheduledMaturity(periods), projectEndYear);

  return periods.map((p, index) => {
    const opening = openingDebt(periods, index, coverDenominator);
    const icr = p.interest > 0 ? p.cfads / p.interest : null;

    /**
     * Is there actually debt outstanding, or only the ghost of it?
     *
     * These ratios divide a present value by the opening balance, so the guard
     * below decides whether the division is meaningful. It used to be
     * `opening > 0`, which is true of a balance of $0.0000004 — and an
     * amortisation schedule that has just repaid in full does not land on
     * exactly zero, it lands on a floating-point residue of that size. Dividing
     * a present value by it produced a loan life cover ratio of -8.4e14, a
     * finite number that passed every non-finite check and appeared on the
     * covenant sheet as the minimum LLCR.
     *
     * Found by comparing the workbook against the engine: the spreadsheet
     * formula is written `IF(OR(C12<=0,...),"")` against a cell that holds a
     * literal zero, so the sheet was protected where the engine was not.
     *
     * One dollar is the floor. A facility with less than a dollar outstanding is
     * repaid, and no covenant is written against it.
     */
    const materiallyOutstanding = opening > MATERIAL_DEBT_USD;

    // From this year to the end of the window, inclusive. A ratio struck at the
    // start of year t is covered by the cash of year t onward.
    const toMaturity = periods.slice(index, maturity).map((x) => x.cfads);
    const toProjectEnd = periods.slice(index, projectEndYear).map((x) => x.cfads);
    const reserve = index > 0 ? periods[index - 1].dsraBalance : 0;

    return {
      year: p.year,
      opening,
      dscr: p.dscr,
      icr,
      llcr: materiallyOutstanding && toMaturity.length > 0
        ? (pv(toMaturity, interestRatePct) + reserve) / opening
        : null,
      plcr: materiallyOutstanding && toProjectEnd.length > 0
        ? (pv(toProjectEnd, interestRatePct) + reserve) / opening
        : null,
      debtBalance: p.debtBalance,
      cfads: p.cfads,
    };
  });
}

/**
 * Index one past the last year the amortisation schedule keeps the facility
 * outstanding, taking no view on whether the project lasts that long.
 */
function scheduledMaturity(periods: readonly PeriodResult[]): number {
  for (let i = periods.length - 1; i >= 0; i -= 1) {
    if (periods[i].debtService > 0 || periods[i].debtBalance > 0) return i + 1;
  }
  return 0;
}

/**
 * Debt outstanding for the year, as the cover ratios divide by it.
 *
 * Which is not one question. Under `atPeriodStart` it is the balance brought
 * forward, which is last year's close and is zero in the first year — so a
 * facility still drawing has no cover ratio, which is correct: LLCR is an
 * operating-period covenant, first tested at the first repayment date. Under
 * `includingDrawdown` the year's own drawdown is added back, giving a ratio
 * against the facility as drawn from financial close.
 *
 * This used to be neither choice and both at once: the function documented
 * itself as last year's close and then special-cased the first year to add the
 * drawdown, so one quantity had two definitions and the workbook agreed with
 * neither consistently. Comparing the recalculated workbook against the engine
 * is what surfaced it.
 */
function openingDebt(
  periods: readonly PeriodResult[],
  index: number,
  basis: CoverDenominator,
): number {
  if (index === 0) {
    return basis === 'includingDrawdown' ? periods[0].debtBalance + periods[0].principal : 0;
  }
  return periods[index - 1].debtBalance;
}

/**
 * Principal-weighted average life.
 *
 * How long the lender's money is actually out, as opposed to the tenor, which
 * is only when the last pound comes back. An amortising facility and a bullet
 * of the same tenor are different risks and this is the number that says so.
 */
function weightedAverageLife(periods: readonly PeriodResult[]): number | null {
  const repaid = periods.reduce((a, p) => a + Math.max(0, p.principal), 0);
  if (repaid <= 0) return null;
  const weighted = periods.reduce((a, p) => a + Math.max(0, p.principal) * p.year, 0);
  return weighted / repaid;
}

export function runFinancing(inputs: ModelInputs, results: ModelResults): FinancingPosition {
  const f = inputs.finance;
  const periods = results.periods;
  const horizon = periods.length;
  // A model-year index, derived from the exit year entered from first go-live (exit.ts).
  const exit = exitModelYear(inputs);
  const projectEndYear = exit >= 1 && exit <= horizon ? exit : horizon;

  const cover = coverSeries(periods, f.interestRatePct, projectEndYear, f.coverDenominator);
  const scheduledIndex = scheduledMaturity(periods);
  const scheduledMaturityYear = scheduledIndex > 0 ? periods[scheduledIndex - 1].year : 0;
  // When the schedule outlives the project the balance is cleared by the sale,
  // so that is when the lender is actually repaid.
  const loanMaturityYear =
    scheduledMaturityYear > 0 ? Math.min(scheduledMaturityYear, projectEndYear) : 0;
  const repaidAtExit = scheduledMaturityYear > projectEndYear;
  const ungeared = !results.hasDebtService && results.debtFunded <= 0;

  const geared = cover.filter((x) => x.debtBalance > 0 || finite(x.dscr));
  const pick = (get: (x: CoverYear) => number | null): number[] =>
    geared.map(get).filter(finite);

  const llcrValues = pick((x) => x.llcr);
  const plcrValues = pick((x) => x.plcr);
  const icrValues = pick((x) => x.icr);

  const position: Omit<FinancingPosition, 'criteria'> = {
    cover,
    loanMaturityYear,
    scheduledMaturityYear,
    repaidAtExit,
    projectEndYear,
    // Measured against the schedule, not against the capped maturity. A facility
    // that only clears because the asset was sold has no tail at all, and
    // reporting zero without saying why would hide the reason.
    reserveTailYears: Math.max(0, projectEndYear - scheduledMaturityYear),
    weightedAverageLifeYears: weightedAverageLife(periods),
    gearingAchievedPct:
      results.capex.total > 0 ? (results.debtFunded / results.capex.total) * 100 : 0,
    minIcr: icrValues.length ? Math.min(...icrValues) : null,
    llcrAtClose: cover.find((x) => finite(x.llcr))?.llcr ?? null,
    minLlcr: llcrValues.length ? Math.min(...llcrValues) : null,
    minPlcr: plcrValues.length ? Math.min(...plcrValues) : null,
    ungeared,
  };

  return { ...position, criteria: buildCriteria(inputs, results, position) };
}

/** How far past a threshold counts as marginal rather than clear. */
export const MARGIN = 0.05;

/**
 * Relative tolerance on a covenant test, shared with the workbook.
 *
 * Exported because the sheet writes the same comparison as a formula. It carried
 * no tolerance at all, so a ratio sitting on its threshold cleared in the app and
 * read BREACH in the workbook, and the breach count differed by one on cases
 * where nothing was actually breached. A tolerance applied on one side of a
 * parity check is not a tolerance, it is a divergence.
 *
 * Basis: `derived`. It is a floating-point tolerance, not a commercial one — a
 * lender enforces a covenant to two or three decimal places, not to nine. It is
 * sized to swallow the last bits of a double reached by two different orders of
 * operations, and it is relative because these are ratios, years and percentages
 * on wildly different scales.
 */
export const COVENANT_EPSILON_RELATIVE = 1e-9;

function judge(
  value: number | null,
  threshold: number,
  sense: CriterionSense,
  applicable: boolean,
): CriterionStatus {
  if (!applicable || !finite(value) || threshold <= 0) return 'n/a';

  /**
   * A covenant is not breached by the last bit of a double.
   *
   * A weighted average life computed as a sum of products over a sum came to
   * 10.000000000000004 against a ten-year ceiling, and a bare `<=` called that a
   * breach. Four parts in a thousand million million is not a term a lender
   * enforces, and the workbook — which reaches the same figure by a different
   * order of operations — cleared it, so the two implementations disagreed about
   * whether the case passed at all.
   *
   * The tolerance is relative to the threshold, because these are ratios, years
   * and percentages with wildly different scales and an absolute epsilon would
   * mean something different for each.
   */
  const epsilon = Math.abs(threshold) * COVENANT_EPSILON_RELATIVE;
  const clears =
    sense === 'min' ? value >= threshold - epsilon : value <= threshold + epsilon;
  if (!clears) return 'fail';
  const headroom = sense === 'min' ? value / threshold - 1 : 1 - value / threshold;
  return headroom <= MARGIN ? 'marginal' : 'pass';
}

const x2 = (v: number | null): string => (finite(v) ? `${v.toFixed(2)}x` : 'n/a');
const pc = (v: number | null): string => (finite(v) ? `${v.toFixed(1)}%` : 'n/a');

function buildCriteria(
  inputs: ModelInputs,
  results: ModelResults,
  p: Omit<FinancingPosition, 'criteria'>,
): Criterion[] {
  const c = inputs.criteria;
  const f = inputs.finance;
  const geared = !p.ungeared;

  const out: Criterion[] = [
    {
      id: 'dscr-covenant',
      group: 'cover',
      label: 'Minimum DSCR',
      basis: 'Cash available for debt service over debt service, at its worst stabilised year.',
      value: results.minDscrStabilised,
      // The covenant lives with the facility terms rather than here: it is a
      // term of the debt, not a policy about what to measure.
      threshold: f.dscrCovenant,
      sense: 'min',
      unit: 'x',
      status: judge(results.minDscrStabilised, f.dscrCovenant, 'min', geared),
      detail: geared
        ? `Worst stabilised year ${x2(results.minDscrStabilised)} against a ${x2(f.dscrCovenant)} covenant. Including lease-up the worst year is ${x2(results.minDscr)}.`
        : 'No debt drawn, so there is nothing to cover.',
    },
    {
      id: 'dscr-lockup',
      group: 'cover',
      label: 'Distribution lock-up DSCR',
      basis: 'Cover below which cash is trapped instead of being paid out to equity.',
      value: results.minDscrStabilised,
      threshold: c.lockupDscr,
      sense: 'min',
      unit: 'x',
      status: judge(results.minDscrStabilised, c.lockupDscr, 'min', geared),
      detail: geared
        ? `Lock-up bites at ${x2(c.lockupDscr)}; the case runs to ${x2(results.minDscrStabilised)} at worst. A lock-up is not a default — it stops distributions until cover recovers.`
        : 'No debt drawn, so nothing traps cash.',
    },
    {
      id: 'icr',
      group: 'cover',
      label: 'Minimum interest cover (ICR)',
      basis: 'Cash available for debt service over interest alone, at its worst year.',
      value: p.minIcr,
      threshold: c.minIcr,
      sense: 'min',
      unit: 'x',
      status: judge(p.minIcr, c.minIcr, 'min', geared),
      detail: geared
        ? `${x2(p.minIcr)} at worst against a ${x2(c.minIcr)} floor. ICR asks whether the coupon is affordable before any principal is repaid, so it is always the kinder of the two cover tests.`
        : 'No debt drawn, so there is no interest to cover.',
    },
    {
      id: 'llcr',
      group: 'cover',
      label: 'Loan life cover (LLCR)',
      basis: 'Present value of cash to loan maturity, over debt outstanding.',
      value: p.minLlcr,
      threshold: c.minLlcr,
      sense: 'min',
      unit: 'x',
      status: judge(p.minLlcr, c.minLlcr, 'min', geared),
      detail: !geared
        ? 'No debt drawn, so there is no loan life to cover.'
        : `${x2(p.minLlcr)} at worst, ${x2(p.llcrAtClose)} at close, against a ${x2(c.minLlcr)} floor. ` +
          `Discounted at the ${f.interestRatePct}% debt rate, because the question is whether the cash covers the lender's money. ` +
          (p.repaidAtExit
            ? 'Operating cash only — the sale proceeds are deliberately not in the numerator, which is why this reads low on a structure that repays out of the disposal rather than out of operations.'
            : 'Operating cash and the reserve, which is cash already set aside for this.'),
    },
    {
      id: 'plcr',
      group: 'cover',
      label: 'Project life cover (PLCR)',
      basis: 'Present value of cash to the end of the project, over debt outstanding.',
      value: p.minPlcr,
      threshold: c.minPlcr,
      sense: 'min',
      unit: 'x',
      status: judge(p.minPlcr, c.minPlcr, 'min', geared),
      detail: !geared
        ? 'No debt drawn, so there is no project life to cover.'
        : `${x2(p.minPlcr)} at worst against a ${x2(c.minPlcr)} floor. Never below LLCR — the gap between them is the tail the lender is not lending against` +
          (p.repaidAtExit
            ? ', and here there is no gap at all: the sale ends the project and the loan in the same year.'
            : '.'),
    },
    {
      id: 'gearing',
      group: 'leverage',
      label: 'Gearing achieved',
      basis: 'Debt drawn over total funded cost, including capitalised interest.',
      value: p.gearingAchievedPct,
      threshold: c.maxGearingPct,
      sense: 'max',
      unit: '%',
      status: judge(p.gearingAchievedPct, c.maxGearingPct, 'max', true),
      detail: `${pc(p.gearingAchievedPct)} of ${results.capex.total > 0 ? 'funded cost' : 'nothing'} against a ${pc(c.maxGearingPct)} ceiling. Struck on funded cost rather than on the entered percentage, so capitalised interest and the fee are inside it.`,
    },
    {
      id: 'debt-to-ebitda',
      group: 'leverage',
      label: 'Peak debt / EBITDA',
      basis: 'Gross debt at its peak over contracted stabilised earnings.',
      value: results.peakDebtToEbitda,
      threshold: c.maxDebtToEbitda,
      sense: 'max',
      unit: 'x',
      status: judge(results.peakDebtToEbitda, c.maxDebtToEbitda, 'max', geared),
      detail: geared
        ? `${x2(results.peakDebtToEbitda)} against a ${x2(c.maxDebtToEbitda)} ceiling. The leverage a credit committee underwrites, and the one that moves most with the contracted rate.`
        : 'No debt drawn.',
    },
    {
      id: 'reserve-tail',
      group: 'structure',
      label: 'Reserve tail',
      basis: 'Years the project runs on after the debt has been repaid.',
      value: geared ? p.reserveTailYears : null,
      threshold: c.minReserveTailYears,
      sense: 'min',
      unit: 'years',
      status: judge(geared ? p.reserveTailYears : null, c.minReserveTailYears, 'min', geared),
      detail: !geared
        ? 'No debt drawn, so there is no tail to measure.'
        : p.repaidAtExit
          ? `The facility does not amortise out before the project ends: on its schedule it would run to year ${p.scheduledMaturityYear}, but the project ends in year ${p.projectEndYear}. There is no tail — the lender is repaid out of the sale rather than out of operations, which is a refinancing risk rather than a cover one.`
          : `Debt clears in year ${p.scheduledMaturityYear}, the project runs to year ${p.projectEndYear} — a ${p.reserveTailYears}-year tail against a ${c.minReserveTailYears}-year requirement. The tail is what a lender is repaid out of if the base case slips.`,
    },
    {
      id: 'debt-life',
      group: 'structure',
      label: 'Weighted average debt life',
      basis: 'Principal-weighted years the facility is outstanding.',
      value: p.weightedAverageLifeYears,
      threshold: c.maxWeightedAverageLifeYears,
      sense: 'max',
      unit: 'years',
      status: judge(p.weightedAverageLifeYears, c.maxWeightedAverageLifeYears, 'max', geared),
      detail: geared
        ? `${p.weightedAverageLifeYears?.toFixed(1) ?? 'n/a'} years against a ${c.maxWeightedAverageLifeYears}-year ceiling, on a ${f.debtTenorYears}-year tenor. How long the money is really out, which a bullet and an amortiser of the same tenor answer very differently.`
        : 'No debt drawn.',
    },
    {
      id: 'equity-irr',
      group: 'return',
      label: 'Equity IRR',
      basis: 'Levered return including the terminal value.',
      value: results.equityIrrWithTvPct,
      threshold: c.minEquityIrrPct,
      sense: 'min',
      unit: '%',
      status: judge(results.equityIrrWithTvPct, c.minEquityIrrPct, 'min', true),
      detail: `${pc(results.equityIrrWithTvPct)} against a ${pc(c.minEquityIrrPct)} hurdle. Without the terminal value the same case returns ${pc(results.equityIrrNoTvPct)}.`,
    },
    {
      id: 'development-yield',
      group: 'return',
      label: 'Development yield on cost',
      basis: 'Stabilised EBITDA over total funded cost.',
      value: results.developmentYieldPct,
      threshold: c.minDevelopmentYieldPct,
      sense: 'min',
      unit: '%',
      status: judge(results.developmentYieldPct, c.minDevelopmentYieldPct, 'min', true),
      detail: `${pc(results.developmentYieldPct)} against a ${pc(c.minDevelopmentYieldPct)} floor. The spread of this over the debt rate is the margin the structure actually earns.`,
    },
  ];

  return out;
}

/** How many criteria fail, for a headline that does not need the table read. */
export function criteriaSummary(criteria: readonly Criterion[]): {
  failed: number;
  marginal: number;
  tested: number;
} {
  const tested = criteria.filter((x) => x.status !== 'n/a');
  return {
    failed: tested.filter((x) => x.status === 'fail').length,
    marginal: tested.filter((x) => x.status === 'marginal').length,
    tested: tested.length,
  };
}

/** The thresholds a case opens with, as a market-standard contracted-asset package. */
export function defaultCriteria(): CriteriaInputs {
  return {
    lockupDscr: 1.2,
    minIcr: 2.0,
    minLlcr: 1.4,
    minPlcr: 1.5,
    /*
     * One ceiling, doing both jobs.
     *
     * This is the maximum-gearing covenant the case is judged against, and it is also
     * the cap `sizeDebt` will not take a sized position above — because funding a
     * position that breaches the covenant it is judged by is not a position. The two
     * were held separately, 65% for sizing and 70% here, and they diverged in the only
     * place it shows: the Financing section reported a sized 45.6% against a 70%
     * ceiling while the sizing had used 65%, and a reader could reconcile neither
     * figure with the other. Unified at the sizing policy's own 65%.
     *
     * It does not bind on any shipped case and is not expected to. Cover is what binds,
     * everywhere: the covenant supports 38.4% at Salalah to 58.3% at Singapore, so this
     * ceiling has room above every one of them. That is the right way round — a policy
     * cap should be the constraint of last resort, not the one doing the work.
     *
     * Basis: `estimated`, under `financing.defaultCriteria` in the provenance registry.
     * 65 is round, which is the confession that no mandate sets it.
     */
    maxGearingPct: 65,
    maxDebtToEbitda: 7,
    minReserveTailYears: 2,
    maxWeightedAverageLifeYears: 10,
    minEquityIrrPct: 15,
    minDevelopmentYieldPct: 9,
  };
}
