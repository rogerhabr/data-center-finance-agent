// What the cooling technology field says about itself.
//
// Pure, and in its own module, because the thing it has to get right is a sentence rather
// than a number and a sentence can go stale silently. The note this replaces listed a
// density ceiling, a PUE floor and a WUE, and said nothing about the air side at all —
// which left the field reading as the air-versus-liquid choice when the split is derived
// somewhere else entirely, two sections further up the same stage.
import type { DeploymentResult } from '../engine/deployment.js';
import type { CoolingProfile } from '../engine/reference.js';

/** Where the air/liquid split is actually entered. Named once, used in every branch. */
const SPLIT_SOURCE = 'the DLC and air load totals above';

/**
 * A kW figure, or the word for not having one.
 *
 * Every nullable quantity on this stage goes through here so that an unanswered input
 * reads as unanswered rather than as a number. The alternative is `?? 0`, which is how a
 * missing measurement becomes a measurement of zero — and `Math.round(null)` is 0, so the
 * compiler will not stop anyone writing it.
 */
export function kwOrUnknown(kw: number | null): string {
  return kw === null ? 'unknown' : `${Math.round(kw).toLocaleString()} kW`;
}

/**
 * The note beside the cooling technology select.
 *
 * Three cases, because the honest sentence differs in each:
 *
 *  - no liquid loop: there is no split to report, and the way to get one is worth saying.
 *  - a liquid technology with no load entered yet: the split is unknown, not zero. A hall
 *    with nothing in it is not a 0%-liquid hall, and printing "0% of heat on liquid" would
 *    be reporting an absent measurement as a measurement.
 *  - a liquid technology carrying load: report the split, and say where it came from.
 *
 * The percentages are rounded as a pair so they sum to 100. Rounding each independently
 * prints "63% liquid, 38% air" at a true 62.5% split.
 */
export function coolingTechnologyNote(
  cooling: CoolingProfile,
  deployment: DeploymentResult,
): string {
  const envelope =
    cooling.defaultHeatToLiquidPct > 0
      ? `Max ${cooling.maxRackDensityKw} kW/rack`
      : 'No liquid loop';
  const head = `${envelope} · PUE floor ${cooling.pueFloor.toFixed(2)} · WUE ${cooling.wueLitresPerKwh.toFixed(2)} L/kWh`;

  if (cooling.defaultHeatToLiquidPct <= 0) {
    return `${head} · all heat to air. For a mixed hall, choose Hybrid and put load on the DLC racks above.`;
  }

  if (deployment.totalItKw <= 0) {
    return `${head} · the split comes from ${SPLIT_SOURCE}, not from this field. Enter them to see it.`;
  }

  const liquid = Math.round(deployment.liquidHeatSharePct);
  const split = `${liquid}% of heat on liquid, ${100 - liquid}% on air — set by ${SPLIT_SOURCE}, not by this field`;

  /*
   * Hybrid is the one technology whose figures above MOVE with the split: the floor and
   * the WUE in `head` are already the weighted ones, and the cost factor is named here
   * because it is the figure a reviewer will ask about first.
   */
  if (cooling.key === 'hybrid') {
    return `${head} · mechanical cost factor ${cooling.mechanicalCostFactor.toFixed(3)} · ${split}; the floor, WUE and cost factor are weighted by that split.`;
  }

  // A fixed liquid technology prices the whole hall at its own figures. Say so only when
  // there are air racks to misprice, which is what the air load — not the residual — means.
  const airRacks = deployment.airLoadKw > 0;
  return airRacks
    ? `${head} · ${split}; priced at ${cooling.label}'s figures for the whole hall. Choose Hybrid to weight them by the split.`
    : `${head} · ${split}.`;
}
