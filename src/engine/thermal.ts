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

import {
  freeCoolingHours,
  noFreeCooling,
  meanAmbientAbove,
  type ClimateProfile,
  type FreeCoolingHours,
} from './climate.js';
import type { PressureBand } from './types.js';

/** Specific heat of water, kJ/kg·K. Density is taken as 1 kg/L. */
const CP_WATER = 4.18;

/**
 * Air-cooled chiller COP at the AHRI rating point: 7 degC leaving chilled water,
 * 35 degC entering condenser air. This is the anchor the whole COP curve is
 * calibrated to, and it is a published rating condition rather than an estimate.
 */
const CHILLER_COP_AT_AHRI = 3.0;

/** The AHRI 550/590 air-cooled rating point. */
const AHRI_CHW_C = 7;
const AHRI_AMBIENT_C = 35;

/**
 * Approach between ambient dry-bulb and condensing temperature on an air-cooled
 * machine: the air-side temperature rise across the condenser coil plus the
 * refrigerant-to-air approach. 12 degC is the usual figure for a packaged
 * air-cooled chiller at full load.
 */
export const CONDENSER_APPROACH_C = 12;

/**
 * Minimum lift the compressor is credited with, K.
 *
 * Below this the Carnot expression runs to infinity, and a machine asked for
 * almost no lift does not achieve almost infinite COP — it hits its own
 * minimum-load and pressure-ratio limits. In practice the economiser has taken
 * over long before here, so this only ever guards the arithmetic.
 */
const MIN_LIFT_K = 6;

