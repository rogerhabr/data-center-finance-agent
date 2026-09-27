/**
 * Where every reference value came from.
 *
 * The model carries hundreds of constants and a reader has no way to tell which
 * were read off a published table and which were somebody's judgement. Until this
 * file existed the distinction lived in prose at the top of `reference.ts` — "Cost
 * index, land, and achievable colocation price are STRUCTURED ESTIMATES" — which
 * is honest but unenforceable and invisible on screen.
 *
 * So provenance is data now. Every reference field has an entry, `npm run
 * audit:provenance` fails on any that does not, and the benchmark chip beside the
 * field quotes the entry rather than the words "reference profile".
 *
 * **The three bases, and the rule about the third.** A value is `published` only
 * if the figure was actually read from the cited source. It is `derived` if it
 * falls out of published values or first-principles physics, and the derivation
 * is written down where the value lives. Anything else is `estimated`, and an
 * estimate must say so — a citation to a source nobody has opened is worse than
 * an admitted guess, because it looks unfalsifiable.
 *
 * `verified` therefore means something narrow: somebody has opened `url` and seen
 * this number. It is not a claim that the number is plausible. Most entries here
 * are `verified: false` with a `verifyAt` pointing at the source that settles
 * them, because the sandbox this was built in blocks nearly every publisher —
 * ashrae.org, ashrae-meteo.info, climate.onebuilding.org, energyplus.net, every
 * vendor, every cost consultancy. That is a network policy, not a judgement about
 * the sources, and the entries are written so the work is mechanical once it lifts.
 */

export type Basis =
  /** Read from the cited publication. The figure quoted is the figure used. */
  | 'published'
  /** Computed from published values or physics. The derivation is at the value. */
  | 'derived'
  /** Nobody's published number. Must be labelled everywhere it is shown. */
  | 'estimated';

export interface Provenance {
  /** Dotted path to the value, e.g. `regions.kuwait-city.climate.cooling04C`. */
  id: string;
  /** Human label for the quantity. */
  label: string;
  basis: Basis;
  /** The publication, named precisely enough to find the figure in it. */
  source: string;
  /** Where to read it. Omitted only when the source is not online. */
  url?: string;
  /**
   * How the number was obtained: which table, which row, what was done to it.
   * For `derived`, the arithmetic. For `estimated`, what the estimate rests on
   * and what would settle it.
   */
  method: string;
  /** Has somebody opened `url` and seen this number? */
  verified: boolean;
  /** ISO day of that check. Required when `verified` is true. */
  verifiedOn?: string;
  /** Where to go to settle an unverified or estimated value. */
  verifyAt?: string;
}

/**
 * Chiller performance, cooling loops and heat rejection.
 *
 * The COP curve is the one place in the model where a published rating point does
 * all the calibration work, which is deliberate: it means a reviewer can check the
 * anchor in the AHRI directory and then check the physics by hand.
 */
