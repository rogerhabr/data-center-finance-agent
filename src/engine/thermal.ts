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

import { freeCoolingHours, type ClimateProfile, type FreeCoolingHours } from './climate';
import type { PressureBand } from './types';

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
export const FREE_COOLING_COP = 20;

/** Approach across the CDU heat exchanger between the FWS and TCS loops. */
export const CDU_APPROACH_C = 2;

/** Electrical distribution losses as a share of IT load: UPS, transformers, cabling. */
const ELECTRICAL_LOSS_FRACTION = 0.05;

/** Lighting, controls, BMS and small power as a share of IT load. */
const AUXILIARY_FRACTION = 0.02;

/**
 * Facility-side pumping — the primary FWS loop and the condenser water pumps —
 * as a share of the liquid heat moved. The technology cooling loop is no longer
 * an allowance: it is derived from the pressure drops the user specifies. This
 * is the remainder, and it stays a constant because nothing in the model
 * describes the facility pipework's geometry.
 */
const FACILITY_PUMP_FRACTION = 0.008;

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

/**
 * Typical hydraulic restriction for a rack of a given power, in kPa.
 *
 * These are **planning allowances scaled from rack power, not vendor figures**,
 * on the same footing as the support-load allowance in the platform table. The
 * reasoning is that flow scales with the heat carried, and pressure drop rises
 * with flow through a manifold whose size grows more slowly than the duty — so a
 * denser rack is a more restrictive one. A vendor's own pressure-drop curve
 * beats every number here and the `custom` band exists to take it.
 *
 * Fabricating a per-vendor figure would be worse than scaling an honest one: the
 * platform table carries a source against every row precisely so that nobody has
 * to guess which numbers were checked.
 */
export function typicalPressureDropKpa(
  component: 'rack' | 'cdu' | 'distribution',
  rackKw: number,
): number {
  const kw = Math.max(0, rackKw);
  switch (component) {
    // Cold plates in series across a rack, plus the rack manifold.
    case 'rack':
      return 40 + 0.35 * kw;
    // Secondary side of a liquid-to-liquid CDU sized for the row.
    case 'cdu':
      return 35 + 0.12 * kw;
    // Hall distribution: headers, drops, valves, strainers and fittings.
    case 'distribution':
      return 60 + 0.1 * kw;
  }
}

/** Multiplier on the typical figure for each named restriction band. */
const BAND_FACTOR: Record<'low' | 'typical' | 'high', number> = {
  low: 0.7,
  typical: 1,
  high: 1.35,
};

/** The pressure drop a band implies, or the entered figure when custom. */
export function resolvePressureDrop(
  band: PressureBand,
  entered: number,
  component: 'rack' | 'cdu' | 'distribution',
  rackKw: number,
): number {
  if (band === 'custom') return Math.max(0, entered);
  return typicalPressureDropKpa(component, rackKw) * BAND_FACTOR[band];
}

/**
 * The same flow, expressed the four ways it gets specified.
 *
 * A loop is sized in litres per second, a cold plate is quoted in litres per
 * minute per kilowatt, a rack manifold in litres per minute, and a CDU in cubic
 * metres per hour. They are one number in four costumes, and a design review
 * asks for whichever one matches the drawing in front of it.
 */
export interface FlowBreakdown {
  /** Whole TCS loop. */
  totalLitresPerSecond: number;
  totalM3PerHour: number;
  /** The specific-flow figure a cold plate is quoted against. */
  litresPerMinutePerKw: number;
  /** Liquid heat carried by one direct-to-chip rack, kW. */
  perRackHeatKw: number;
  perRackLitresPerMinute: number;
  perRackM3PerHour: number;
  /** CDUs carrying duty, before any standby unit. */
  cduDutyCount: number;
  /** Units installed once mechanical redundancy is applied. */
  cduInstalledCount: number;
  perCduM3PerHour: number;
  perCduLitresPerSecond: number;
}

