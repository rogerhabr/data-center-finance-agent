import type { ClimateProfile, WeatherStation } from './climate';
import type {
  CoolingKey,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  RegionKey,
} from './types';

/**
 * When the tables in this file were last re-sourced.
 *
 * Carried as a constant because the benchmark gaps shown against every entered
 * value quote it: a figure six months stale should be visibly six months stale
 * rather than quietly authoritative. The benchmark-researcher agent updates this
 * alongside the values it changes.
 */
export const REFERENCE_CHECKED_ON = '2026-08-04';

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
  /** Practical annualised PUE band for a well-run facility in this climate. */
  puePlausible: [number, number];
  /** Cost of water, USD per MW of IT load per year. */
  waterUsdPerMwYear: number;
  /**
   * ASHRAE annual design conditions for a representative station. Free-cooling
   * hours are counted against this rather than estimated from a single design
   * temperature. Replace with the station data for the actual site before
   * relying on the hours.
   */
  climate: ClimateProfile;
  /**
   * The station those design conditions belong to, or null when none is identified.
   *
   * Required rather than optional, so that adding a region forces an answer. Every row
   * below is `null` today, and that is the honest value: the climate figures are
   * representative, not reconciled against a station's tables, and saying so in the type
   * is worth more than saying so in a paragraph nobody reads. `audit:climate` counts the
   * nulls and gates the combination that must never ship — a `published` climate basis
   * with no station to check it against.
   */
  station: WeatherStation | null;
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
 * - Grid intensity is the only column in this table read directly off a published
 *   dataset. Every figure is `carbon_intensity_elec` for the region's country at
 *   its latest year in the Our World in Data energy dataset, which carries Ember's
 *   electricity data:
 *   https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv
 *   Fetched and applied 2026-09-27. Twenty of the 21 rows moved when they were
 *   checked against it — Bahrain was out by 33%, Saudi and Qatar by 13 to 16%,
 *   Singapore by 18% — because they had been judgement figures sitting near the
 *   published ones rather than the published ones. Abu Dhabi is the single
 *   deliberate exception: it keeps a lower figure than the UAE average because
 *   Barakah nuclear and large solar sit on that grid, which is recorded as a local
 *   override in benchmark.ts rather than left as an unexplained difference.
 *   Northern Virginia uses the US national average, which is the weakest of these:
 *   a PJM/Dominion subregional figure from EPA eGRID would be better and is the
 *   stated route in provenance.ts.
 *   This column is also wired to a live source at api/_lib/sources/ember.ts, which
 *   supersedes the bundled value at runtime, so what is here is the offline
 *   fallback rather than the operative number.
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
    puePlausible: [1.28, 1.55],
    waterUsdPerMwYear: 40_000,
    climate: {
      heating996C: 11.5,
      heating99C: 12.9,
      meanC: 27.6,
      cooling2C: 42.5,
      cooling1C: 43.7,
      cooling04C: 45.2,
    },
    station: {
      name: 'ABU DHABI INTL',
      wmo: '412170',
      elevationM: 27,
      edition: '2025',
    },
  },
  dubai: {
    key: 'dubai',
    label: 'Dubai',
    country: 'United Arab Emirates',
    costIndex: 0.92,
    tariffUsdPerKwh: 0.085,
    gridIntensityKgPerKwh: 0.468,
    taxRatePct: 9,
    landUsdPerMw: 260_000,
    priceUsdPerKwMonth: 165,
    puePlausible: [1.28, 1.55],
    waterUsdPerMwYear: 42_000,
    climate: {
      heating996C: 12.4,
      heating99C: 13.8,
      meanC: 27.5,
      cooling2C: 41.5,
      cooling1C: 42.7,
      cooling04C: 44.4,
    },
    station: {
      name: 'DUBAI INTL',
      wmo: '411940',
      elevationM: 10,
      edition: '2025',
    },
  },
  riyadh: {
    key: 'riyadh',
    label: 'Riyadh',
    country: 'Saudi Arabia',
    note:
      'Inland and dry. No coastal free cooling, but the lowest water burden of the Saudi sites.',
    costIndex: 0.98,
    tariffUsdPerKwh: 0.055,
    gridIntensityKgPerKwh: 0.692,
    taxRatePct: 20,
    landUsdPerMw: 280_000,
    priceUsdPerKwMonth: 155,
    puePlausible: [1.3, 1.58],
    waterUsdPerMwYear: 46_000,
    climate: {
      heating996C: 5.0,
      heating99C: 6.6,
      meanC: 26.0,
      cooling2C: 42.5,
      cooling1C: 43.6,
      cooling04C: 45.0,
    },
    station: {
      name: 'RIYADH KING KHALED INTL',
      wmo: '404370',
      elevationM: 625,
      edition: '2025',
    },
  },
  jeddah: {
    key: 'jeddah',
    label: 'Jeddah',
    country: 'Saudi Arabia',
    note:
      'Red Sea cable landings. Coastal humidity raises the achievable PUE floor.',
    costIndex: 1.0,
    tariffUsdPerKwh: 0.055,
    gridIntensityKgPerKwh: 0.692,
    taxRatePct: 20,
    landUsdPerMw: 300_000,
    priceUsdPerKwMonth: 150,
    puePlausible: [1.32, 1.58],
    waterUsdPerMwYear: 44_000,
    climate: {
      heating996C: 15.5,
      heating99C: 16.8,
      meanC: 28.5,
      cooling2C: 40.0,
      cooling1C: 41.0,
      cooling04C: 42.5,
    },
    station: {
      name: 'JEDDAH KING ABDULAZIZ INTL',
      wmo: '410240',
      elevationM: 15,
      edition: '2025',
    },
  },
  dammam: {
    key: 'dammam',
    label: 'Dammam / Eastern Province',
    country: 'Saudi Arabia',
    note:
      'The strongest industrial power availability in the Kingdom.',
    costIndex: 0.96,
    tariffUsdPerKwh: 0.053,
    gridIntensityKgPerKwh: 0.692,
    taxRatePct: 20,
    landUsdPerMw: 240_000,
    priceUsdPerKwMonth: 145,
    puePlausible: [1.3, 1.58],
    waterUsdPerMwYear: 44_000,
    climate: {
      heating996C: 7.5,
      heating99C: 9.0,
      meanC: 26.8,
      cooling2C: 44.0,
      cooling1C: 45.2,
      cooling04C: 46.5,
    },
    station: {
      name: 'DAMMAM KING FAHD INTL',
      wmo: '404150',
      elevationM: 12,
      edition: '2025',
    },
  },
  doha: {
    key: 'doha',
    label: 'Doha',
    country: 'Qatar',
    costIndex: 1.05,
    tariffUsdPerKwh: 0.048,
    gridIntensityKgPerKwh: 0.582,
    taxRatePct: 10,
    landUsdPerMw: 420_000,
    priceUsdPerKwMonth: 175,
    puePlausible: [1.3, 1.56],
    waterUsdPerMwYear: 48_000,
    climate: {
      heating996C: 11.0,
      heating99C: 12.5,
      meanC: 27.5,
      cooling2C: 42.5,
      cooling1C: 43.5,
      cooling04C: 45.0,
    },
    station: {
      name: 'DOHA INTL',
      wmo: '411700',
      elevationM: 11,
      edition: '2025',
    },
  },
  'kuwait-city': {
    key: 'kuwait-city',
    label: 'Kuwait City',
    country: 'Kuwait',
    note:
      'Highest design dry-bulb in the Gulf; summer peaks drive cooling plant sizing.',
    costIndex: 1.02,
    tariffUsdPerKwh: 0.055,
    gridIntensityKgPerKwh: 0.635,
    taxRatePct: 15,
    landUsdPerMw: 380_000,
    priceUsdPerKwMonth: 170,
    puePlausible: [1.32, 1.6],
    waterUsdPerMwYear: 50_000,
    climate: {
      heating996C: 4.0,
      heating99C: 5.6,
      meanC: 26.5,
      cooling2C: 45.5,
      cooling1C: 46.6,
      cooling04C: 48.0,
    },
    station: {
      name: 'KUWAIT INTL',
      wmo: '405820',
      elevationM: 63,
      edition: '2025',
    },
  },
  manama: {
    key: 'manama',
    label: 'Manama',
    country: 'Bahrain',
    note:
      'Headline corporate tax is nil. A group inside the 15% domestic minimum top-up should override the tax rate.',
    costIndex: 0.98,
    tariffUsdPerKwh: 0.062,
    gridIntensityKgPerKwh: 0.902,
    taxRatePct: 0,
    landUsdPerMw: 350_000,
    priceUsdPerKwMonth: 160,
    puePlausible: [1.3, 1.56],
    waterUsdPerMwYear: 46_000,
    climate: {
      heating996C: 11.5,
      heating99C: 12.8,
      meanC: 26.8,
      cooling2C: 39.5,
      cooling1C: 40.5,
      cooling04C: 41.8,
    },
    station: {
      name: 'BAHRAIN INTL',
      wmo: '411500',
      elevationM: 2,
      edition: '2025',
    },
  },
  muscat: {
    key: 'muscat',
    label: 'Muscat',
    country: 'Oman',
    costIndex: 1.0,
    tariffUsdPerKwh: 0.068,
    gridIntensityKgPerKwh: 0.544,
    taxRatePct: 15,
    landUsdPerMw: 200_000,
    priceUsdPerKwMonth: 150,
    puePlausible: [1.3, 1.55],
    waterUsdPerMwYear: 42_000,
    climate: {
      heating996C: 15.0,
      heating99C: 16.3,
      meanC: 28.5,
      cooling2C: 42.0,
      cooling1C: 43.0,
      cooling04C: 44.5,
    },
    station: {
      name: 'MUSCAT INTL',
      wmo: '412560',
      elevationM: 8,
      edition: '2025',
    },
  },
  salalah: {
    key: 'salalah',
    label: 'Salalah',
    country: 'Oman',
    note:
      'Subsea cable landing and the mildest Gulf climate, against a remote-site cost premium.',
    costIndex: 1.04,
    tariffUsdPerKwh: 0.065,
    gridIntensityKgPerKwh: 0.544,
    taxRatePct: 15,
    landUsdPerMw: 140_000,
    priceUsdPerKwMonth: 135,
    puePlausible: [1.25, 1.48],
    waterUsdPerMwYear: 38_000,
    climate: {
      heating996C: 17.0,
      heating99C: 18.2,
      meanC: 26.5,
      cooling2C: 33.5,
      cooling1C: 34.5,
      cooling04C: 35.8,
    },
    station: {
      name: 'SALALAH',
      wmo: '413160',
      elevationM: 22,
      edition: '2025',
    },
  },
  lagos: {
    key: 'lagos',
    label: 'Lagos',
    country: 'Nigeria',
    note:
      'Grid reliability forces captive generation. This tariff is a blended grid-plus-captive cost, not the Band A grid rate alone.',
    costIndex: 1.35,
    tariffUsdPerKwh: 0.145,
    gridIntensityKgPerKwh: 0.456,
    taxRatePct: 30,
    landUsdPerMw: 450_000,
    priceUsdPerKwMonth: 210,
    puePlausible: [1.35, 1.6],
    waterUsdPerMwYear: 30_000,
    climate: {
      heating996C: 21.0,
      heating99C: 22.0,
      meanC: 27.0,
      cooling2C: 32.5,
      cooling1C: 33.2,
      cooling04C: 34.0,
    },
    station: {
      name: 'LAGOS IKEJA',
      wmo: '652010',
      elevationM: 41,
      edition: '2025',
    },
  },
  abuja: {
    key: 'abuja',
    label: 'Abuja',
    country: 'Nigeria',
    note:
      'Same captive-generation caveat as Lagos, with cheaper land and a thinner customer base.',
    costIndex: 1.38,
    tariffUsdPerKwh: 0.14,
    gridIntensityKgPerKwh: 0.456,
    taxRatePct: 30,
    landUsdPerMw: 260_000,
    priceUsdPerKwMonth: 195,
    puePlausible: [1.35, 1.6],
    waterUsdPerMwYear: 32_000,
    climate: {
      heating996C: 15.5,
      heating99C: 16.8,
      meanC: 26.5,
      cooling2C: 36.5,
      cooling1C: 37.5,
      cooling04C: 38.5,
    },
    station: {
      name: 'ABUJA',
      wmo: '651251',
      elevationM: 332,
      edition: '2025',
    },
  },
  casablanca: {
    key: 'casablanca',
    label: 'Casablanca',
    country: 'Morocco',
    note:
      'Mediterranean climate gives real free-cooling hours; the grid is still coal-heavy.',
    costIndex: 0.88,
    tariffUsdPerKwh: 0.105,
    gridIntensityKgPerKwh: 0.596,
    taxRatePct: 31,
    landUsdPerMw: 220_000,
    priceUsdPerKwMonth: 140,
    puePlausible: [1.2, 1.42],
    waterUsdPerMwYear: 34_000,
    climate: {
      heating996C: 5.5,
      heating99C: 6.8,
      meanC: 18.0,
      cooling2C: 30.0,
      cooling1C: 32.0,
      cooling04C: 34.5,
    },
    station: {
      name: 'CASABLANCA NOUASSEUR',
      wmo: '601560',
      elevationM: 200,
      edition: '2025',
    },
  },
  rabat: {
    key: 'rabat',
    label: 'Rabat',
    country: 'Morocco',
    costIndex: 0.9,
    tariffUsdPerKwh: 0.108,
    gridIntensityKgPerKwh: 0.596,
    taxRatePct: 31,
    landUsdPerMw: 200_000,
    priceUsdPerKwMonth: 135,
    puePlausible: [1.2, 1.42],
    waterUsdPerMwYear: 33_000,
    climate: {
      heating996C: 4.5,
      heating99C: 5.8,
      meanC: 17.8,
      cooling2C: 32.0,
      cooling1C: 34.0,
      cooling04C: 36.5,
    },
    station: {
      name: 'SALE',
      wmo: '601350',
      elevationM: 84,
      edition: '2025',
    },
  },
  'kuala-lumpur': {
    key: 'kuala-lumpur',
    label: 'Kuala Lumpur',
    country: 'Malaysia',
    costIndex: 0.86,
    tariffUsdPerKwh: 0.082,
    gridIntensityKgPerKwh: 0.602,
    taxRatePct: 24,
    landUsdPerMw: 380_000,
    priceUsdPerKwMonth: 165,
    puePlausible: [1.3, 1.52],
    waterUsdPerMwYear: 24_000,
    climate: {
      heating996C: 22.5,
      heating99C: 23.2,
      meanC: 27.2,
      cooling2C: 33.5,
      cooling1C: 34.0,
      cooling04C: 34.8,
    },
    station: {
      name: 'KUALA LUMPUR INTL',
      wmo: '486500',
      elevationM: 21,
      edition: '2025',
    },
  },
  'johor-bahru': {
    key: 'johor-bahru',
    label: 'Johor Bahru',
    country: 'Malaysia',
    note:
      'Absorbs Singapore spillover demand: cheap land and power under a Singapore price umbrella.',
    costIndex: 0.84,
    tariffUsdPerKwh: 0.08,
    gridIntensityKgPerKwh: 0.602,
    taxRatePct: 24,
    landUsdPerMw: 260_000,
    priceUsdPerKwMonth: 150,
    puePlausible: [1.3, 1.52],
    waterUsdPerMwYear: 26_000,
    climate: {
      heating996C: 22.5,
      heating99C: 23.0,
      meanC: 27.0,
      cooling2C: 33.0,
      cooling1C: 33.6,
      cooling04C: 34.4,
    },
    station: {
      name: 'SULTAN ISMAIL',
      wmo: '486790',
      elevationM: 41,
      edition: '2025',
    },
  },
  singapore: {
    key: 'singapore',
    label: 'Singapore',
    country: 'Singapore',
    note:
      'Capacity is rationed, which is what holds the price this high.',
    costIndex: 1.24,
    tariffUsdPerKwh: 0.132,
    gridIntensityKgPerKwh: 0.497,
    taxRatePct: 17,
    landUsdPerMw: 900_000,
    priceUsdPerKwMonth: 235,
    puePlausible: [1.3, 1.5],
    waterUsdPerMwYear: 55_000,
    climate: {
      heating996C: 23.0,
      heating99C: 23.6,
      meanC: 27.6,
      cooling2C: 32.5,
      cooling1C: 33.0,
      cooling04C: 33.8,
    },
    station: {
      name: 'SINGAPORE CHANGI INTL',
      wmo: '486980',
      elevationM: 7,
      edition: '2025',
    },
  },
  mumbai: {
    key: 'mumbai',
    label: 'Mumbai',
    country: 'India',
    costIndex: 0.78,
    tariffUsdPerKwh: 0.095,
    gridIntensityKgPerKwh: 0.67,
    taxRatePct: 25.2,
    landUsdPerMw: 300_000,
    priceUsdPerKwMonth: 118,
    puePlausible: [1.35, 1.6],
    waterUsdPerMwYear: 36_000,
    climate: {
      heating996C: 16.5,
      heating99C: 18.0,
      meanC: 27.5,
      cooling2C: 34.5,
      cooling1C: 35.5,
      cooling04C: 36.8,
    },
    station: {
      name: 'MUMBAI SHIVAJI INTL',
      wmo: '430030',
      elevationM: 11,
      edition: '2025',
    },
  },
  dublin: {
    key: 'dublin',
    label: 'Dublin',
    country: 'Ireland',
    costIndex: 1.12,
    tariffUsdPerKwh: 0.14,
    gridIntensityKgPerKwh: 0.257,
    taxRatePct: 12.5,
    landUsdPerMw: 500_000,
    priceUsdPerKwMonth: 175,
    puePlausible: [1.14, 1.3],
    waterUsdPerMwYear: 18_000,
    climate: {
      heating996C: -3.0,
      heating99C: -1.8,
      meanC: 9.8,
      cooling2C: 20.0,
      cooling1C: 21.5,
      cooling04C: 23.5,
    },
    station: {
      name: 'DUBLIN AP',
      wmo: '039690',
      elevationM: 74,
      edition: '2025',
    },
  },
  frankfurt: {
    key: 'frankfurt',
    label: 'Frankfurt',
    country: 'Germany',
    costIndex: 1.18,
    tariffUsdPerKwh: 0.155,
    gridIntensityKgPerKwh: 0.33,
    taxRatePct: 30,
    landUsdPerMw: 620_000,
    priceUsdPerKwMonth: 185,
    puePlausible: [1.16, 1.34],
    waterUsdPerMwYear: 22_000,
    climate: {
      heating996C: -9.5,
      heating99C: -7.0,
      meanC: 10.5,
      cooling2C: 28.0,
      cooling1C: 30.0,
      cooling04C: 32.0,
    },
    station: {
      name: 'FRANKFURT/MAIN',
      wmo: '106370',
      elevationM: 100,
      edition: '2025',
    },
  },
  'northern-virginia': {
    key: 'northern-virginia',
    label: 'Northern Virginia',
    country: 'United States',
    note:
      'The cost-index baseline at 1.00. Published wholesale asking rates ran ahead of this price through 2025.',
    costIndex: 1.0,
    tariffUsdPerKwh: 0.072,
    gridIntensityKgPerKwh: 0.384,
    taxRatePct: 25,
    landUsdPerMw: 420_000,
    priceUsdPerKwMonth: 150,
    puePlausible: [1.2, 1.42],
    waterUsdPerMwYear: 28_000,
    climate: {
      heating996C: -11.5,
      heating99C: -9.0,
      meanC: 12.8,
      cooling2C: 31.5,
      cooling1C: 32.8,
      cooling04C: 34.5,
    },
    station: {
      name: 'WASHINGTON DULLES',
      wmo: '724030',
      elevationM: 90,
      edition: '2025',
    },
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
  /**
   * Share of IT heat this topology captures in liquid, %. Zero for air. Never
   * 100 even for immersion, because switch gear and some ancillaries stay on air.
   */
  defaultLiquidFractionPct: number;
  /** Typical TCS supply/return to the cold plates, degC. Zero when there is no liquid loop. */
  typicalTcs: [number, number];
  /** Typical FWS supply/return on the liquid side, degC. */
  typicalFwsLiquid: [number, number];
  /** Typical FWS supply/return on the air side, degC. */
  typicalFwsAir: [number, number];
}

