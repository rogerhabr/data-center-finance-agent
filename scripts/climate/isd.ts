/**
 * Deriving annual design dry-bulb conditions from NOAA ISD-Lite hourly observations.
 *
 * This is the pipeline that produced every `climate` block in `src/engine/reference.ts`.
 * It exists as committed, runnable code rather than as a description in a provenance
 * entry because "re-derivable in principle" and "re-runnable on demand" are not the same
 * claim, and the first one quietly decays. The provenance entry states the method; this
 * file IS the method, and `__tests__/isd.test.ts` holds it to it.
 *
 * WHY NOAA AND NOT ASHRAE. ASHRAE's climatic design values are licensed commercial data.
 * This repository has no licence to carry them, so it carries figures computed from NOAA's
 * Integrated Surface Database instead — US Government work in the public domain. The
 * percentile DEFINITIONS below are ASHRAE's, which is a different thing from its figures
 * and is not licensable. These numbers will not equal ASHRAE's: different period of record,
 * different QC, and ISD-Lite samples one observation near each hour mark rather than
 * averaging the hour. `scripts/audit-climate.mjs` check 3 refuses to let anything here
 * claim `published`.
 *
 * DEFINITIONS (ASHRAE Handbook of Fundamentals Ch. 14 convention)
 *
 *   cooling at p%    the dry-bulb EXCEEDED p% of the hours in the period, i.e. the
 *                    (100 - p)th percentile of the pooled hourly series
 *   heating at 99.6% the dry-bulb exceeded 99.6% of hours, i.e. the 0.4th percentile
 *   heating at 99%   the dry-bulb exceeded 99% of hours, i.e. the 1st percentile
 *   meanC            the arithmetic mean of every pooled valid hourly dry-bulb
 *
 * Nearest-rank, with no interpolation, so every figure returned is a temperature that was
 * actually observed at that station rather than a weighted blend of two that were.
 */
import { gunzipSync } from 'node:zlib';

/** ISD-Lite's sentinel for a missing reading, in tenths of a degree C. */
export const MISSING = -9999;

/**
 * The share of a year's hours that must carry a valid temperature for that
 * station-year to enter the pool.
 *
 * 0.80 was chosen, and then measured rather than assumed: recomputing Abuja, Lagos and
 * Mumbai at 0.80, 0.60, 0.40, 0.20 and 0 moved no cooling percentile by more than 1.0degC
 * and left most of them identical, so this constant is not carrying the answer. It does
 * move Mumbai's heating tail by 1.6degC, which is the one place the choice shows.
 *
 * What it is really screening out is genuinely sparse early data, not coarser sampling:
 * Lagos 1995-1998 runs 0.2% to 4.5% complete with only four to nine distinct hours of the
 * day ever reported, and percentiles off a series that never observes the hot part of the
 * afternoon are biased, not merely noisy.
 */
export const QC_FLOOR = 0.8;

/** The six fields of a design-condition block, coldest first. */
export const FIELDS = [
  'heating996C',
  'heating99C',
  'meanC',
  'cooling2C',
  'cooling1C',
  'cooling04C',
] as const;

export type Field = (typeof FIELDS)[number];
export type ClimateBlock = Record<Field, number>;

export interface YearQc {
  /** Rows the file contained, including ones with no temperature. */
  rows: number;
  /** Distinct hours carrying a valid temperature, after deduplication. */
  valid: number;
  /** `valid` over the hours in that calendar year. */
  completeness: number;
  /** Distinct hours-of-day observed. Fewer than 24 means a biased diurnal sample. */
  hoursOfDay: number;
  /** Did this year clear `QC_FLOOR`? */
  used: boolean;
}

export interface Derivation extends ClimateBlock {
  /** Pooled hours the percentiles were taken over. */
  pooledHours: number;
  /** Calendar span of the years that cleared the floor, e.g. '1995-2024'. */
  period: string;
  yearsUsed: number;
  yearsDropped: number[];
  /** Mean completeness across the years that were used. */
  meanCompleteness: number;
  /** Distinct hours-of-day across the pooled series. Must be 24 to be unbiased. */
  hoursOfDay: number;
  perYear: Record<number, YearQc>;
}

/** Hours in a calendar year, Gregorian leap rule. */
export function hoursInYear(year: number): number {
  const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  return leap ? 8784 : 8760;
}

