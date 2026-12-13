import { AIR_COOLING_DESIGN, BASE_DIRECT_COST_USD_PER_MW, COOLING, ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS, liquidPathKey, type CoolingProfile } from './reference.js';
import { emptyLedger } from './ledger.js';
import { emptyBoq } from '../boq/engine.js';
import { designDayC } from './climate.js';
import { captureRateFor, topologyCaptureRate } from './deployment.js';
import { deliveryCostSharePct, hybridProfile } from './coolingProfile.js';
import { defaultCriteria } from './financing.js';
import { typicalPressureDropKpa } from './thermal.js';
import type {
  CoolingKey,
  CostInputs,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  PressureBand,
  ModelInputs,
  RegionKey,
} from './types.js';

/**
 * Contract closing defaults to the first of next January — a date far enough out
 * that nobody mistakes it for a real programme date, and clean enough that the
 * dated cash flows read as whole months.
 */
export function firstOfNextYear(): string {
  return `${new Date().getUTCFullYear() + 1}-01-01`;
}

/**
 * Opening state for the TCS hydraulics rubric.
 *
 * The entered figures are seeded from a 200 kW rack so that switching a field to
 * `custom` starts somewhere sensible rather than at zero, but they are inert
 * until that switch is made — the band is what the model reads.
 */
export function pressureDefaults(
  band: PressureBand,
  /**
   * Nominal CDU duty. Zero is meaningful here in a way a zero pressure drop is
   * not — it says no unit has been selected, and the rubric asks for one rather
   * than inventing a count.
   */
  cduCapacityKw: number,
): Pick<
  ModelInputs['technical'],
  | 'rackPressureBand'
  | 'rackPressureDropKpa'
  | 'cduPressureBand'
  | 'cduPressureDropKpa'
  | 'tcsLoopPressureBand'
  | 'tcsLoopPressureDropKpa'
  | 'pumpEfficiencyPct'
  | 'cduCapacityKw'
> {
  return {
    rackPressureBand: band,
    rackPressureDropKpa: Math.round(typicalPressureDropKpa('rack', 200)),
    cduPressureBand: band,
    cduPressureDropKpa: Math.round(typicalPressureDropKpa('cdu', 200)),
    tcsLoopPressureBand: band,
    tcsLoopPressureDropKpa: Math.round(typicalPressureDropKpa('distribution', 200)),
    // Wire to water: pump hydraulic efficiency, motor efficiency and drive losses
    // together. A good variable-speed set on its curve; 55% is a fair derate for
    // one running off design.
    pumpEfficiencyPct: 65,
    cduCapacityKw: Math.max(0, cduCapacityKw),
  };
}

/**
 * Direct cost basis implied by region, cooling topology and electrical redundancy.
 * The UI seeds the editable cost fields from this and shows the delta once the
 * user overrides a line, so an override is always visible as an override.
 */
export function derivedCostBasis(
  region: RegionKey,
  /*
   * The resolved profile, not the key. A hybrid's cost factor depends on the entered
   * loads, so the caller resolves it through `coolingProfileFor` and this stays a pure
   * function of what it is handed — and a caller holding only a static key passes
   * `COOLING[key]`.
   */
  cooling: CoolingProfile,
  electricalRedundancy: ElectricalRedundancyKey,
  mechanicalRedundancy: MechanicalRedundancyKey,
): Pick<
  CostInputs,
  | 'shellUsdPerMw'
  | 'electricalUsdPerMw'
  | 'mechanicalUsdPerMw'
  | 'fitOutUsdPerMw'
  | 'regionalCostIndex'
  | 'landUsd'
  | 'mechanicalDeliverySharePct'