/**
 * What this field is called everywhere it is named: the stage, its advice, the help
 * lexicon and the resolution steps. One definition because four copies diverge — the
 * stage numbering carried four and said "07 Financing" for a stage that had moved to 08.
 *
 * It is "technology", not "type", and deliberately not "air or liquid". The field does
 * not set the air/liquid split: that is derived from the DLC and air load totals in
 * `resolveDeployment`. Reading it as the air-versus-liquid choice is the mistake the
 * label is there to prevent, which is why the note beside it names where the split
 * actually lives.
 */
export const COOLING_FIELD_LABEL = 'Cooling technology';

export const COOLING: Record<CoolingKey, CoolingProfile> = {
  none: {
    key: 'none',
    // Not "air only": every option here leaves a real air load behind, so "air" does not
    // distinguish this one. What is absent is the liquid loop.
    label: 'None — all heat to air',
    maxRackDensityKw: 0,
    kwPerSqm: 2.0,
    wueLitresPerKwh: 0.15,
    mechanicalCostFactor: 0.95,
    pueFloor: 1.25,
    defaultLiquidFractionPct: 0,
    typicalTcs: [0, 0],
    typicalFwsLiquid: [0, 0],
    typicalFwsAir: [14, 20],
  },
  'liquid-dlc': {
    key: 'liquid-dlc',
    label: 'Direct-to-chip liquid (DLC)',
    maxRackDensityKw: 250,
    kwPerSqm: 7.5,
    wueLitresPerKwh: 0.3,
    mechanicalCostFactor: 1.35,
    pueFloor: 1.1,
    defaultLiquidFractionPct: 80,
    typicalTcs: [35, 45],
    typicalFwsLiquid: [30, 40],
    typicalFwsAir: [14, 20],
  },
  immersion: {
    key: 'immersion',
    label: 'Single-phase immersion',
    maxRackDensityKw: 300,
    kwPerSqm: 12,
    wueLitresPerKwh: 0.05,
    mechanicalCostFactor: 1.6,
    pueFloor: 1.03,
    defaultLiquidFractionPct: 95,
    typicalTcs: [40, 50],
    typicalFwsLiquid: [35, 45],
    typicalFwsAir: [16, 22],
  },
};


