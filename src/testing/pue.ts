import type { ModelInputs } from '../engine/types';

/**
 * Moving a case's PUE, now that PUE cannot be set.
 *
 * Dozens of tests used to write `i.technical.pue = 1.8` to make a case worse, or `1.05` to
 * make it optimistic. That field is gone: PUE is derived from the loop temperatures and
 * the site's climate, so the only way to move it is to move something it is derived from.
 *
 * The lever is the facility water supply temperature, and the direction is the opposite of
 * the intuition people usually bring to it. A COLDER loop is a WORSE PUE: the chillers
 * work against a bigger lift so their COP falls, and the economiser threshold drops below
 * the ambient for more of the year so free cooling runs for fewer hours. Measured on the
 * Dubai seed, holding the loop delta constant:
 *
 *   supply 20°C -> PUE 1.311
 *   supply 25°C -> 1.286
 *   supply 30°C -> 1.263   (the seeded case)
 *   supply 35°C -> 1.244
 *   supply 40°C -> 1.233
 *
 * Monotonic across that range, which is what makes it usable as a test lever.
 *
 * Supply and return move together so the loop delta — and therefore the flow, the pumping
 * power and the hydraulics — is unchanged. Moving the supply alone would change the delta
 * as well, and a test meaning to vary one thing would be varying three.
 */

/** How far to move the loop. Ten degrees is well inside the plausible range and clearly moves PUE. */
const STEP_C = 10;

function shiftLoop(inputs: ModelInputs, byC: number): ModelInputs {
  return {
    ...inputs,
    technical: {
      ...inputs.technical,
      fwsLiquidSupplyTempC: inputs.technical.fwsLiquidSupplyTempC + byC,
      fwsLiquidReturnTempC: inputs.technical.fwsLiquidReturnTempC + byC,
    },
  };
}

/** A colder loop: lower COP, fewer free-cooling hours, higher PUE. */
export const worsePue = (inputs: ModelInputs, steps = 1): ModelInputs =>
  shiftLoop(inputs, -STEP_C * steps);

/** A warmer loop: better COP, more free-cooling hours, lower PUE. */
export const betterPue = (inputs: ModelInputs, steps = 1): ModelInputs =>
  shiftLoop(inputs, STEP_C * steps);

/** Mutating forms, for the many tests written as `mutate: (i) => { ... }`. */
export function worsenPueInPlace(inputs: ModelInputs, steps = 1): void {
  inputs.technical.fwsLiquidSupplyTempC -= STEP_C * steps;
  inputs.technical.fwsLiquidReturnTempC -= STEP_C * steps;
}

export function improvePueInPlace(inputs: ModelInputs, steps = 1): void {
  inputs.technical.fwsLiquidSupplyTempC += STEP_C * steps;
  inputs.technical.fwsLiquidReturnTempC += STEP_C * steps;
}
