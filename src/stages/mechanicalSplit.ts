// The mechanical capex line read as its two packages.
//
// Pure, and in its own module, so the arithmetic the cost basis stage shows can be held to
// the engine's by a test rather than by eye: the two slices must add back to the line
// exactly, and the rejection slice must be the (1 − d)/F share the engine's own uplift
// implies. A split computed inline in a component is a figure nobody can test.
import { mechanicalCapacityFactor } from '../engine/coolingDelivery.js';
import { deliveryRatioFor } from '../engine/coolingProfile.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';

export interface MechanicalSplit {
  /** Heat rejection and the primary side: chillers, towers, dry coolers. USD. */
  rejection: number;
  /** Cooling delivery: CDUs, CRAHs, fan walls, secondary pumps, in-hall pipework. USD. */
  delivery: number;
  /** What the delivery capacity bought beyond the heats added to the whole line, %. */
  upliftPct: number;
}

/**
 * F = (1 − d) + d·ratio is the factor the engine multiplied the rate by, where d is the
 * delivery share and the ratio is installed delivery against the heats' need — one
 * blended price for a fixed technology, each path at its own for a hybrid. Rejection is
 * therefore the (1 − d)/F slice of the line and delivery is the rest.
 */
export function mechanicalSplit(inputs: ModelInputs, results: ModelResults): MechanicalSplit {
  const delivery = results.architecture.coolingDelivery;
  const sharePct = inputs.cost.mechanicalDeliverySharePct;
  const share = Math.min(100, Math.max(0, sharePct)) / 100;
  const ratio = deliveryRatioFor(inputs.technical.coolingType, delivery);
  const factor = mechanicalCapacityFactor(delivery, sharePct, ratio);
  const rejection = results.capex.mechanical * ((1 - share) / factor);
  return {
    rejection,
    delivery: results.capex.mechanical - rejection,
    upliftPct: (factor - 1) * 100,
  };
}