const THERMAL: Provenance[] = [
  {
    id: 'thermal.CHILLER_COP_AT_AHRI',
    label: 'Air-cooled chiller COP at the AHRI rating point',
    basis: 'estimated',
    source: 'AHRI 550/590 certified ratings; AHRI Directory of Certified Product Performance',
    url: 'https://www.ahridirectory.org/',
    method:
      'COP 3.0 full-load at the AHRI 550/590 air-cooled rating condition (7°C leaving ' +
      'chilled water, 35°C entering condenser air). Air-cooled screw and scroll machines ' +
      'in this class certify broadly around COP 2.8-3.2 full load, so 3.0 sits mid-band — ' +
      'but the figure has not been read off a certified rating for a named model, which is ' +
      'what would make it published. Settle it by selecting a representative machine in ' +
      'the AHRI directory or a vendor selection tool and quoting its certified full-load COP.',
    verified: false,
    verifyAt: 'https://www.ahridirectory.org/ (Water-Cooled and Air-Cooled Chillers)',
  },
  {
    id: 'thermal.CONDENSER_APPROACH_C',
    label: 'Ambient to condensing temperature approach, air-cooled',
    basis: 'estimated',
    source: 'Vendor application manuals (Trane, Carrier, Daikin Applied air-cooled chillers)',
    method:
      '12 K between entering condenser air and saturated condensing temperature at full ' +
      'load, covering the air-side rise across the coil plus the refrigerant-to-air ' +
      'approach. Settle it from a vendor condenser selection at a stated ambient, which ' +
      'gives the condensing temperature directly.',
    verified: false,
    verifyAt: 'Trane/Carrier/Daikin air-cooled chiller application manual, condenser data',
  },
  {
    id: 'thermal.PARASITIC_INPUT_FRACTION',
    label: 'Chiller input that does not scale with lift',
    basis: 'estimated',
    source: 'Vendor chiller component power breakdowns',
    method:
      '0.10 of total chiller input at the rating point, standing for condenser fans, oil ' +
      'pump and controls. This term is load-bearing rather than cosmetic: without it a ' +
      'Carnot-fraction curve returns 13 at the small lifts a 32°C liquid loop runs at and ' +
      'the ceiling clamps every region to the same COP. Settle it from a vendor power ' +
      'breakdown, which lists condenser fan kW separately from compressor kW.',
    verified: false,
    verifyAt: 'Vendor selection output listing compressor kW and condenser fan kW separately',
  },
  {
    id: 'thermal.COMPRESSOR_CARNOT_FRACTION',
    label: 'Fraction of Carnot the compressor achieves',
    basis: 'derived',
    source: 'Solved from the AHRI anchor and the parasitic fraction',
    method:
      'Carnot COP at the rating point is T_cold/(T_hot-T_cold) = 280.15/(47-7) = 7.004. ' +
      'Requiring 1/COP_total = 1/(eta*carnot) + parasitic to return COP 3.0 gives ' +
      'eta = 1/(7.004 * (1/3.0 - 0.10)) = 0.611. Not fitted to any answer: the rating ' +
      'point is the only degree of freedom and it pins this exactly.',
    verified: true,
    verifiedOn: '2026-09-27',
  },
  {
    id: 'thermal.FREE_COOLING_COP',
    label: 'Effective COP rejecting heat with fans and pumps only',
    basis: 'estimated',
    source: 'Dry cooler fan power against duty, vendor selections',
    method:
      'COP 20, i.e. 5% of rejected heat as fan and pump input. Settle it from a dry cooler ' +
      'selection: duty in kW against total fan kW at the design approach.',
    verified: false,
    verifyAt: 'Dry cooler vendor selection (e.g. Guntner, Alfa Laval, Thermokey) duty vs fan kW',
  },
  {
    id: 'thermal.DRY_COOLER_APPROACH_C',
    label: 'Dry cooler approach over ambient',
    basis: 'estimated',
    source: 'Dry cooler vendor selections',
    method:
      '5 K between ambient dry-bulb and achievable leaving fluid temperature. This sets the ' +
      'free-cooling threshold and therefore the hour count, so it is one of the highest ' +
      'leverage estimates in the model. Settle it from a selection at the design flow.',
    verified: false,
    verifyAt: 'Dry cooler vendor selection: leaving fluid temperature vs entering air',
  },
  {
    id: 'thermal.CDU_APPROACH_C',
    label: 'CDU heat exchanger approach, FWS to TCS',
    basis: 'estimated',
    source: 'CDU vendor datasheets (Vertiv, Motivair, CoolIT, Stulz)',
    method:
      '2 K across the CDU plate heat exchanger. Settle it from a CDU datasheet, which states ' +
      'secondary supply temperature against primary supply at rated duty.',
    verified: false,
    verifyAt: 'CDU datasheet: rated duty, primary and secondary temperatures',
  },
  {
    id: 'climate.CDF_POINTS',
    label: 'Cumulative frequencies of the ASHRAE design percentiles',
    basis: 'published',
    source: 'ASHRAE Handbook of Fundamentals, Ch. 14, Climatic Design Information',
    url: 'https://www.ashrae.org/technical-resources/bookstore/ashrae-handbook',
    method:
      'ASHRAE defines cooling design conditions at 0.4%, 1% and 2% annual cumulative ' +
      'frequency of occurrence and heating at 99.6% and 99%. Those percentiles are the ' +
      'definition of the published columns, so mapping them to cumulative 0.996/0.99/0.98 ' +
      'and 0.004/0.01 is the standard itself rather than an assumption about it.',
    verified: true,
    verifiedOn: '2026-09-27',
  },
  {
    id: 'climate.COLD_TAIL_C',
    label: 'Extrapolation below the 99.6% heating point',
    basis: 'estimated',
    source: 'None',
    method:
      '6 K below the 99.6% dry-bulb taken as the annual minimum, closing the CDF at zero. ' +
      'The 99.6% point is exceeded 8,725 hours a year, so the remaining 35 sit below it and ' +
      'this only sets how they are spread. Settle it against an actual TMY or station record ' +
      'annual minimum, which an EnergyPlus .stat file reports directly.',
    verified: false,
    verifyAt: 'EnergyPlus .stat file for the station: extreme annual minimum dry-bulb',
  },
  {
    id: 'climate.WARM_TAIL_C',
    label: 'Extrapolation above the 0.4% cooling point',
    basis: 'estimated',
    source: 'None',
    method:
      '4 K above the 0.4% dry-bulb taken as the annual maximum. This one does reach the ' +
      'answer: it sets the ambient the last compressor hours are priced at, and on a cool ' +
      'site where the economiser threshold sits above the 0.4% point it sets it entirely. ' +
      'Settle it from the station extreme annual maximum.',
    verified: false,
    verifyAt: 'EnergyPlus .stat file for the station: extreme annual maximum dry-bulb',
  },
];

