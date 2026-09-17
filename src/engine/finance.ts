/** Deterministic finance primitives. No dependency on the model shape. */

/** Net present value of cash flows where flows[0] sits at t = 0. */
export function npv(rate: number, flows: readonly number[]): number {
  return flows.reduce((acc, cf, t) => acc + cf / Math.pow(1 + rate, t), 0);
}

/**
 * Internal rate of return by bisection on the NPV function.
 *
 * Bisection rather than Newton-Raphson: the DC cash-flow shape (multi-year
 * construction outflow, ramped inflows, terminal exit) can flatten the
 * derivative badly enough that Newton diverges, and a bracketed method that
 * always converges is worth more here than a few extra iterations.
 *
 * Returns null when no sign change exists in [-0.95, 10] — i.e. the project
 * never pays back, so no real IRR exists in a meaningful range.
 */
export function irr(flows: readonly number[], tolerance = 1e-12, maxIter = 300): number | null {
  if (flows.length < 2) return null;
  const hasPositive = flows.some((f) => f > 0);
  const hasNegative = flows.some((f) => f < 0);
  if (!hasPositive || !hasNegative) return null;

  let lo = -0.95;
  let hi = 10;
  let fLo = npv(lo, flows);
  let fHi = npv(hi, flows);
  if (fLo * fHi > 0) return null;

  for (let i = 0; i < maxIter; i += 1) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid, flows);
    if (Math.abs(fMid) < tolerance || hi - lo < tolerance) return mid;
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  void fHi;
  return (lo + hi) / 2;
}

/**
 * Extended internal rate of return: the annual rate that discounts a series of
 * dated cash flows to zero, weighting each by its actual day count from the
 * first flow. This is Excel's XIRR, and it is the right measure whenever the
 * periods are not uniform — a ten-month construction draw, a phase landing
 * mid-year, a sale on a completion date rather than a year end.
 *
 * Same bracketed bisection as `irr` and for the same reason. Flows and dates are
 * paired by index; both must be the same length and dates need not be sorted.
 */