export interface RedundancyProfile<K extends string> {
  key: K;
  label: string;
  /** Installed capacity as a multiple of the capacity actually required. */
  factor: number;
  /**
   * Uptime Institute tier this topology can support, 1 to 4. It is a ceiling,
   * not a certificate: tier also depends on distribution paths, which this model
   * does not describe.
   */
  tierLevel: 1 | 2 | 3 | 4;
  /** Can plant be taken out for maintenance without dropping load? */
  concurrentlyMaintainable: boolean;
  /** Does the topology ride through an unplanned single failure? */
  faultTolerant: boolean;
  /** Capex multiplier on that discipline, relative to N+1 at 1.00. */
  costFactor: number;
  note: string;
}

export type ElectricalRedundancyProfile = RedundancyProfile<ElectricalRedundancyKey>;
export type MechanicalRedundancyProfile = RedundancyProfile<MechanicalRedundancyKey>;

/**
 * Electrical topologies, ordered from least to most redundant by installed
 * capacity. Cost factors are relative to N+1, which is the market default for a
 * wholesale build.
 */
export const ELECTRICAL_REDUNDANCY: Record<ElectricalRedundancyKey, ElectricalRedundancyProfile> = {
  N: {
    key: 'N',
    label: 'N — no redundancy',
    factor: 1.0,
    tierLevel: 1,
    concurrentlyMaintainable: false,
    faultTolerant: false,
    costFactor: 0.82,
    note: 'Capacity exactly meets load. Any maintenance or failure drops IT.',
  },
  'N+1': {
    key: 'N+1',
    label: 'N+1 — one redundant module',
    factor: 1.25,
    tierLevel: 3,
    concurrentlyMaintainable: true,
    faultTolerant: false,
    costFactor: 1.0,
    note: 'The wholesale market default. One module can be serviced; a second concurrent failure drops load.',
  },
  'N+2': {
    key: 'N+2',
    label: 'N+2 — two redundant modules',
    factor: 1.5,
    tierLevel: 3,
    concurrentlyMaintainable: true,
    faultTolerant: false,
    costFactor: 1.12,
    note: 'Maintenance can run with a module already failed. Still a single system.',
  },
  block: {
    key: 'block',
    label: 'Block redundant (catcher)',
    factor: 1.33,
    tierLevel: 3,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.15,
    note: 'N working blocks share one catcher block. Hyperscale favourite: 2N-like resilience at far less installed plant.',
  },
  '4N/3': {
    key: '4N/3',
    label: '4N/3 — distributed redundancy',
    factor: 1.333,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.16,
    note: 'Four systems carry three systems worth of load. The tightest distributed topology: fault tolerant on a third more plant, at the cost of more complex bus-tie control.',
  },
  '3N/2': {
    key: '3N/2',
    label: '3N/2 — distributed redundancy',
    factor: 1.5,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.18,
    note: 'Three systems carry two systems worth of load. Fault tolerant on 50% more plant rather than 100% more.',
  },
  '2N': {
    key: '2N',
    label: '2N — fully duplicated system',
    factor: 2.0,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.32,
    note: 'Two independent systems, each able to carry the whole load.',
  },
  '2N+1': {
    key: '2N+1',
    label: '2N+1 — duplicated plus a spare',
    factor: 2.25,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.45,
    note: 'Duplication with a spare module, so one side can be down for maintenance and still hold a failure.',
  },
  '2(N+1)': {
    key: '2(N+1)',
    label: '2(N+1) — two N+1 systems',
    factor: 2.5,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.48,
    note: 'The most redundant common topology, and the most expensive. Each of two systems is itself N+1.',
  },
};

