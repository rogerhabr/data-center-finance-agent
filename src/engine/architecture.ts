import {
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  TIER_LABELS,
  overallTierLevel,
} from './reference.js';
import { atSiteDesignCondition } from './climate.js';
import { resolveDeployment } from './deployment.js';
import { AIR_DESIGN, pueBandFor } from './reference.js';
import { resolvePressureDrop, solveFlows, solveThermal } from './thermal.js';
import { solveAirCooling } from './airCooling.js';
import { solveCoolingDelivery } from './coolingDelivery.js';
import type { Architecture, TechnicalInputs } from './types.js';
import { coolingProfileFor } from './coolingProfile.js';

/**
 * Refrigeration ton in kW.
 *
 * Exported because the heat-rejection invariant is checked in `checks.ts` by
 * converting the rejection duty sized here back to kW and comparing it with the IT
 * cooling requirement derived in `coolingDelivery.ts`. A second copy of the constant
 * there would make the two sides of that comparison able to drift apart, which is
 * precisely what the check exists to detect.
 */
export const KW_PER_TON = 3.517;
/** White space as a share of gross building area for a hyperscale shell. */
const WHITE_SPACE_RATIO = 0.55;
/** Assumed plant power factor for transformer sizing. */
const POWER_FACTOR = 0.95;
const HOURS_PER_YEAR = 8760;