> {
  const r = REGIONS[region];
  const c = cooling;
  const e = ELECTRICAL_REDUNDANCY[electricalRedundancy];
  const m = MECHANICAL_REDUNDANCY[mechanicalRedundancy];
  return {
    shellUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.shell),
    electricalUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.electrical * e.costFactor),
    // Cooling topology sets the plant type; mechanical redundancy sets how much
    // of it is installed. Both move the mechanical line.
    mechanicalUsdPerMw: round(
      BASE_DIRECT_COST_USD_PER_MW.mechanical * c.mechanicalCostFactor * m.costFactor,
    ),
    fitOutUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.fitOut),
    regionalCostIndex: r.costIndex,
    landUsd: 0,
    // Per technology, from the same factor: 42% for an air hall, 59% for direct-to-chip,
    // 66% for immersion, and a hybrid's from its weighted factor. One figure for all of
    // them charged a DLC hall's overlap at 45% of a rate that is 59% delivery.
    mechanicalDeliverySharePct: Number(deliveryCostSharePct(c.mechanicalCostFactor).toFixed(1)),
  };
}

function round(value: number): number {
  return Math.round(value / 1000) * 1000;
}


/**
 * Loop temperatures and the liquid share that go with a cooling topology. These
 * are the starting point a mechanical engineer would sketch; every one of them is
 * editable, and changing the topology does not overwrite an edited loop unless
 * the user asks for it.
 */
export function loopDefaults(cooling: CoolingKey): Pick<
  ModelInputs['technical'],
  | 'tcsSupplyTempC'
  | 'tcsReturnTempC'
  | 'fwsLiquidSupplyTempC'
  | 'fwsLiquidReturnTempC'
  | 'fwsAirSupplyTempC'
  | 'fwsAirReturnTempC'
> {
  const c = COOLING[liquidPathKey(cooling)];
  return {
    tcsSupplyTempC: c.typicalTcs[0],
    tcsReturnTempC: c.typicalTcs[1],
    fwsLiquidSupplyTempC: c.typicalFwsLiquid[0],
    fwsLiquidReturnTempC: c.typicalFwsLiquid[1],
    fwsAirSupplyTempC: c.typicalFwsAir[0],
    fwsAirReturnTempC: c.typicalFwsAir[1],
  };
}

/**
 * Opening procurement position.
 *
 * Empty of packages on purpose. A BOQ is the one thing in this model nobody can
 * guess for you — it comes off a design at freeze — and seeding invented
 * packages would put fictional commitments in front of someone who then has to
 * notice they are fictional. The two control settings do have defaults, because
 * they are policy rather than scope.
 */
export function defaultProcurement(): ModelInputs['procurement'] {
  return {
    packages: [],
    // Long enough to run a tender and get a board decision, which is what the
    // alert is really protecting.
    bufferWeeks: 8,
    contingencyTolerancePct: 50,
  };
}

/**
 * The house arrangements. Electrical is 5N/4, generators included: the electrical rate
 * covers the standby plant, which `architecture.ts` sizes at facility load times this
 * arrangement's installed multiple. Its cost factor is fitted and estimated
 * (reference.ts, ELECTRICAL_REDUNDANCY).
 */
export const DEFAULT_ELECTRICAL_REDUNDANCY: ElectricalRedundancyKey = '5N/4';
export const DEFAULT_MECHANICAL_REDUNDANCY: MechanicalRedundancyKey = 'N+1';