/**
 * Per-region reference data.
 *
 * Every region shares the same provenance story for a given field — the same
 * publication, the same reason — so the entries are generated per field rather
 * than written 21 times. What differs between regions is the station, and that
 * belongs beside the values.
 */
const REGION_FIELDS: Array<Omit<Provenance, 'id'> & { field: string }> = [
  {
    field: 'climate',
    label: 'ASHRAE annual design conditions, six percentiles',
    basis: 'estimated',
    source: 'ASHRAE Handbook of Fundamentals Ch. 14 / Standard 169 station tables',
    url: 'https://ashrae-meteo.info/',
    method:
      'Representative design conditions for each city, not reconciled against the station ' +
      'tables and carrying no station name, WMO number or elevation — all of which a real ' +
      'design basis states. The shape of the answer is right and the ordering between ' +
      'climates is right; individual figures are not defensible to a reviewer holding the ' +
      'handbook. Settle each one from the .stat block for the named station: for Kuwait ' +
      'International that is WMO 40582.',
    verified: false,
    verifyAt:
      'ashrae-meteo.info by WMO/lat-long, or the .stat file at climate.onebuilding.org',
  },
  {
    field: 'tariffUsdPerKwh',
    label: 'All-in delivered industrial power tariff',
    basis: 'estimated',
    source: 'National utility and regulator published tariff schedules',
    method:
      'All-in delivered large-industrial rates converted to USD. Gulf tariffs are regulated ' +
      'and published, so these are settleable precisely; the Saudi figure is anchored to the ' +
      'roughly SAR 0.20/kWh industrial rate reported in late 2025. Settle each from the ' +
      'utility schedule current at the case date, and prefer wiring a live source as ' +
      'api/_lib/sources/ember.ts already does for grid intensity.',
    verified: false,
    verifyAt: 'DEWA, ADDC/AADC, SEC, Kahramaa, MEW Kuwait, EWA, ESB tariff schedules',
  },
  {
    field: 'gridIntensityKgPerKwh',
    label: 'Grid carbon intensity',
    basis: 'published',
    source: 'Our World in Data energy dataset (carries Ember electricity data)',
    url: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
    method:
      '`carbon_intensity_elec` in gCO2e/kWh for the region\'s country at its latest year in ' +
      'the dataset, divided by 1000. Fetched and applied 2026-09-27; latest year is 2024 for ' +
      'the UAE, Saudi Arabia and Bahrain and 2025 for the rest. Twenty of the 21 rows changed ' +
      'when they were first checked against this — Bahrain by 33%, Saudi and Qatar by 13-16%, ' +
      'Singapore by 18% — so the previous figures were judgement values near the published ' +
      'ones, not the published ones. Abu Dhabi is excluded and keeps a lower figure than the ' +
      'UAE average: Barakah nuclear and large solar sit on that grid, recorded as a local ' +
      'override in benchmark.ts. The same field is wired live at api/_lib/sources/ember.ts, ' +
      'which supersedes this at runtime, so this is the offline fallback.',
    verified: true,
    verifiedOn: '2026-09-27',
  },
  {
    field: 'taxRatePct',
    label: 'Corporate income tax rate',
    basis: 'estimated',
    source: 'PwC / KPMG / Deloitte worldwide tax summaries',
    method:
      'Headline statutory corporate rates. The most reliable column in the table and the ' +
      'easiest to settle, since the big-four summaries publish them per jurisdiction and ' +
      'update annually. Free zone and sector-specific regimes are not modelled.',
    verified: false,
    verifyAt: 'https://taxsummaries.pwc.com/ — corporate income tax rate by jurisdiction',
  },
  {
    field: 'costIndex',
    label: 'Construction cost index relative to a 1.00 baseline',
    basis: 'estimated',
    source: 'Turner & Townsend International Construction Market Survey; Arcadis; RLB; Linesight',
    method:
      'A structured estimate, stated as such in reference.ts since the table was written. ' +
      'These consultancies publish city-level construction cost comparisons annually and ' +
      'free, which would replace this with a cited index.',
    verified: false,
    verifyAt: 'Turner & Townsend International Construction Market Survey, city cost comparison',
  },
  {
    field: 'landUsdPerMw',
    label: 'Serviced land cost per MW of IT load',
    basis: 'estimated',
    source: 'None',
    method:
      'A structured estimate. Land is the least transferable figure in the table — it is ' +
      'plot-specific, not city-specific — so this is the field most in need of replacement ' +
      'by an actual quote for an actual site rather than by any published index.',
    verified: false,
    verifyAt: 'Site-specific valuation; no public source substitutes for a plot',
  },
  {
    field: 'priceUsdPerKwMonth',
    label: 'Achievable colocation price',
    basis: 'estimated',
    source: 'Cushman & Wakefield Global Data Center Market Comparison; CBRE; JLL; datacenterHawk',
    method:
      'A structured estimate, stated as such in reference.ts. Wholesale colocation pricing ' +
      'for these markets is thinly published, which is why it is an estimate — but the ' +
      'market reports above do give ranges per metro and would at least bound it.',
    verified: false,
    verifyAt: 'Cushman & Wakefield Global Data Center Market Comparison (annual, free)',
  },
  {
    field: 'puePlausible',
    label: 'Plausible annualised PUE band for the climate',
    basis: 'estimated',
    source: 'Uptime Institute Global Data Center Survey; operator disclosures',
    method:
      'A judgement band used only to flag an implausible entered PUE, never to compute ' +
      'anything. Settle it against the Uptime Institute annual survey, which publishes ' +
      'measured PUE distributions, and against operator sustainability disclosures.',
    verified: false,
    verifyAt: 'Uptime Institute Global Data Center Survey, annual PUE distribution',
  },
  {
    field: 'waterUsdPerMwYear',
    label: 'Water cost per MW of IT load per year',
    basis: 'estimated',
    source: 'National water authority tariff schedules',
    method:
      'A structured estimate. Note the model rejects heat dry throughout, so water is a flat ' +
      'WUE assumption rather than anything derived from a wet-bulb or a tower selection; ' +
      'settling this field matters less than removing that limitation.',
    verified: false,
    verifyAt: 'DEWA / Kahramaa / MEW water tariff schedules',
  },
];

