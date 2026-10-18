import {
  blankInputs,
  defaultProcurement,
  derivedCostBasis,
  firstOfNextYear,
  loopDefaults,
  pressureDefaults,
  withDerivedInputs,
} from '../engine/defaults';
import { designDayC } from '../engine/climate';
import { ledgerFromFields } from '../engine/ledger';
import { DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT } from '../engine/coolingDelivery';
import { HYBRID_LABEL, hybridProfile } from '../engine/coolingProfile';
import type { CoolingProfile } from '../engine/reference';
import { captureRate, heatSplit } from '../engine/deployment';
import { AI_PLATFORMS, PLATFORMS_CHECKED_ON } from '../engine/platforms';
import { AIR_COOLING_DESIGN, COOLING, ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS, TIER_LABELS } from '../engine/reference';
import { buildCapex, runModel } from '../engine/model';
import { runChecks } from '../engine/checks';
import { sizeDebt } from '../engine/debtSizing';
import { standardBoq } from '../procurement/boq';
import { deriveArchitecture } from '../engine/architecture';
import { TEMPLATE_WINDOW_MONTHS } from '../pmo/baseline';
import { provenanceFor, type Basis } from '../engine/provenance';
import type {
  CoolingKey,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  ModelInputs,
  RegionKey,
} from '../engine/types';

/**
 * The first agent: it fills a new project in, and shows its working.
 *
 * A case has something like ninety inputs. Four of them are decisions somebody
 * has actually made — where it is, how big, how much of it is liquid cooled, what
 * availability it has to reach — and the rest follow from those four, from the
 * site's climate, from a vendor's rack specification and from published market
 * data. Asking a user to type the other eighty-six is asking them to invent
 * eighty-six numbers, and the ones they invent will be round.
 *
 * So this takes the four and derives the rest. What makes it worth having rather
 * than dangerous is the second half of its output: **every field it writes comes
 * back with a basis and a source**, and the ones it could not source come back
 * labelled `estimated` with what would settle them. The user reviews a list, and
 * the list is ordered worst-first, so the fields that need attention are the ones
 * at the top rather than the ones they happen to scroll past.
 *
 * It refuses to guess the things that are genuinely commercial judgement — the
 * number of delivery phases, whether there is a term sheet, what the offtake is
 * worth — and asks instead. An agent that filled those in silently would be
 * manufacturing a deal.
 */

/** What somebody actually knows when they start a case. */
export interface ProjectBrief {
  projectName: string;
  region: RegionKey;
  /** Total IT load, MW. */
  itLoadMw: number;
  /** Share of IT load on a direct-to-chip liquid loop, %. The rest is air. */
  liquidSharePct: number;
  /**
   * Availability target, which sets redundancy on both sides.
   *
   * Uptime Institute tiers. Left out, the case takes Tier 3 — concurrently
   * maintainable — which is what a commercial colocation or hyperscale lease is
   * normally written to, and the agent says it assumed it.
   */
  targetTierLevel?: 1 | 2 | 3 | 4;
  /**
   * A rack-scale platform from the vendor table, which sets rack power.
   *
   * Without one the agent takes the cooling topology's own density band, which is
   * a much weaker basis and is labelled as such — rack power moves faster than
   * anything else in this model and a stale figure misprices a whole hall.
   */
  platformId?: string;
  /** Construction window in months. Defaults to the programme template's 18. */
  constructionMonths?: number;
  /** Delivery phases. Left out, the agent asks rather than assuming. */
  phases?: number;
  /** First day of spend. Defaults to the first of next year. */
  startDate?: string;
}

export interface PopulatedField {
  /** Dotted path into `ModelInputs`, so the UI can link to the field. */
  path: string;
  label: string;
  /** Formatted with its unit, for display. */
  value: string;
  basis: Basis;
  /** Where the figure came from, precisely enough to check. */
  source: string;
  /** What the user should do about it, when there is something to do. */
  check?: string;
}

export interface PopulateResult {
  inputs: ModelInputs;
  /** Every field written, worst basis first. */
  fields: PopulatedField[];
  /**
   * What the brief did not say and the agent had to decide anyway.
   *
   * Distinct from the estimated fields: an assumption is a *decision* that a
   * different reader might make differently, not a number nobody publishes.
   */
  assumptions: string[];
  /** What the agent refused to decide, because it is commercial judgement. */
  questions: string[];
  tally: Record<Basis, number>;
  summary: string;
}

/**
 * Checks that judge whether the deal is a good one rather than whether the case is built
 * consistently. A populated case may fail these, and says so; it may fail no other.
 */