export function deriveArchitecture(
  t: TechnicalInputs,
  gridIntensityKgPerKwh: number,
): Architecture {
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];

  const utilisation = t.itUtilisationPct / 100;
  const itEnergyMwh = t.itLoadMw * utilisation * HOURS_PER_YEAR;
  // Guard the two ratios that divide by a user-supplied number: an empty case,
  // or a typed zero, must not produce NaN and poison every panel downstream.
  const deployment = resolveDeployment(t);
  // After the deployment: a hybrid's profile is weighted by the heat the deployed racks
  // put on each path, which only the deployment knows.
  const cooling = coolingProfileFor(t, deployment);

  // The delivery capacities the hall is built with, against the duty it needs. One
  // solver owns the overlap arithmetic; everything below reads it.
  //
  // After the deployment, not before: the duty it is measured against is the HEAT each
  // plant carries, and only the deployment knows the capture rate that splits it.
  const coolingDelivery = solveCoolingDelivery(t, deployment);
  // White space follows the rack count, since a 230 kW liquid rack and a 12 kW
  // network rack occupy very different floor area for the same load.
  const whiteSpaceSqm =
    deployment.whiteSpaceSqm > 0
      ? deployment.whiteSpaceSqm
      : (t.itLoadMw * 1000) / cooling.kwPerSqm;
  const thermal = solveThermal({
    itLoadKw: deployment.totalItKw,
    liquidHeatShare: deployment.liquidHeatSharePct / 100,
    // Owner rule: free cooling only where there is a liquid loop; a strictly air-cooled
    // facility rejects on compressors all year.
    freeCooling: t.coolingType !== 'none',
    tcsSupplyTempC: t.tcsSupplyTempC,
    tcsReturnTempC: t.tcsReturnTempC,
    fwsLiquidSupplyTempC: t.fwsLiquidSupplyTempC,
    fwsLiquidReturnTempC: t.fwsLiquidReturnTempC,
    fwsAirSupplyTempC: t.fwsAirSupplyTempC,
    fwsAirReturnTempC: t.fwsAirReturnTempC,
    // The bands scale from the density of the racks actually being deployed, so
    // picking a denser platform tightens the hydraulics without anything else
    // being touched. A custom band takes the vendor's own figure instead.
    rackKpa: resolvePressureDrop(t.rackPressureBand, t.rackPressureDropKpa, 'rack', t.dlcRackKw),
    cduKpa: resolvePressureDrop(t.cduPressureBand, t.cduPressureDropKpa, 'cdu', t.dlcRackKw),
    distributionKpa: resolvePressureDrop(
      t.tcsLoopPressureBand,
      t.tcsLoopPressureDropKpa,
      'distribution',
      t.dlcRackKw,
    ),
    pumpEfficiencyPct: t.pumpEfficiencyPct,
    climate: atSiteDesignCondition(REGIONS[t.region].climate, t.designDryBulbC),
  });
  /*
   * One PUE, derived from the cooling configuration. Nothing entered reaches this.
   *
   * It used to be `t.energyBasis === 'loops' ? thermal.indicativePue : t.pue`, defaulting
   * to the entered figure — so an assumption sized the switchgear and priced the power
   * while the number derived from the loops and the climate sat on the next card saying
   * "not an assumption" and drove nothing. Two numbers for one quantity, and the
   * authoritative-sounding one was the inert one.
   *
   * **This is the ANNUAL PUE, and it is used for plant sizing as well as for energy.**
   * That is a deliberate choice and it has a cost worth stating where it is made.
   * `indicativePue` blends the hours free cooling actually runs — 55% of the year on the
   * liquid loop at the Dubai seed — so it is the right number for consumption and cost.
   * At the design day there is no free cooling and the instantaneous PUE is higher, so
   * sizing the facility load, the generators and the transformer on an annual average
   * understates the peak they have to carry.
   *
   * The understatement is reported rather than hidden: `designDayPue` below is the same
   * configuration with the economiser valved out at the design condition, and the
   * `plant-sized-on-annual-pue` check puts the gap on screen. Size the plant off that
   * check, not off this number.
   */
  const effectivePue = thermal.indicativePue;
  const facilityLoadMw = t.itLoadMw * effectivePue;
  /*
   * The air side: fan walls for the hall, CRAHs for the electrical rooms.
   *
   * After the facility load, because the switchgear losses are a share of what the whole
   * site draws rather than of the IT load alone — the switchgear carries the mechanical
   * plant too. Taking the facility load from here rather than recomputing it is what
   * stops two parts of the model quoting different consumption.
   */
  const airCooling = solveAirCooling(t, coolingDelivery, facilityLoadMw * 1000);
  const annualEnergyMwh = itEnergyMwh * effectivePue;
  const rackCount = deployment.totalRacks;
  const powerDensityKwPerSqm = whiteSpaceSqm > 0 ? (t.itLoadMw * 1000) / whiteSpaceSqm : 0;

  return {
    facilityLoadMw,
    electricalRedundancyFactor: electrical.factor,
    mechanicalRedundancyFactor: mechanical.factor,
    upsCapacityMw: t.itLoadMw * electrical.factor,
    gensetCapacityMw: facilityLoadMw * electrical.factor,
    transformerCapacityMva: (facilityLoadMw * electrical.factor) / POWER_FACTOR,
    /*
     * Heat rejection is struck on the whole IT load and nothing else.
     *
     * This is the invariant the capacity-overlap model rests on, so it is stated
     * here rather than left to be inferred. Delivery plant may be built beyond
     * 100% — CDUs for a liquid ramp that has not arrived, CRAHs for air that is
     * being retired — but the heat leaving the building is the IT load, whatever
     * mixture of loops carries it there. Scaling rejection with the delivery
     * overlap would buy chillers for heat that does not exist.
     */
    coolingLoadTons:
      airCooling.centralRejectionKw === null ? null : airCooling.centralRejectionKw / KW_PER_TON,
    installedCoolingTons:
      airCooling.centralRejectionKw === null
        ? null
        : (airCooling.centralRejectionKw / KW_PER_TON) * mechanical.factor,
    coolingDelivery,
    thermal,
    // One flow, expressed the four ways it gets specified: whole loop, per kW,
    // per rack and per CDU. Redundancy buys standby units rather than changing
    // what the duty units pass, so it moves the installed count and nothing else.
    flows: solveFlows({
      liquidHeatKw: thermal.liquidHeatKw,
      flowLitresPerSecond: thermal.tcs.flowLitresPerSecond,
      dlcRacks: deployment.dlcRacks,
      cduCapacityKw: t.cduCapacityKw,
      mechanicalRedundancyFactor: mechanical.factor,
      // CDUs are counted off the duty the liquid path is built for, not off the heat
      // the racks make today, so a hall built for a liquid ramp carries the units it
      // will need rather than the units it currently uses.
      liquidDeliveryCapacityKw: coolingDelivery.liquidCapacityKw,
    }),
    deployment,
    airCooling,
    rackCount,
    whiteSpaceSqm,
    grossBuildingSqm: whiteSpaceSqm / WHITE_SPACE_RATIO,
    powerDensityKwPerSqm,
    wueLitresPerKwh: cooling.wueLitresPerKwh,
    waterM3PerYear: (itEnergyMwh * 1000 * cooling.wueLitresPerKwh) / 1000,
    annualEnergyMwh,
    // tonnes CO2e = MWh x kg/kWh: the 1000 kWh/MWh cancels the 1000 kg/tonne.
    annualCo2Tonnes: annualEnergyMwh * gridIntensityKgPerKwh,
    // What the topologies support. The target the user set lives on the inputs.
    tierEquivalent: TIER_LABELS[overallTierLevel(t.electricalRedundancy, t.mechanicalRedundancy)],
    finalCodMonth: t.constructionMonths + (t.phases - 1) * t.phaseSpacingMonths,
  };
}

