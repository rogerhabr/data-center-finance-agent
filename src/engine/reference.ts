import type { CoolingKey, RedundancyKey, RegionKey } from './types';

export interface RegionProfile {
  key: RegionKey;
  /** City. Shown in the picker. */
  label: string;
  /** Country, used to group the picker. */
  country: string;
  /** Anything a modeller should know before trusting this row. */
  note?: string;
  /** Construction cost multiplier relative to a 1.00 baseline. */
  costIndex: number;
  /** All-in delivered industrial power tariff, USD/kWh. */
  tariffUsdPerKwh: number;
  /** Grid carbon intensity, kg CO2e/kWh. */
  gridIntensityKgPerKwh: number;
  /** Corporate income tax rate, %. */
  taxRatePct: number;
  /** Serviced land, USD per MW of IT load. */
  landUsdPerMw: number;
  /** Achievable colocation price, USD/kW/month. */
  priceUsdPerKwMonth: number;
  /** Design dry-bulb used to sanity-check PUE, degC. */
  designDryBulbC: number;
  /** Practical annualised PUE band for a well-run facility in this climate. */
  puePlausible: [number, number];
  /** Cost of water, USD per MW of IT load per year. */
  waterUsdPerMwYear: number;
}

/**
 * Market reference data. Every value is an editable default, never a market
 * feed: a case is seeded from here only when the user asks for it, and each
 * figure can then be overridden line by line.
 *
 * Sourcing, stated plainly because these numbers move investment decisions.
 *
 * - Tax rates are headline statutory corporate rates and are the most reliable
 *   column here.
 * - Tariffs are all-in delivered large-industrial rates converted to USD. Gulf
 *   tariffs are regulated and well published; the Saudi figure is anchored to
 *   the roughly SAR 0.20/kWh industrial rate reported in late 2025.
 * - Grid intensity follows published national grid averages. The Middle East
 *   regional average was 636 gCO2e/kWh in 2024, which is why the Gulf rows sit
 *   so far above the European ones.
 * - Cost index, land, and achievable colocation price are STRUCTURED ESTIMATES,
 *   not sourced figures. Wholesale colocation pricing for these markets sits
 *   inside paywalled portfolio reports. They are internally consistent with one
 *   another and anchored to the published Northern Virginia and Singapore
 *   reference points, and they should be replaced with a broker quote before
 *   anything is signed.
 *
 * The benchmark-researcher agent in .claude/agents exists to re-source this
 * table with a citation per value.
 */