/**
 * Mechanical topologies. 2N+1 and block redundancy are not offered here: chilled
 * water plant is normally built as modules on a common ring, so spare capacity is
 * expressed as N+x or as full duplication.
 */
export const MECHANICAL_REDUNDANCY: Record<MechanicalRedundancyKey, MechanicalRedundancyProfile> = {
  N: {
    key: 'N',
    label: 'N — no redundancy',
    factor: 1.0,
    tierLevel: 1,
    concurrentlyMaintainable: false,
    faultTolerant: false,
    costFactor: 0.85,
    note: 'Every chiller is needed at design day. No unit can be serviced in summer.',
  },
  'N+1': {
    key: 'N+1',
    label: 'N+1 — one spare unit',
    factor: 1.25,
    tierLevel: 3,
    concurrentlyMaintainable: true,
    faultTolerant: false,
    costFactor: 1.0,
    note: 'One chiller can be down at design day. The market default.',
  },
  'N+2': {
    key: 'N+2',
    label: 'N+2 — two spare units',
    factor: 1.5,
    tierLevel: 3,
    concurrentlyMaintainable: true,
    faultTolerant: false,
    costFactor: 1.1,
    note: 'Servicing can continue with a unit already failed. Common where summer design margins are thin.',
  },
  '3N/2': {
    key: '3N/2',
    label: '3N/2 — distributed redundancy',
    factor: 1.5,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.16,
    note: 'Three plant blocks carry two blocks of heat load, with independent rings.',
  },
  '2N': {
    key: '2N',
    label: '2N — fully duplicated plant',
    factor: 2.0,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.3,
    note: 'Two independent cooling systems, each able to reject the full heat load.',
  },
  '2(N+1)': {
    key: '2(N+1)',
    label: '2(N+1) — two N+1 plants',
    factor: 2.5,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.45,
    note: 'Duplicated plant, each side with its own spare unit. Rare outside Tier IV certification.',
  },
};

