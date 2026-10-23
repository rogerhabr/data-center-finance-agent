import type { ModelInputs } from '../engine/types.js';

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

/**
 * The same lever shaped as a `set_inputs` values object.
 *
 * The scenario-diff surface takes a proposed change rather than a whole case, so it cannot
 * use the forms above. Measured on the default case (supply 30 / return 40), one step:
 *
 *   worse  -> PUE 1.263 to 1.311, equity IRR 23.154% to 23.05%, min DSCR 1.0667 to 1.0625
 *   better -> PUE 1.263 to 1.233, equity IRR 23.154% to 23.21%, min DSCR 1.0667 to 1.0690
 *
 * Both move every headline the diff reports, in one direction, which is what makes them
 * usable for asserting a verdict as well as a direction.
 */
function loopValues(inputs: ModelInputs, steps: number): Record<string, number> {
  return {
    fwsLiquidSupplyTempC: inputs.technical.fwsLiquidSupplyTempC + STEP_C * steps,
    fwsLiquidReturnTempC: inputs.technical.fwsLiquidReturnTempC + STEP_C * steps,
  };
}

export const worsePueValues = (inputs: ModelInputs, steps = 1): Record<string, number> =>
  loopValues(inputs, -steps);

export const betterPueValues = (inputs: ModelInputs, steps = 1): Record<string, number> =>
  loopValues(inputs, steps);
