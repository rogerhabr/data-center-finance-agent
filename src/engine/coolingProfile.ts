import { COOLING, liquidPathKey, type CoolingProfile } from './reference.js';
import { DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT, type CoolingDelivery } from './coolingDelivery.js';
import type { DeploymentResult } from './deployment.js';
import type { CoolingKey, TechnicalInputs } from './types.js';

/**
 * The cooling profile a hall is actually priced, checked and watered on.
 *
 * Three of the technologies in `reference.COOLING` are fixed profiles. The fourth,
 * `hybrid`, has no fixed scalars: its mechanical cost factor, PUE floor and WUE are
 * computed from the share of heat the deployed racks put on each path, which is what
 * "reads from the entered percentage for each" means once the percentages are the two
 * loads. This module is the only place that computation lives, and the static table is
 * typed so that indexing it with a hybrid key does not compile — every consumer has to
 * come through here.
 *
 * Why not weight the DLC profile's scalars directly: they are not pure-path figures.
 * The DLC profile describes a hall at its OWN capture rate — 80% of heat to liquid,
 * 20% on air — so its 1.35 cost factor already has a fifth of an air hall inside it.
 * Weighting 1.35 by a 56% liquid share dilutes that air fifth a second time, and the
 * naive figure (1.174) overstated the capex saving against the deconvolved one (1.230)
 * by two to one on the case this was built for. So the pure liquid-path value is
 * back-solved first, from the profile and the air-only profile, and the hall is then a
 * convex mix of the two pure paths:
 *
 *     s_hall(c) = c · s_L + (1 − c) · s_A              (the profile's own statement)
 *     s_L       = (s_hall(c) − (1 − c) · s_A) / c       (solve for the pure path)
 *     s_hybrid  = h · s_L + (1 − h) · s_A               (weight at the deployed share h)
 *
 * which collapses to the DLC profile exactly when h = c, a property the tests pin.
 * The premise that a profile's
 * scalars are stated at its default capture is recorded on their provenance entries;
 * it is an estimate like the scalars themselves, and a BOQ with the packages priced
 * separately replaces both.
 */

/** The share of heat the hybrid's liquid path is calibrated at, as a fraction. */
export const HYBRID_LIQUID_DONOR: CoolingKey = 'liquid-dlc';

/** Solve the pure-path value from a hall-level figure stated at capture `c`. */
export function purePathScalar(hallAtCapture: number, airOnly: number, capture: number): number {
  if (capture <= 0 || capture > 1) {
    throw new RangeError(`capture must be in (0, 1], got ${capture}`);
  }
  return (hallAtCapture - (1 - capture) * airOnly) / capture;
}

/**
 * The hybrid profile at a given heat share and rack-load share.
 *
 * `heatToLiquidShare` weights the three hall-level scalars. `liquidRackLoadShare` is
 * used for floor density alone, because area follows racks rather than heat: a liquid
 * rack occupies DLC's floor density whatever fraction of its heat the plates take.
 * Both are fractions in [0, 1].
 */
export function hybridProfile(heatToLiquidShare: number, liquidRackLoadShare: number): CoolingProfile {
  const h = clamp01(heatToLiquidShare);
  const r = clamp01(liquidRackLoadShare);
  const dlc = COOLING[liquidPathKey(HYBRID_LIQUID_DONOR)];
  const air = COOLING.none;
  const c = dlc.defaultHeatToLiquidPct / 100;

  const mix = (hall: number, airOnly: number) =>
    h * purePathScalar(hall, airOnly, c) + (1 - h) * airOnly;

  // Floor density: harmonic by load share, since area = load / density on each path and
  // areas add. No deconvolution, because a profile's density is a rack-type property.
  const kwPerSqm =
    r <= 0 ? air.kwPerSqm : r >= 1 ? dlc.kwPerSqm : 1 / (r / dlc.kwPerSqm + (1 - r) / air.kwPerSqm);

  return {
    key: 'hybrid',
    label: HYBRID_LABEL,
    // The ceiling and capture rate belong to the liquid path, which is DLC's.
    maxRackDensityKw: dlc.maxRackDensityKw,
    defaultHeatToLiquidPct: dlc.defaultHeatToLiquidPct,
    kwPerSqm,
    wueLitresPerKwh: mix(dlc.wueLitresPerKwh, air.wueLitresPerKwh),
    mechanicalCostFactor: mix(dlc.mechanicalCostFactor, air.mechanicalCostFactor),
    // Weighted on the floor itself. Weighting the overhead (floor − 1) instead gives the
    // identical number, because subtracting 1 commutes with both the mixing and the
    // deconvolution — a mutation run proved the two forms indistinguishable, so the
    // simpler one is kept and the "overhead adds across paths" reading is a gloss.
    pueFloor: mix(dlc.pueFloor, air.pueFloor),
    // Loop temperatures are per path already; the liquid pair is DLC's, the air pair
    // is the same on every profile.
    typicalTcs: dlc.typicalTcs,
    typicalFwsLiquid: dlc.typicalFwsLiquid,
    typicalFwsAir: dlc.typicalFwsAir,
  };
}

/*
 * Short, because it is a select option and a preview chip: the 59-character first cut
 * overflowed the brief preview by 140 px at phone width. The note beside the field is
 * where the weighting is explained.
 */
export const HYBRID_LABEL = 'Hybrid (DLC + air)';

/**
 * The profile for a technical block and the deployment resolved from it.
 *
 * Takes the deployment rather than resolving one, for the same reason
 * `solveCoolingDelivery` does: the heat share is the deployment's to know, and a second
 * resolution here could disagree with the one the rest of the architecture used.
 */