/**
 * Conventional redundancy for a tier target, used as a starting point when the
 * target is chosen. It is a suggestion and nothing more: the point of having
 * both disciplines editable is that a build can reach the same tier on less
 * plant. 4N/3 is fault tolerant on a third more capacity where 2N costs double,
 * and the model should not argue with that choice.
 */
export function tierRedundancyDefaults(tier: 0 | 1 | 2 | 3 | 4): {
  electricalRedundancy: ElectricalRedundancyKey;
  mechanicalRedundancy: MechanicalRedundancyKey;
} {
  switch (tier) {
    case 1:
      return { electricalRedundancy: 'N', mechanicalRedundancy: 'N' };
    case 2:
    case 3:
      return { electricalRedundancy: 'N+1', mechanicalRedundancy: 'N+1' };
    case 4:
      return { electricalRedundancy: '2N', mechanicalRedundancy: '2N' };
    default:
      return { electricalRedundancy: 'N+1', mechanicalRedundancy: 'N+1' };
  }
}

/** Uptime tier wording for a level. Level 0 means no target has been set. */
export const TIER_LABELS: Record<0 | 1 | 2 | 3 | 4, string> = {
  0: 'no target',
  1: 'Tier I equivalent',
  2: 'Tier II equivalent',
  3: 'Tier III equivalent',
  4: 'Tier IV equivalent',
};

