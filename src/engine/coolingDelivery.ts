import type { TechnicalInputs } from './types';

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
}

export function solveCoolingDelivery(t: TechnicalInputs): CoolingDelivery {
  const deployedLiquidKw = Math.max(0, t.dlcLoadKw);
  const deployedAirKw = Math.max(0, t.airLoadKw);
  const totalItCoolingKw = deployedLiquidKw + deployedAirKw;

  const liquidCapacityPct = Math.max(0, t.liquidCapacityPct);
  const airCapacityPct = Math.max(0, t.airCapacityPct);
  const liquidCapacityKw = (totalItCoolingKw * liquidCapacityPct) / 100;
  const airCapacityKw = (totalItCoolingKw * airCapacityPct) / 100;
  const deliveryCapacityPct = liquidCapacityPct + airCapacityPct;
  const overlapPct = Math.max(0, deliveryCapacityPct - 100);

  return {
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
 * Share of mechanical plant cost that is delivery rather than heat rejection.
 *
 * The overlap only moves the delivery half of the mechanical package. CDUs, CRAHs,
 * secondary pumps and the pipework in the hall scale with the capacity bought;
 * chillers, towers, the primary side and the plant room do not, because rejection
 * stays at the IT load however the delivery capacity is split. Charging the whole
 * mechanical rate against the overlap would roughly double-count the plant that
 * does not move.
 *
 * Basis: `estimated`. It is a judgement about how a mechanical package divides, not a
 * figure read from a publication, and it is the single number the capex impact of this
 * whole feature turns on. A real case should replace it from its own bill of
 * quantities, where the delivery and rejection packages are separately priced — which
 * is why the UI reports the split it used rather than burying it.
 *
 * verifyAt: a mechanical BOQ or cost plan for a comparable hall with CDU/CRAH and
 * chiller-plant packages separately priced; or a vendor budget quotation set covering
 * both halves.
 */
export const MECHANICAL_DELIVERY_SHARE = 0.45;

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
export function mechanicalCapacityFactor(delivery: CoolingDelivery): number {
  if (delivery.totalItCoolingKw <= 0) return 1;
  return 1 + (MECHANICAL_DELIVERY_SHARE * delivery.overlapPct) / 100;
}