export function defaultInputs(region: RegionKey = 'dubai'): ModelInputs {
  const r = REGIONS[region];
  const itLoadMw = 50;
  /*
   * The reference case is a hybrid hall: 40,000 kW of liquid racks and 10,000 kW
   * of air racks, priced at the heat share those loads imply rather than at DLC's
   * whole-hall figures. It was direct-to-chip, which priced the air fifth of the hall at
   * the liquid cost factor and left the reference case carrying the advice engine's own
   * hybrid check. The seed is struck on the same loads the technical block carries below,
   * through the same capture rate the deployment will use, so the seed and the case
   * cannot disagree about the split.
   */
  const referenceDlcKw = 40_000;
  const referenceAirKw = 10_000;
  const referenceTotalKw = referenceDlcKw + referenceAirKw;
  const referenceCapture = topologyCaptureRate('hybrid') / 100;
  const referenceProfile = hybridProfile(
    (referenceDlcKw * referenceCapture) / referenceTotalKw,
    referenceDlcKw / referenceTotalKw,
  );
  /*
   * Priced on the arrangement the case declares, from one constant. This read a literal
   * 'N+1', 'N+1' while the case declared its own arrangement further down: two copies of
   * one quantity, which agreed only while both said N+1. Moving the default to 5N/4
   * left the case priced at N+1 and benchmarked at 5N/4, 6.8% apart.
   */
  const basis = derivedCostBasis(region, referenceProfile, DEFAULT_ELECTRICAL_REDUNDANCY, DEFAULT_MECHANICAL_REDUNDANCY);
  // Held before the return so the pre-sizing gearing can be the gearing covenant
  // itself rather than a second copy of it.
  const criteria = defaultCriteria();

  return {
    technical: {
      projectName: 'Unnamed campus',
      region,
      itLoadMw,
      // 50 MW as 80% liquid, matching the DLC topology's capture share.
      dlcLoadKw: referenceDlcKw,
      dlcRackKw: 200,
      airLoadKw: referenceAirKw,
      airRackKw: 12,
      /*
       * Delivery capacity matching the deployed split exactly, so there is no overlap
       * and this reference case prices as it did before capacity became an input.
       * That is deliberate: a default that invented an overlap would move every
       * reference case's capex for a configuration nobody asked for. A hall built for
       * a liquid ramp raises these, and the architecture stage says what the overlap
       * costs when it does.
       *
       * 64/36 is the deployed HEAT split, which is what these percentages are shares
       * of: of the 50,000 kW this case draws, the liquid loop carries 32,000 and the air
       * plant has to reject 18,000.
       *
       * It was 80/20, which is the deployed LOAD split — 40,000 kW on liquid racks and
       * 10,000 on air racks. Those two splits are not the same number, because a
       * direct-to-chip rack's power supplies, memory and network still breathe: at this
       * topology's 80% capture, 8,000 kW of the liquid racks' own draw leaves as air. So
       * the reference case was built with 8 MW of air plant it needed and did not have,
       * and `cooling-capacity-vs-deployed` could not see it while the air duty was being
       * measured as the air racks alone.
       *
       * Still exact coverage with no overlap, which is the same philosophy as before —
       * only the arithmetic is now the right arithmetic. A hall built for a liquid ramp
       * raises these, and the architecture stage says what the overlap costs when it does.
       */
      liquidCapacityPct: 64,
      airCapacityPct: 36,
      // The air side's unit duties and the electrical losses that drive the electrical
      // room cooling. Labelled estimates from AIR_COOLING_DESIGN, each with a provenance
      // entry naming what would settle it.
      fanWallUnitKw: AIR_COOLING_DESIGN.fanWallUnitKw,
      electricalRoomCrahKw: AIR_COOLING_DESIGN.electricalRoomCrahKw,
      upsEfficiencyPct: AIR_COOLING_DESIGN.upsEfficiencyPct,
      switchgearLossPct: AIR_COOLING_DESIGN.switchgearLossPct,
      electricalRoomsOnCentralPlant: true,
      platformId: '',
      targetTierLevel: 3,
      electricalRedundancy: DEFAULT_ELECTRICAL_REDUNDANCY,
      mechanicalRedundancy: DEFAULT_MECHANICAL_REDUNDANCY,
      coolingType: 'hybrid',
      // The station's own 0.4% cooling dry-bulb, so a seeded case runs on the
      // published curve with no translation applied to it at all.
      designDryBulbC: designDayC(r.climate),
      ...loopDefaults('hybrid'),
      // Row-level CDUs run 300 to 700 kW; hall-level units reach 2.5 MW.
      ...pressureDefaults('typical', 1300),
      itUtilisationPct: 80,
      phases: 4,
      phaseSpacingMonths: 9,
      constructionMonths: 22,
      capexCurve: 'sCurve',
      horizonYears: 25,
      startDate: firstOfNextYear(),
    },
    cost: {
      ...basis,
      landUsd: Math.round(r.landUsdPerMw * itLoadMw),
      softCostPct: 9,
      contingencyPct: 6,
      // The delivery share of the mechanical rate, which only a project's own bill of
      // quantities really answers. Labelled estimate, and it has no effect at all until
      // a cooling capacity overlap is entered on the architecture.
      mechanicalDeliverySharePct: basis.mechanicalDeliverySharePct,
      // Rates per MW, which is the right instrument before there are drawings to
      // measure and stays available for ever. The BOQ stage is the other one.
      costBasis: 'rates' as const,
      capexIncludesFinancingCosts: false,
    },
    commercial: {
      pricingMode: 'price',
      leaseUpMode: 'rentFree',
      targetYieldOnCostPct: 12,
      nonRecurringRevenueUsd: 0,
      reservationRevenueUsdPerYear: 0,
      workingCapitalPctOfRevenue: 0,
      priceUsdPerKwMonth: r.priceUsdPerKwMonth,
      priceEscalationPct: 2.5,
      targetOccupancyPct: 95,
      // Months of conceded rent, not months of filling up. Eighteen was an
      // absorption ramp; as a free-rent concession it would be a year and a half
      // of an unpaid lease, which is not a deal anyone writes.
      leaseUpMonths: 3,
      // Zero means a rolling multi-tenant book: capacity re-lets and revenue runs
      // to the horizon. Set a term to model a single-tenant lease that expires.
      leaseTermYears: 0,
      churnPct: 2,
      powerPassThroughPct: 85,
      energyRecharge: 'net',
    },
    energy: {
      tariffUsdPerKwh: r.tariffUsdPerKwh,
      tariffEscalationPct: 3,
      gridIntensityKgPerKwh: r.gridIntensityKgPerKwh,
      carbonPriceUsdPerTon: 0,
      waterUsdPerMwYear: r.waterUsdPerMwYear,
    },
    opex: {
      // Operations staff, FM and security were one 210,000/MW line until the
      // three were separated. They still sum to 210,000, so the reference case
      // costs what it always did — what changed is that each can now be argued
      // with on its own, which is how they are actually negotiated.
      fixedOpexUsdPerMwYear: 140_000,
      facilitiesManagementUsdPerMwYear: 45_000,
      securityUsdPerMwYear: 25_000,
      // Both off by default: one is contract-specific and the other only exists
      // on a leasehold site, and a default nobody asked for is a cost nobody
      // notices.
      additionalSiteStaffUsdPerYear: 0,
      landLeaseUsdPerYear: 0,
      managementFeePctOfRevenue: 2,
      maintenancePctOfCapex: 1.6,
      insurancePctOfCapex: 0.35,
      sgaPctOfRevenue: 3,
      sustainingCapexPctOfCapex: 0.5,
      opexEscalationPct: 3,
    },
    procurement: defaultProcurement(),
    boq: emptyBoq(),
    criteria,
    programme: null,
    documents: { provided: {} },
    ledger: emptyLedger(),
    finance: {
      /*
       * The ceiling, not a position, and pending sizing.
       *
       * Debt on a project financing is sized *to* the cover ratio: a gearing is an
       * answer, not an input. This is only the point beyond which the answer is not
       * allowed to go, and it is the gearing covenant on `criteria` rather than a
       * number of its own — a sizing cap and a maximum-gearing covenant are the same
       * quantity, "the most this deal may carry", and holding them separately is how
       * they came to disagree. They did: sizing was capped at 65% while the Financing
       * section reported the position against a 70% ceiling, so the two figures on
       * screen could not be reconciled by the person reading them.
       *
       * Carrying a ceiling here as though it were funded is what made the shipped
       * case open in breach of its own covenant. At the ceiling every one of the 21
       * regional bases lands between 0.73x and 1.16x against a 1.30x covenant — the
       * whole table breaches — so the figure described no region. What the covenant
       * supports runs from 38.4% at Salalah to 58.3% at Singapore, which is why no
       * constant can stand in for it and why `sizeDebt` must be run on a case before
       * the case means anything.
       */
      gearingPct: criteria.maxGearingPct,
      interestRatePct: 7.25,
      debtTenorYears: 12,
      arrangementFeePct: 1.25,
      commitmentFeePct: 0.8,
      refinancingTenorYears: 0,
      refinancingFeePct: 1,
      dscrCovenant: 1.3,
      dsraMonthsOfDebtService: 6,
      distributionLockup: true,
      taxRatePct: r.taxRatePct,
      shellDepreciationYears: 40,
      meDepreciationYears: 15,
      discountRateBasis: 'wacc',
      coverDenominator: 'atPeriodStart',
      costOfEquityPct: 15,
      discountRatePct: 9.5,
      exitYear: 10,
      terminalValueBasis: 'multiple',
      exitEbitdaMultiple: 18,
      terminalValueUsd: 0,
      exitTaxRatePct: r.taxRatePct,
      // An 8% preferred return and 20% carry: the terms infrastructure funds
      // are actually written on.
      preferredReturnPct: 8,
      carriedInterestPct: 20,
    },
  };
}

