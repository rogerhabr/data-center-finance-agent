import { captureRateFor, type DeploymentResult } from './deployment.js';
import { findPlatform } from './platforms.js';
import type { TechnicalInputs } from './types.js';

/**
 * The two ways a cooling capacity is stated, and the one constant between them.
 *
 * A person states the split of the IT LOAD: "70% on liquid, 70% on air" means liquid
 * racks drawing 70% of the hall and air delivery built for 70% of it. The plant is sized
 * on HEAT: liquid racks put only their captured share into the loop and the rest on air,
 * so the same hall is 56% of its heat to liquid and 84% on air at an 80% capture rate.
 * `technical.liquidCapacityPct` and `airCapacityPct` store the heat shares, as every
 * consumer of them always has. These two functions are the only conversion between the
 * two statements; both are exported so the screen, the checks and the agent all say the
 * shares a person stated and never the heat shares, which were being shown without the
 * capture rate they rest on (owner, 2026-10-18).
 *
 *   liquid heat share = liquid load share × c
 *   air heat share    = air load share + liquid load share × (1 − c)
 *
 * where c is the capture rate as a fraction. With no liquid loop (c = 0) the two
 * statements coincide.
 */
export function heatCapacityFromLoadShares(liquidLoadPct: number, airLoadPct: number, capturePct: number): { liquidCapacityPct: number; airCapacityPct: number } {
  const c = Math.min(100, Math.max(0, capturePct)) / 100;
  const liquid = Math.max(0, liquidLoadPct);
  const air = Math.max(0, airLoadPct);
  return { liquidCapacityPct: liquid * c, airCapacityPct: air + liquid * (1 - c) };
}

export function loadSharesFromHeatCapacity(liquidCapacityPct: number, airCapacityPct: number, capturePct: number): { liquidLoadPct: number; airLoadPct: number } {
  const c = Math.min(100, Math.max(0, capturePct)) / 100;
  const liquidHeat = Math.max(0, liquidCapacityPct);
  const airHeat = Math.max(0, airCapacityPct);
  const liquidLoadPct = c > 0 ? liquidHeat / c : liquidHeat;
  return { liquidLoadPct, airLoadPct: Math.max(0, airHeat - liquidLoadPct * (1 - c)) };
}

/** Where the capture rate came from, for the line that quotes it. */
export function captureBasis(t: TechnicalInputs): string {
  const platform = t.platformId ? findPlatform(t.platformId) : undefined;
  if (platform) return `${platform.vendor} ${platform.label} datasheet`;
  return 'the topology default, an estimate';
}

/**
 * How much cooling delivery plant the hall is built with, against how much it needs.
 *
 * A hall that will be filled with liquid-cooled racks over several years is not built
 * for the rack population it opens with. The client wants both delivery paths built
 * beyond their current duty so liquid can ramp up and air ramp down without returning
 * to site, which means the two capacities may sum to more than the hall's total cooling
 * requirement. That overlap is real plant, really paid for, and stranded by design.
 *
 * Three facts hold at once and the model has to keep all three:
 *
 *   1. Delivery capacity may exceed 100%. `liquidCapacityPct + airCapacityPct` is
 *      whatever the client's roadmap says, and 160% is an ordinary answer.
 *   2. The hall never operates above 100%. Whatever mixture of loops is carrying it,
 *      the heat in the room is the IT load. Overlap buys flexibility, not duty.
 *   3. Heat rejection is always 100% of the total IT cooling requirement. The heat
 *      leaving the building does not care which loop brought it to the plant room, so
 *      chillers, towers and the primary side are struck on the IT load and never on
 *      the overlapped delivery figure. Scaling rejection with the overlap would buy
 *      chillers for heat that does not exist.
 *
 * This is the only place the overlap arithmetic happens. Two copies of it would
 * diverge, and this repository has been bitten by exactly that before.
 */
