/**
 * Cooling loop thermodynamics.
 *
 * A liquid-cooled hall has two loops. The **TCS** (technology cooling system) is
 * the secondary loop that runs to the cold plates. The **FWS** (facility water
 * system) is the primary loop that takes that heat away through the CDU heat
 * exchanger and rejects it at the chillers or dry coolers. Air-cooled space is
 * served by its own FWS loop into the CRAHs, and it runs far colder because it
 * has to hold a supply air temperature rather than a cold plate temperature.
 *
 * FWS supply temperature is the lever that matters commercially: every degree
 * warmer improves chiller COP and buys free-cooling hours, and both land straight
 * on PUE and therefore on the energy line.
 */

/** Specific heat of water, kJ/kg·K. Density is taken as 1 kg/L. */
const CP_WATER = 4.18;

/** Air-cooled chiller COP at a 7 degC chilled water supply. */
const CHILLER_COP_AT_7C = 3.0;

/**
 * Fractional COP gain per degC of raised chilled water supply temperature.
 * Chiller performance improves roughly 2 to 3% per degree of lift removed.
 */
const COP_GAIN_PER_DEGC = 0.025;

/** Ceiling on the mechanical COP so the curve cannot run away at high supply temperatures. */
const MAX_MECHANICAL_COP = 8;

/** Effective COP when rejecting heat with fans and pumps only. */
const FREE_COOLING_COP = 20;

/** Approach temperature a dry cooler needs over ambient to reject heat. */
const DRY_COOLER_APPROACH_C = 5;

/** Approach across the CDU heat exchanger between the FWS and TCS loops. */
export const CDU_APPROACH_C = 2;

/** Electrical distribution losses as a share of IT load: UPS, transformers, cabling. */
const ELECTRICAL_LOSS_FRACTION = 0.05;

/** Lighting, controls, BMS and small power as a share of IT load. */
const AUXILIARY_FRACTION = 0.02;

/** Pumping energy on a liquid loop as a share of the heat it moves. */
const LIQUID_PUMP_FRACTION = 0.015;

/** CRAH fan energy as a share of the heat moved on air. Air is expensive to push. */
const AIR_FAN_FRACTION = 0.06;

export interface LoopSpec {
  /** Heat carried by this loop, kW. */
  heatKw: number;
  supplyTempC: number;
  returnTempC: number;
}

export interface LoopResult {
  heatKw: number;
  supplyTempC: number;
  returnTempC: number;
  /** Return less supply. Negative or zero means the loop is specified backwards. */
  deltaTempC: number;
  /** Volumetric flow needed to carry the heat at that delta, litres per second. */
  flowLitresPerSecond: number;
  /** Flow in m3/h, which is how pumps and pipework are actually specified. */
  flowM3PerHour: number;
}

/**
 * Q = m x cp x dT, rearranged for volumetric flow. Returns zero flow rather than
 * infinity when the delta is zero or inverted; the caller's checks report that as
 * a specification error rather than letting it poison the model.
 */
export function solveLoop(spec: LoopSpec): LoopResult {
  const deltaTempC = spec.returnTempC - spec.supplyTempC;
  const flowLitresPerSecond =
    deltaTempC > 0 && spec.heatKw > 0 ? spec.heatKw / (CP_WATER * deltaTempC) : 0;
  return {
    heatKw: spec.heatKw,
    supplyTempC: spec.supplyTempC,
    returnTempC: spec.returnTempC,
    deltaTempC,
    flowLitresPerSecond,
    flowM3PerHour: flowLitresPerSecond * 3.6,
  };
}

/** Mechanical chiller COP at a given chilled water supply temperature. */
export function chillerCop(fwsSupplyTempC: number): number {
  const cop = CHILLER_COP_AT_7C * (1 + COP_GAIN_PER_DEGC * (fwsSupplyTempC - 7));
  return Math.max(1.5, Math.min(MAX_MECHANICAL_COP, cop));
}

/**
 * Share of the year a dry cooler alone can reject the load.
 *
 * Indicative, not a bin-hour calculation: it ramps linearly from no free cooling
 * when the loop needs water 25 degC colder than the design dry-bulb, to full free
 * cooling once the loop can accept water warmer than the design day. A real
 * design uses 8,760 bin hours for the site, and the model says so rather than
 * implying this is that.
 */
export function freeCoolingFraction(fwsSupplyTempC: number, designDryBulbC: number): number {
  const usableTempC = fwsSupplyTempC - DRY_COOLER_APPROACH_C;
  const headroomC = usableTempC - designDryBulbC;
  const fraction = (headroomC + 25) / 25;
  return Math.max(0, Math.min(1, fraction));
}

/** Blended COP once free-cooling hours are taken at the free-cooling COP. */
export function effectiveCop(fwsSupplyTempC: number, designDryBulbC: number): number {
  const mechanical = chillerCop(fwsSupplyTempC);
  const free = freeCoolingFraction(fwsSupplyTempC, designDryBulbC);
  // Harmonic blend: energy is the sum of hours divided by their own COP.
  return 1 / ((1 - free) / mechanical + free / FREE_COOLING_COP);
}

export interface CoolingSplitInput {
  /** Critical IT load, kW. */
  itLoadKw: number;
  /** Share of IT heat captured by the liquid loop, 0 to 1. */
  liquidFraction: number;
  tcsSupplyTempC: number;
  tcsReturnTempC: number;
  fwsLiquidSupplyTempC: number;
  fwsLiquidReturnTempC: number;
  fwsAirSupplyTempC: number;
  fwsAirReturnTempC: number;
  designDryBulbC: number;
}