/**
 * One ISD-Lite station-year, as a map from hour to temperature in tenths of a degree.
 *
 * Keyed on the hour rather than pushed onto an array because the archive's own
 * NOTICE-ISD-MERGE-ISSUE.TXT admits that station merging sometimes fails for 2005 onward,
 * producing repeated and unsorted rows. A map makes the dedupe inherent: the same hour
 * cannot appear twice no matter how the file is ordered, and sorting happens later over
 * the pooled values, so row order never reaches the arithmetic.
 *
 * ISD-Lite is fixed-width but whitespace-delimited parses it identically, and the field
 * order is year, month, day, hour, air temperature, dew point, sea-level pressure, wind
 * direction, wind speed, sky condition, precip-1h, precip-6h. Only the first five matter
 * here.
 */
export function parseStationYear(gz: Buffer | Uint8Array): {
  hours: Map<string, number>;
  rows: number;
} {
  const text = gunzipSync(gz).toString('utf8');
  const hours = new Map<string, number>();
  let rows = 0;
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    const p = line.trim().split(/\s+/);
    if (p.length < 5) continue;
    rows += 1;
    const t = Number(p[4]);
    if (!Number.isFinite(t) || t === MISSING) continue;
    hours.set(`${p[0]}-${p[1]}-${p[2]}-${p[3]}`, t);
  }
  return { hours, rows };
}

/** The hour-of-day out of a key written by `parseStationYear`. */
function hourOfDay(key: string): number {
  return Number(key.slice(key.lastIndexOf('-') + 1));
}

/**
 * The value EXCEEDED `pct` percent of the hours — the warm tail.
 *
 * `ascending` must be sorted. The index arithmetic is the whole of the definition, so it
 * is written out rather than delegated to a percentile helper whose convention would have
 * to be looked up: `k` hours lie strictly above the answer, and `k` is `pct` percent of
 * the sample, so the answer sits `k` places below the top. Dropping the `- 1` shifts every
 * cooling design condition one rank warmer, which the test proves it detects.
 */
export function exceeded(ascending: readonly number[], pct: number): number {
  const n = ascending.length;
  if (n === 0) throw new Error('exceeded() on an empty series');
  const k = Math.floor((pct / 100) * n);
  const idx = Math.max(0, Math.min(n - 1, n - 1 - k));
  return ascending[idx];
}

/**
 * The value with `pct` percent of hours colder — the cold tail.
 *
 * Heating 99.6% means "exceeded 99.6% of the time", which is the same point in the
 * distribution as "0.4% of hours are colder". Expressing it from the cold end keeps the
 * call site honest about which tail is being asked for.
 */
export function coldTail(ascending: readonly number[], pct: number): number {
  const n = ascending.length;
  if (n === 0) throw new Error('coldTail() on an empty series');
  const idx = Math.max(0, Math.min(n - 1, Math.floor((pct / 100) * n)));
  return ascending[idx];
}

/** Tenths of a degree to degrees, at the one decimal the sources carry. */
function toC(tenths: number): number {
  return Math.round(tenths) / 10;
}

/**
 * Pool a station's years and compute its six design conditions.
 *
 * `years` maps a calendar year to that year's parsed file. A year is admitted whole or not
 * at all: admitting part of one would mean choosing which months, and the seasonal bias
 * that introduces is worse than a shorter record.
 */
