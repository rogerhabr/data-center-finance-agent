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

/** Floor area per rack including aisles, service clearance and CDU space. */
const SQM_PER_AIR_RACK = 2.6;
const SQM_PER_LIQUID_RACK = 3.8;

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
  /** Liquid share of total IT heat, %. Derived, never typed. */
  liquidFractionPct: number;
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
    liquidFractionPct: totalItKw > 0 ? (dlcLoadKw / totalItKw) * 100 : 0,
    whiteSpaceSqm: dlcRacks * SQM_PER_LIQUID_RACK + airRacks * SQM_PER_AIR_RACK,
  };
}