export function xirr(
  flows: readonly number[],
  dates: readonly Date[],
  tolerance = 1e-10,
  maxIter = 400,
): number | null {
  if (flows.length < 2 || flows.length !== dates.length) return null;
  if (!flows.some((f) => f > 0) || !flows.some((f) => f < 0)) return null;

  const t0 = Math.min(...dates.map((d) => d.getTime()));
  // Actual/365, which is the convention XIRR itself uses.
  const years = dates.map((d) => (d.getTime() - t0) / (365 * 24 * 3600 * 1000));
  const value = (rate: number) =>
    flows.reduce((acc, cf, i) => acc + cf / Math.pow(1 + rate, years[i]), 0);

  let lo = -0.9999;
  let hi = 10;
  let fLo = value(lo);
  if (fLo * value(hi) > 0) return null;

  for (let i = 0; i < maxIter; i += 1) {
    const mid = (lo + hi) / 2;
    const fMid = value(mid);
    if (Math.abs(fMid) < tolerance || hi - lo < tolerance) return mid;
    if (fLo * fMid <= 0) {
      hi = mid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return (lo + hi) / 2;
}

/**
 * The effective annual rate equivalent to a periodic rate compounded `n` times a
 * year. A monthly IRR of 1% is not a 12% annual return; it is 12.68%.
 */
export function effectiveAnnual(periodicRate: number, periodsPerYear = 12): number {
  return Math.pow(1 + periodicRate, periodsPerYear) - 1;
}

/**
 * Weighted average cost of capital, in percent.
 *
 * `g·Kd·(1−t) + (1−g)·Ke`. Interest is deductible, so the debt leg is taken after
 * tax; the equity leg is not, because dividends are not. All four arguments are
 * percentages and the result is a percentage.
 *
 * This is the rate that belongs against *unlevered* cash: the capital structure
 * is expressed in the discount rate, so expressing it again in the cash flow
 * would double count. Levered cash discounted at a WACC is the classic error in
 * the other direction.
 */
export function weightedAverageCostOfCapital(
  gearingPct: number,
  costOfDebtPct: number,
  taxRatePct: number,
  costOfEquityPct: number,
): number {
  const g = clamp(gearingPct / 100, 0, 1);
  const afterTaxDebt = costOfDebtPct * (1 - clamp(taxRatePct / 100, 0, 1));
  return g * afterTaxDebt + (1 - g) * costOfEquityPct;
}

/** Level annuity payment for a loan of `principal` over `periods` at `rate` per period. */
export function annuityPayment(principal: number, rate: number, periods: number): number {
  if (periods <= 0) return 0;
  if (rate === 0) return principal / periods;
  const f = Math.pow(1 + rate, periods);
  return (principal * rate * f) / (f - 1);
}

/**
 * Straight-line depreciation charge in `year` for a schedule of asset additions.
 * Each addition depreciates from the year it is placed in service.
 */
export function straightLineCharge(
  additionsByYear: readonly number[],
  life: number,
  year: number,
): number {
  if (life <= 0) return 0;
  let charge = 0;
  for (let placed = 1; placed <= year; placed += 1) {
    const addition = additionsByYear[placed] ?? 0;
    if (addition === 0) continue;
    if (year - placed < life) charge += addition / life;
  }
  return charge;
}

/**
 * First year in which cumulative cash flow turns non-negative, linearly
 * interpolated inside that year. Null if it never turns.
 */
export function paybackYears(flows: readonly number[]): number | null {
  let cumulative = 0;
  for (let t = 0; t < flows.length; t += 1) {
    const prior = cumulative;
    cumulative += flows[t];
    if (cumulative >= 0 && t > 0) {
      const inYear = flows[t] === 0 ? 0 : -prior / flows[t];
      return t - 1 + Math.max(0, Math.min(1, inYear));
    }
  }
  return null;
}

/**
 * Closed form for the sum of the lease-up ramp `clamp(u / leaseUp, 0, 1)` over
 * integer months u in [a, b].
 *
 * The model itself walks months one at a time, but the generated workbook needs
 * this as a single cell formula, so the two implementations are pinned to each
 * other by test. Keep this in step with `rampMonthSumFormula` in src/excel.
 */
export function rampMonthSum(
  a: number,
  b: number,
  leaseUp: number,
  /** Lease length in months. Infinite is a rolling book with no expiry. */
  termMonths = Number.POSITIVE_INFINITY,
): number {
  const l = Math.max(1, leaseUp);
  const lo = leaseStartMonth(a);
  const end = leaseEndMonth(b, termMonths);
  const hi = Math.min(end, l - 1);
  const partialCount = Math.max(0, hi - lo + 1);
  const partialSum = partialCount > 0 ? ((lo + hi) * partialCount) / 2 / l : 0;
  const fullCount = Math.max(0, end - Math.max(l - 1, lo - 1));
  return partialSum + fullCount;
}

/**
 * The lease window inside one model year, counted in months since the phase's
 * own COD from 1.
 *
 * These three exist for the same reason `rampMonthSum` does: the workbook needs
 * each as a single cell formula, and a closed form nobody can check against the
 * month walk is a closed form nobody should trust. Keep them in step with
 * `leaseStart`, `leaseEnd`, `committedMonthsFormula` and `billedMonthsFormula`
 * in src/excel/workbook.ts.
 */
export function leaseStartMonth(a: number): number {
  return Math.max(a, 1);
}

export function leaseEndMonth(b: number, termMonths: number): number {
  return Math.min(b, termMonths);
}

/**
 * Months of the year the hall is committed under a rent-free concession — COD
 * to expiry, because the concession defers the invoice and not the occupancy.
 */
export function committedMonths(a: number, b: number, termMonths: number): number {
  return Math.max(0, leaseEndMonth(b, termMonths) - leaseStartMonth(a) + 1);
}

/** The same, less the concession: the months that actually invoice. */
export function billedMonths(
  a: number,
  b: number,
  termMonths: number,
  leaseUp: number,
): number {
  const start = Math.max(leaseStartMonth(a), Math.max(0, leaseUp) + 1);
  return Math.max(0, leaseEndMonth(b, termMonths) - start + 1);
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

/** Overlap in months between [start, end) and calendar year `year` (1-indexed). */
export function monthsOnlineInYear(codMonth: number, year: number): number {
  const yearStart = (year - 1) * 12;
  const yearEnd = year * 12;
  return clamp(yearEnd - Math.max(codMonth, yearStart), 0, 12);
}