export function derive(
  years: Map<number, { hours: Map<string, number>; rows: number }>,
  floor: number = QC_FLOOR,
): Derivation {
  const perYear: Record<number, YearQc> = {};
  const pooled = new Map<string, number>();
  const used: number[] = [];
  const dropped: number[] = [];

  for (const year of [...years.keys()].sort((a, b) => a - b)) {
    const { hours, rows } = years.get(year)!;
    const completeness = hours.size / hoursInYear(year);
    const clears = completeness >= floor;
    perYear[year] = {
      rows,
      valid: hours.size,
      completeness: Number(completeness.toFixed(4)),
      hoursOfDay: new Set([...hours.keys()].map(hourOfDay)).size,
      used: clears,
    };
    if (clears) {
      used.push(year);
      for (const [k, v] of hours) pooled.set(k, v);
    } else {
      dropped.push(year);
    }
  }

  if (pooled.size === 0) {
    throw new Error(
      `no station-year cleared the ${floor} completeness floor, so there is nothing to ` +
        'take a percentile of. Report this rather than lowering the floor silently.',
    );
  }

  const ascending = [...pooled.values()].sort((a, b) => a - b);
  const n = ascending.length;
  const sum = ascending.reduce((acc, t) => acc + t, 0);

  return {
    pooledHours: n,
    period: `${used[0]}-${used[used.length - 1]}`,
    yearsUsed: used.length,
    yearsDropped: dropped,
    meanCompleteness: Number(
      (used.reduce((acc, y) => acc + perYear[y].completeness, 0) / used.length).toFixed(4),
    ),
    hoursOfDay: new Set([...pooled.keys()].map(hourOfDay)).size,
    perYear,
    heating996C: toC(coldTail(ascending, 0.4)),
    heating99C: toC(coldTail(ascending, 1)),
    meanC: toC(sum / n),
    cooling2C: toC(exceeded(ascending, 2)),
    cooling1C: toC(exceeded(ascending, 1)),
    cooling04C: toC(exceeded(ascending, 0.4)),
  };
}

/**
 * The 21 regions and the ISD station each one's conditions are computed from.
 *
 * USAF and WBAN together name the ISD-Lite file, which is `<USAF>-<WBAN>-<year>.gz`.
 * Twenty of these USAF ids are the WMO numbers already in `reference.ts`; Abuja is the
 * exception and the reason is worth carrying next to the id rather than only in the
 * provenance entry.
 */
export const STATIONS: ReadonlyArray<{ key: string; usaf: string; wban: string; note?: string }> = [
  { key: 'abu-dhabi', usaf: '412170', wban: '99999' },
  { key: 'dubai', usaf: '411940', wban: '99999' },
  { key: 'riyadh', usaf: '404370', wban: '99999' },
  { key: 'jeddah', usaf: '410240', wban: '99999' },
  { key: 'dammam', usaf: '404150', wban: '99999' },
  { key: 'doha', usaf: '411700', wban: '99999' },
  { key: 'kuwait-city', usaf: '405820', wban: '99999' },
  { key: 'manama', usaf: '411500', wban: '99999' },
  { key: 'muscat', usaf: '412560', wban: '99999' },
  { key: 'salalah', usaf: '413160', wban: '99999' },
  { key: 'lagos', usaf: '652010', wban: '99999' },
  {
    key: 'abuja',
    usaf: '651125',
    wban: '99999',
    note:
      "NOT the ASHRAE list's 651251, which resolves to no ISD station at all. The other " +
      'candidate, 651250 ABUJA, is a sparse synoptic site carrying 30,268 observations ' +
      'across 24 years whose best year reaches 3,300 and which clears the QC floor in no ' +
      'year whatsoever. 651125 is Nnamdi Azikiwe Intl, the airport serving the city and ' +
      'the right site for a data centre load. It is why Abuja has the shortest record here.',
  },
  { key: 'casablanca', usaf: '601560', wban: '99999' },
  { key: 'rabat', usaf: '601350', wban: '99999' },
  { key: 'kuala-lumpur', usaf: '486500', wban: '99999' },
  { key: 'johor-bahru', usaf: '486790', wban: '99999' },
  { key: 'singapore', usaf: '486980', wban: '99999' },
  { key: 'mumbai', usaf: '430030', wban: '99999' },
  { key: 'dublin', usaf: '039690', wban: '99999' },
  { key: 'frankfurt', usaf: '106370', wban: '99999' },
  { key: 'northern-virginia', usaf: '724030', wban: '93738' },
];

/** First and last calendar year the derivation asks for. */
export const FROM_YEAR = 1995;
export const TO_YEAR = 2024;

/**
 * The AWS Open Data mirror of NOAA's ISD archive.
 *
 * Not `ncei.noaa.gov`, which this sandbox's egress policy refuses with a 403 at CONNECT
 * along with every other non-GitHub host. The mirror is reachable and carries the same
 * files. If this ever stops resolving, check the policy before assuming the dataset moved.
 */
export const BUCKET = 'https://noaa-isd-pds.s3.amazonaws.com';

export function stationYearUrl(usaf: string, wban: string, year: number): string {
  return `${BUCKET}/isd-lite/data/${year}/${usaf}-${wban}-${year}.gz`;
}