export const ECONOMIC_VERDICTS: ReadonlySet<string> = new Set([
  'price-vs-levelised-cost',
  'dscr-covenant',
  'irr-vs-hurdle',
  'return-without-terminal-value',
]);

/** The cheapest redundancy that reaches a tier, on each side. */
function redundancyForTier(tier: 1 | 2 | 3 | 4): {
  electrical: ElectricalRedundancyKey;
  mechanical: MechanicalRedundancyKey;
} {
  // Read off the tier level each profile carries rather than hardcoded here, so
  // a change to the reference table moves this with it.
  // 5N/4 is the house electrical arrangement; it is fault tolerant, so it reaches every
  // tier above I and the populator stops there rather than at N+1.
  const electrical = (['N', '5N/4', '2N'] as ElectricalRedundancyKey[]).find(
    (k) => ELECTRICAL_REDUNDANCY[k].tierLevel >= tier,
  );
  const mechanical = (['N', 'N+1', '2N'] as MechanicalRedundancyKey[]).find(
    (k) => MECHANICAL_REDUNDANCY[k].tierLevel >= tier,
  );
  return { electrical: electrical ?? '2N', mechanical: mechanical ?? '2N' };
}

/**
 * Rack power for the air-cooled side, kW.
 *
 * `estimated`. The air rows in an AI hall carry network, storage and management
 * kit rather than accelerators, and twelve kilowatts is an ordinary density for
 * them. It is not derivable from the brief and no vendor publishes "what is in the
 * other racks", so it is labelled and the agent says to replace it from the rack
 * schedule. It matters less than the liquid figure because it sizes a tenth of the
 * load, but it is still somebody's number rather than nobody's.
 */
const AIR_RACK_KW = 12;

const mw = (v: number) => `${v.toFixed(2)} MW`;
const kw = (v: number) => `${Math.round(v).toLocaleString()} kW`;
const money = (v: number) =>
  v >= 1e9 ? `$${(v / 1e9).toFixed(2)}bn` : v >= 1e6 ? `$${(v / 1e6).toFixed(1)}M` : `$${Math.round(v).toLocaleString()}`;

const BASIS_ORDER: Record<Basis, number> = { estimated: 0, derived: 1, published: 2 };



/*
 * The basis a region-table figure actually carries, read from the provenance register.
 *
 * The populator used to write `basis: 'published'` for the tariff and the tax rate on
 * its own authority, while the register says both are estimates — the regulator sites
 * being unreachable from where this was built. A populated field claiming a basis the
 * register does not is the unfalsifiable citation the rules forbid, and it was found by
 * writing the document registry against these fields. The register is the one place a
 * basis is decided; this reads it.
 */
const REGION_KEY_LIST = Object.keys(REGIONS);
function regionBasis(region: RegionKey, field: string): Basis {
  return provenanceFor(`regions.${region}.${field}`, REGION_KEY_LIST)?.basis ?? 'estimated';
}

/**
 * @param writtenAt When the case was written, for the ledger. Defaults to now; a caller
 *   that needs two runs to reproduce byte for byte passes the same time to both.
 */