export const REGIONS: Record<RegionKey, RegionProfile> = {
  'abu-dhabi': {
    key: 'abu-dhabi',
    label: 'Abu Dhabi',
    country: 'United Arab Emirates',
    note:
      'Barakah nuclear plus large solar make this the cleanest Gulf grid.',
    costIndex: 0.94,
    tariffUsdPerKwh: 0.078,
    gridIntensityKgPerKwh: 0.36,
    taxRatePct: 9,
    landUsdPerMw: 240_000,
    priceUsdPerKwMonth: 160,
    designDryBulbC: 46,
    puePlausible: [1.28, 1.55],
    waterUsdPerMwYear: 40_000,
  },
  dubai: {
    key: 'dubai',
    label: 'Dubai',
    country: 'United Arab Emirates',
    costIndex: 0.92,
    tariffUsdPerKwh: 0.085,
    gridIntensityKgPerKwh: 0.42,
    taxRatePct: 9,
    landUsdPerMw: 260_000,
    priceUsdPerKwMonth: 165,
    designDryBulbC: 46,
    puePlausible: [1.28, 1.55],
    waterUsdPerMwYear: 42_000,
  },
  riyadh: {
    key: 'riyadh',
    label: 'Riyadh',
    country: 'Saudi Arabia',
    note:
      'Inland and dry. No coastal free cooling, but the lowest water burden of the Saudi sites.',
    costIndex: 0.98,
    tariffUsdPerKwh: 0.055,
    gridIntensityKgPerKwh: 0.6,
    taxRatePct: 20,
    landUsdPerMw: 280_000,
    priceUsdPerKwMonth: 155,
    designDryBulbC: 45,
    puePlausible: [1.3, 1.58],
    waterUsdPerMwYear: 46_000,
  },
  jeddah: {
    key: 'jeddah',
    label: 'Jeddah',
    country: 'Saudi Arabia',
    note:
      'Red Sea cable landings. Coastal humidity raises the achievable PUE floor.',
    costIndex: 1.0,
    tariffUsdPerKwh: 0.055,
    gridIntensityKgPerKwh: 0.6,
    taxRatePct: 20,
    landUsdPerMw: 300_000,
    priceUsdPerKwMonth: 150,
    designDryBulbC: 42,
    puePlausible: [1.32, 1.58],
    waterUsdPerMwYear: 44_000,
  },
  dammam: {
    key: 'dammam',
    label: 'Dammam / Eastern Province',
    country: 'Saudi Arabia',
    note:
      'The strongest industrial power availability in the Kingdom.',
    costIndex: 0.96,
    tariffUsdPerKwh: 0.053,
    gridIntensityKgPerKwh: 0.6,
    taxRatePct: 20,
    landUsdPerMw: 240_000,
    priceUsdPerKwMonth: 145,
    designDryBulbC: 46,
    puePlausible: [1.3, 1.58],
    waterUsdPerMwYear: 44_000,
  },
  doha: {
    key: 'doha',
    label: 'Doha',
    country: 'Qatar',
    costIndex: 1.05,
    tariffUsdPerKwh: 0.048,
    gridIntensityKgPerKwh: 0.49,
    taxRatePct: 10,
    landUsdPerMw: 420_000,
    priceUsdPerKwMonth: 175,
    designDryBulbC: 45,
    puePlausible: [1.3, 1.56],
    waterUsdPerMwYear: 48_000,
  },
  'kuwait-city': {
    key: 'kuwait-city',
    label: 'Kuwait City',
    country: 'Kuwait',
    note:
      'Highest design dry-bulb in the Gulf; summer peaks drive cooling plant sizing.',
    costIndex: 1.02,
    tariffUsdPerKwh: 0.055,
    gridIntensityKgPerKwh: 0.65,
    taxRatePct: 15,
    landUsdPerMw: 380_000,
    priceUsdPerKwMonth: 170,
    designDryBulbC: 48,
    puePlausible: [1.32, 1.6],
    waterUsdPerMwYear: 50_000,
  },
  manama: {
    key: 'manama',
    label: 'Manama',
    country: 'Bahrain',
    note:
      'Headline corporate tax is nil. A group inside the 15% domestic minimum top-up should override the tax rate.',
    costIndex: 0.98,
    tariffUsdPerKwh: 0.062,
    gridIntensityKgPerKwh: 0.6,
    taxRatePct: 0,
    landUsdPerMw: 350_000,
    priceUsdPerKwMonth: 160,
    designDryBulbC: 42,
    puePlausible: [1.3, 1.56],
    waterUsdPerMwYear: 46_000,
  },
  muscat: {
    key: 'muscat',
    label: 'Muscat',
    country: 'Oman',
    costIndex: 1.0,
    tariffUsdPerKwh: 0.068,
    gridIntensityKgPerKwh: 0.55,
    taxRatePct: 15,
    landUsdPerMw: 200_000,
    priceUsdPerKwMonth: 150,
    designDryBulbC: 44,
    puePlausible: [1.3, 1.55],
    waterUsdPerMwYear: 42_000,
  },
  salalah: {
    key: 'salalah',
    label: 'Salalah',
    country: 'Oman',
    note:
      'Subsea cable landing and the mildest Gulf climate, against a remote-site cost premium.',
    costIndex: 1.04,
    tariffUsdPerKwh: 0.065,
    gridIntensityKgPerKwh: 0.55,
    taxRatePct: 15,
    landUsdPerMw: 140_000,
    priceUsdPerKwMonth: 135,
    designDryBulbC: 34,
    puePlausible: [1.25, 1.48],
    waterUsdPerMwYear: 38_000,
  },
  lagos: {
    key: 'lagos',
    label: 'Lagos',
    country: 'Nigeria',
    note:
      'Grid reliability forces captive generation. This tariff is a blended grid-plus-captive cost, not the Band A grid rate alone.',
    costIndex: 1.35,
    tariffUsdPerKwh: 0.145,
    gridIntensityKgPerKwh: 0.44,
    taxRatePct: 30,
    landUsdPerMw: 450_000,
    priceUsdPerKwMonth: 210,
    designDryBulbC: 33,
    puePlausible: [1.35, 1.6],
    waterUsdPerMwYear: 30_000,
  },
  abuja: {
    key: 'abuja',
    label: 'Abuja',
    country: 'Nigeria',
    note:
      'Same captive-generation caveat as Lagos, with cheaper land and a thinner customer base.',
    costIndex: 1.38,
    tariffUsdPerKwh: 0.14,
    gridIntensityKgPerKwh: 0.44,
    taxRatePct: 30,
    landUsdPerMw: 260_000,
    priceUsdPerKwMonth: 195,
    designDryBulbC: 36,
    puePlausible: [1.35, 1.6],
    waterUsdPerMwYear: 32_000,
  },
  casablanca: {
    key: 'casablanca',
    label: 'Casablanca',
    country: 'Morocco',
    note:
      'Mediterranean climate gives real free-cooling hours; the grid is still coal-heavy.',
    costIndex: 0.88,
    tariffUsdPerKwh: 0.105,
    gridIntensityKgPerKwh: 0.61,
    taxRatePct: 31,
    landUsdPerMw: 220_000,
    priceUsdPerKwMonth: 140,
    designDryBulbC: 32,
    puePlausible: [1.2, 1.42],
    waterUsdPerMwYear: 34_000,
  },
  rabat: {
    key: 'rabat',
    label: 'Rabat',
    country: 'Morocco',
    costIndex: 0.9,
    tariffUsdPerKwh: 0.108,
    gridIntensityKgPerKwh: 0.61,
    taxRatePct: 31,
    landUsdPerMw: 200_000,
    priceUsdPerKwMonth: 135,
    designDryBulbC: 32,
    puePlausible: [1.2, 1.42],
    waterUsdPerMwYear: 33_000,
  },
  'kuala-lumpur': {
    key: 'kuala-lumpur',
    label: 'Kuala Lumpur',
    country: 'Malaysia',
    costIndex: 0.86,
    tariffUsdPerKwh: 0.082,
    gridIntensityKgPerKwh: 0.55,
    taxRatePct: 24,
    landUsdPerMw: 380_000,
    priceUsdPerKwMonth: 165,
    designDryBulbC: 34,
    puePlausible: [1.3, 1.52],
    waterUsdPerMwYear: 24_000,
  },
  'johor-bahru': {
    key: 'johor-bahru',
    label: 'Johor Bahru',
    country: 'Malaysia',
    note:
      'Absorbs Singapore spillover demand: cheap land and power under a Singapore price umbrella.',
    costIndex: 0.84,
    tariffUsdPerKwh: 0.08,
    gridIntensityKgPerKwh: 0.55,
    taxRatePct: 24,
    landUsdPerMw: 260_000,
    priceUsdPerKwMonth: 150,
    designDryBulbC: 34,
    puePlausible: [1.3, 1.52],
    waterUsdPerMwYear: 26_000,
  },
  singapore: {
    key: 'singapore',
    label: 'Singapore',
    country: 'Singapore',
    note:
      'Capacity is rationed, which is what holds the price this high.',
    costIndex: 1.24,
    tariffUsdPerKwh: 0.132,
    gridIntensityKgPerKwh: 0.41,
    taxRatePct: 17,
    landUsdPerMw: 900_000,
    priceUsdPerKwMonth: 235,
    designDryBulbC: 34,
    puePlausible: [1.3, 1.5],
    waterUsdPerMwYear: 55_000,
  },
  mumbai: {
    key: 'mumbai',
    label: 'Mumbai',
    country: 'India',
    costIndex: 0.78,
    tariffUsdPerKwh: 0.095,
    gridIntensityKgPerKwh: 0.71,
    taxRatePct: 25.2,
    landUsdPerMw: 300_000,
    priceUsdPerKwMonth: 118,
    designDryBulbC: 38,
    puePlausible: [1.35, 1.6],
    waterUsdPerMwYear: 36_000,
  },
  dublin: {
    key: 'dublin',
    label: 'Dublin',
    country: 'Ireland',
    costIndex: 1.12,
    tariffUsdPerKwh: 0.14,
    gridIntensityKgPerKwh: 0.29,
    taxRatePct: 12.5,
    landUsdPerMw: 500_000,
    priceUsdPerKwMonth: 175,
    designDryBulbC: 24,
    puePlausible: [1.14, 1.3],
    waterUsdPerMwYear: 18_000,
  },
  frankfurt: {
    key: 'frankfurt',
    label: 'Frankfurt',
    country: 'Germany',
    costIndex: 1.18,
    tariffUsdPerKwh: 0.155,
    gridIntensityKgPerKwh: 0.35,
    taxRatePct: 30,
    landUsdPerMw: 620_000,
    priceUsdPerKwMonth: 185,
    designDryBulbC: 32,
    puePlausible: [1.16, 1.34],
    waterUsdPerMwYear: 22_000,
  },
  'northern-virginia': {
    key: 'northern-virginia',
    label: 'Northern Virginia',
    country: 'United States',
    note:
      'The cost-index baseline at 1.00. Published wholesale asking rates ran ahead of this price through 2025.',
    costIndex: 1.0,
    tariffUsdPerKwh: 0.072,
    gridIntensityKgPerKwh: 0.33,
    taxRatePct: 25,
    landUsdPerMw: 420_000,
    priceUsdPerKwMonth: 150,
    designDryBulbC: 35,
    puePlausible: [1.2, 1.42],
    waterUsdPerMwYear: 28_000,
  },
};