export interface CoolingDelivery {
  /** Total IT cooling requirement, kW — the heat the hall actually makes. */
  totalItCoolingKw: number;
  /** Liquid delivery capacity as entered, % of the total IT cooling requirement. */
  liquidCapacityPct: number;
  /** Air delivery capacity as entered, %. */
  airCapacityPct: number;
  /** Liquid delivery capacity in kW. */
  liquidCapacityKw: number;
  /** Air delivery capacity in kW. */
  airCapacityKw: number;
  /** The two together, %. May exceed 100 — that is the feature, not a fault. */
  deliveryCapacityPct: number;
  /**
   * Capacity bought beyond the hall's requirement, percentage points.
   *
   * Zero on a hall with no ramp. This is the figure the extra delivery capex is
   * charged against, and the one a reviewer will ask to see.
   */
  overlapPct: number;
  /** Delivery capacity in excess of the requirement, kW. */
  overlapKw: number;
  /**
   * Whether the two capacities together cover the hall at all.
   *
   * False means the configuration cannot cool the room it is in — a hard error, not
   * a judgement. The checks report it; this only states it.
   */
  coversHall: boolean;
  /** Liquid heat the deployed racks actually produce, kW. */
  deployedLiquidKw: number;
  /** Air heat the deployed racks actually produce, kW. */
  deployedAirKw: number;
  /** True where the liquid path is built under the liquid heat already deployed. */
  liquidShortOfDeployed: boolean;
  /** True where the air path is built under the air heat already deployed. */
  airShortOfDeployed: boolean;
  /** The capture rate the heat shares rest on, %. Zero with no liquid loop. */
  capturePct: number;
  /** Where that rate came from: a platform datasheet, or the topology default. */
  captureBasis: string;
  /**
   * The capacities as a person states them: shares of the IT LOAD each path is built
   * for. These are what the screen, the checks and the agent say; the heat shares above are
   * what the plant is sized on. See `loadSharesFromHeatCapacity`.
   */
  liquidShareOfLoadPct: number;
  airShareOfLoadPct: number;
}

export function solveCoolingDelivery(
  t: TechnicalInputs,
  deployment: DeploymentResult,
): CoolingDelivery {
  /*
   * The HEATS, not the loads.
   *
   * These two fields were always documented as the heat the deployed racks produce, and
   * they were being handed `t.dlcLoadKw` and `t.airLoadKw` — which are the loads those
   * racks draw. On any hall with liquid in it the air plant was therefore sized against
   * the air racks alone, with the liquid racks' own residual missing from it.
   */
  const deployedLiquidKw = Math.max(0, deployment.liquidHeatKw);
  const deployedAirKw = Math.max(0, deployment.airHeatKw);
  const totalItCoolingKw = deployedLiquidKw + deployedAirKw;

  const liquidCapacityPct = Math.max(0, t.liquidCapacityPct);
  const airCapacityPct = Math.max(0, t.airCapacityPct);
  const liquidCapacityKw = (totalItCoolingKw * liquidCapacityPct) / 100;
  const airCapacityKw = (totalItCoolingKw * airCapacityPct) / 100;
  const deliveryCapacityPct = liquidCapacityPct + airCapacityPct;
  const overlapPct = Math.max(0, deliveryCapacityPct - 100);
  const capturePct = captureRateFor(t);
  const shares = loadSharesFromHeatCapacity(liquidCapacityPct, airCapacityPct, capturePct);

  return {
    capturePct,
    captureBasis: captureBasis(t),
    liquidShareOfLoadPct: shares.liquidLoadPct,
    airShareOfLoadPct: shares.airLoadPct,
    totalItCoolingKw,
    liquidCapacityPct,
    airCapacityPct,
    liquidCapacityKw,
    airCapacityKw,
    deliveryCapacityPct,
    overlapPct,
    overlapKw: (totalItCoolingKw * overlapPct) / 100,
    // An empty case has no load and nothing to cover, which is not a failure to
    // cover it. Reporting false there would put a hard error on every new model.
    coversHall: totalItCoolingKw <= 0 || deliveryCapacityPct >= 100,
    deployedLiquidKw,
    deployedAirKw,
    liquidShortOfDeployed: liquidCapacityKw + 1e-9 < deployedLiquidKw,
    airShortOfDeployed: airCapacityKw + 1e-9 < deployedAirKw,
  };
}
/*
 * No `heatRejectionKw` field here, deliberately.
 *
 * It existed for one commit, assigned `totalItCoolingKw`, so that the invariant "heat
 * rejection is always the total IT load" would be a field a test could assert. It was
 * two numbers for one quantity, and the check written against it compared one copy of
 * the IT load with another and could not fail — `audit:dead-branches` caught it on the
 * first run, which is the second dead branch that audit has found and the first one it
 * found in work written the same afternoon.
 *
 * The invariant is worth testing; a self-comparison is not the way. It is now checked
 * across the seam that could actually break: the rejection duty the architecture sized
 * (`coolingLoadTons`, in refrigeration tons) against the IT cooling requirement derived
 * here. Those are computed independently, so multiplying the rejection duty by the
 * delivery overlap — the mistake the invariant exists to prevent — makes them disagree
 * and fires the check.
 */

