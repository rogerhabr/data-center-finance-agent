import type { ModelInputs, ModelResults } from '../engine/types.js';

/**
 * Which ingredient the price/yield solve is actually missing.
 *
 * The two derived pricing rows said "Needs a target yield, a contracted
 * capacity and a cost basis" — three candidates, none of them named. So
 * entering a yield and watching the rate stay at "not yet" read as a broken
 * link rather than as an unfinished cost basis, which is what it almost always
 * is: the cost stage sits two screens earlier and an empty case carries no
 * rates. The reader should not have to guess which of the three it is, nor go
 * looking for where it is set.
 *
 * Read in the order the solve needs them and only the first is reported. A
 * blank case is missing all three, and a list of everything absent is a
 * description of a blank case rather than an instruction to act on.
 *
 * `target` is the entered yield under a yield basis, and null under a rate
 * basis, where the rate is the input and there is no target to be short of.
 */
export function missingForSolve(
  inputs: ModelInputs,
  results: ModelResults,
  target: number | null,
): string | null {
  if (target !== null && !(target > 0)) return 'Needs a target yield above zero';
  const itKw = Math.max(0, inputs.technical.dlcLoadKw) + Math.max(0, inputs.technical.airLoadKw);
  if (!(itKw > 0)) return 'Needs an IT load — set it on stage 03, Architecture';
  if (!(inputs.commercial.targetOccupancyPct > 0)) return 'Needs a stabilised occupancy above zero';
  if (!(results.capex.total > 0)) return 'Needs a cost basis — set it on stage 04, Cost basis';
  return null;
}