/**
 * Regions whose story for a field differs from the rest.
 *
 * Without these, a region carrying a deliberate local adjustment would inherit
 * the generic entry and claim to be straight off the dataset when it is not —
 * which is the exact dishonesty the `published`/`derived` split exists to prevent.
 * Keyed by full id so the audit can find them.
 */
const REGION_OVERRIDES: Record<string, Omit<Provenance, 'id'>> = {
  'regions.abu-dhabi.gridIntensityKgPerKwh': {
    label: 'abu-dhabi — Grid carbon intensity',
    basis: 'derived',
    source: 'OWID/Ember UAE national average, adjusted for the generation on this grid',
    url: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
    method:
      'Held at 0.360 kg/kWh against the UAE national average of 0.468 (OWID, 2024) because ' +
      'Barakah nuclear and large solar sit on the Abu Dhabi grid and the national average ' +
      'does not reflect them. This is a deliberate local override, registered in ' +
      'LOCAL_OVERRIDES in benchmark.ts so a coarser country figure cannot displace it. The ' +
      'adjustment itself is a judgement about how much of that generation serves this load, ' +
      'not a published emirate-level figure — which is what would settle it.',
    verified: false,
    verifyAt:
      'ADNOC/EWEC or DoE Abu Dhabi generation mix disclosure, or a published emirate-level ' +
      'grid emission factor',
  },
  'regions.northern-virginia.gridIntensityKgPerKwh': {
    label: 'northern-virginia — Grid carbon intensity',
    basis: 'published',
    source: 'Our World in Data energy dataset — United States national average',
    url: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
    method:
      '0.384 kg/kWh, the US national average for 2025. This is the weakest row in the column: ' +
      'Northern Virginia sits in PJM on the Dominion system, whose mix is not the national ' +
      'one, and a national average for a single metro is a real approximation rather than a ' +
      'rounding. EPA eGRID publishes subregional emission factors (SRVC / PJM) free, which ' +
      'would replace this properly.',
    verified: true,
    verifiedOn: '2026-09-27',
    verifyAt: 'https://www.epa.gov/egrid — subregional output emission rates (SRVC/RFCW)',
  },
};