/**
 * An empty case. Every number the user is meant to decide starts at zero and
 * every name starts blank, so a new model is their case from the first keystroke
 * rather than an example they have to notice and overwrite.
 *
 * The three enum fields carry a value because a dropdown cannot be empty — they
 * are a starting selection, not an assumed design. Region also determines which
 * reference data the "seed from reference" action would pull, and nothing is
 * pulled until that action is taken.
 */
export function blankInputs(region: RegionKey = 'dubai'): ModelInputs {
  return {
    technical: {
      projectName: '',
      region,
      itLoadMw: 0,
      dlcLoadKw: 0,
      dlcRackKw: 0,
      airLoadKw: 0,
      airRackKw: 0,
      // A new case starts empty here as everywhere else. Zero is not "no overlap", it
      // is "not entered", and the capacity check reports a hall that is not covered
      // rather than the model assuming 100% on the user's behalf.
      liquidCapacityPct: 0,
      airCapacityPct: 0,
      // Zero, like everything else on a blank case. A zero fan wall duty means the model
      // cannot count fan walls and says so rather than inventing a unit size; a zero UPS
      // efficiency would be unphysical, so the solver clamps it and the advice asks.
      fanWallUnitKw: 0,
      electricalRoomCrahKw: 0,
      upsEfficiencyPct: 0,
      switchgearLossPct: 0,
      electricalRoomsOnCentralPlant: true,
      platformId: '',
      targetTierLevel: 0,
      electricalRedundancy: DEFAULT_ELECTRICAL_REDUNDANCY,
      mechanicalRedundancy: DEFAULT_MECHANICAL_REDUNDANCY,
      coolingType: 'none',
      designDryBulbC: 0,
      // Loop temperatures start at zero like every other number. Picking a
      // cooling topology seeds them; nothing is assumed before that.
      tcsSupplyTempC: 0,
      tcsReturnTempC: 0,
      fwsLiquidSupplyTempC: 0,
      fwsLiquidReturnTempC: 0,
      fwsAirSupplyTempC: 0,
      fwsAirReturnTempC: 0,
      // Bands, not zeros. A zero pressure drop is not a choice a hydraulic
      // system can express — it would mean the pumps do no work — so the field
      // opens on a scaled typical and the entered figures sit behind `custom`,
      // waiting for a vendor curve.
      ...pressureDefaults('typical', 0),
      itUtilisationPct: 0,
      phases: 1,
      phaseSpacingMonths: 0,
      constructionMonths: 0,
      capexCurve: 'even',
      horizonYears: 0,
      startDate: firstOfNextYear(),
    },
    cost: {
      // Null, not zero. An empty case has no rates, and until these could say so the
      // funded cost of a blank model read as a real nought rather than as unpriced.
      shellUsdPerMw: null,
      electricalUsdPerMw: null,
      mechanicalUsdPerMw: null,
      fitOutUsdPerMw: null,
      landUsd: 0,
      softCostPct: 0,
      contingencyPct: 0,
      regionalCostIndex: 1,
      // Zero on an empty case, like every other field here. The default estimate belongs
      // to the reference cases and to what the populate agent writes, not to a blank
      // model: a new case carries no number a user did not enter, and 45 is a number
      // nobody entered. Zero means "not entered", and because it would otherwise let a
      // cooling overlap be bought for nothing, the advice on 04 Cost basis asks for it as
      // soon as an overlap exists.
      mechanicalDeliverySharePct: 0,
      costBasis: 'rates' as const,
      capexIncludesFinancingCosts: false,
    },
    commercial: {
      pricingMode: 'price',
      leaseUpMode: 'rentFree',
      targetYieldOnCostPct: 0,
      nonRecurringRevenueUsd: 0,
      reservationRevenueUsdPerYear: 0,
      workingCapitalPctOfRevenue: 0,
      // Null for the same reason: a hall nobody has priced earns an unknown amount, not
      // nothing.
      priceUsdPerKwMonth: null,
      priceEscalationPct: 0,
      targetOccupancyPct: 0,
      leaseUpMonths: 0,
      leaseTermYears: 0,
      churnPct: 0,
      powerPassThroughPct: 0,
      energyRecharge: 'net',
    },
    energy: {
      // Null, not zero: an empty case has no tariff, and until this field could say so
      // the zero was read as free power all the way into the exported workbook.
      tariffUsdPerKwh: null,
      tariffEscalationPct: 0,
      gridIntensityKgPerKwh: 0,
      carbonPriceUsdPerTon: 0,
      waterUsdPerMwYear: 0,
    },
    opex: {
      fixedOpexUsdPerMwYear: 0,
      facilitiesManagementUsdPerMwYear: 0,
      securityUsdPerMwYear: 0,
      additionalSiteStaffUsdPerYear: 0,
      landLeaseUsdPerYear: 0,
      managementFeePctOfRevenue: 0,
      maintenancePctOfCapex: 0,
      insurancePctOfCapex: 0,
      sgaPctOfRevenue: 0,
      sustainingCapexPctOfCapex: 0,
      opexEscalationPct: 0,
    },
    // Blank means blank: no packages, and no control figures either. The
    // buffer and the tolerance are policy, and policy the user has not set is
    // not policy this model should assume on their behalf.
    // Not zeroed with the rest of the blank case. These two are control
    // thresholds, not case assumptions: neither reaches a single financial
    // output, they only decide when the section raises a warning. At zero the
    // "due soon" band is dead and a package is first heard about on the day it
    // is already late, which is the one thing this section exists to prevent.
    procurement: defaultProcurement(),
    boq: emptyBoq(),
    criteria: defaultCriteria(),
    programme: null,
    documents: { provided: {} },
    ledger: emptyLedger(),
    finance: {
      gearingPct: 0,
      interestRatePct: 0,
      debtTenorYears: 0,
      arrangementFeePct: 0,
      commitmentFeePct: 0,
      refinancingTenorYears: 0,
      refinancingFeePct: 0,
      dscrCovenant: 0,
      dsraMonthsOfDebtService: 0,
      distributionLockup: true,
      taxRatePct: 0,
      // Not zero, unlike everything else here. A zero cost means "not entered
      // yet" and reads as such; a zero depreciation life has no meaning at all —
      // it silently disables the tax shield, overstating tax and understating the
      // return, and it divides by zero in the exported workbook. These are
      // accounting policy rather than deal terms, so seeding them with the
      // conventional lives is safer than leaving a hole that looks answered.
      shellDepreciationYears: 40,
      meDepreciationYears: 15,
      discountRateBasis: 'wacc',
      coverDenominator: 'atPeriodStart',
      costOfEquityPct: 0,
      discountRatePct: 0,
      exitYear: 0,
      terminalValueBasis: 'multiple',
      exitEbitdaMultiple: 0,
      terminalValueUsd: 0,
      exitTaxRatePct: 0,
      preferredReturnPct: 0,
      carriedInterestPct: 0,
    },
  };
}

