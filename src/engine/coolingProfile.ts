import { COOLING, liquidPathKey, type CoolingProfile } from './reference';
import type { DeploymentResult } from './deployment';
import type { CoolingKey, TechnicalInputs } from './types';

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

function clamp01(x: number): number {
  if (!Number.isFinite(x)) return 0;
  return Math.min(1, Math.max(0, x));
}