/**
 * Distribute the loop flow across the racks and CDUs it actually passes through.
 *
 * Per-rack heat is taken as liquid load over rack count rather than from the
 * density input, because those two disagree whenever a rack sends part of its
 * heat to air: the density field carries the rack's full power while the liquid
 * load carries only what the loop captures. Dividing sidesteps the ambiguity and
 * stays right under either reading.
 */
export function solveFlows(input: {
  liquidHeatKw: number;
  flowLitresPerSecond: number;
  dlcRacks: number;
  cduCapacityKw: number;
  mechanicalRedundancyFactor: number;
}): FlowBreakdown {
  const flow = Math.max(0, input.flowLitresPerSecond);
  const heat = Math.max(0, input.liquidHeatKw);
  const racks = Math.max(0, Math.round(input.dlcRacks));
  const capacity = Math.max(0, input.cduCapacityKw);

  const perRackHeatKw = racks > 0 ? heat / racks : 0;
  const perRackLitresPerSecond = racks > 0 ? flow / racks : 0;
  const cduDutyCount = capacity > 0 && heat > 0 ? Math.ceil(heat / capacity) : 0;
  // Redundancy buys standby units; it does not change what the duty units pass.
  const cduInstalledCount =
    cduDutyCount > 0 ? Math.ceil(cduDutyCount * Math.max(1, input.mechanicalRedundancyFactor)) : 0;
  const perCduLitresPerSecond = cduDutyCount > 0 ? flow / cduDutyCount : 0;

  return {
    totalLitresPerSecond: flow,
    totalM3PerHour: flow * 3.6,
    litresPerMinutePerKw: heat > 0 ? (flow * 60) / heat : 0,
    perRackHeatKw,
    perRackLitresPerMinute: perRackLitresPerSecond * 60,
    perRackM3PerHour: perRackLitresPerSecond * 3.6,
    cduDutyCount,
    cduInstalledCount,
    perCduM3PerHour: perCduLitresPerSecond * 3.6,
    perCduLitresPerSecond,
  };
}

export interface HydraulicsInput {
  /** Flow the technology cooling loop has to move, litres per second. */
  flowLitresPerSecond: number;
  rackKpa: number;
  cduKpa: number;
  distributionKpa: number;
  /** Wire-to-water efficiency of the pump set, %. */
  pumpEfficiencyPct: number;
}

export interface HydraulicsResult {
  rackKpa: number;
  cduKpa: number;
  distributionKpa: number;
  /** Everything the TCS pumps must overcome, kPa. */
  totalHeadKpa: number;
  /** The same head expressed the way a pump curve reads it, metres of water. */
  totalHeadMetres: number;
  /** Flow times head. The work actually done on the water, kW. */
  hydraulicKw: number;
  /** What the pumps draw at the wire, kW. */
  pumpElectricalKw: number;
  /** Pump draw as a share of the liquid heat moved — the old flat allowance. */
  pumpFractionOfHeat: number;
}

/**
 * Pump power from first principles: P = Q x dp, divided by the wire-to-water
 * efficiency.
 *
 * One pascal is one joule per cubic metre, so a flow in m3/s times a pressure in
 * Pa is watts exactly — no fudge factor, and no unit that has to be remembered.
 */
export function solveHydraulics(input: HydraulicsInput): HydraulicsResult {
  const totalHeadKpa =
    Math.max(0, input.rackKpa) + Math.max(0, input.cduKpa) + Math.max(0, input.distributionKpa);
  const flowM3PerSecond = Math.max(0, input.flowLitresPerSecond) / 1000;
  const hydraulicKw = (flowM3PerSecond * totalHeadKpa * 1000) / 1000;
  // A zero or nonsensical efficiency would divide the answer to infinity. The
  // checks report that as a specification error; the model refuses to poison
  // every downstream number while it waits.
  const efficiency = Math.min(1, Math.max(0.05, input.pumpEfficiencyPct / 100));
  const pumpElectricalKw = hydraulicKw / efficiency;
  return {
    rackKpa: Math.max(0, input.rackKpa),
    cduKpa: Math.max(0, input.cduKpa),
    distributionKpa: Math.max(0, input.distributionKpa),
    totalHeadKpa,
    // 1 metre of water is 9.80665 kPa.
    totalHeadMetres: totalHeadKpa / 9.80665,
    hydraulicKw,
    pumpElectricalKw,
    pumpFractionOfHeat: 0,
  };
}