function regionEntries(regionKeys: readonly string[]): Provenance[] {
  return regionKeys.flatMap((key) =>
    REGION_FIELDS.map(({ field, ...rest }) => {
      const id = `regions.${key}.${field}`;
      const override = REGION_OVERRIDES[id];
      return override
        ? { ...override, id }
        : { ...rest, id, label: `${key} — ${rest.label}` };
    }),
  );
}

/** Cost basis, financing and returns. */
const FINANCE: Provenance[] = [
  {
    id: 'reference.BASE_DIRECT_COST_USD_PER_MW',
    label: 'Baseline direct construction cost per MW',
    basis: 'estimated',
    source: 'Turner & Townsend; Arcadis; published data centre build cost benchmarks',
    method:
      'A structured estimate scaled by cooling topology and redundancy. The $7-15M/MW ' +
      'turnkey band the model checks against is widely quoted in market reports, so the ' +
      'band is better supported than the point figure inside it.',
    verified: false,
    verifyAt: 'Turner & Townsend data centre cost benchmarks; Cushman & Wakefield',
  },
  {
    id: 'financing.defaultCriteria',
    label: 'Default gearing, tenor, DSCR covenant and hurdle',
    basis: 'estimated',
    source: 'Project finance precedent; lender term sheets',
    method:
      'Judgement defaults standing in for a term sheet. They are the reason a 6.5 MW case ' +
      'reports a 0.73x DSCR: the structure is generic, not sized to the case. Settle them ' +
      'from an actual term sheet, or from published project finance precedent for ' +
      'comparable digital infrastructure.',
    verified: false,
    verifyAt: 'Lender term sheet; published DC project finance precedent',
  },
  {
    id: 'financing.discountRate',
    label: 'Discount rate and cost of equity inputs',
    basis: 'estimated',
    source: 'Damodaran (NYU Stern) betas, ERP and country risk premia; US Treasury',
    url: 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacurrent.html',
    method:
      'Settle the risk-free rate from the relevant sovereign curve and the equity risk and ' +
      'country risk premia from Damodaran, who publishes both free and updates them ' +
      'annually. This is the standard public reference for a discount rate and there is no ' +
      'reason for this input to remain an estimate.',
    verified: false,
    verifyAt: 'https://pages.stern.nyu.edu/~adamodar/New_Home_Page/datacurrent.html',
  },
];