/**
 * Everything the engine derives rather than stores, in one place.
 *
 * Critical IT load is the DLC and air totals added together, so it is derived
 * here rather than stored. Every entry point into the engine normalises through
 * this, which stops the stored field drifting away from the split that defines
 * it.
 *
 * The phasing grid is rounded here for a harder reason: the model is built on a
 * monthly grid, and the drawdown profile allocates an array one entry per month.
 * A fractional duration is not a slower build — it is an array of length 18.5,
 * which throws. Rounding at the single point every reader passes through means
 * the engine, the workbook and a saved model all count the same months, instead
 * of each truncating a fraction its own way.
 */
/**
 * Moves a case to another site, carrying the design day with it when it was
 * seeded and leaving it alone when it was not.
 *
 * The design day is an entered field and it used to stay behind when the region
 * changed. The engine then translated the new station's entire annual curve onto
 * the old site's design day, which silently reversed the answer: a Dublin case
 * left on Kuwait's 48°C day reported 4,204 free-cooling hours against Dublin's
 * own 8,756 — a 52% error, behind nothing but a warning.
 *
 * The rule is the narrowest one that fixes it. A value still equal to the old
 * station's 0.4% point was put there by seeding, so it follows the site. A value
 * that differs was typed by somebody who meant it — a plot that runs hotter than
 * the airport it takes its weather from — and is left exactly as they left it,
 * with `mech-design-day` to speak up if it is now a long way off.
 *
 * Nothing else needs to move with the region. The tariff, cost index, tax rate
 * and land cost are read from the region table when the model runs rather than
 * copied into the case, so they follow the site already.
 *
 * Lives here rather than in the component because it is a rule about what a model
 * means, and a rule of that kind should be testable without a browser.
 */
