import { runModel } from './model';
import type { ModelInputs } from './types';

/**
 * Yield on cost as an input.
 *
 * A development is normally underwritten the other way round from how a model
 * computes it: the required return is the requirement and the rent is the
 * answer. This solves the contracted rate that makes stabilised EBITDA over
 * total funded cost equal the target.
 *
 * Total funded cost does not depend on the rate — debt is sized on cost, and
 * interest during construction with it — so EBITDA is linear in price and the
 * solve is a two-point interpolation rather than a search. The result is checked
 * and falls back to bisection if the relationship turns out not to be linear,
 * which it would if a future change made any cost depend on revenue in a way
 * that is not a flat percentage.
 */

const TOLERANCE_PCT = 1e-6;

function yieldAt(inputs: ModelInputs, price: number): number {
  return runModel({
    ...inputs,
    commercial: { ...inputs.commercial, pricingMode: 'price', priceUsdPerKwMonth: price },
  }).developmentYieldPct;
}

/**
 * The rate that delivers `targetPct`, or null when no positive rate can — a
 * target below what the cost base allows at any rent has no answer, and saying
 * so beats returning a number that looks like one.
 */
export function solvePriceForYield(inputs: ModelInputs, targetPct: number): number | null {
  if (!(targetPct > 0)) return null;

  const y0 = yieldAt(inputs, 0);
  const y1 = yieldAt(inputs, 100);
  if (!Number.isFinite(y0) || !Number.isFinite(y1)) return null;

  const slope = (y1 - y0) / 100;
  if (!(slope > 0)) return null;

  const linear = (targetPct - y0) / slope;
  if (linear > 0 && Math.abs(yieldAt(inputs, linear) - targetPct) < TOLERANCE_PCT) {
    return linear;
  }

  // Fallback: bisect over a bracket wide enough for any plausible rate.
  let lo = 0;
  let hi = Math.max(1000, linear * 4 || 1000);
  if (yieldAt(inputs, hi) < targetPct) return null;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    const value = yieldAt(inputs, mid);
    if (Math.abs(value - targetPct) < TOLERANCE_PCT) return mid;
    if (value < targetPct) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/**
 * Normalises inputs so everything downstream sees a plain contracted rate.
 *
 * Resolving once here rather than inside `runModel` matters: the sensitivity
 * grid runs the model per cell, and re-solving a rate in each one would turn a
 * 48-cell grid into thousands of model runs.
 */
export function resolvePricing(inputs: ModelInputs): ModelInputs {
  if (inputs.commercial.pricingMode !== 'yield') return inputs;
  const solved = solvePriceForYield(inputs, inputs.commercial.targetYieldOnCostPct);
  if (solved === null) return inputs;
  return {
    ...inputs,
    commercial: { ...inputs.commercial, priceUsdPerKwMonth: Number(solved.toFixed(4)) },
  };
}
