import type { TechnicalInputs } from './types';

/**
 * The IT load split by how it is cooled.
 *
 * A hall is entered as two totals: the load sitting on direct-to-chip liquid
 * racks, and the load on air-cooled racks. Critical IT load is their sum, and the
 * liquid share of heat falls out of the split rather than being typed separately.
 *
 * This is what an accelerator deployment actually looks like. A row of 227 kW
 * NVL-class compute racks is liquid cooled; the leaf switching, management and
 * storage racks serving that row are ordinary air-cooled kit at 10 to 20 kW. Each
 * side is held to its own density ceiling, because averaging them tests nothing.
 */

/**
 * White space per rack.
 *
 * A flat area per rack cannot be right, because the things that consume floor
 * area around a rack scale with the power in it. A 250 kW NVL-class rack and a
 * 12 kW network rack have almost the same footprint and nothing else in common:
 * the dense one needs its share of a CDU, a busway rated for the load, a wider
 * service aisle to pull trays into, and enough floor to spread 1.4 tonnes over
 * a slab that is not rated for it. Charging both 3.8 m² produced 39 kW/m² of
 * white space on an accelerator hall — roughly three times the densest thing
 * anyone has built, and it understated the shell, the land and the gross area
 * that follow from it.
 *
 * So each side is a rack module plus an allowance that scales with rack power,
 * and the whole thing carries a circulation factor for the cross-aisles,
 * end-of-row clearance, egress routes and column grid that no per-rack figure
 * ever picks up.
 *
 * The result lands a 250 kW DLC hall near 18 kW/m² and a 12 kW air hall near
 * 3 kW/m², which is where published white-space densities for each actually
 * sit. `powerDensityKwPerSqm` on the architecture panel is the number to sanity
 * check these against.
 */
/** Rack, its half of the hot and cold aisle, and the service clearance. */
const RACK_MODULE_SQM = { liquid: 2.8, air: 2.2 } as const;
/**
 * Floor consumed per kW of rack power: CDU and manifold share on the liquid
 * side, in-row and containment share on the air side, busway and RPP on both.
 */
const ANCILLARY_SQM_PER_KW = { liquid: 0.03, air: 0.04 } as const;
/** Cross-aisles, end-of-row, egress and the column grid, over the row module. */
const CIRCULATION_FACTOR = 1.35;

/** White space one rack of a given kind and density occupies. */
export function sqmPerRack(kind: 'liquid' | 'air', rackKw: number): number {
  const power = Math.max(0, rackKw);
  return (RACK_MODULE_SQM[kind] + ANCILLARY_SQM_PER_KW[kind] * power) * CIRCULATION_FACTOR;
}

export interface DeploymentResult {
  dlcLoadKw: number;
  airLoadKw: number;
  /** Sum of the two. This is the critical IT load. */
  totalItKw: number;
  dlcRackKw: number;
  airRackKw: number;
  dlcRacks: number;
  airRacks: number;
  totalRacks: number;
  /** Highest single-rack density present. */
  peakRackKw: number;
  /** Load-weighted average across every rack. */
  averageRackKw: number;
  /**
   * Liquid share of the WHOLE FACILITY's IT heat, %. Derived, never typed.
   *
   * `dlcLoadKw / totalItKw`. This is an outcome of what was deployed, not a property of
   * the kit: it is lower than any platform's own `heatToLiquidPct` because the air-cooled
   * support racks — leaf switching, management, storage — are in the denominator. For
   * GB200 at 20 MW the platform captures 85% and this reads 77.3%.
   *
   * It is what `thermal.ts` wants: `CoolingSplitInput.liquidHeatShare` splits the total
   * heat between the two plants, and the figure that split needs is the facility-wide one.
   * Feeding a per-platform capture rate there would build the air plant short by the
   * support load.
   *
   * This and the two capture rates were all called `liquidFractionPct` until they were
   * told apart.
   */
  liquidHeatSharePct: number;
  /** White space from the rack count and each type's footprint. */
  whiteSpaceSqm: number;
}

export function resolveDeployment(t: TechnicalInputs): DeploymentResult {
  const dlcLoadKw = Math.max(0, t.dlcLoadKw);
  const airLoadKw = Math.max(0, t.airLoadKw);
  const totalItKw = dlcLoadKw + airLoadKw;

  const dlcRackKw = Math.max(0, t.dlcRackKw);
  const airRackKw = Math.max(0, t.airRackKw);
  const dlcRacks = dlcRackKw > 0 ? Math.ceil(dlcLoadKw / dlcRackKw) : 0;
  const airRacks = airRackKw > 0 ? Math.ceil(airLoadKw / airRackKw) : 0;
  const totalRacks = dlcRacks + airRacks;

  return {
    dlcLoadKw,
    airLoadKw,
    totalItKw,
    dlcRackKw,
    airRackKw,
    dlcRacks,
    airRacks,
    totalRacks,
    peakRackKw: Math.max(dlcLoadKw > 0 ? dlcRackKw : 0, airLoadKw > 0 ? airRackKw : 0),
    averageRackKw: totalRacks > 0 ? totalItKw / totalRacks : 0,
    liquidHeatSharePct: totalItKw > 0 ? (dlcLoadKw / totalItKw) * 100 : 0,
    whiteSpaceSqm:
      dlcRacks * sqmPerRack('liquid', dlcRackKw) + airRacks * sqmPerRack('air', airRackKw),
  };
}