export function withRegion(inputs: ModelInputs, next: RegionKey): ModelInputs {
  const current = inputs.technical;
  const wasSeeded =
    Math.abs(current.designDryBulbC - designDayC(REGIONS[current.region].climate)) < 0.05;
  return {
    ...inputs,
    technical: {
      ...current,
      region: next,
      designDryBulbC: wasSeeded ? designDayC(REGIONS[next].climate) : current.designDryBulbC,
    },
  };
}

/**
 * Inputs that `withDerivedInputs` overwrites on every run, so writing them is a no-op the
 * writer cannot see. Every path that lets an agent or a document write a field must refuse
 * these and say what to write instead: on the first live run the agent set the IT load to
 * thirty megawatts, was told the change had been made, and reported a fifty-megawatt case
 * as "the requested IT load" with every figure in it correct for the wrong case.
 */
export const DERIVED_INPUTS: Readonly<Record<string, string>> = Object.freeze({
  'technical.itLoadMw': 'Derived from technical.dlcLoadKw plus technical.airLoadKw and overwritten on every run; set those two instead.',
  /*
   * PUE is not a field at all any more, so the unknown-key guard would already refuse it.
   * It is named here anyway because "no such field on technical: pue" is a true answer to
   * the wrong question: PUE is the single most-discussed quantity in this domain, it is
   * the one an agent reaches for first, and what it needs to be told is where the figure
   * comes from instead — not merely that the name is gone.
   */
  'technical.pue': 'Derived from the loop temperatures and the site climate, and recomputed on every run; set technical.fwsLiquidSupplyTempC and technical.fwsAirSupplyTempC instead. A colder loop is a worse PUE.',
});