/** Region keys grouped by country, in picker order. */
export const REGION_GROUPS: Array<{ country: string; keys: RegionKey[] }> = Object.values(
  REGIONS,
).reduce<Array<{ country: string; keys: RegionKey[] }>>((groups, region) => {
  const existing = groups.find((g) => g.country === region.country);
  if (existing) existing.keys.push(region.key);
  else groups.push({ country: region.country, keys: [region.key] });
  return groups;
}, []);


export interface CoolingProfile {
  key: CoolingKey;
  label: string;
  /** Maximum rack density the topology supports without redesign, kW. */
  maxRackDensityKw: number;
  /** Deliverable power density in white space, kW per m2. */
  kwPerSqm: number;
  /** Water usage effectiveness, litres per kWh of IT load. */
  wueLitresPerKwh: number;
  /** Mechanical capex multiplier relative to the air-containment baseline. */
  mechanicalCostFactor: number;
  /** PUE floor this topology can realistically achieve. */
  pueFloor: number;
}

export const COOLING: Record<CoolingKey, CoolingProfile> = {
  'air-crac': {
    key: 'air-crac',
    label: 'Air — perimeter CRAC/CRAH',
    maxRackDensityKw: 8,
    kwPerSqm: 1.2,
    wueLitresPerKwh: 0.1,
    mechanicalCostFactor: 0.9,
    pueFloor: 1.45,
  },
  'air-containment': {
    key: 'air-containment',
    label: 'Air — hot/cold aisle containment',
    maxRackDensityKw: 20,
    kwPerSqm: 2.2,
    wueLitresPerKwh: 0.15,
    mechanicalCostFactor: 1.0,
    pueFloor: 1.25,
  },
  evaporative: {
    key: 'evaporative',
    label: 'Indirect evaporative / adiabatic',
    maxRackDensityKw: 25,
    kwPerSqm: 2.6,
    wueLitresPerKwh: 1.6,
    mechanicalCostFactor: 1.05,
    pueFloor: 1.15,
  },
  'liquid-dlc': {
    key: 'liquid-dlc',
    label: 'Direct-to-chip liquid (DLC)',
    maxRackDensityKw: 130,
    kwPerSqm: 7.5,
    wueLitresPerKwh: 0.3,
    mechanicalCostFactor: 1.35,
    pueFloor: 1.1,
  },
  immersion: {
    key: 'immersion',
    label: 'Single-phase immersion',
    maxRackDensityKw: 200,
    kwPerSqm: 12,
    wueLitresPerKwh: 0.05,
    mechanicalCostFactor: 1.6,
    pueFloor: 1.03,
  },
};