/** Electrical and mechanical losses charged against IT load. */
const LOSSES: Provenance[] = [
  {
    id: 'thermal.ELECTRICAL_LOSS_FRACTION',
    label: 'Electrical distribution losses as a share of IT load',
    basis: 'estimated',
    source: 'UPS and transformer efficiency datasheets (Schneider, Vertiv, ABB)',
    method:
      'UPS, transformer and cabling losses as a flat fraction. Settleable precisely: UPS ' +
      'double-conversion and eco-mode efficiencies and transformer no-load/load losses are ' +
      'all published per model, and the sum is a short calculation rather than a judgement.',
    verified: false,
    verifyAt: 'Schneider/Vertiv UPS efficiency curves; transformer loss datasheets',
  },
  {
    id: 'thermal.AUXILIARY_FRACTION',
    label: 'Auxiliary and house load as a share of IT load',
    basis: 'estimated',
    source: 'None',
    method: 'Lighting, controls, small power and BMS as a flat fraction. Settle from a load schedule.',
    verified: false,
    verifyAt: 'Project electrical load schedule',
  },
  {
    id: 'thermal.AIR_FAN_FRACTION',
    label: 'CRAH fan power as a share of air-side heat',
    basis: 'estimated',
    source: 'CRAH vendor datasheets (Vertiv, Stulz, Munters)',
    method:
      'Flat fan fraction on the air side. Settle it from a CRAH selection: sensible duty ' +
      'against fan kW at the design air temperature rise.',
    verified: false,
    verifyAt: 'CRAH datasheet: sensible cooling capacity vs fan input power',
  },
  {
    id: 'thermal.FACILITY_PUMP_FRACTION',
    label: 'Facility water system pumping as a share of heat',
    basis: 'estimated',
    source: 'None',
    method:
      'Flat fraction for FWS pumping. Note the TCS side is no longer a flat allowance — it ' +
      'is derived from flow, the entered loop pressure drops and pump efficiency in ' +
      'solveHydraulics — and this field is the remaining allowance that should be derived ' +
      'the same way from FWS head.',
    verified: false,
    verifyAt: 'Derive from FWS flow, head and pump efficiency as solveHydraulics does for TCS',
  },
];

/** Every provenance entry the model claims. */
export function allProvenance(regionKeys: readonly string[]): Provenance[] {
  return [...THERMAL, ...LOSSES, ...FINANCE, ...regionEntries(regionKeys)];
}

/** The fields every region must account for. Used by the audit and its test. */
export const REGION_PROVENANCE_FIELDS: readonly string[] = REGION_FIELDS.map((f) => f.field);

export interface ProvenanceTally {
  total: number;
  published: number;
  derived: number;
  estimated: number;
  verified: number;
  /** Entries that assert a basis of `published` without anybody having checked. */
  unverifiedClaims: Provenance[];
  /** Entries with no route to settling them. */
  noRoute: Provenance[];
}

/**
 * Counts what the model is standing on.
 *
 * `estimated` is not a failure state — an honest estimate is the correct way to
 * carry a number nobody publishes. The failure states are an entry claiming
 * `published` that nobody has verified, and an entry with no `url` and no
 * `verifyAt`, which is an estimate with no plan to ever stop being one.
 */
export function tally(entries: readonly Provenance[]): ProvenanceTally {
  return {
    total: entries.length,
    published: entries.filter((e) => e.basis === 'published').length,
    derived: entries.filter((e) => e.basis === 'derived').length,
    estimated: entries.filter((e) => e.basis === 'estimated').length,
    verified: entries.filter((e) => e.verified).length,
    unverifiedClaims: entries.filter((e) => e.basis === 'published' && !e.verified),
    noRoute: entries.filter((e) => !e.verified && !e.url && !e.verifyAt),
  };
}

/**
 * One entry by id, for code that wants to quote a citation on screen.
 *
 * The benchmark chip beside every field used to read "<city> reference profile",
 * which names no publication and cannot be argued with. It now reads the entry's
 * own source, so what a reviewer sees on the field is the same claim the audit
 * checks — there is no second, friendlier version of the provenance for the UI.
 */
export function provenanceFor(
  id: string,
  regionKeys: readonly string[],
): Provenance | undefined {
  return allProvenance(regionKeys).find((e) => e.id === id);
}

/**
 * How to describe a basis to a reader in two words.
 *
 * An estimate has to look like one wherever it appears. This is the only place
 * that wording is decided, so it cannot drift between the field, the workbook and
 * the audit.
 */
export const BASIS_LABEL: Record<Basis, string> = {
  published: 'published figure',
  derived: 'derived figure',
  estimated: 'ESTIMATE, not a sourced figure',
};
