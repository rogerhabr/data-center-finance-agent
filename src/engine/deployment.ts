import { COOLING, liquidPathKey } from './reference.js';
import { findPlatform } from './platforms.js';
import type { TechnicalInputs } from './types.js';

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
  /**
   * The capture rate the heats below were struck at, %.
   *
   * Reported so a reviewer can see which figure was used — the chosen platform's, the
   * topology's default, or zero because the topology has no liquid loop.
   */
  heatToLiquidPct: number;
  /** Heat the liquid loop carries, kW. `dlcLoadKw` times the capture rate. */
  liquidHeatKw: number;
  /**
   * Heat rejected to air, kW.
   *
   * The air racks plus the residual of the liquid ones — power supplies, memory and
   * network in a direct-to-chip rack still breathe. This is the figure the air plant has
   * to be built against, and it is larger than `airLoadKw` on any hall with liquid in it.
   */
  airHeatKw: number;
  /** White space from the rack count and each type's footprint. */
  whiteSpaceSqm: number;
}

/**
 * The capture rate this hall runs at, %.
 *
 * The share of a liquid rack's heat the cold plates take. The rest — power supplies,
 * memory, network — leaves the same rack as air and has to be rejected by the air plant.
 *
 * The platform wins when one is chosen, because its figure is the specific one; the
 * topology's default stands in when no platform has been picked. But a topology with no
 * liquid loop zeroes it whatever the racks could do: cold plates with nothing to connect
 * them to capture nothing, and `architecture.ts` already warns about exactly that
 * mismatch. Taking the platform's rate there would build a liquid plant for a hall that
 * has none.
 */
export function captureRate(coolingType: string, platformId: string): number {
  const topology = topologyCaptureRate(coolingType);
  if (topology <= 0) return 0;
  const platform = findPlatform(platformId);
  return platform ? platform.heatToLiquidPct : topology;
}

/**
 * The same rule, for a caller that holds the whole technical block.
 *
 * Two entry points rather than two implementations: the agent populator and the fuzz
 * generator decide the capacity split before they have assembled a `TechnicalInputs`, and
 * they must use the rate the deployment will go on to use. Seeding the populator from the
 * topology while the deployment read the platform left every populated case 260 kW short
 * on its liquid path — a 5% gap that the engine's own capacity check caught, which is the
 * argument for one rule and not two.
 */
export function captureRateFor(t: TechnicalInputs): number {
  return captureRate(t.coolingType, t.platformId);
}

/** The capture rate a topology gives when no platform has been named, %. */
export function topologyCaptureRate(coolingType: string): number {
  // A hybrid captures at its liquid path's rate; an unknown key captures nothing.
  const key = coolingType === 'hybrid' ? liquidPathKey('hybrid') : coolingType;
  return COOLING[key as keyof typeof COOLING]?.defaultHeatToLiquidPct ?? 0;
}

/**
 * The heat each plant carries, from the two rack loads and a capture rate.
 *
 * One definition, exported, because five places need this arithmetic — the deployment,
 * the input reconstruction in `defaults.ts`, the agent populator, the fuzz generator and
 * the saved-model migration in `state.ts`. Four of them had the load split written out by
 * hand and all four were building the air path short of the liquid racks' residual. A
 * fifth copy would have diverged the same way.
 *
 * The two always sum to the load drawn: every watt in is a watt rejected.
 */
export function heatSplit(
  dlcLoadKw: number,
  airLoadKw: number,
  capturePct: number,
): { liquidHeatKw: number; airHeatKw: number } {
  const liquid = Math.max(0, dlcLoadKw);
  const air = Math.max(0, airLoadKw);
  const capture = Math.min(100, Math.max(0, capturePct)) / 100;
  const liquidHeatKw = liquid * capture;
  return { liquidHeatKw, airHeatKw: liquid - liquidHeatKw + air };
}

export function resolveDeployment(t: TechnicalInputs): DeploymentResult {
  const dlcLoadKw = Math.max(0, t.dlcLoadKw);
  const airLoadKw = Math.max(0, t.airLoadKw);
  const totalItKw = dlcLoadKw + airLoadKw;

  const dlcRackKw = Math.max(0, t.dlcRackKw);
  const airRackKw = Math.max(0, t.airRackKw);
  /*
   * Racks from the LOAD those racks draw, which is what `dlcLoadKw` holds.
   *
   * This counted `heat / dlcRackKw` for as long as `sizeFromPlatform` wrote a heat into
   * `dlcLoadKw`, and came out short by exactly the capture rate — a GB200 hall sized to
   * 20 MW has 167 compute racks and this said 142, a 15% shortfall that carried into
   * `whiteSpaceSqm` and therefore into floor area and cost. The field now holds the load,
   * as its label on the Architecture stage and in the workbook always said it did, and the
   * heat is derived below instead.
   */
  const dlcRacks = dlcRackKw > 0 ? Math.ceil(dlcLoadKw / dlcRackKw) : 0;
  const airRacks = airRackKw > 0 ? Math.ceil(airLoadKw / airRackKw) : 0;
  const totalRacks = dlcRacks + airRacks;

  /*
   * Heat, derived from load and the capture rate. One place, so nothing has to guess.
   *
   * The two sum back to `totalItKw` by construction — every watt drawn is a watt
   * rejected, through one plant or the other — so `totalItCoolingKw` downstream is
   * unchanged by this.
   */
  const heatToLiquidPct = captureRateFor(t);
  const { liquidHeatKw, airHeatKw } = heatSplit(dlcLoadKw, airLoadKw, heatToLiquidPct);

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
    heatToLiquidPct,
    liquidHeatKw,
    airHeatKw,
    liquidHeatSharePct: totalItKw > 0 ? (liquidHeatKw / totalItKw) * 100 : 0,
    whiteSpaceSqm:
      dlcRacks * sqmPerRack('liquid', dlcRackKw) + airRacks * sqmPerRack('air', airRackKw),
  };
}