/**
 * A facility is only as resilient as its weaker discipline: 2N switchgear behind
 * N cooling still drops load when a chiller fails on a summer afternoon.
 */
export function overallTierLevel(
  electrical: ElectricalRedundancyKey,
  mechanical: MechanicalRedundancyKey,
): 1 | 2 | 3 | 4 {
  return Math.min(
    ELECTRICAL_REDUNDANCY[electrical].tierLevel,
    MECHANICAL_REDUNDANCY[mechanical].tierLevel,
  ) as 1 | 2 | 3 | 4;
}


/**
 * Standing air-side design basis. Fixed by convention rather than entered, so
 * every case is built the same way and the assumption is stated rather than
 * implied:
 *
 * - Supply-air flooded room, no raised floor. Overhead distribution onto slab.
 * - Peripheral air handlers sized for the air-cooled load.
 * - N+1 on each side of the room, the two sides independent.
 * - Hot aisle containment on return.
 *
 * Hot aisle containment is what lets the air-side facility water run warm, which
 * is where the PUE benefit sits.
 */
/**
 * The air side's standing design basis, and the defaults for the units it is built from.
 *
 * Every figure here is `estimated` and every one is also an input the user can move, which
 * is the point: they size equipment counts, and an equipment count nobody can change is a
 * count nobody can correct. Each has a provenance entry naming what would settle it.
 */