export interface ThermalResult {
  liquidHeatKw: number;
  airHeatKw: number;
  /** Secondary loop to the cold plates. */
  tcs: LoopResult;
  /** Primary loop serving the CDUs. */
  fwsLiquid: LoopResult;
  /** Primary loop serving the CRAHs. */
  fwsAir: LoopResult;
  /** Temperature step across the CDU heat exchanger. Must stay positive. */
  cduApproachC: number;
  liquidChillerCop: number;
  airChillerCop: number;
  liquidFreeCoolingFraction: number;
  airFreeCoolingFraction: number;
  liquidEffectiveCop: number;
  airEffectiveCop: number;
  /**
   * PUE implied by this cooling configuration. Advisory: the model still uses the
   * PUE the user entered, and surfaces this beside it so the two can be compared.
   */
  indicativePue: number;
}

export function solveThermal(input: CoolingSplitInput): ThermalResult {
  const liquidFraction = Math.max(0, Math.min(1, input.liquidFraction));
  const liquidHeatKw = input.itLoadKw * liquidFraction;
  const airHeatKw = input.itLoadKw * (1 - liquidFraction);

  const tcs = solveLoop({
    heatKw: liquidHeatKw,
    supplyTempC: input.tcsSupplyTempC,
    returnTempC: input.tcsReturnTempC,
  });
  const fwsLiquid = solveLoop({
    heatKw: liquidHeatKw,
    supplyTempC: input.fwsLiquidSupplyTempC,
    returnTempC: input.fwsLiquidReturnTempC,
  });
  const fwsAir = solveLoop({
    heatKw: airHeatKw,
    supplyTempC: input.fwsAirSupplyTempC,
    returnTempC: input.fwsAirReturnTempC,
  });

  const liquidChillerCop = chillerCop(input.fwsLiquidSupplyTempC);
  const airChillerCop = chillerCop(input.fwsAirSupplyTempC);
  const liquidFreeCoolingFraction = freeCoolingFraction(
    input.fwsLiquidSupplyTempC,
    input.designDryBulbC,
  );
  const airFreeCoolingFraction = freeCoolingFraction(
    input.fwsAirSupplyTempC,
    input.designDryBulbC,
  );
  const liquidEffectiveCop = effectiveCop(input.fwsLiquidSupplyTempC, input.designDryBulbC);
  const airEffectiveCop = effectiveCop(input.fwsAirSupplyTempC, input.designDryBulbC);

  // PUE = 1 + everything drawn that is not IT, per unit of IT.
  const liquidTerm =
    liquidFraction * (1 / liquidEffectiveCop + LIQUID_PUMP_FRACTION);
  const airTerm = (1 - liquidFraction) * (1 / airEffectiveCop + AIR_FAN_FRACTION);
  const indicativePue =
    1 + ELECTRICAL_LOSS_FRACTION + AUXILIARY_FRACTION + liquidTerm + airTerm;

  return {
    liquidHeatKw,
    airHeatKw,
    tcs,
    fwsLiquid,
    fwsAir,
    cduApproachC: input.tcsSupplyTempC - input.fwsLiquidSupplyTempC,
    liquidChillerCop,
    airChillerCop,
    liquidFreeCoolingFraction,
    airFreeCoolingFraction,
    liquidEffectiveCop,
    airEffectiveCop,
    indicativePue,
  };
}

export interface AirHandlingResult {
  /** Air-cooled load the handlers must reject, kW. */
  loadKw: number;
  sidesOfRoom: number;
  unitSensibleKw: number;
  /** Handlers each side needs to carry its share of the load. */
  unitsPerSideRequired: number;
  /** Those plus the redundant unit that side carries. */
  unitsPerSideInstalled: number;
  totalUnits: number;
  installedCapacityKw: number;
  /** Installed over required. Above 1.0 by construction on any real load. */
  redundancyFactor: number;
  /** Load one side still carries with a unit down. */
  capacityPerSideOneDownKw: number;
}

/**
 * Sizes the peripheral air handlers against the standing design basis: the load
 * split across two sides of the room, each side carrying N+1 independently.
 *
 * Each side is sized for its own half of the load, so a unit lost on one side is
 * covered by that side's spare rather than by borrowing across the room.
 */
export function sizeAirHandling(
  loadKw: number,
  sidesOfRoom: number,
  unitSensibleKw: number,
): AirHandlingResult {
  const load = Math.max(0, loadKw);
  const sides = Math.max(1, sidesOfRoom);
  const unit = Math.max(1, unitSensibleKw);

  if (load <= 0) {
    return {
      loadKw: 0,
      sidesOfRoom: sides,
      unitSensibleKw: unit,
      unitsPerSideRequired: 0,
      unitsPerSideInstalled: 0,
      totalUnits: 0,
      installedCapacityKw: 0,
      redundancyFactor: 0,
      capacityPerSideOneDownKw: 0,
    };
  }

  const loadPerSide = load / sides;
  const unitsPerSideRequired = Math.ceil(loadPerSide / unit);
  const unitsPerSideInstalled = unitsPerSideRequired + 1;
  const totalUnits = unitsPerSideInstalled * sides;

  return {
    loadKw: load,
    sidesOfRoom: sides,
    unitSensibleKw: unit,
    unitsPerSideRequired,
    unitsPerSideInstalled,
    totalUnits,
    installedCapacityKw: totalUnits * unit,
    redundancyFactor: unitsPerSideInstalled / unitsPerSideRequired,
    capacityPerSideOneDownKw: (unitsPerSideInstalled - 1) * unit,
  };
}