export function populateProject(brief: ProjectBrief, writtenAt: string = new Date().toISOString()): PopulateResult {
  const region = REGIONS[brief.region];
  const fields: PopulatedField[] = [];
  const assumptions: string[] = [];
  const questions: string[] = [];
  const add = (f: PopulatedField) => fields.push(f);

  // ------------------------------------------------------------- the brief
  const itLoadMw = Math.max(0, brief.itLoadMw);
  const liquidShare = Math.min(100, Math.max(0, brief.liquidSharePct));
  const tier = brief.targetTierLevel ?? 3;
  if (brief.targetTierLevel === undefined) {
    assumptions.push(
      `No availability target given, so Tier ${tier} — ${TIER_LABELS[3]} — which is what a ` +
        'commercial colocation or hyperscale lease is normally written to. It sets redundancy on ' +
        'both sides and moves the electrical and mechanical capex lines, so it is worth confirming.',
    );
  }

  const redundancy = redundancyForTier(tier);
  // `CoolingKey` describes the *liquid* topology, and `none` is an all-air hall
  // rather than a hall with no cooling. A brief with no liquid share is the
  // second, and reading the key as "no cooling" would zero the mechanical plant.
  // A mixed share selects hybrid, the technology whose cost factor, floor and WUE
  // are weighted by that share rather than taken from the liquid profile wholesale.
  const cooling: CoolingKey = liquidShare <= 0 ? 'none' : liquidShare >= 100 ? 'liquid-dlc' : 'hybrid';
  const coolingLabel = cooling === 'hybrid' ? HYBRID_LABEL : COOLING[cooling].label;

  add({
    path: 'technical.itLoadMw',
    label: 'IT load',
    value: mw(itLoadMw),
    basis: 'published',
    source: 'The brief',
    });
  add({
    path: 'technical.coolingType',
    label: 'Cooling topology',
    value: coolingLabel,
    basis: 'derived',
    source: `${liquidShare}% of the load on a liquid loop, from the brief, selects ${coolingLabel}`,
  });
  add({
    path: 'technical.electricalRedundancy',
    label: 'Electrical redundancy',
    value: ELECTRICAL_REDUNDANCY[redundancy.electrical].label,
    basis: 'derived',
    source: `Cheapest topology reaching Tier ${tier} on the electrical side, from the tier levels in the reference table`,
  });
  add({
    path: 'technical.mechanicalRedundancy',
    label: 'Mechanical redundancy',
    value: MECHANICAL_REDUNDANCY[redundancy.mechanical].label,
    basis: 'derived',
    source: `Cheapest topology reaching Tier ${tier} on the mechanical side`,
  });

  // --------------------------------------------------- load split and racks
  const dlcLoadKw = Math.round(itLoadMw * 1000 * (liquidShare / 100));
  const airLoadKw = Math.round(itLoadMw * 1000) - dlcLoadKw;

  add({
    path: 'technical.dlcLoadKw',
    label: 'Liquid-cooled load',
    value: kw(dlcLoadKw),
    basis: 'derived',
    source: `${liquidShare}% of ${mw(itLoadMw)}`,
  });
  add({
    path: 'technical.airLoadKw',
    label: 'Air-cooled load',
    value: kw(airLoadKw),
    basis: 'derived',
    source: `The remainder of ${mw(itLoadMw)}, so the two sides sum to the IT load exactly`,
  });

  /*
   * Cooling delivery capacity, written to the deployed split so there is no overlap.
   *
   * The agent cannot invent an overlap. How much spare delivery capacity each path
   * carries comes from the client's deployment roadmap — how fast liquid racks arrive
   * and how much air is being retired — which is not in the brief and cannot be
   * inferred from it. Writing the deployed split prices the hall as built exactly to
   * its load, which is the configuration with no assumption in it, and the question
   * below says what would change it.
   */
  /*
   * The deployed HEAT split, which is what these percentages are shares of.
   *
   * Writing the load split built the air path to the air racks alone and left the liquid
   * racks' own residual — their power supplies, memory and network — with nowhere to go,
   * so the agent produced cases that failed the engine's own capacity check.
   */
  const totalCoolingKw = dlcLoadKw + airLoadKw;
  const deployedHeat = heatSplit(dlcLoadKw, airLoadKw, captureRate(cooling, brief.platformId ?? ''));
  const liquidCapacityPct =
    totalCoolingKw > 0 ? (deployedHeat.liquidHeatKw / totalCoolingKw) * 100 : 0;
  const airCapacityPct =
    totalCoolingKw > 0 ? (deployedHeat.airHeatKw / totalCoolingKw) * 100 : 0;
  // The profile the rest of the case is struck on. Resolved here, after the loads, for the
  // same reason the engine resolves it after the deployment: a hybrid's figures are a
  // function of the split.
  const profile: CoolingProfile =
    cooling === 'hybrid'
      ? hybridProfile(
          totalCoolingKw > 0 ? deployedHeat.liquidHeatKw / totalCoolingKw : 0,
          totalCoolingKw > 0 ? dlcLoadKw / totalCoolingKw : 0,
        )
      : COOLING[cooling];
  add({
    path: 'technical.liquidCapacityPct',
    label: 'Liquid cooling capacity',
    value: `${liquidCapacityPct.toFixed(0)}% of IT`,
    basis: 'derived',
    source: 'The deployed liquid share, so the path is built exactly to its load with no ramp headroom',
  });
  add({
    path: 'technical.airCapacityPct',
    label: 'Air cooling capacity',
    value: `${airCapacityPct.toFixed(0)}% of IT`,
    basis: 'derived',
    source: 'The deployed air share, so the two paths together cover the hall exactly once',
  });
  questions.push(
    'Does the client need cooling delivery capacity on both paths at once — more liquid ' +
      'capacity than it will open with, and more air than it will end with — so it can ' +
      'ramp liquid up and air down as it deploys? The two capacities are written here to ' +
      'the deployed split, which carries no ramp headroom on either path. An overlap is ' +
      'ordinary on a hall let to a hyperscaler and it buys delivery plant, not heat ' +
      'rejection, so it moves mechanical capex and not the chiller duty.',
  );

  const platform = brief.platformId ? AI_PLATFORMS.find((p) => p.id === brief.platformId) : undefined;
  let dlcRackKw: number;
  let airRackKw: number;
  if (platform) {
    dlcRackKw = platform.rackKw;
    // The air side carries the network and storage racks beside the compute,
    // which the platform table does not size. The topology's own band does.
    airRackKw = AIR_RACK_KW;
    add({
      path: 'technical.dlcRackKw',
      label: 'Liquid rack power',
      value: `${dlcRackKw} kW/rack`,
      basis: 'published',
      source: `${platform.vendor} ${platform.label} rack specification, table checked ${PLATFORMS_CHECKED_ON}`,
      check: `Rack power moves faster than anything else here. Re-check the ${platform.vendor} datasheet before this leaves the room.`,
    });
  } else {
    // Half the topology's ceiling: a design at the ceiling has no headroom, and
    // one well below it is not the topology's use case.
    dlcRackKw = Math.round(profile.maxRackDensityKw / 2);
    airRackKw = AIR_RACK_KW;
    add({
      path: 'technical.dlcRackKw',
      label: 'Liquid rack power',
      value: `${dlcRackKw} kW/rack`,
      basis: 'estimated',
      source: `Half of ${profile.label}'s ${profile.maxRackDensityKw} kW/rack ceiling — no platform was named`,
      check:
        'Name a platform in the brief and this becomes a vendor figure. Until then it is the weakest ' +
        'number in the case, and it sizes the hall.',
    });
    assumptions.push(
      'No compute platform named, so rack power is half the cooling topology’s ceiling rather than a ' +
        'vendor specification. This is the single field most worth replacing.',
    );
  }
  add({
    path: 'technical.airRackKw',
    label: 'Air rack power',
    value: `${airRackKw} kW/rack`,
    basis: 'estimated',
    source: 'Network, storage and management racks on an air-cooled row',
    check: 'Set from the actual rack schedule when there is one.',
  });

  // ------------------------------------------------------ climate and PUE
  const designDryBulbC = designDayC(region.climate);
  add({
    path: 'technical.designDryBulbC',
    label: 'Design dry bulb',
    value: `${designDryBulbC.toFixed(1)} °C`,
    basis: 'published',
    source:
      `ASHRAE 0.4% annual cooling design dry-bulb for the representative station used for ` +
      `${region.label}, ${region.country} — exceeded about 35 hours a year`,
    check:
      'A representative station, not the site. Replace with the station data for the actual ' +
      'location before this leaves the room: the design day sizes every piece of heat rejection.',
  });

  /**
   * PUE from the climate band and the topology floor, not from a round number.
   *
   * The band is what the region's climate makes achievable; the floor is what the
   * topology physically cannot beat. Taking the lower end of the band, held at the
   * floor, gives a design figure that is defensible in both directions — and the
   * energy basis is then set to `loops`, so the model derives PUE from the
   * hydraulics rather than believing this number at all.
   */
  const pue = Math.max(profile.pueFloor, region.puePlausible[0]);
  add({
    path: 'technical.pue',
    label: 'Design PUE',
    value: pue.toFixed(3),
    basis: 'derived',
    source:
      `The lower end of ${region.label}'s ${region.puePlausible[0].toFixed(2)}–${region.puePlausible[1].toFixed(2)} ` +
      `climate band, held at ${profile.label}'s ${profile.pueFloor.toFixed(2)} physical floor`,
    check:
      'The energy basis is set to derive PUE from the loop temperatures and the site climate, so this ' +
      'is a starting point the model then replaces with its own figure.',
  });

  // ------------------------------------------------------------ programme
  const constructionMonths = brief.constructionMonths ?? TEMPLATE_WINDOW_MONTHS;
  if (brief.constructionMonths === undefined) {
    assumptions.push(
      `No construction window given, so ${TEMPLATE_WINDOW_MONTHS} months, which is what the baseline ` +
        'programme template is authored against. The programme section scales to whatever you set here.',
    );
  }
  add({
    path: 'technical.constructionMonths',
    label: 'Construction window',
    value: `${constructionMonths} months`,
    basis: brief.constructionMonths === undefined ? 'estimated' : 'published',
    source:
      brief.constructionMonths === undefined
        ? `The programme template's ${TEMPLATE_WINDOW_MONTHS}-month reference window`
        : 'The brief',
    check:
      brief.constructionMonths === undefined
        ? 'Replace with the date the contractor is actually working to.'
        : undefined,
  });

  const phases = brief.phases ?? 1;
  if (brief.phases === undefined) {
    questions.push(
      'How many delivery phases? A single phase is assumed, which brings the whole load on at one ' +
        'COD. Phasing changes the revenue ramp, the drawdown profile and the interest during ' +
        'construction, and it is a commercial decision rather than something derivable from the load.',
    );
  }

  // ----------------------------------------------------------------- build
  const blank = blankInputs(brief.region);
  const costBasis = derivedCostBasis(brief.region, profile, redundancy.electrical, redundancy.mechanical);
  const landUsd = Math.round(region.landUsdPerMw * itLoadMw);

  const inputs: ModelInputs = withDerivedInputs({
    ...blank,
    technical: {
      ...blank.technical,
      projectName: brief.projectName,
      region: brief.region,
      itLoadMw,
      dlcLoadKw,
      dlcRackKw,
      airLoadKw,
      airRackKw,
      liquidCapacityPct,
      airCapacityPct,
      // The air side's unit duties and the electrical losses that size the electrical
      // room cooling. Labelled estimates, each with a plan to replace it below.
      fanWallUnitKw: AIR_COOLING_DESIGN.fanWallUnitKw,
      electricalRoomCrahKw: AIR_COOLING_DESIGN.electricalRoomCrahKw,
      upsEfficiencyPct: AIR_COOLING_DESIGN.upsEfficiencyPct,
      switchgearLossPct: AIR_COOLING_DESIGN.switchgearLossPct,
      electricalRoomsOnCentralPlant: true,
      platformId: platform?.id ?? '',
      pue,
      // Derive PUE from the loops rather than believing the figure above.
      energyBasis: 'loops',
      targetTierLevel: tier,
      electricalRedundancy: redundancy.electrical,
      mechanicalRedundancy: redundancy.mechanical,
      coolingType: cooling,
      designDryBulbC,
      ...loopDefaults(cooling),
      ...pressureDefaults('typical', Math.max(300, dlcRackKw * 6)),
      itUtilisationPct: 80,
      phases,
      phaseSpacingMonths: phases > 1 ? 9 : 0,
      constructionMonths,
      capexCurve: 'sCurve',
      horizonYears: 25,
      startDate: brief.startDate ?? firstOfNextYear(),
    },
    cost: {
      ...blank.cost,
      ...costBasis,
      landUsd,
      softCostPct: 9,
      contingencyPct: 6,
      capexIncludesFinancingCosts: false,
      // Written, not left at the blank case's zero. Zero prices a cooling capacity
      // overlap at nothing, so a case the agent wrote would understate the capex of the
      // first overlap anyone entered on it. The agent's job is a complete case with every
      // estimate labelled, and this is labelled below.
      mechanicalDeliverySharePct: costBasis.mechanicalDeliverySharePct,
    },
    energy: {
      ...blank.energy,
      tariffUsdPerKwh: region.tariffUsdPerKwh,
      tariffEscalationPct: 3,
      gridIntensityKgPerKwh: region.gridIntensityKgPerKwh,
      waterUsdPerMwYear: region.waterUsdPerMwYear,
    },
    /**
     * Commercial and finance, filled from the region and from judgement defaults.
     *
     * `blankInputs` leaves these at zero on purpose, so a new case is the user's
     * from the first keystroke. A *populated* case cannot leave them there: a
     * price of zero means no revenue, an occupancy of zero means no revenue
     * whatever the price, and a cost of equity of zero collapses the WACC to the
     * after-tax cost of debt and overstates every NPV. The application's own
     * advice refuses a case in that state, and it is right to — which means an
     * agent that produced one would have produced a case that cannot be run.
     *
     * This is the same defect that once made the fuzz harness report perfect
     * accuracy over zero scored cases: every generated case was being refused for
     * want of a cost of equity, and nothing was being tested. The lesson is the
     * same both times — a field left at zero is not a field left blank.
     *
     * Every figure here is judgement, not data, apart from the two the region
     * publishes. They are labelled as such and the term-sheet question stands.
     */
    commercial: {
      ...blank.commercial,
      pricingMode: 'price',
      leaseUpMode: 'rentFree',
      priceUsdPerKwMonth: region.priceUsdPerKwMonth,
      priceEscalationPct: 2.5,
      targetOccupancyPct: 95,
      leaseUpMonths: 3,
      leaseTermYears: 0,
      churnPct: 2,
      powerPassThroughPct: 85,
      energyRecharge: 'net',
      targetYieldOnCostPct: 12,
    },
    opex: {
      ...blank.opex,
      fixedOpexUsdPerMwYear: 140_000,
      facilitiesManagementUsdPerMwYear: 45_000,
      securityUsdPerMwYear: 25_000,
      managementFeePctOfRevenue: 2,
      maintenancePctOfCapex: 1.6,
      insurancePctOfCapex: 0.35,
      sgaPctOfRevenue: 3,
      sustainingCapexPctOfCapex: 0.5,
      opexEscalationPct: 3,
    },
    finance: {
      ...blank.finance,
      gearingPct: 65,
      interestRatePct: 7.25,
      debtTenorYears: 12,
      arrangementFeePct: 1.25,
      commitmentFeePct: 0.8,
      dscrCovenant: 1.3,
      dsraMonthsOfDebtService: 6,
      taxRatePct: region.taxRatePct,
      shellDepreciationYears: 40,
      meDepreciationYears: 15,
      discountRateBasis: 'wacc',
      coverDenominator: 'atPeriodStart',
      costOfEquityPct: 15,
      discountRatePct: 9.5,
      exitYear: 10,
      terminalValueBasis: 'multiple',
      exitEbitdaMultiple: 18,
      exitTaxRatePct: region.taxRatePct,
      preferredReturnPct: 8,
      carriedInterestPct: 20,
    },
    procurement: defaultProcurement(),
  });

  add({
    path: 'cost.landUsd',
    label: 'Land',
    value: money(landUsd),
    basis: 'estimated',
    source: `${region.label} land at ${money(region.landUsdPerMw)}/MW of IT load`,
    check: 'A site-specific figure, and one of the few a broker can give you exactly.',
  });
  add({
    path: 'technical.fanWallUnitKw',
    label: 'Fan wall unit — sensible duty',
    value: `${AIR_COOLING_DESIGN.fanWallUnitKw} kW each`,
    basis: 'estimated',
    source: 'An ordinary fan wall unit duty for a hall of this scale. Not a vendor selection.',
    check:
      'Replace it from a fan wall selection at your supply and return air temperatures. ' +
      'It sets the fan wall count directly, and the sensible duty of a given unit moves ' +
      'with the air-side conditions.',
  });
  add({
    path: 'technical.upsEfficiencyPct',
    label: 'UPS efficiency',
    value: `${AIR_COOLING_DESIGN.upsEfficiencyPct}%`,
    basis: 'estimated',
    source: 'Mid-nineties for a modern double-conversion unit. Not read off a vendor curve.',
    check:
      'Replace it from the UPS vendor efficiency curve at your design load factor. The ' +
      'figure moves several points across the load band, and it sets the UPS room heat — ' +
      'which exists whatever the racks are cooled by.',
  });
  add({
    path: 'technical.switchgearLossPct',
    label: 'Switchgear and distribution loss',
    value: `${AIR_COOLING_DESIGN.switchgearLossPct}% of facility load`,
    basis: 'estimated',
    source: 'An allowance across the transformers, switchgear and distribution. Nothing read.',
    check:
      'Replace it from the transformer schedule, where no-load and load losses with the ' +
      'actual loading give a derived figure instead of an allowance.',
  });
  add({
    path: 'technical.electricalRoomCrahKw',
    label: 'Electrical room CRAH — sensible duty',
    value: `${AIR_COOLING_DESIGN.electricalRoomCrahKw} kW each`,
    basis: 'estimated',
    source: 'An ordinary downflow CRAH for an electrical room. Not a vendor selection.',
    check:
      'Replace it from a CRAH selection at the electrical room design condition, which is ' +
      'warmer and drier than a data hall and so a different duty for the same unit.',
  });
  add({
    path: 'cost.mechanicalDeliverySharePct',
    label: 'Mechanical — delivery share',
    value: `${DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT}% of the mechanical rate`,
    basis: 'estimated',
    source:
      'Not sourced. The share of mechanical plant that is cooling delivery rather than ' +
      'heat rejection decides what a cooling capacity overlap costs, and it is a ' +
      'property of the scheme rather than of the industry. Replace it from the ' +
      'mechanical bill of quantities, where the CDU/CRAH package and the chiller plant ' +
      'are priced separately. It has no effect until the two cooling capacities total ' +
      'more than 100%.',
    check:
      'Get the mechanical bill of quantities or cost plan and read off what share of the ' +
      'package is cooling delivery — CDUs, CRAHs, secondary pumps, in-hall pipework — ' +
      'against heat rejection and the primary side. Until then any capacity overlap on ' +
      'this case is costed on an estimate.',
  });
  add({
    path: 'cost.regionalCostIndex',
    label: 'Regional cost index',
    value: costBasis.regionalCostIndex.toFixed(2),
    basis: 'estimated',
    source: `${region.label}, relative to the reference market`,
    check: 'Turner & Townsend and Arcadis publish these annually by city.',
  });
  for (const [key, label] of [
    ['shellUsdPerMw', 'Shell and civil'],
    ['electricalUsdPerMw', 'Electrical plant'],
    ['mechanicalUsdPerMw', 'Mechanical plant'],
    ['fitOutUsdPerMw', 'Fit-out'],
  ] as const) {
    add({
      path: `cost.${key}`,
      label: `${label} per MW`,
      // `derivedCostBasis` always returns a rate, so this is never absent here — but it
      // is read through the nullable type, so the absence is named rather than coerced.
      value: costBasis[key] === null ? 'not entered' : money(costBasis[key] as number),
      basis: 'estimated',
      source:
        key === 'electricalUsdPerMw'
          ? `Base rate scaled by ${redundancy.electrical} redundancy`
          : key === 'mechanicalUsdPerMw'
            ? `Base rate scaled by ${profile.label} and ${redundancy.mechanical} redundancy`
            : 'Base rate, before the regional index',
      check: 'Replace with the BOQ or the contractor’s rates as soon as there is one.',
    });
  }
  add({
    path: 'commercial.priceUsdPerKwMonth',
    label: 'Contract price',
    value: `$${region.priceUsdPerKwMonth.toFixed(0)}/kW/month`,
    basis: 'estimated',
    source: `${region.label} achievable colocation pricing, from published market comparisons`,
    check:
      'A market reference, not a signed rate. Price the case off the actual offtake, or switch the ' +
      'pricing basis to a target yield on cost.',
  });
  add({
    path: 'finance.taxRatePct',
    label: 'Corporate tax rate',
    value: `${region.taxRatePct.toFixed(1)}%`,
    basis: regionBasis(brief.region, 'taxRatePct'),
    source: `${region.country} reference rate — an estimate until the statutory rate or an advisor's memo is provided`,
    check: 'Confirm the statutory rate and any relief that applies to this vehicle with the tax advisor.',
  });
  // Reported after the sizing, below, because the figure is not known until then.

  add({
    path: 'finance.costOfEquityPct',
    label: 'Cost of equity',
    value: '15.0%',
    basis: 'estimated',
    source: 'Judgement default; the WACC and therefore every NPV is built on it',
    check:
      'Damodaran publishes betas, equity risk premia and country risk premia free, which is the ' +
      'standard public reference for building this up rather than picking it.',
  });
  add({
    path: 'opex.fixedOpexUsdPerMwYear',
    label: 'Operating cost per MW',
    value: `${money(210_000)}/MW/yr`,
    basis: 'estimated',
    source: 'Operations staff, facilities management and security, carried as three separate lines',
    check: 'Each of the three is negotiated separately; argue with them one at a time.',
  });
  add({
    path: 'energy.tariffUsdPerKwh',
    label: 'Power tariff',
    value: `$${region.tariffUsdPerKwh.toFixed(4)}/kWh`,
    basis: regionBasis(brief.region, 'tariffUsdPerKwh'),
    source: `${region.label} reference tariff — an estimate until the utility's schedule is provided`,
    check: 'Replace with the rate from the utility\'s published tariff schedule for this connection class.',
  });
  add({
    path: 'energy.gridIntensityKgPerKwh',
    label: 'Grid carbon intensity',
    value: `${region.gridIntensityKgPerKwh.toFixed(3)} kg/kWh`,
    basis: regionBasis(brief.region, 'gridIntensityKgPerKwh'),
    source: 'Ember electricity data, wired in live',
  });

  // ------------------------------------------- seed the BOQ from the capex
  /**
   * The bill of quantities, seeded so the procurement section is not empty.
   *
   * Reconciled against the capex lines struck above, which is what makes it a
   * starting point rather than a second cost model. Lead times come from the
   * indicative table and are planning allowances until a vendor quotes.
   */
  const capex = buildCapex(inputs);
  const architecture = deriveArchitecture(inputs.technical, inputs.energy.gridIntensityKgPerKwh);
  /**
   * Stable package ids, so the same brief gives the same case byte for byte.
   *
   * `newPackage` mints ids from the clock and a counter, which is right for a
   * package a user creates and wrong for a seeded one: two populate calls from one
   * brief produced cases that differed only in their ids, and a populated case that
   * cannot be reproduced cannot be diffed against a later one.
   */
  const packages = standardBoq(inputs, capex, architecture).map((p, i) => ({
    ...p,
    id: `seed-${p.discipline}-p${p.phase}-${String(i + 1).padStart(2, '0')}`,
  }));
  inputs.procurement = { ...inputs.procurement, packages };

  // Size the debt to the covenant now the whole case exists, since cover depends
  // on the revenue, the opex and the capex all being in place.
  const sizing = sizeDebt(inputs);
  const gearingPct = sizing.gearingPct;
  inputs.finance = { ...inputs.finance, gearingPct };

  add({
    path: 'finance.gearingPct',
    label: 'Gearing',
    value: `${gearingPct.toFixed(1)}%`,
    basis: 'derived',
    source:
      sizing.bound === 'untested'
        ? `The ${sizing.ceilingPct}% ceiling, because this case has no stabilised period carrying debt service — ` +
          `its ${inputs.finance.dscrCovenant.toFixed(2)}x DSCR covenant could not be tested at all, so the ceiling is the answer by default rather than by argument`
        : sizing.bound === 'ceiling'
        ? `The ${sizing.ceilingPct}% ceiling, which this case's ${inputs.finance.dscrCovenant.toFixed(2)}x DSCR covenant supports`
        : `Sized to the ${inputs.finance.dscrCovenant.toFixed(2)}x DSCR covenant: ${sizing.ceilingPct}% would clear only ` +
          `${(runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: sizing.ceilingPct } }).minDscrStabilised ?? 0).toFixed(2)}x`,
    check:
      (sizing.bound === 'untested'
        ? 'The cover ratio could not be computed on this case, so nothing was sized to it. Lengthen the horizon past the debt\u2019s amortisation before reading this figure as a sized position. '
        : '') +
      'Sized to the cover ratio, which is how a lender does it \u2014 but the covenant, the tenor and the ' +
      'margin are all still judgement defaults. Replace the whole set from the term sheet.',
  });
  add({
    path: 'finance.debtTenorYears',
    label: 'Tenor and margin',
    value: '12 yr / 7.25%',
    basis: 'estimated',
    source: 'Judgement defaults standing in for a term sheet',
    check: 'These are the numbers a lender moves first, and the gearing above is sized on them.',
  });
  add({
    path: 'procurement.packages',
    label: 'Procurement packages',
    value: `${packages.length} seeded`,
    basis: 'derived',
    source: 'Split from the capex lines above, each reconciling to the discipline it came from',
    check: 'Lead times are planning allowances until a vendor quotes one. TARPS marks which.',
  });

  // -------------------------------------------------- what it will not do
  questions.push(
    'Is there a term sheet? Gearing, tenor, margin and the DSCR covenant are carried at judgement ' +
      'defaults, and they are the numbers a lender will move first.',
  );
  questions.push(
    `What is the offtake worth? ${region.label}'s achievable colocation pricing is loaded as a ` +
      'starting point, but a signed rate or a target yield on cost is what the case should be priced on.',
  );
  if (!platform) {
    questions.push(
      'Which compute platform? It sets rack power, the liquid capture share and the hall layout, and ' +
        'nothing else in the case can substitute for it.',
    );
  }

  /*
   * Whether the deal works is a finding, not a defect. The case written here must never
   * fail a consistency check — that would teach the person to ignore the checks — but a
   * case that is internally sound can still be a poor deal at the reference rent, and
   * hiding that would be worse. So a failing economic verdict is said, as the first
   * question, with the engine's own words.
   */
  const verdicts = runChecks(inputs, runModel(inputs)).filter(
    (c) => c.status === 'fail' && ECONOMIC_VERDICTS.has(c.id),
  );
  for (const v of verdicts.reverse()) {
    questions.unshift(`Finding — ${v.label} fails (${v.value}). ${v.detail}`);
  }

  fields.sort((a, b) => BASIS_ORDER[a.basis] - BASIS_ORDER[b.basis] || a.path.localeCompare(b.path));

  const tally: Record<Basis, number> = { published: 0, derived: 0, estimated: 0 };
  for (const f of fields) tally[f.basis] += 1;

  const summary =
    `${brief.projectName}: ${mw(itLoadMw)} in ${region.label}, ${liquidShare}% liquid cooled, ` +
    `Tier ${tier}, ${constructionMonths}-month build in ${phases} phase${phases === 1 ? '' : 's'}. ` +
    `${fields.length} fields written — ${tally.published} published, ${tally.derived} derived, ` +
    `${tally.estimated} estimated. ${questions.length} question${questions.length === 1 ? '' : 's'} ` +
    'left for you, because they are commercial judgement rather than derivable.';

  // The case carries its own record of where each field came from, so the bases shown
  // afterwards are the ones written rather than ones recomputed from a brief.
  const ledger = ledgerFromFields(fields, writtenAt);
  return { inputs: { ...inputs, ledger }, fields, assumptions, questions, tally, summary };
}