/** Ceiling on the mechanical COP so the curve cannot run away at low lift. */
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
  /**
   * Flow one CDU passes at the duty it is selected for, which is the figure that
   * appears on a selection sheet.
   *
   * Struck against the unit's rated duty rather than against today's loop flow
   * divided by the installed count. On a hall built for a liquid ramp those are not
   * the same number and the second one is useless: it falls as more CDUs are bought
   * for a duty that has not arrived, so a plant sized for the end state would read
   * as though each unit passed a trickle and no CDU would ever be selected from it.
   */
  perCduM3PerHour: number;
  perCduLitresPerSecond: number;
  /**
   * Liquid duty the CDU count was struck against, kW.
   *
   * Equal to the operating liquid heat on a hall with no ramp, and above it where
   * delivery capacity has been bought ahead of deployment. Reported because the
   * count cannot be checked by hand without it.
   */
  cduDutyBasisKw: number;
  /** Flow the loop would pass at that duty, l/s — the design rather than today. */
  designLitresPerSecond: number;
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
  /**
   * Liquid duty the delivery path is built to carry, kW — which is not the heat it
   * carries today.
   *
   * CDUs used to be counted off `liquidHeatKw`, so the installed count could only
   * ever be what the current rack population needs. That cannot represent a hall
   * built for a ramp: a client deploying liquid racks over four years buys the CDUs
   * for the end state and runs them lightly at first. Omitted, it falls back to the
   * operating heat, which is the previous behaviour exactly.
   */
  liquidDeliveryCapacityKw?: number;
}): FlowBreakdown {
  const flow = Math.max(0, input.flowLitresPerSecond);
  const heat = Math.max(0, input.liquidHeatKw);
  const racks = Math.max(0, Math.round(input.dlcRacks));
  const capacity = Math.max(0, input.cduCapacityKw);
  // The duty the units are bought for. Never below the heat actually being carried:
  // a delivery capacity entered under the deployed load is a defect the checks
  // report, and sizing the plant under the load as well would hide it.
  const dutyKw = Math.max(heat, Math.max(0, input.liquidDeliveryCapacityKw ?? 0));

  const perRackHeatKw = racks > 0 ? heat / racks : 0;
  const perRackLitresPerSecond = racks > 0 ? flow / racks : 0;
  const cduDutyCount = capacity > 0 && dutyKw > 0 ? Math.ceil(dutyKw / capacity) : 0;
  // Redundancy buys standby units; it does not change what the duty units pass.
  const cduInstalledCount =
    cduDutyCount > 0 ? Math.ceil(cduDutyCount * Math.max(1, input.mechanicalRedundancyFactor)) : 0;
  // Flow scales with heat at a fixed loop delta-T, so the design flow is today's
  // flow stepped up in the ratio of design duty to operating heat. Dividing that by
  // the duty count gives the flow one unit passes at its rating — which is what a
  // CDU is selected against, and which overlap must not move.
  const designLitresPerSecond = heat > 0 ? (flow * dutyKw) / heat : 0;
  const perCduLitresPerSecond = cduDutyCount > 0 ? designLitresPerSecond / cduDutyCount : 0;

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
    cduDutyBasisKw: dutyKw,
    designLitresPerSecond,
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

/**
 * Chiller input that does not scale with lift, as a fraction of total input at
 * the rating point: condenser fans, oil pump, controls.
 *
 * This term is what makes the model usable away from the rating point, and
 * leaving it out is a real trap. A pure Carnot-fraction model — COP =
 * constant x T_cold / lift — is only valid near where it was calibrated. Run it
 * at the small lifts a 32 degC liquid loop actually operates at and it returns 13
 * and gets clamped at the ceiling, which is what a first attempt at this did: it
 * pegged 20 of the 21 regions at exactly 8.00 and could no longer tell Kuwait
 * from Dublin.
 *
 * Real machines do not behave that way, because at low lift the compressor work
 * falls away but the fans and pumps do not. Condenser fan power is around a tenth
 * of chiller input at the AHRI rating, so that is the floor on specific power
 * however little lift is asked for.
 */
const PARASITIC_INPUT_FRACTION = 0.1;

/**
 * Fraction of Carnot the compressor alone achieves, solved from the AHRI anchor.
 *
 * Carnot COP for a lift is `T_cold / (T_hot - T_cold)` in kelvin. At the AHRI
 * point — 7 degC water, 35 degC air, condensing at 47 degC — that is
 * 280.15 / 40 = 7.00. Requiring the whole machine to return COP 3.0 there, with a
 * tenth of its input going to parasitics, puts the compressor at about 61% of
 * Carnot. That is in the band a good screw or centrifugal reaches once isentropic
 * efficiency, motor losses and real-cycle losses are taken together.
 *
 * So there is exactly one free parameter in this curve and the rating point pins
 * it. Nothing here was fitted to make an answer come out.
 */
const COMPRESSOR_CARNOT_FRACTION = (() => {
  const carnotAtAhri =
    (AHRI_CHW_C + 273.15) / (AHRI_AMBIENT_C + CONDENSER_APPROACH_C - AHRI_CHW_C);
  // 1/COP = 1/(eta * carnot) + parasitic  ->  solve for eta.
  return 1 / (carnotAtAhri * (1 / CHILLER_COP_AT_AHRI - PARASITIC_INPUT_FRACTION));
})();

/**
 * Mechanical chiller COP at a given chilled water supply and ambient dry-bulb.
 *
 * **Why ambient is an argument.** It used to not be. COP was a function of
 * supply temperature alone — `3.0 x (1 + 0.025 x (T_chw - 7))` — which returns
 * the same number for a machine in Dublin and the same machine in Kuwait. A
 * chiller rejects heat into ambient air; its condensing temperature, and
 * therefore its lift, and therefore its COP, is set by what that air is doing.
 * An energy model for a 48 degC site whose compressor performance ignores the
 * 48 degC is not defensible, whatever the magnitude of the error turns out to be.
 *
 * The replacement is the Carnot relation scaled by the fraction of Carnot the
 * AHRI rating implies. It reproduces the old answer exactly at the rating point
 * and diverges only as conditions depart from it, so the change is confined to
 * the dimension that was missing.
 *
 * The old curve's behaviour is preserved where it was right: raising the chilled
 * water temperature still raises COP, because it reduces lift. It now does so
 * through the physics rather than through a 2.5%-per-degree rule of thumb.
 */
export function chillerCop(fwsSupplyTempC: number, ambientC: number = AHRI_AMBIENT_C): number {
  const cold = fwsSupplyTempC + 273.15;
  const hot = ambientC + CONDENSER_APPROACH_C + 273.15;
  const lift = Math.max(MIN_LIFT_K, hot - cold);
  const compressorCop = COMPRESSOR_CARNOT_FRACTION * (cold / lift);
  // Specific power adds: the compressor's, plus the parasitics that do not care
  // about lift. This is what bounds the curve at low lift without a clamp doing
  // the work.
  const cop = 1 / (1 / compressorCop + PARASITIC_INPUT_FRACTION);
  return Math.max(1.5, Math.min(MAX_MECHANICAL_COP, cop));
}

/**
 * Blended COP once free-cooling hours are taken at the free-cooling COP.
 *
 * `ambientC` is the mean dry-bulb across the hours a compressor actually runs,
 * not the design day and not the annual mean — see `meanAmbientAbove`. Omitting
 * it falls back to the AHRI ambient, which keeps every existing caller honest
 * about the fact that it has not said what the weather is doing.
 */
export function effectiveCop(
  fwsSupplyTempC: number,
  freeFraction: number,
  ambientC: number = AHRI_AMBIENT_C,
): number {
  const mechanical = chillerCop(fwsSupplyTempC, ambientC);
  const free = Math.max(0, Math.min(1, freeFraction));
  // Harmonic blend: energy is the sum of hours divided by their own COP.
  return 1 / ((1 - free) / mechanical + free / FREE_COOLING_COP);
}

export interface CoolingSplitInput {
  /** Critical IT load, kW. */
  itLoadKw: number;
  /**
   * Share of IT heat captured by the liquid loop, 0 to 1.
   *
   * The FACILITY-wide share — `DeploymentResult.liquidHeatSharePct / 100` — not a
   * platform's or a topology's capture rate. The two differ by the air-cooled support
   * load, and using a capture rate here would understate the air plant and therefore
   * the PUE.
   */
  liquidHeatShare: number;
  /**
   * Whether the facility's heat rejection has an economiser at all.
   *
   * Owner rule (2026-10-18): chillers WITH free cooling for hybrid and liquid-cooled
   * facilities, WITHOUT free cooling for a strictly air-cooled one. False puts both
   * loops on compressors every hour of the year.
   */
  freeCooling: boolean;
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
  /**
   * Mean ambient dry-bulb across the hours each loop's compressors actually run.
   *
   * Reported rather than kept internal because it is the number the COP above is
   * a function of, and a reviewer cannot check a COP without it.
   */
  liquidCompressorAmbientC: number;
  airCompressorAmbientC: number;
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
   * PUE at the 0.4% cooling dry bulb with the economiser valved out — the sizing figure.
   *
   * The only one of the three that describes an instant rather than a year. `indicativePue`
   * and `pueNoEconomiser` are both annual: the first blends the hours free cooling runs,
   * the second runs compressors all year at the MEAN ambient. Plant carries the worst hour,
   * so this is the number the transformer, the generators and the grid connection should be
   * sized against, and the gap between it and the annual PUE is what sizing on an average
   * gives away.
   */
  designDayPue: number;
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
  const liquidHeatShare = Math.max(0, Math.min(1, input.liquidHeatShare));
  const liquidHeatKw = input.itLoadKw * liquidHeatShare;
  const airHeatKw = input.itLoadKw * (1 - liquidHeatShare);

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

  // Counted against the ASHRAE distribution, using both loop temperatures: the
  // supply sets when the chillers can stop, the return sets when the economiser
  // stops helping at all.
  const liquidFreeCooling = input.freeCooling
    ? freeCoolingHours(input.climate, input.fwsLiquidSupplyTempC, input.fwsLiquidReturnTempC)
    : noFreeCooling(input.climate, input.fwsLiquidReturnTempC);
  const airFreeCooling = input.freeCooling
    ? freeCoolingHours(input.climate, input.fwsAirSupplyTempC, input.fwsAirReturnTempC)
    : noFreeCooling(input.climate, input.fwsAirReturnTempC);

  /**
   * The ambient each loop's compressors actually see.
   *
   * A compressor runs only above its loop's full-free-cooling threshold, so that
   * threshold is the lower bound of the hours being averaged. Pricing compressor
   * energy at the design day would charge every hour at the worst 35 hours of the
   * year; pricing it at the annual mean would charge it at weather during which
   * the machines are switched off. This is the mean over the hours they run.
   */
  const liquidCompressorAmbientC = meanAmbientAbove(
    input.climate,
    liquidFreeCooling.fullThresholdC,
  );
  const airCompressorAmbientC = meanAmbientAbove(input.climate, airFreeCooling.fullThresholdC);

  const liquidChillerCop = chillerCop(input.fwsLiquidSupplyTempC, liquidCompressorAmbientC);
  const airChillerCop = chillerCop(input.fwsAirSupplyTempC, airCompressorAmbientC);
  const liquidFreeCoolingFraction = liquidFreeCooling.fraction;
  const airFreeCoolingFraction = airFreeCooling.fraction;
  const liquidEffectiveCop = effectiveCop(
    input.fwsLiquidSupplyTempC,
    liquidFreeCoolingFraction,
    liquidCompressorAmbientC,
  );
  const airEffectiveCop = effectiveCop(
    input.fwsAirSupplyTempC,
    airFreeCoolingFraction,
    airCompressorAmbientC,
  );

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
    liquidHeatShare * (1 / liquidEffectiveCop + liquidPumpFraction);
  const airTerm = (1 - liquidHeatShare) * (1 / airEffectiveCop + AIR_FAN_FRACTION);
  const indicativePue =
    1 + ELECTRICAL_LOSS_FRACTION + AUXILIARY_FRACTION + liquidTerm + airTerm;

  // The same plant with the economiser coils valved out: chillers on compressors
  // for all 8,760 hours. Pumps and fans are unchanged — they run either way — so
  // the gap between the two is exactly the compressor energy free cooling avoids.
  // With the coils valved out the compressors run every hour, so the ambient
  // they see is the whole year rather than only its warm tail.
  const allYearAmbientC = meanAmbientAbove(input.climate, Number.NEGATIVE_INFINITY);
  const liquidMechanicalCop = effectiveCop(input.fwsLiquidSupplyTempC, 0, allYearAmbientC);
  const airMechanicalCop = effectiveCop(input.fwsAirSupplyTempC, 0, allYearAmbientC);
  const pueNoEconomiser =
    1 +
    ELECTRICAL_LOSS_FRACTION +
    AUXILIARY_FRACTION +
    liquidHeatShare * (1 / liquidMechanicalCop + liquidPumpFraction) +
    (1 - liquidHeatShare) * (1 / airMechanicalCop + AIR_FAN_FRACTION);

  /*
   * The design day: compressors only, at the 0.4% dry bulb.
   *
   * Neither figure above is a sizing number, and that is why this exists. `indicativePue`
   * blends the hours free cooling runs, so it is an ANNUAL average. `pueNoEconomiser`
   * valves the coils out but still runs the compressors at `allYearAmbientC`, the mean
   * ambient across the whole year — so it is annual too, just without the economiser.
   *
   * Plant has to carry the worst hour, not the average one. At the 0.4% cooling dry bulb
   * the economiser is doing nothing and the chillers are at their lowest COP of the year,
   * which is the condition the transformer, the generators and the grid connection are
   * sized against. Sizing on an annual PUE understates that peak, and until this was
   * computed there was no number in the model that said by how much.
   *
   * Pumps and fans are unchanged — they run at the same duty whatever the ambient does —
   * so the whole difference is compressor work, which is what it should be.
   */
  const designDayAmbientC = input.climate.cooling04C;
  const liquidDesignDayCop = effectiveCop(input.fwsLiquidSupplyTempC, 0, designDayAmbientC);
  const airDesignDayCop = effectiveCop(input.fwsAirSupplyTempC, 0, designDayAmbientC);
  const designDayPue =
    1 +
    ELECTRICAL_LOSS_FRACTION +
    AUXILIARY_FRACTION +
    liquidHeatShare * (1 / liquidDesignDayCop + liquidPumpFraction) +
    (1 - liquidHeatShare) * (1 / airDesignDayCop + AIR_FAN_FRACTION);

  // Compressor work on its own, both ways. The COP terms are the compressors;
  // the pump and fan fractions beside them in the PUE build are not, and neither
  // are the electrical and auxiliary constants. Isolating them is what lets the
  // saving be quoted as a share of the thing that actually changed.
  const compressorTerm =
    liquidHeatShare / liquidEffectiveCop + (1 - liquidHeatShare) / airEffectiveCop;
  const compressorTermNoEconomiser =
    liquidHeatShare / liquidMechanicalCop + (1 - liquidHeatShare) / airMechanicalCop;

  return {
    liquidHeatKw,
    airHeatKw,
    tcs,
    fwsLiquid,
    fwsAir,
    cduApproachC: input.tcsSupplyTempC - input.fwsLiquidSupplyTempC,
    liquidChillerCop,
    airChillerCop,
    liquidCompressorAmbientC,
    airCompressorAmbientC,
    liquidFreeCooling,
    airFreeCooling,
    liquidFreeCoolingFraction,
    airFreeCoolingFraction,
    liquidEffectiveCop,
    airEffectiveCop,
    indicativePue,
    pueNoEconomiser,
    designDayPue,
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
  /**
   * Air duty the delivery path is built to carry, kW. Defaults to the load, which is
   * the previous behaviour exactly.
   *
   * Separating the two is what makes the N+1 check on this plant mean anything. While
   * the installed count was `ceil(loadPerSide / unit) + 1`, the capacity with one unit
   * down was `ceil(loadPerSide / unit) * unit`, which is at least `loadPerSide` for
   * every positive load — so `air-handler-redundancy` could not fail under any input,
   * and the audit that drives every check through its verdicts proved it. A pass that
   * cannot become a fail is not a test; it restated the sizing rule that put the spare
   * there. With the duty entered rather than inferred, a hall whose air capacity is set
   * below what its deployed racks need now fails the check, which is the whole point of
   * having it.
   */
  deliveryCapacityKw?: number,
): AirHandlingResult {
  const load = Math.max(0, loadKw);
  const sides = Math.max(1, sidesOfRoom);
  const unit = Math.max(1, unitSensibleKw);
  // The plant is bought for the duty, which may be under the load — that is a real
  // configuration and the check must be able to see it, so this is not clamped up to
  // the load the way the liquid path's is.
  const duty = deliveryCapacityKw === undefined ? load : Math.max(0, deliveryCapacityKw);

  if (load <= 0 && duty <= 0) {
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

  const unitsPerSideRequired = Math.ceil(duty / sides / unit);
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
    // A delivery capacity of zero against a live load leaves nothing to divide by.
    // Reporting a factor of zero says "no duty plant" rather than printing Infinity,
    // and the capacity check below is what reports the configuration as wrong.
    redundancyFactor: unitsPerSideRequired > 0 ? unitsPerSideInstalled / unitsPerSideRequired : 0,
    capacityPerSideOneDownKw: (unitsPerSideInstalled - 1) * unit,
  };
}