/** `pending` means the inputs it judges have not been entered yet. */
export type ArchitectureAlignment = 'aligned' | 'conditional' | 'not-aligned' | 'pending';

export interface ArchitectureCard {
  discipline: string;
  title: string;
  body: string;
  footnote: string;
}

export interface ArchitectureReview {
  alignment: ArchitectureAlignment;
  headline: string;
  summary: string;
  cards: ArchitectureCard[];
}

export function reviewArchitecture(
  t: TechnicalInputs,
  a: Architecture,
): ArchitectureReview {
  const cooling = coolingProfileFor(t, a.deployment);
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  const supportedTier = overallTierLevel(t.electricalRedundancy, t.mechanicalRedundancy);
  const tier = TIER_LABELS[supportedTier];
  const weakest =
    electrical.tierLevel <= mechanical.tierLevel ? 'electrical' : 'mechanical';

  /*
   * The PUE this configuration implies, which is now the only PUE there is.
   *
   * These tests used to judge an entered figure against the floor and the band, which
   * asked whether the user's assumption was plausible. They now judge what the loops and
   * the climate actually produce, which asks whether the DESIGN is plausible — a better
   * question, and one nobody can answer by typing a nicer number.
   */
  const pue = a.thermal.indicativePue;

  /*
   * An empty case has nothing to judge, and judging it is judging nobody's decision. An
   * empty model opened on a red "not deliverable" verdict about a PUE the user had not yet
   * had the chance to cause.
   *
   * The loops are part of "empty", and they had to be added here when PUE became derived.
   * An entered PUE of zero used to be the sentinel that held this panel open, and removing
   * the field removed the sentinel — while making the loop temperatures the inputs the
   * verdict actually depends on. A blank case carries them as 0, so a case with a load and
   * no loop design was reporting "Architecture is internally consistent" off a PUE of
   * 1.431 derived from 0°C water. Nobody chose 0°C; it is an absence, and an absence is
   * not a measurement of zero.
   *
   * Checked per path against the heat each one carries, because which loop matters is a
   * function of the topology: an air-only hall has no liquid loop to enter and should not
   * be held open waiting for one.
   *
   * It yields to the two topology faults below. Those are statements about the
   * configuration rather than about a derived figure, so they hold whether or not the
   * loops have been designed yet, and they name the thing that is actually wrong.
   */

  // A liquid load under a topology with no liquid loop is a mismatch in the
  // topology. Testing the density against an envelope of zero produced "exceeds
  // the 0 kW ceiling", which names the wrong field and reads as nonsense.
  const noLiquidLoop = a.deployment.dlcLoadKw > 0 && cooling.maxRackDensityKw <= 0;
  const densityBreach =
    a.deployment.dlcLoadKw > 0 &&
    cooling.maxRackDensityKw > 0 &&
    a.deployment.dlcRackKw > cooling.maxRackDensityKw;

  const loopsNotEntered = loopsNotEnteredFor(t, a, cooling.maxRackDensityKw);
  const notYetEntered =
    a.deployment.totalItKw <= 0 || (loopsNotEntered && !noLiquidLoop && !densityBreach);
  const pueBelowFloor = pue > 0 && pue < cooling.pueFloor;
  // The same band the `pue-vs-climate` check uses: climate and cooling topology together,
  // so this summary and that check cannot disagree about whether the figure is plausible.
  const [climateLo, climateHi] = pueBandFor(region, a.deployment.liquidHeatSharePct);
  const pueOutsideClimate = pue > 0 && pue < climateLo;
  const puePoor = pue > climateHi;

  let alignment: ArchitectureAlignment = 'aligned';
  let headline = 'Architecture is internally consistent';
  let summary =
    `${a.deployment.dlcRackKw} kW liquid racks on ${cooling.label} at a derived PUE of ${pue.toFixed(2)} ` +
    `sits inside the deliverable envelope for ${region.label}. ` +
    `${electrical.label.split(' — ')[0]} electrical with ${mechanical.label.split(' — ')[0]} ` +
    `cooling supports ${tier}, set by the ${weakest} side` +
    `${t.targetTierLevel > 0 ? `, against a ${TIER_LABELS[t.targetTierLevel]} target` : ''}.`;

  if (noLiquidLoop || densityBreach || pueBelowFloor) {
    alignment = 'not-aligned';
    headline = 'Architecture is not deliverable as configured';
    summary = noLiquidLoop
      ? `${(a.deployment.dlcLoadKw / 1000).toFixed(1)} MW sits on liquid-cooled racks but the topology is ${cooling.label}, which captures no heat to water. Choose a liquid technology, or move that load to the air-cooled total.`
      : densityBreach
        ? `Liquid racks at ${a.deployment.dlcRackKw} kW exceed the ${cooling.maxRackDensityKw} kW ceiling for ${cooling.label}.`
        : `The loops as configured imply a PUE of ${pue.toFixed(2)}, below the ` +
          `${cooling.pueFloor.toFixed(2)} physical floor for ${cooling.label}. A derived PUE ` +
          'under its own technology floor means the thermal model and the cooling envelope ' +
          'disagree — check the loop temperatures rather than the energy line.';
  } else if (pueOutsideClimate || puePoor) {
    alignment = 'conditional';
    headline = 'Architecture is deliverable with conditions';
    summary = pueOutsideClimate
      ? `These loops imply a PUE of ${pue.toFixed(2)} at a ${t.designDryBulbC}°C design ` +
        `dry-bulb, below the ${climateLo.toFixed(2)}–` +
        `${climateHi.toFixed(2)} band ${region.label} facilities of this cooling design land in. The ` +
        'configuration is more efficient than anything built there, which is worth ' +
        'confirming against a vendor selection before the energy line is relied on.'
      : `These loops imply a PUE of ${pue.toFixed(2)}, above the ` +
        `${climateHi.toFixed(2)} upper band for ${region.label} at this cooling design. Energy cost ` +
        'carries avoidable load — warmer supply temperatures or more free-cooling hours ' +
        'are where that comes back.';
  }

  if (notYetEntered) {
    alignment = 'pending';
    headline = 'Nothing to review yet';
    summary =
      'Enter the IT load split and the loop temperatures, and this panel reports whether ' +
      'the architecture is deliverable — rack density against the cooling envelope, the PUE ' +
      'those loops imply against its physical floor, and the tier the two redundancy ' +
      'choices support.';
  }

  /*
   * A card prints a figure, or it says what it is waiting for. It never does both, and it
   * never prints a figure derived from an input nobody has entered.
   *
   * The panel verdict above already goes `pending`, and that was not enough: on an empty
   * case these cards went on to print "facility load 0.0 MW at the annual PUE of 1.47" and
   * "PUE 1.47 annual, 1.56 at the design day" off 0°C water and a 0°C design day. A
   * verdict saying "nothing to review yet" beside five cards full of numbers reads as
   * though the numbers are the review.
   *
   * Which cards are affected is not uniform, so the gate is not either. White space, rack
   * count and the air handlers are struck off the LOAD, so they are real as soon as a load
   * exists. The electrical plant and the loop figures are struck off the facility load,
   * which runs through the derived PUE, which comes from the loops — so those two are
   * unknown until the loops are, and they are the two that were printing 1.47.
   */
  const nothingDeployed = a.deployment.totalItKw <= 0;
  const waiting = (discipline: string, title: string, body: string): ArchitectureCard => ({
    discipline,
    title,
    body,
    footnote: 'No figure is shown here because none has been computed from an entered value.',
  });

  return {
    alignment,
    headline,
    summary,
    cards: [
      nothingDeployed || loopsNotEntered
        ? waiting(
            'ELECTRICAL',
            'Plant unsized — the facility load is unknown',
            nothingDeployed
              ? 'The UPS, the standby plant and the incomer are all sized off the facility load, and no IT load has been entered. Put load on the racks and this card reports what each has to carry.'
              : `${electrical.label} is chosen, but the facility load it serves is the IT load times the derived PUE, and the PUE comes from loop temperatures that have not been entered. Enter the loop design and this card reports the incoming capacity and what the standby plant carries at the design day.`,
          )
        : {
        discipline: 'ELECTRICAL',
        title: `${a.upsCapacityMw.toFixed(1)} MW UPS · ${a.gensetCapacityMw.toFixed(1)} MW standby`,
        body:
          `${electrical.label} installs ${a.electricalRedundancyFactor.toFixed(2)}× critical plant. ` +
          `Incoming capacity ${a.transformerCapacityMva.toFixed(1)} MVA at ${POWER_FACTOR} pf, ` +
          `facility load ${a.facilityLoadMw.toFixed(1)} MW at the annual PUE of ` +
          `${a.thermal.indicativePue.toFixed(2)}. At the design day the same plant carries ` +
          `${designDayFacilityMw(a).toFixed(1)} MW — size the standby and the ` +
          `incomer against that, not against the annual figure.`,
        footnote: `supports ${TIER_LABELS[electrical.tierLevel]} · concurrently maintainable: ${
          electrical.concurrentlyMaintainable ? 'yes' : 'no'
        } · fault tolerant: ${electrical.faultTolerant ? 'yes' : 'no'}`,
      },
      nothingDeployed
        ? waiting(
            'MECHANICAL',
            'Cooling plant unsized — there is no heat to reject',
            'The rejection duty follows the IT load, and none has been entered. Put load on the racks and this card reports the tons installed against the tons rejected.',
          )
        : {
        discipline: 'MECHANICAL',
        title:
          a.installedCoolingTons === null || a.coolingLoadTons === null
            ? 'Cooling plant unsized — the rejection duty is unknown'
            : `${Math.round(a.installedCoolingTons).toLocaleString()} tons installed · ${Math.round(a.coolingLoadTons).toLocaleString()} tons rejected`,
        body:
          `${cooling.label} carries ${a.deployment.dlcRackKw} kW liquid racks against a ` +
          `${cooling.maxRackDensityKw} kW ceiling. ${mechanical.label} installs ` +
          `${a.mechanicalRedundancyFactor.toFixed(2)}× the plant the heat load needs. ` +
          `WUE ${a.wueLitresPerKwh.toFixed(2)} L/kWh implies ` +
          `${Math.round(a.waterM3PerYear).toLocaleString()} m³/year at full load.`,
        footnote: `supports ${TIER_LABELS[mechanical.tierLevel]} · concurrently maintainable: ${
          mechanical.concurrentlyMaintainable ? 'yes' : 'no'
        } · fault tolerant: ${mechanical.faultTolerant ? 'yes' : 'no'} · PUE floor ${cooling.pueFloor.toFixed(2)}`,
      },
      nothingDeployed
        ? waiting(
            'AIR HANDLING',
            'Air handlers unsized — there is no air load',
            'Fan walls are sized off the air-side load, and no load has been entered.',
          )
        : {
        discipline: 'AIR HANDLING',
        title:
          a.airCooling.fanWalls.totalUnits > 0
            ? `${a.airCooling.fanWalls.totalUnits} fan wall units · ${a.airCooling.fanWalls.unitsPerSideInstalled} per side`
            : 'No air-cooled load',
        body:
          a.airCooling.fanWalls.totalUnits > 0
            ? `${AIR_DESIGN.distribution}, ${AIR_DESIGN.unitSensibleKw} kW each. ` +
              `${a.airCooling.fanWalls.unitsPerSideRequired} required per side plus one spare, so a unit down ` +
              `still carries ${Math.round(a.airCooling.fanWalls.capacityPerSideOneDownKw).toLocaleString()} kW ` +
              `against ${Math.round(a.airCooling.fanWalls.loadPerSideKw).toLocaleString()} kW of load.`
            : 'All heat is captured to liquid, so no air handlers are needed.',
        footnote: `${AIR_DESIGN.redundancyPerSide} each side · ${AIR_DESIGN.containment} · no raised floor`,
      },
      nothingDeployed || loopsNotEntered
        ? waiting(
            'COOLING LOOPS',
            'No loop design entered',
            nothingDeployed
              ? 'The loops carry the heat the racks make, and no load has been entered.'
              : `${unenteredLoopsPhrase(unenteredLoops(t, a, cooling.maxRackDensityKw))} Enter the facility water temperatures and this card reports the flows, the chiller COP, the free-cooling hours ${region.label} earns, and the PUE they imply. Nothing is derived from a 0°C loop: 0°C water is not a design anybody chose.`,
          )
        : {
        discipline: 'COOLING LOOPS',
        title:
          a.thermal.liquidHeatKw > 0
            ? `${(a.thermal.liquidHeatKw / 1000).toFixed(1)} MW liquid · ${(a.thermal.airHeatKw / 1000).toFixed(1)} MW air`
            : `${(a.thermal.airHeatKw / 1000).toFixed(1)} MW to air`,
        body:
          (a.thermal.liquidHeatKw > 0
            ? `TCS ${t.tcsSupplyTempC}/${t.tcsReturnTempC}°C at ` +
              `${Math.round(a.thermal.tcs.flowM3PerHour).toLocaleString()} m³/h. ` +
              `FWS ${t.fwsLiquidSupplyTempC}/${t.fwsLiquidReturnTempC}°C, chiller COP ` +
              `${a.thermal.liquidChillerCop.toFixed(2)}, free cooling ` +
              `${Math.round(a.thermal.liquidFreeCooling.effectiveHours).toLocaleString()} h/yr ` +
              `(${Math.round(a.thermal.liquidFreeCooling.fullHours).toLocaleString()} h chillers off). `
            : '') +
          `Air FWS ${t.fwsAirSupplyTempC}/${t.fwsAirReturnTempC}°C at ` +
          `${Math.round(a.thermal.fwsAir.flowM3PerHour).toLocaleString()} m³/h, COP ` +
          `${a.thermal.airChillerCop.toFixed(2)}, free cooling ` +
          `${Math.round(a.thermal.airFreeCooling.effectiveHours).toLocaleString()} h/yr.`,
        footnote: `These loops give PUE ${a.thermal.indicativePue.toFixed(2)} annual, ${a.thermal.designDayPue.toFixed(2)} at the design day. Hours counted against ASHRAE annual design conditions at a ${t.designDryBulbC}°C site design day.`,
      },
      nothingDeployed
        ? waiting(
            'SPACE & PHASING',
            'No space to plan — no racks deployed',
            'White space, rack count and the phasing all follow the load and the rack density, and no load has been entered.',
          )
        : {
        discipline: 'SPACE & PHASING',
        title: `${Math.round(a.whiteSpaceSqm).toLocaleString()} m² white space · ${a.rackCount.toLocaleString()} racks`,
        body:
          `${a.powerDensityKwPerSqm.toFixed(1)} kW/m² in white space, ` +
          `${Math.round(a.grossBuildingSqm).toLocaleString()} m² gross at a ` +
          `${(WHITE_SPACE_RATIO * 100).toFixed(0)}% white-space ratio.`,
        footnote: `${a.deployment.dlcRacks.toLocaleString()} liquid + ${a.deployment.airRacks.toLocaleString()} air racks · ${t.phases} phases × ${(a.deployment.totalItKw / 1000 / Math.max(1, t.phases)).toFixed(1)} MW · final COD month ${a.finalCodMonth}`,
      },
    ],
  };
}