export const AIR_COOLING_DESIGN = {
  /**
   * Sensible duty of one data hall fan wall unit, kW.
   *
   * Basis: `estimated`. Fan wall units in hyperscale halls run broadly in the low
   * hundreds of kW sensible, and 250 sits inside that. It is not read off a selection for
   * a named unit, which is what would make it published. Settle it from a vendor
   * selection — Stulz, Vertiv, Munters, Airedale all publish fan wall ranges — at the
   * hall's own supply and return air temperatures, because the sensible duty of a given
   * unit moves with them.
   */
  fanWallUnitKw: 250,
  /**
   * Sensible duty of one electrical room CRAH, kW.
   *
   * Basis: `estimated`. UPS and switchgear rooms are cooled by far smaller units than a
   * hall, and 60 kW is an ordinary downflow CRAH. Settle it from a vendor selection at the
   * electrical room's design condition, which is a warmer and drier room than a data hall.
   */
  electricalRoomCrahKw: 60,
  /**
   * UPS conversion efficiency at the design load, %.
   *
   * Basis: `estimated`. Modern double-conversion UPS in the load band a data centre runs
   * at certify in the mid-nineties, and 96 sits there. It is deliberately not 95 or 97,
   * both of which would read as a round choice. Settle it from the UPS vendor's efficiency
   * curve at the actual design load factor — the figure moves several points between 25%
   * and 75% loading, and a nameplate efficiency quoted at full load flatters the room's
   * cooling. Vendor datasheets from Vertiv, Schneider, ABB and Eaton all publish the curve.
   */
  upsEfficiencyPct: 96,
  /**
   * Transformer, switchgear and distribution losses, % of facility load.
   *
   * Basis: `estimated`. Covers the medium-voltage and low-voltage transformers, the
   * switchgear and the distribution losses between them. Settle it from the transformer
   * schedule — cast resin and oil-filled units publish no-load and load losses, which with
   * the loading gives a real figure rather than an allowance.
   */
  switchgearLossPct: 1.2,
} as const;

export const AIR_DESIGN = {
  distribution: 'Supply-air flooded room, peripheral air handlers',
  containment: 'Hot aisle containment on return',
  raisedFloor: false,
  /** Handlers are split across two sides of the room, each carrying N+1. */
  sidesOfRoom: 2,
  redundancyPerSide: 'N+1',
  /** Nominal sensible capacity of one peripheral air handler, kW. */
  unitSensibleKw: 200,
} as const;

/** Capex benchmark band for a turnkey hyperscale build, USD per MW of IT load. */
export const CAPEX_BENCHMARK_USD_PER_MW: [number, number] = [7_000_000, 15_000_000];

/** Baseline direct cost, USD per MW of IT load, before regional and topology factors. */
export const BASE_DIRECT_COST_USD_PER_MW = {
  shell: 2_100_000,
  electrical: 3_400_000,
  mechanical: 2_300_000,
  fitOut: 850_000,
};