export function coolingProfileFor(t: TechnicalInputs, deployment: DeploymentResult): CoolingProfile {
  if (t.coolingType !== 'hybrid') return COOLING[t.coolingType];
  const total = deployment.totalItKw;
  const heatShare = total > 0 ? deployment.liquidHeatKw / total : 0;
  const rackShare = total > 0 ? deployment.dlcLoadKw / total : 0;
  return hybridProfile(heatShare, rackShare);
}

/** Every technology a user can choose, in the order the select shows them. */
export const COOLING_OPTIONS: ReadonlyArray<{ value: CoolingKey; label: string }> = [
  ...Object.values(COOLING).map((c) => ({ value: c.key, label: c.label })),
  { value: 'hybrid', label: HYBRID_LABEL },
];

/* ------------------------------------------------------------ rejection and delivery */

/*
 * The mechanical cost factor split into the two packages a mechanical BOQ prices
 * separately: heat rejection (chillers, towers, dry coolers, the primary side) and
 * cooling delivery (CDUs, CRAHs, fan walls, secondary pumps, in-hall pipework).
 *
 * One stored number per profile — the hall-level factor, registered in provenance as the
 * estimate it is — and two derived views of it. The anchor is the repo's own stated
 * physics (`coolingDelivery.ts`, fact 3): the heat leaving the building is the IT load
 * whichever loop brought it, so the rejection package is taken as the same per kW for
 * every technology, and the whole premium of a liquid technology sits in its delivery.
 * That is an estimate — warmer liquid return water buys dry-cooler hours and smaller
 * chillers, so liquid rejection is probably cheaper and the liquid delivery factor
 * correspondingly higher — and it is labelled as one. A BOQ with the two packages priced
 * separately replaces both views at once.
 *
 *     f_hall = (1 − d₀)·f_rej + d₀·f_del          d₀ = the calibration delivery share
 *     f_del  = (f_hall − (1 − d₀)·f_rej) / d₀      back-solved; reproduces f_hall exactly
 *
 * The delivery cost share of a hall then follows, per technology, instead of being one
 * figure for all of them: 42% for an air hall, 59% for direct-to-chip, 66% for immersion.
 * The 45% that used to seed every case is the calibration point, not the DLC share — so
 * the overlap uplift was being charged at 45% of a DLC rate whose delivery is 59% of it.
 */

/** The rejection package's cost factor, common to every technology. The anchor. */
export const REJECTION_COST_FACTOR = 1;

/** The delivery share the hall-level factors are decomposed at, as a fraction. */
export const CALIBRATION_DELIVERY_SHARE = DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT / 100;

/** The delivery package's cost factor implied by a hall-level factor. */
export function deliveryCostFactor(hallFactor: number): number {
  return (hallFactor - (1 - CALIBRATION_DELIVERY_SHARE) * REJECTION_COST_FACTOR) / CALIBRATION_DELIVERY_SHARE;
}

/** The share of a hall's mechanical rate that is delivery, %, implied by its factor. */
export function deliveryCostSharePct(hallFactor: number): number {
  if (!(hallFactor > 0)) return DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT;
  return (100 * CALIBRATION_DELIVERY_SHARE * deliveryCostFactor(hallFactor)) / hallFactor;
}

/** The delivery factor of each pure path: air as it is, liquid deconvolved from DLC. */
export interface DeliveryFactors {
  liquid: number;
  air: number;
}

export function pureDeliveryFactors(): DeliveryFactors {
  const dlc = COOLING[liquidPathKey(HYBRID_LIQUID_DONOR)];
  const air = deliveryCostFactor(COOLING.none.mechanicalCostFactor);
  return {
    liquid: purePathScalar(deliveryCostFactor(dlc.mechanicalCostFactor), air, dlc.defaultHeatToLiquidPct / 100),
    air,
  };
}

/**
 * How much more delivery plant a hybrid hall carries than its heats need, as a ratio of
 * delivery cost — each path's EXCESS at that path's own delivery price.
 *
 * `1 + overlap` charges every point of overlap at one blended price, which is right only
 * when both paths' delivery costs the same. Here 10 points of surplus air handlers cost
 * less than 10 points of surplus CDUs, and a hall that over-builds its air path while
 * ramping liquid down pays for air handlers, not for cold plates. A shortfall on either
 * path is not credited: a hall built below its requirement is not a cheaper hall, it is
 * one that cannot run, and the checks report it. So this is exactly 1 at and below
 * coverage on both paths, like the factor it feeds, and collapses to `1 + overlap` when
 * the two factors are equal and neither path is short — the tests pin both.
 */
export function installedDeliveryRatio(
  delivery: CoolingDelivery,
  factors: DeliveryFactors = pureDeliveryFactors(),
): number {
  const total = delivery.totalItCoolingKw;
  if (!(total > 0)) return 1;
  const heatL = delivery.deployedLiquidKw / total;
  const heatA = delivery.deployedAirKw / total;
  const need = heatL * factors.liquid + heatA * factors.air;
  if (!(need > 0)) return 1;
  const excessL = Math.max(0, delivery.liquidCapacityKw / total - heatL);
  const excessA = Math.max(0, delivery.airCapacityKw / total - heatA);
  return 1 + (excessL * factors.liquid + excessA * factors.air) / need;
}

/**
 * The delivery ratio the mechanical uplift is struck on, by technology.
 *
 * A fixed technology prices its overlap at one blended delivery price, as before — that
 * is its calibration, "price this as a DLC hall". Hybrid, whose whole point is to read
 * from the entered loads, prices each path's excess at that path's delivery cost.
 */
export function deliveryRatioFor(coolingType: string, delivery: CoolingDelivery): number {
  return coolingType === 'hybrid' ? installedDeliveryRatio(delivery) : 1 + delivery.overlapPct / 100;
}

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
}