/**
 * How far the installed standby plant falls short of the design-day facility load, in MW.
 * Positive means short; zero or negative means it carries the hour it exists for.
 *
 * One expression, in one place, because two readers need the same answer: the
 * `plant-carries-design-day` check in checks.ts, and the PUE contest in
 * agents/contest.ts. A check that fails while the contest beside it stays silent — or the
 * reverse — is the model arguing with itself in front of a reviewer, and this repository
 * has already paid for one quantity carried in two places.
 *
 * Struck on the deployed load rather than on `technical.itLoadMw`, because the deployment
 * is what the engine actually built; a fixture that overrides the rack loads and leaves
 * the derived total behind would otherwise be measured against a load nothing serves.
 */
export function designDayFacilityMw(a: Architecture): number {
  return (a.deployment.totalItKw / 1000) * a.thermal.designDayPue;
}

export function designDayShortfallMw(a: Architecture): number {
  return designDayFacilityMw(a) - a.gensetCapacityMw;
}

/**
 * Has the loop design the PUE is derived from actually been entered?
 *
 * Exported because three surfaces need the same answer and must not each decide for
 * themselves: the alignment verdict, the discipline cards, and the free-cooling rubric on
 * the Architecture stage. The rubric was the one that proved the point — the verdict and
 * the cards were both gated and it went on printing "Energy runs on 1.47" and "the move
 * from PUE 1.47 to 1.47" off 0°C water, on a project where nothing had been entered.
 *
 * Checked per path against the heat each one carries, because which loop matters is a
 * function of the topology: an air-only hall has no liquid loop to enter and must not be
 * held open waiting for one. A blank case carries its loops as 0, and 0°C water is an
 * absence rather than a design — nobody chose it.
 */