/**
 * Default share of mechanical plant cost that is cooling delivery, not heat rejection.
 *
 * The real figure is a project property and lives on `cost.mechanicalDeliverySharePct`,
 * which a bill of quantities fills in. This is only what an unanswered case starts at.
 *
 * Basis: `estimated`, and it stayed estimated after a deliberate attempt to source it.
 * Searched for a mechanical bill of quantities or cost plan with the delivery and
 * rejection packages priced separately, and for published per-unit costs from which the
 * split could be derived. What came back was vendor marketing and cost blogs
 * disagreeing by more than an order of magnitude — CDU prices spanning $24 to $350/kW,
 * installed chilled-water plant from $300 to $1,800/ton — which this repository does not
 * accept as a citation. Every host that might carry a real one is refused by the
 * sandbox's egress policy: Turner & Townsend, RLB, Linesight, Arcadis, ASHRAE,
 * Schneider, LBNL, NREL, OSTI, NIST, WBDG and the public tender portals all fail to
 * resolve, and GitHub's search API is not available to this session, so the mirror route
 * is closed too. That is recorded rather than worked around, because an unsourced figure
 * presented as sourced is worse than one that says what it is.
 *
 * 45% is the midpoint of the band the practitioner material clusters in, used for its
 * one defensible property: at an overlap of zero it has no effect at all, so a case that
 * does not use the capacity feature cannot be moved by it. It is deliberately not a
 * round half, because half would read as arithmetic rather than as a judgement.
 *
 * verifyAt: the project's own mechanical BOQ or cost plan, with the CDU/CRAH/secondary
 * pumping package and the chiller-plant/primary package separately priced. Failing that,
 * Turner & Townsend's International Construction Market Survey or an RLB/Linesight data
 * centre cost report at line-item level — all currently unreachable from this sandbox.
 */
export const DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT = 45;

/**
 * Multiplier on mechanical plant cost for the delivery capacity actually bought.
 *
 * Charged on the *overlap* alone, never on the whole delivery figure. Written the
 * other way first — scaling the delivery share by `deliveryCapacityPct / 100` — it
 * read as symmetrical and was wrong in one direction: a case with loads entered and
 * capacity still at zero came out at 0.55, taking 45% off its mechanical plant. A
 * hall built below its own cooling requirement is not a cheaper hall, it is a hall
 * that cannot run, and the model must not pay anyone for specifying one. The checks
 * report undercoverage; the cost line stays where it was.
 *
 * So this is 1 at and below 100%, and rises only with capacity bought beyond the
 * requirement. That makes the feature provably neutral on every case that does not
 * use it — including every case saved before it existed, and every empty one — and a
 * test asserts exactly that.
 */
export function mechanicalCapacityFactor(
  delivery: CoolingDelivery,
  /**
   * Delivery share of the mechanical rate, %. The project's figure, from its BOQ.
   *
   * Taken as an argument rather than read from the module so the caller cannot forget
   * that this is a property of the case: a default baked in here would be used silently
   * by every call site that did not know it existed.
   */
  deliverySharePct: number,
  /**
   * Installed delivery as a ratio of the delivery the heats need, in cost terms. Defaults
   * to `1 + overlap`, one blended price for every point — the calibration every fixed
   * technology is priced at. A hybrid passes the per-path ratio from
   * `coolingProfile.ts`, because its surplus air handlers do not cost what surplus CDUs
   * cost. Never below 1: a shortfall is not a saving.
   */
  deliveryRatio: number = 1 + delivery.overlapPct / 100,
): number {
  if (delivery.totalItCoolingKw <= 0) return 1;
  // Clamped to a share. Outside 0-100 it is not a share of anything, and a negative one
  // would make an overlap reduce the cost of the plant it buys.
  const share = Math.min(100, Math.max(0, deliverySharePct)) / 100;
  return 1 + share * (Math.max(1, deliveryRatio) - 1);
}