/** Mechanical chiller COP at a given chilled water supply temperature. */
export function chillerCop(fwsSupplyTempC: number): number {
  const cop = CHILLER_COP_AT_7C * (1 + COP_GAIN_PER_DEGC * (fwsSupplyTempC - 7));
  return Math.max(1.5, Math.min(MAX_MECHANICAL_COP, cop));
}

/** Blended COP once free-cooling hours are taken at the free-cooling COP. */
export function effectiveCop(fwsSupplyTempC: number, freeFraction: number): number {
  const mechanical = chillerCop(fwsSupplyTempC);
  const free = Math.max(0, Math.min(1, freeFraction));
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
  /** Resolved TCS pressure drops, kPa, and the pump set's efficiency. */
  rackKpa: number;
  cduKpa: number;
  distributionKpa: number;
  pumpEfficiencyPct: number;
  /** ASHRAE design conditions for the site, used to count free-cooling hours. */
  climate: ClimateProfile;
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
  /** Annual free-cooling hours for the chiller bank on the liquid loop. */
  liquidFreeCooling: FreeCoolingHours;
  /** The same for the air-side bank. */
  airFreeCooling: FreeCoolingHours;
  liquidFreeCoolingFraction: number;
  airFreeCoolingFraction: number;
  liquidEffectiveCop: number;
  airEffectiveCop: number;
  /**
   * PUE implied by this cooling configuration. Advisory: the model still uses the
   * PUE the user entered, and surfaces this beside it so the two can be compared.
   */
  indicativePue: number;
  /** The same configuration with no economiser duty at all, for comparison. */
  pueNoEconomiser: number;
  /**
   * Chiller compressor draw per unit of IT load, with the economiser coils in.
   * Pumps, fans, electrical losses and auxiliary load are all excluded, because
   * free cooling does not touch any of them.
   */
  compressorTerm: number;
  /** The same with the coils valved out: compressors for all 8,760 hours. */
  compressorTermNoEconomiser: number;
  /**
   * Share of compressor energy the economiser removes, 0 to 1.
   *
   * This is deliberately struck on compressor work alone rather than on the
   * whole of PUE − 1. Quoting it against total overhead answers a question
   * nobody asked — it buries the plant's performance under electrical losses and
   * fan power that no loop temperature can move — and it reads as a much worse
   * economiser than the one actually being bought.
   */
  compressorEnergySaved: number;
  /**
   * Facility overhead the economiser removes, as a share of PUE − 1. The same
   * saving measured against everything drawn that is not IT, which is the figure
   * that lands on the energy line.
   */
  overheadSaved: number;
  /** TCS head, pump duty and what it costs in PUE terms. */
  hydraulics: HydraulicsResult;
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
  // Counted against the ASHRAE distribution, using both loop temperatures: the
  // supply sets when the chillers can stop, the return sets when the economiser
  // stops helping at all.
  const liquidFreeCooling = freeCoolingHours(
    input.climate,
    input.fwsLiquidSupplyTempC,
    input.fwsLiquidReturnTempC,
  );
  const airFreeCooling = freeCoolingHours(
    input.climate,
    input.fwsAirSupplyTempC,
    input.fwsAirReturnTempC,
  );
  const liquidFreeCoolingFraction = liquidFreeCooling.fraction;
  const airFreeCoolingFraction = airFreeCooling.fraction;
  const liquidEffectiveCop = effectiveCop(input.fwsLiquidSupplyTempC, liquidFreeCoolingFraction);
  const airEffectiveCop = effectiveCop(input.fwsAirSupplyTempC, airFreeCoolingFraction);

  // TCS pumping, derived rather than assumed. Flow comes from the loop delta,
  // head from the pressure drops around it, and the product is the work done on
  // the water — so a restrictive cold plate or a long distribution run now shows
  // up in PUE instead of disappearing into a flat allowance.
  const hydraulics = solveHydraulics({
    flowLitresPerSecond: tcs.flowLitresPerSecond,
    rackKpa: input.rackKpa,
    cduKpa: input.cduKpa,
    distributionKpa: input.distributionKpa,
    pumpEfficiencyPct: input.pumpEfficiencyPct,
  });
  const tcsPumpFraction =
    liquidHeatKw > 0 ? hydraulics.pumpElectricalKw / liquidHeatKw : 0;
  hydraulics.pumpFractionOfHeat = tcsPumpFraction;
  const liquidPumpFraction = tcsPumpFraction + FACILITY_PUMP_FRACTION;

  // PUE = 1 + everything drawn that is not IT, per unit of IT.
  const liquidTerm =
    liquidFraction * (1 / liquidEffectiveCop + liquidPumpFraction);
  const airTerm = (1 - liquidFraction) * (1 / airEffectiveCop + AIR_FAN_FRACTION);
  const indicativePue =
    1 + ELECTRICAL_LOSS_FRACTION + AUXILIARY_FRACTION + liquidTerm + airTerm;

  // The same plant with the economiser coils valved out: chillers on compressors
  // for all 8,760 hours. Pumps and fans are unchanged — they run either way — so
  // the gap between the two is exactly the compressor energy free cooling avoids.
  const liquidMechanicalCop = effectiveCop(input.fwsLiquidSupplyTempC, 0);
  const airMechanicalCop = effectiveCop(input.fwsAirSupplyTempC, 0);
  const pueNoEconomiser =
    1 +
    ELECTRICAL_LOSS_FRACTION +
    AUXILIARY_FRACTION +
    liquidFraction * (1 / liquidMechanicalCop + liquidPumpFraction) +
    (1 - liquidFraction) * (1 / airMechanicalCop + AIR_FAN_FRACTION);

  // Compressor work on its own, both ways. The COP terms are the compressors;
  // the pump and fan fractions beside them in the PUE build are not, and neither
  // are the electrical and auxiliary constants. Isolating them is what lets the
  // saving be quoted as a share of the thing that actually changed.
  const compressorTerm =
    liquidFraction / liquidEffectiveCop + (1 - liquidFraction) / airEffectiveCop;
  const compressorTermNoEconomiser =
    liquidFraction / liquidMechanicalCop + (1 - liquidFraction) / airMechanicalCop;

  return {
    liquidHeatKw,
    airHeatKw,
    tcs,
    fwsLiquid,
    fwsAir,
    cduApproachC: input.tcsSupplyTempC - input.fwsLiquidSupplyTempC,
    liquidChillerCop,
    airChillerCop,
    liquidFreeCooling,
    airFreeCooling,
    liquidFreeCoolingFraction,
    airFreeCoolingFraction,
    liquidEffectiveCop,
    airEffectiveCop,
    indicativePue,
    pueNoEconomiser,
    compressorTerm,
    compressorTermNoEconomiser,
    compressorEnergySaved:
      compressorTermNoEconomiser > 0
        ? (compressorTermNoEconomiser - compressorTerm) / compressorTermNoEconomiser
        : 0,
    overheadSaved:
      pueNoEconomiser > 1 ? (pueNoEconomiser - indicativePue) / (pueNoEconomiser - 1) : 0,
    hydraulics,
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
