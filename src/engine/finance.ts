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
export function rampMonthSum(a: number, b: number, leaseUp: number): number {
  const l = Math.max(1, leaseUp);
  const lo = Math.max(a, 1);
  const hi = Math.min(b, l - 1);
  const partialCount = Math.max(0, hi - lo + 1);
  const partialSum = partialCount > 0 ? ((lo + hi) * partialCount) / 2 / l : 0;
  const fullCount = Math.max(0, b - Math.max(l - 1, lo - 1));
  return partialSum + fullCount;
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
