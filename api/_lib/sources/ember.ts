import { getText, type BenchmarkSource, type LiveValue, type SourceResult } from './types.js';

/**
 * Grid carbon intensity, from Ember by way of Our World in Data.
 *
 * Ember's Yearly Electricity Data is the standard open series for lifecycle
 * carbon intensity of generation, and OWID republishes it as one flat CSV with
 * a stable path — which is what makes it usable from a serverless function
 * without an API key, a quota or a contract.
 *
 * The column is `carbon_intensity_elec`, published in grams of CO2 equivalent
 * per kilowatt-hour. The model stores kilograms, so it is divided by a thousand
 * once, here, rather than at each of the places that reads it.
 *
 * Countries report on different cycles — this fetch has returned 2024 for the
 * UAE and Saudi Arabia against 2025 for Ireland and Germany in the same pull —
 * so the latest year is taken per country and each value carries its own `asOf`
 * rather than the whole set wearing one date.
 */

const URL_CSV = 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv';
const SOURCE = 'Ember — Yearly Electricity Data, via Our World in Data';

/** Every country this model has a region in. Nothing else is parsed. */
export const COUNTRY_OF_REGION: Record<string, string> = {
  'abu-dhabi': 'ARE',
  dubai: 'ARE',
  riyadh: 'SAU',
  jeddah: 'SAU',
  dammam: 'SAU',
  doha: 'QAT',
  'kuwait-city': 'KWT',
  manama: 'BHR',
  muscat: 'OMN',
  salalah: 'OMN',
  lagos: 'NGA',
  abuja: 'NGA',
  casablanca: 'MAR',
  rabat: 'MAR',
  'kuala-lumpur': 'MYS',
  'johor-bahru': 'MYS',
  singapore: 'SGP',
  mumbai: 'IND',
  dublin: 'IRL',
  frankfurt: 'DEU',
  'northern-virginia': 'USA',
};

const WANTED = new Set(Object.values(COUNTRY_OF_REGION));

/**
 * Splits one CSV line, honouring quoted fields.
 *
 * OWID quotes any field containing a comma, and several country names do. A
 * naive split on commas silently shifts every column after such a row, which
 * would read a carbon intensity out of whichever column happened to land there
 * — a wrong number rather than a failure, which is the worst kind.
 */
export function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (quoted) {
      if (ch === '"') {
        if (line[i + 1] === '"') { field += '"'; i += 1; }
        else quoted = false;
      } else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { out.push(field); field = ''; }
    else field += ch;
  }
  out.push(field);
  return out;
}

/**
 * The latest carbon intensity per country, from the raw CSV.
 *
 * Exported so it can be tested against a recorded extract without reaching the
 * network — the parsing is where the risk is, not the download.
 */
export function parseEmberCsv(csv: string): LiveValue[] {
  const lines = csv.split('\n');
  if (lines.length < 2) return [];
  const header = splitCsvLine(lines[0]);
  const iIso = header.indexOf('iso_code');
  const iYear = header.indexOf('year');
  const iValue = header.indexOf('carbon_intensity_elec');
  // A renamed or reordered column must stop the parse, not shift it. Reading
  // position 14 because that is where it was last time is how a dataset change
  // becomes a plausible wrong number.
  if (iIso < 0 || iYear < 0 || iValue < 0) return [];

  const latest = new Map<string, { year: number; value: number }>();
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line) continue;
    // Cheap pre-filter: the vast majority of rows are countries we do not model.
    const row = splitCsvLine(line);
    const iso = row[iIso];
    if (!iso || !WANTED.has(iso)) continue;
    const raw = row[iValue];
    if (!raw) continue;
    const value = Number(raw);
    const year = Number(row[iYear]);
    if (!Number.isFinite(value) || !Number.isFinite(year) || value <= 0) continue;
    const held = latest.get(iso);
    if (!held || year > held.year) latest.set(iso, { year, value });
  }

  return [...latest.entries()].map(([iso, { year, value }]) => ({
    metric: 'gridIntensityKgPerKwh' as const,
    scope: 'country' as const,
    scopeId: iso,
    // Published in grams; the model stores kilograms.
    value: value / 1000,
    unit: 'kg/kWh',
    asOf: String(year),
    source: SOURCE,
    sourceUrl: URL_CSV,
  }));
}

export const emberSource: BenchmarkSource = {
  id: 'ember-carbon-intensity',
  publisher: 'Ember / Our World in Data',
  metrics: ['gridIntensityKgPerKwh'],
  requires: [],
  describe: 'Lifecycle carbon intensity of electricity generation, gCO2e/kWh, latest year per country.',
  async fetch(): Promise<SourceResult> {
    const got = await getText(URL_CSV);
    if (!got.ok) return { ok: false, values: [], error: got.error };
    const values = parseEmberCsv(got.text);
    if (values.length === 0) {
      return {
        ok: false,
        values: [],
        error: 'the dataset downloaded but no carbon intensity column was found — the schema may have changed',
      };
    }
    return { ok: true, values };
  },
};
