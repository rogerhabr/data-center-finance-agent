import type { CoolingKey, RedundancyKey, RegionKey } from './types';

export interface RegionProfile {
  key: RegionKey;
  label: string;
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

export const REGIONS: Record<RegionKey, RegionProfile> = {
  dubai: {
    key: 'dubai',
    label: 'Dubai, UAE',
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
  'northern-virginia': {
    key: 'northern-virginia',
    label: 'Northern Virginia, US',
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
  dublin: {
    key: 'dublin',
    label: 'Dublin, Ireland',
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
    label: 'Frankfurt, Germany',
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
  singapore: {
    key: 'singapore',
    label: 'Singapore',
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
    label: 'Mumbai, India',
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
};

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