export function withDerivedInputs(inputs: ModelInputs): ModelInputs {
  // A case saved before the documents section existed has none; it is present on every
  // case from here on, empty rather than undefined, so nothing downstream guards for it.
  if (!inputs.documents) inputs = { ...inputs, documents: { provided: {} } };
  // Likewise the ledger: a case saved before it existed has no record of where its
  // fields came from, which is an empty ledger, not an absent one.
  if (!inputs.ledger) inputs = { ...inputs, ledger: emptyLedger() };
  const t = inputs.technical;
  const liquidLoadKw = Math.max(0, t.dlcLoadKw);
  const airRackLoadKw = Math.max(0, t.airLoadKw);
  const itLoadMw = (liquidLoadKw + airRackLoadKw) / 1000;
  /*
   * The reconstruction below counts delivery plant "off the heat it served", which is its
   * own wording, so it needs the heats rather than the rack draws. They differ by the
   * liquid racks' air residual, and reconstructing off the draws built the air path short
   * of the duty it would actually see.
   */
  const capturePct = captureRateFor(t);
  const liquidKw = liquidLoadKw * (capturePct / 100);
  const airKw = liquidLoadKw - liquidKw + airRackLoadKw;
  const phases = Math.max(1, Math.round(t.phases));
  const constructionMonths = Math.max(0, Math.round(t.constructionMonths));
  const phaseSpacingMonths = Math.max(0, Math.round(t.phaseSpacingMonths));

  /*
   * Cooling delivery capacity for a case that has loads but has never been given one.
   *
   * Both at zero against a live load means the field was never entered — a fixture, a
   * case saved before the input existed, or a brief that set the racks and stopped.
   * The honest reconstruction is the deployed split, which is what such a case always
   * implied: delivery plant counted off the heat it served, built exactly to the load,
   * no overlap. It prices identically to the way it priced before this input existed.
   *
   * Only when *both* are zero. One of them entered means the user is specifying the
   * configuration, and filling in the other on their behalf would turn a half-finished
   * entry into a case that looks complete and is not.
   *
   * It is a reconstruction, not a default the user cannot see: the architecture rubric
   * shows the resulting percentages in its own fields, so the first thing anyone does
   * with a ramp is raise them.
   */
  const needsCapacity = t.liquidCapacityPct <= 0 && t.airCapacityPct <= 0;
  const totalKw = liquidKw + airKw;
  const liquidCapacityPct =
    needsCapacity && totalKw > 0 ? (liquidKw / totalKw) * 100 : t.liquidCapacityPct;
  const airCapacityPct =
    needsCapacity && totalKw > 0 ? (airKw / totalKw) * 100 : t.airCapacityPct;

  if (
    t.itLoadMw === itLoadMw &&
    t.phases === phases &&
    t.constructionMonths === constructionMonths &&
    t.phaseSpacingMonths === phaseSpacingMonths &&
    t.liquidCapacityPct === liquidCapacityPct &&
    t.airCapacityPct === airCapacityPct
  ) {
    return inputs;
  }
  return {
    ...inputs,
    technical: {
      ...t,
      itLoadMw,
      phases,
      constructionMonths,
      phaseSpacingMonths,
      liquidCapacityPct,
      airCapacityPct,
    },
  };
}

/** True when the case has nothing in it yet. */
export function isBlank(inputs: ModelInputs): boolean {
  const loadKw = inputs.technical.dlcLoadKw + inputs.technical.airLoadKw;
  return loadKw <= 0 || inputs.technical.horizonYears <= 0;
}