/** Which facility water loops carry heat and have no temperatures entered. */
export interface UnenteredLoops {
  liquid: boolean;
  air: boolean;
}

/**
 * Which loops are unentered, rather than whether any is.
 *
 * Split out because every reader of the predicate below went on to say "supply and return
 * are both 0°C" as though both loops were blank, which is false on a half-entered case —
 * a liquid topology with its FWS air temperatures typed and its liquid ones not trips the
 * predicate on one clause and is then told something untrue about the other. One function
 * decides, and `unenteredLoopsPhrase` says it, so the card, the rubric and the design
 * check cannot word it three ways.
 */
export function unenteredLoops(
  t: TechnicalInputs,
  a: Architecture,
  maxRackDensityKw: number,
): UnenteredLoops {
  const liquidHeatKw = (a.deployment.totalItKw * a.deployment.liquidHeatSharePct) / 100;
  const airHeatKw = a.deployment.totalItKw - liquidHeatKw;
  return {
    /*
     * The density term is unreachable across the shipped table, and kept.
     *
     * It says "only wait for a liquid loop where the topology has one". Mutating it away
     * passes the suite, and that is an equivalent mutant rather than a gap: the one
     * topology with a zero density ceiling, `none`, also captures 0% of heat to liquid, so
     * `liquidHeatKw > 0` already implies a liquid loop exists. The two are coupled in
     * reference.COOLING, not here.
     *
     * It stays because the coupling is not a law. A topology with no rack-density ceiling
     * but some liquid capture would make this term load-bearing immediately, and a guard
     * that is correct if it ever becomes reachable costs nothing. `reference.test.ts` pins
     * the coupling, so adding such a topology fails there and points at this.
     */
    liquid: liquidHeatKw > 0 && maxRackDensityKw > 0 && t.fwsLiquidSupplyTempC <= 0,
    air: airHeatKw > 0 && t.fwsAirSupplyTempC <= 0,
  };
}

/** What is actually missing, named. One sentence, shared by everything that says it. */
export function unenteredLoopsPhrase(u: UnenteredLoops): string {
  const which =
    u.liquid && u.air
      ? 'Both facility water loops are'
      : u.liquid
        ? 'The facility water loop serving the liquid-cooled racks is'
        : 'The facility water loop serving the air handlers is';
  return `${which} at 0/0°C, which is an absence rather than a design.`;
}

export function loopsNotEnteredFor(
  t: TechnicalInputs,
  a: Architecture,
  maxRackDensityKw: number,
): boolean {
  const u = unenteredLoops(t, a, maxRackDensityKw);
  return u.liquid || u.air;
}
