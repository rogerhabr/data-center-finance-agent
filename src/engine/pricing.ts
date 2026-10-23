import type { ModelInputs } from './types.js';

/**
 * Yield on cost as an input.
 *
 * A development is underwritten from the return, not the rent: the yield is the
 * commercial term that gets agreed and the rate falls out of the final capex
 * base. That is also why an open-book, not-to-exceed capex works — the rent
 * follows whatever the cost lands at.
 *
 * YOC is a **revenue** yield: contracted annual rent over total funded cost. It
 * is not the development yield, which is stabilised EBITDA over the same
 * denominator and therefore lower by the operating margin. Both are reported;
 * conflating them overstates the rate needed to hit a quoted yield.
 *
 *     annual rent = YOC x total funded cost
 *     rate        = annual rent / (contracted kW x 12)
 *
 * Total funded cost does not depend on the rate — debt is sized on cost, and
 * interest during construction with it — so this inverts exactly rather than
 * needing a search.
 */

/** Contracted kW at full build-out, after stabilised occupancy. */
export function contractedKw(inputs: ModelInputs): number {
  const itKw = Math.max(0, inputs.technical.dlcLoadKw) + Math.max(0, inputs.technical.airLoadKw);
  return itKw * (inputs.commercial.targetOccupancyPct / 100);
}

/**
 * Annual contracted rent at a given rate, before escalation — the numerator of
 * the yield, matching the first full contracted year.
 */
export function annualRent(inputs: ModelInputs, rateUsdPerKwMonth: number): number {
  return contractedKw(inputs) * rateUsdPerKwMonth * 12;
}

/** Revenue yield on cost implied by a rate and a funded cost. */
export function yieldOnCostPct(
  inputs: ModelInputs,
  rateUsdPerKwMonth: number,
  totalFundedCost: number,
): number {
  if (!(totalFundedCost > 0)) return 0;
  return (annualRent(inputs, rateUsdPerKwMonth) / totalFundedCost) * 100;
}

/**
 * The rate that delivers `targetPct` against `totalFundedCost`. Null when there
 * is no contracted capacity to charge it against — a yield on nothing has no
 * rate, and saying so beats returning a number that looks like one.
 */
export function priceForYieldOnCost(
  inputs: ModelInputs,
  targetPct: number,
  totalFundedCost: number,
): number | null {
  const kw = contractedKw(inputs);
  if (!(kw > 0) || !(totalFundedCost > 0) || !(targetPct > 0)) return null;
  return ((targetPct / 100) * totalFundedCost) / (kw * 12);
}
