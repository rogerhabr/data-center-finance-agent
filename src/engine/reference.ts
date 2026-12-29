import type { ClimateProfile, WeatherStation } from './climate.js';
import type {
  CoolingKey,
  StaticCoolingKey,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  RegionKey,
} from './types.js';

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
  /**
   * Practical annualised PUE band for a well-run AIR-COOLED facility in this climate.
   *
   * The air-cooled qualifier is the correction. These bands describe the general
   * population — which is overwhelmingly air-cooled — and they were written to judge an
   * ENTERED design PUE, a user's assumption. There is no entered PUE any more: the figure
   * they now judge is derived from the loop temperatures and the climate, for whatever
   * cooling topology the case specifies, and a cold-plate hall does not belong in the same
   * band as an air-cooled one. Compared directly, 18 of the 21 shipped regions derived a
   * PUE below their own band and none above it — a one-sided disagreement across almost
   * the whole set, which is a miscalibration rather than 18 optimistic designs.
   *
   * Read through `pueBandFor`, which scales the overhead for the deployed liquid share.
   * Never read directly except as that function's air-cooled anchor.
   */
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
 * - Tariffs are all-in delivered large-industrial rates converted to USD. The
 *   Saudi figure is anchored to the roughly SAR 0.20/kWh industrial rate reported
 *   in late 2025.
 *
 *   THIS COLUMN SAID "REGULATED AND WELL PUBLISHED", AND THAT WAS TOO CONFIDENT.
 *   Checked for Dubai on 29 Dec 2026 and what is published is not one delivered
 *   rate. DEWA publishes a SLAB - about 23 fils/kWh to 10,000 kWh a month and
 *   about 38 fils above it - plus a FUEL SURCHARGE reset monthly, 6 fils/kWh for
 *   November and December 2026. Taken together that is roughly 44 fils, about
 *   USD 0.12/kWh, against the 0.085 in this table; a data-centre guide puts an
 *   all-in 5-20 MW Dubai cost at AED 0.33-0.45/kWh including demand charges,
 *   which brackets both. Abu Dhabi's regulator was reported in January 2026 to be
 *   developing a cost-reflective data-centre tariff, still only proposed.
 *
 *   The figures here are NOT moved on that, deliberately. Every source found was
 *   secondary and they disagree about what a large industrial user pays above the
 *   slab, a delivered rate at 10-50 MW is a contracted number rather than a
 *   published one, and energy is the largest operating line in this model - a
 *   20 MW hall at 80% utilisation is about 140 GWh a year, so 0.085 against 0.105
 *   is roughly USD 2.8M a year and can turn a verdict on its own. A figure with
 *   that much leverage does not move on blog arithmetic.
 *
 *   So: treat this column as an ORDER-OF-MAGNITUDE PLANNING FIGURE, not a
 *   delivered rate, and put a utility quote or a real invoice behind any case
 *   that turns on energy cost. The gap is recorded here rather than closed
 *   because somebody with a GDH bill in front of them can settle it in a minute
 *   and nothing on the open web can.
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
      heating996C: 12.2,
      heating99C: 13.9,
      meanC: 28.5,
      cooling2C: 42.8,
      cooling1C: 44.0,
      cooling04C: 45.0,
    },
    station: {
      name: 'ABU DHABI INTL / ZAYED INTL',
      wmo: '412170',
      elevationM: 26.8,
      edition: '1995-2024',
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
      heating996C: 14.0,
      heating99C: 15.0,
      meanC: 29.0,
      cooling2C: 41.0,
      cooling1C: 42.0,
      cooling04C: 43.6,
    },
    station: {
      name: 'DUBAI INTL',
      wmo: '411940',
      elevationM: 10.4,
      edition: '1995-2024',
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
      heating99C: 6.7,
      meanC: 26.6,
      cooling2C: 43.1,
      cooling1C: 44.0,
      cooling04C: 45.0,
    },
    station: {
      name: 'KING KHALED INTL',
      wmo: '404370',
      elevationM: 624.5,
      edition: '1995-2024',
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
      heating996C: 16.4,
      heating99C: 18.0,
      meanC: 29.1,
      cooling2C: 39.0,
      cooling1C: 40.0,
      cooling04C: 41.0,
    },
    station: {
      name: 'KING ABDULAZIZ INTL',
      wmo: '410240',
      elevationM: 14.6,
      edition: '1995-2024',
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
      heating996C: 7.0,
      heating99C: 8.5,
      meanC: 27.3,
      cooling2C: 45.0,
      cooling1C: 46.0,
      cooling04C: 47.0,
    },
    station: {
      name: 'DAMMAM (KING FAHD INT. AIRPORT)',
      wmo: '404150',
      elevationM: 12.0,
      edition: '2004-2024',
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
      heating996C: 12.9,
      heating99C: 14.0,
      meanC: 28.6,
      cooling2C: 42.0,
      cooling1C: 43.0,
      cooling04C: 45.0,
    },
    station: {
      name: 'DOHA INTL',
      wmo: '411700',
      elevationM: 10.7,
      edition: '1996-2024',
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
      heating996C: 4.3,
      heating99C: 6.0,
      meanC: 27.3,
      cooling2C: 46.1,
      cooling1C: 47.0,
      cooling04C: 48.0,
    },
    station: {
      name: 'KUWAIT INTL',
      wmo: '405820',
      elevationM: 62.8,
      edition: '1995-2024',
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
      heating996C: 13.0,
      heating99C: 14.0,
      meanC: 27.6,
      cooling2C: 39.0,
      cooling1C: 40.1,
      cooling04C: 42.0,
    },
    station: {
      name: 'BAHRAIN INTL',
      wmo: '411500',
      elevationM: 1.8,
      edition: '1995-2024',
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
      heating996C: 15.3,
      heating99C: 16.4,
      meanC: 28.5,
      cooling2C: 40.0,
      cooling1C: 41.0,
      cooling04C: 42.5,
    },
    station: {
      name: 'SEEB INTL / MUSCAT INTL',
      wmo: '412560',
      elevationM: 14.6,
      edition: '1996-2024',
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
      heating996C: 18.0,
      heating99C: 19.0,
      meanC: 26.6,
      cooling2C: 32.0,
      cooling1C: 33.0,
      cooling04C: 34.0,
    },
    station: {
      name: 'SALALAH',
      wmo: '413160',
      elevationM: 22.3,
      edition: '1995-2024',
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
      meanC: 27.4,
      cooling2C: 34.0,
      cooling1C: 34.5,
      cooling04C: 35.0,
    },
    station: {
      name: 'MURTALA MUHAMMED',
      wmo: '652010',
      elevationM: 41.1,
      edition: '2009-2024',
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
      heating996C: 18.0,
      heating99C: 19.0,
      meanC: 27.5,
      cooling2C: 37.0,
      cooling1C: 37.0,
      cooling04C: 38.0,
    },
    station: {
      name: 'NNAMDI AZIKIWE INTL',
      wmo: '651125',
      elevationM: 342.3,
      edition: '2023-2024',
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
      heating996C: 3.0,
      heating99C: 4.0,
      meanC: 18.1,
      cooling2C: 32.0,
      cooling1C: 34.0,
      cooling04C: 37.0,
    },
    station: {
      name: 'MOHAMMED V',
      wmo: '601560',
      elevationM: 199.9,
      edition: '2000-2024',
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
      heating996C: 4.0,
      heating99C: 5.6,
      meanC: 17.6,
      cooling2C: 28.0,
      cooling1C: 30.0,
      cooling04C: 33.0,
    },
    station: {
      name: 'RABAT SALE INTL',
      wmo: '601350',
      elevationM: 84.1,
      edition: '2000-2024',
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
      heating996C: 23.0,
      heating99C: 23.0,
      meanC: 27.7,
      cooling2C: 33.0,
      cooling1C: 34.0,
      cooling04C: 34.0,
    },
    station: {
      name: 'KUALA LUMPUR INTL',
      wmo: '486500',
      elevationM: 21.0,
      edition: '2005-2024',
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
      heating996C: 22.0,
      heating99C: 22.0,
      meanC: 26.8,
      cooling2C: 33.0,
      cooling1C: 33.6,
      cooling04C: 34.0,
    },
    station: {
      name: 'SULTAN ISMAIL / SENAI INTL',
      wmo: '486790',
      elevationM: 41.1,
      edition: '2001-2024',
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
      heating996C: 23.4,
      heating99C: 24.0,
      meanC: 27.9,
      cooling2C: 32.2,
      cooling1C: 33.0,
      cooling04C: 33.1,
    },
    station: {
      name: 'SINGAPORE CHANGI INTL',
      wmo: '486980',
      elevationM: 6.7,
      edition: '1995-2024',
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
      heating996C: 17.8,
      heating99C: 19.0,
      meanC: 28.3,
      cooling2C: 34.4,
      cooling1C: 35.0,
      cooling04C: 36.0,
    },
    station: {
      name: 'CHHATRAPATI SHIVAJI MAHARAJ INTL',
      wmo: '430030',
      elevationM: 11.3,
      edition: '2016-2024',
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
      heating996C: -2.7,
      heating99C: -1.3,
      meanC: 9.8,
      cooling2C: 19.6,
      cooling1C: 20.7,
      cooling04C: 22.2,
    },
    station: {
      name: 'DUBLIN',
      wmo: '039690',
      elevationM: 73.8,
      edition: '1995-2024',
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
      heating996C: -8.0,
      heating99C: -5.1,
      meanC: 11.3,
      cooling2C: 28.0,
      cooling1C: 30.0,
      cooling04C: 32.0,
    },
    station: {
      name: 'FRANKFURT MAIN',
      wmo: '106370',
      elevationM: 110.9,
      edition: '1995-2024',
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
      heating996C: -10.6,
      heating99C: -7.8,
      meanC: 13.5,
      cooling2C: 31.7,
      cooling1C: 32.8,
      cooling04C: 33.9,
    },
    station: {
      name: 'WASHINGTON DULLES INTERNATIONAL AP',
      wmo: '724030',
      elevationM: 89.5,
      edition: '1995-2024',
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
   *
   * The same KIND of quantity as `AiPlatform.heatToLiquidPct` — a capture rate — at the
   * coarser grain of a cooling topology rather than a named platform. Distinct from
   * `DeploymentResult.liquidHeatSharePct`, which is an outcome of what was deployed
   * rather than a property of the kit.
   */
  defaultHeatToLiquidPct: number;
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
 * stage numbering carried four and said "09 Financing" for a stage that had moved to 08.
 *
 * It is "technology", not "type", and deliberately not "air or liquid". The field does
 * not set the air/liquid split: that is derived from the DLC and air load totals in
 * `resolveDeployment`. Reading it as the air-versus-liquid choice is the mistake the
 * label is there to prevent, which is why the note beside it names where the split
 * actually lives.
 */
export const COOLING_FIELD_LABEL = 'Cooling technology';

/**
 * The two PUEs, named once each.
 *
 * They are different numbers, not two wordings of one: the annual figure is averaged over
 * the year with the economiser contributing what the climate allows, and the design-day
 * figure is the same plant with the economiser contributing nothing. Energy cost is struck
 * on the first; the plant is sized on the second.
 *
 * Constants because the lexicon imports its terms rather than retyping them, and the one
 * place that retyped a label is the reason these exist. On 2026-10-19 the screen's "Design
 * PUE" box became the derived "PUE, annual", and the lexicon entry, the spoken alias in
 * `explain.ts` and two browser audits were all left naming a box that no longer existed.
 * `help.test.ts` did not catch it: it checks that an entry points at a stage that exists,
 * which stage 03 still did. So Rodge answered "what is power usage effectiveness" with a
 * definition of the design figure and sent the reader to a stage showing the annual one.
 */
export const PUE_ANNUAL_LABEL = 'PUE, annual';

/** As the workbook has always called it — see the Inputs sheet and the thermal block. */
export const PUE_DESIGN_DAY_LABEL = 'PUE at the design day';

/**
 * The fixed profile that supplies a technology's LIQUID path.
 *
 * Identity for the three static technologies. For `hybrid` it is direct-to-chip: the
 * ceiling, the capture rate and the loop temperatures of a hybrid hall are the liquid
 * path's, and only the hall-level scalars are weighted — that weighting happens in
 * `coolingProfile.ts`, not here, so this stays a lookup with no arithmetic in it.
 */
export function liquidPathKey(cooling: CoolingKey): StaticCoolingKey {
  return cooling === 'hybrid' ? 'liquid-dlc' : cooling;
}

export const COOLING: Record<StaticCoolingKey, CoolingProfile> = {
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
    defaultHeatToLiquidPct: 0,
    typicalTcs: [0, 0],
    typicalFwsLiquid: [0, 0],
    typicalFwsAir: [14, 20],
  },
  'liquid-dlc': {
    key: 'liquid-dlc',
    label: 'Liquid cooling — cold plate (DLC)',
    maxRackDensityKw: 250,
    kwPerSqm: 7.5,
    wueLitresPerKwh: 0.3,
    mechanicalCostFactor: 1.35,
    pueFloor: 1.1,
    defaultHeatToLiquidPct: 80,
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
    defaultHeatToLiquidPct: 95,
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
  /**
   * How many working modules the `factor` assumes N is made of, where the arrangement's
   * name does not say.
   *
   * `N+1` does not fix a ratio: one redundant module on four installs 1.25x the
   * requirement, on two it installs 1.5x, on five 1.2x. So the shipped 1.25 is a module
   * count nobody stated, and until this field existed the assumption was invisible — the
   * provenance could only say "depends on how many modules make up N, which the model
   * does not hold". It still does not hold it per case; what it holds now is the figure
   * the constant was struck on, so the arithmetic is checkable and the assumption can be
   * argued with.
   *
   * Null for the x/(x-1) family and for N and 2N, whose names fix the ratio exactly.
   *
   * These counts are NOT consistent with each other, and that is a finding rather than an
   * oversight to be tidied: `N+1` and `N+2` were struck on four modules and `block` on
   * three. Aligning them would move installed plant and capex on every block-redundant
   * case, so it is a decision for the engineer rather than a silent correction.
   */
  assumedModules: number | null;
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
    // The name fixes the ratio: capacity equals requirement whatever N is.
    assumedModules: null,
    tierLevel: 1,
    concurrentlyMaintainable: false,
    faultTolerant: false,
    costFactor: 0.82,
    note: 'Capacity exactly meets load. Any maintenance or failure drops IT.',
  },
  'N+1': {
    key: 'N+1',
    label: 'N+1 — one redundant module',
    // (4 + 1) / 4. Four working modules is what the 1.25 was struck on; on two modules
    // the same arrangement installs 1.5x and on five it installs 1.2x.
    assumedModules: 4,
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
    // (4 + 2) / 4, the same four modules as N+1.
    assumedModules: 4,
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
    /*
     * (4 + 1) / 4. Four working blocks and a catcher, aligned with N+1 and N+2 above on
     * the owner's decision.
     *
     * It was struck on three blocks, 4/3, while N+1 and N+2 were struck on four — an
     * inconsistency nothing stated until `assumedModules` existed. Aligning it took 6.7%
     * off the installed nameplate on a block-redundant case. Measured on the shipped Dubai
     * default: UPS 66.7 -> 62.5 MW, standby 84.2 -> 78.9 MW, incoming capacity
     * 88.6 -> 83.1 MVA.
     *
     * Electrical capex did NOT move, and that is by design rather than an oversight:
     * `costFactor` is a per-arrangement multiple on N+1, not a figure derived from
     * installed capacity — the comment on the distributed family below says so, since
     * N+2 and 3N/2 both install 1.5x and cost 1.12 and 1.18. So this change buys back
     * nameplate, not money. Whether 1.15 is still the right cost for an arrangement that
     * now installs exactly what N+1 installs is a separate question, and one for a BOQ.
     *
     * Block redundancy now installs the SAME multiple as N+1 and differs in topology
     * rather than in capacity, which is the truer statement of what it is: the catcher is
     * a whole spare block able to take over another block's load, so it rides through a
     * failure where N+1's shared spare does not. That difference is carried by
     * `faultTolerant` and `tierLevel`, and priced by `costFactor` — 1.15 against N+1's
     * 1.00 for the extra switchgear, bus ties and paths at equal capacity.
     */
    assumedModules: 4,
    factor: 5 / 4,
    tierLevel: 3,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.15,
    note: 'Four working blocks share one catcher block. Hyperscale favourite: fault tolerance at N+1 installed capacity, paid for in switchgear and paths rather than in plant.',
  },
  /*
   * 6N/5 and 5N/4: the cost factors are FITTED, not sourced, and labelled estimated.
   *
   * The table's cost factors do not follow installed capacity alone — N+2 and 3N/2 both
   * install 1.5x and cost 1.12 and 1.18 — so a new arrangement cannot be read off it.
   * The distributed family is fitted instead, as installed capacity plus a charge per
   * independent system (switchboards, bus ties, paths):
   *
   *   cost = c0 + a*(installed / required) + b*(systems)
   *   4N/3  1.16 = c0 + 1.3333a + 4b
   *   3N/2  1.18 = c0 + 1.5a    + 3b
   *   2N    1.32 = c0 + 2a      + 2b
   *   -> a = 0.36, b = 0.04, c0 = 0.52
   *   5N/4  0.52 + 0.36*1.25 + 0.04*5 = 1.17
   *   6N/5  0.52 + 0.36*1.2  + 0.04*6 = 1.192 -> 1.19
   *
   * Three equations in three unknowns: it fits by construction, nothing validates it,
   * and it inherits the estimates it was fitted to. Replace from a BOQ or vendor quote.
   * Installed capacity is derived exactly: x systems carrying x-1 systems' worth of
   * load install x/(x-1) of the requirement.
   */
  '6N/5': {
    key: '6N/5',
    label: '6N/5 — distributed redundancy',
    // 6 systems carry 5, so the name fixes installed / required at 6/5 exactly.
    assumedModules: null,
    factor: 6 / 5,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.19,
    note: 'Six systems carry five systems worth of load. Fault tolerant on a fifth more plant; the most systems and bus ties of the distributed family. Cost factor ESTIMATED (fitted).',
  },
  '5N/4': {
    key: '5N/4',
    label: '5N/4 — distributed redundancy',
    // 5 systems carry 4, so the name fixes installed / required at 5/4 exactly.
    assumedModules: null,
    factor: 5 / 4,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.17,
    note: 'Five systems carry four systems worth of load. The default arrangement, generators included: fault tolerant on a quarter more plant. Cost factor ESTIMATED (fitted).',
  },
  '4N/3': {
    key: '4N/3',
    label: '4N/3 — distributed redundancy',
    // 4 systems carry 3, so the name fixes installed / required at 4/3 exactly.
    assumedModules: null,
    factor: 4 / 3,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.16,
    note: 'Four systems carry three systems worth of load. The tightest distributed topology: fault tolerant on a third more plant, at the cost of more complex bus-tie control.',
  },
  '3N/2': {
    key: '3N/2',
    label: '3N/2 — distributed redundancy',
    // 3 systems carry 2, so the name fixes installed / required at 3/2 exactly.
    assumedModules: null,
    factor: 3 / 2,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.18,
    note: 'Three systems carry two systems worth of load. Fault tolerant on 50% more plant rather than 100% more.',
  },
  '2N': {
    key: '2N',
    assumedModules: null,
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
    assumedModules: 4,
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
    // 2 x (4 + 1) / 4 = 2.5, the same four modules per side as N+1.
    assumedModules: 4,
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
    // The name fixes the ratio: installed equals the design-day duty whatever N is.
    assumedModules: null,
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
    // (4 + 1) / 4, matching the electrical N+1. Four chillers is what 1.25 was struck
    // on; a four-unit bank is common at this scale but it is an assumption, not the name.
    assumedModules: 4,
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
    // (4 + 2) / 4, the same four units as N+1.
    assumedModules: 4,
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
    // Three blocks carry two, so the name fixes installed / required at 3/2 exactly.
    assumedModules: null,
    factor: 3 / 2,
    tierLevel: 4,
    concurrentlyMaintainable: true,
    faultTolerant: true,
    costFactor: 1.16,
    note: 'Three plant blocks carry two blocks of heat load, with independent rings.',
  },
  '2N': {
    key: '2N',
    label: '2N — fully duplicated plant',
    assumedModules: null,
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
    // 2 x (4 + 1) / 4 = 2.5, the same four units per side.
    assumedModules: 4,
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
    // 5N/4 is the house electrical arrangement at every tier from II up: it is fault
    // tolerant, so it also meets a Tier IV target, on a quarter more plant.
    case 2:
    case 3:
      return { electricalRedundancy: '5N/4', mechanicalRedundancy: 'N+1' };
    case 4:
      return { electricalRedundancy: '5N/4', mechanicalRedundancy: '2N' };
    default:
      return { electricalRedundancy: '5N/4', mechanicalRedundancy: 'N+1' };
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

/**
 * How much of an air-cooled facility's PUE overhead a full cold-plate deployment keeps.
 *
 * The climate bands in `REGIONS` describe the general, largely air-cooled population.
 * A direct-liquid hall removes most of the compressor and fan work for the share of heat
 * it captures, so its plausible band is not the air-cooled one — but it is not a fixed
 * offset either. PUE itself cannot be scaled: subtracting the published gap between the
 * population average and a DLC build from Dubai's 1.28–1.55 gives 0.89–1.16, and a PUE
 * below 1 is not a building. What scales is the OVERHEAD, the part above 1, because that
 * is the facility work being removed.
 *
 * Anchored on two published figures, and checkable by hand:
 *
 *   population average PUE  1.54   overhead 0.54   (Uptime Institute survey, 2025)
 *   full direct-to-chip     1.15   overhead 0.15   (published DLC range 1.10–1.20, mid)
 *   ratio                          0.15 / 0.54 = 0.278
 *
 * A hybrid hall is interpolated on the deployed liquid heat share, the same weighting
 * `coolingProfileFor` already applies to the cooling profile: a hall capturing 64% of its
 * heat to liquid keeps 1 - 0.64 x (1 - 0.278) = 0.538 of the air-cooled overhead.
 *
 * ESTIMATED, and the weaker of the two anchors is the DLC figure: the 1.10–1.20 range is
 * vendor and secondary material, with no site-level metered annual PUE for a liquid-cooled
 * facility found in any climate, and none at all for the Gulf. The population average is a
 * secondary citation of the Uptime survey rather than the survey itself. Both are recorded
 * as unverified with somewhere to settle them.
 *
 * Measured after the change: 20 of 21 regions derive a PUE inside their band and one above
 * it, against 18 below and none above before — two-sided, which is what a calibrated band
 * looks like. The one above is Dublin, where the shipped default air loop runs at 14°C and
 * a Dublin design would run it warmer; the band now surfaces that rather than burying it
 * under a warning on almost every region.
 */
export const DLC_PUE_OVERHEAD_RATIO = 0.278;

/**
 * The plausible annualised PUE band for this climate AND this cooling topology.
 *
 * `liquidHeatSharePct` is the facility-wide share of heat captured to liquid — the
 * deployment's outcome, not the topology's nameplate — so a case that specifies cold
 * plates but puts all its load on air racks is judged as the air-cooled hall it is.
 */
export function pueBandFor(
  region: Pick<RegionProfile, 'puePlausible'>,
  liquidHeatSharePct: number,
): [number, number] {
  const share = Math.max(0, Math.min(1, liquidHeatSharePct / 100));
  const factor = 1 - share * (1 - DLC_PUE_OVERHEAD_RATIO);
  const [lo, hi] = region.puePlausible;
  return [1 + (lo - 1) * factor, 1 + (hi - 1) * factor];
}
