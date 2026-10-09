// What the cooling technology field says about itself.
//
// Pure, and in its own module, because the thing it has to get right is a sentence rather
// than a number and a sentence can go stale silently. The note this replaces listed a
// density ceiling, a PUE floor and a WUE, and said nothing about the air side at all —
// which left the field reading as the air-versus-liquid choice when the split is derived
// somewhere else entirely, two sections further up the same stage.
import type { DeploymentResult } from '../engine/deployment';
import type { CoolingProfile } from '../engine/reference';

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
    cooling.defaultLiquidFractionPct > 0
      ? `Max ${cooling.maxRackDensityKw} kW/rack`
      : 'No liquid loop';
  const head = `${envelope} · PUE floor ${cooling.pueFloor.toFixed(2)} · WUE ${cooling.wueLitresPerKwh.toFixed(2)} L/kWh`;

  if (cooling.defaultLiquidFractionPct <= 0) {
    return `${head} · all heat to air. For a hybrid hall, choose a liquid technology and put load on the DLC racks above.`;
  }

  if (deployment.totalItKw <= 0) {
    return `${head} · hybrid by construction — the split comes from ${SPLIT_SOURCE}, not from this field. Enter them to see it.`;
  }

  const liquid = Math.round(deployment.liquidFractionPct);
  return `${head} · ${liquid}% of heat on liquid, ${100 - liquid}% on air — set by ${SPLIT_SOURCE}, not by this field.`;
}