export interface RedundancyProfile {
  key: RedundancyKey;
  label: string;
  /** Installed capacity multiplier on critical electrical plant. */
  factor: number;
  /** Nearest Uptime Institute tier equivalence. */
  tier: string;
  concurrentlyMaintainable: boolean;
  faultTolerant: boolean;
  /** Electrical capex multiplier relative to the N+1 baseline. */
  electricalCostFactor: number;
}

export const REDUNDANCY: Record<RedundancyKey, RedundancyProfile> = {
  N: {
    key: 'N',
    label: 'N — no redundancy',
    factor: 1.0,
    tier: 'Tier I equivalent',
    concurrentlyMaintainable: false,
    faultTolerant: false,
    electricalCostFactor: 0.82,
  },
  'N+1': {
    key: 'N+1',
    label: 'N+1 — redundant component',
    factor: 1.25,
    tier: 'Tier III equivalent',
    concurrentlyMaintainable: true,
    faultTolerant: false,
    electricalCostFactor: 1.0,
  },
  '2N': {
    key: '2N',
    label: '2N — redundant system',
    factor: 2.0,
    tier: 'Tier IV equivalent',
    concurrentlyMaintainable: true,
    faultTolerant: true,
    electricalCostFactor: 1.32,
  },
  '2N+1': {
    key: '2N+1',
    label: '2N+1 — redundant system plus spare',
    factor: 2.25,
    tier: 'Tier IV equivalent (enhanced)',
    concurrentlyMaintainable: true,
    faultTolerant: true,
    electricalCostFactor: 1.45,
  },
};

/** Capex benchmark band for a turnkey hyperscale build, USD per MW of IT load. */
export const CAPEX_BENCHMARK_USD_PER_MW: [number, number] = [7_000_000, 15_000_000];

/** Baseline direct cost, USD per MW of IT load, before regional and topology factors. */
export const BASE_DIRECT_COST_USD_PER_MW = {
  shell: 2_100_000,
  electrical: 3_400_000,
  mechanical: 2_300_000,
  fitOut: 850_000,
};
