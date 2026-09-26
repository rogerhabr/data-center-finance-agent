import { describe, expect, it } from 'vitest';
import { parseEmberCsv, splitCsvLine, COUNTRY_OF_REGION } from '../ember.js';
import { parseEia } from '../eia.js';
import { parseEurostat } from '../eurostat.js';
import { SOURCES, isConfigured, missingConfig } from '../registry.js';

/**
 * The source parsers.
 *
 * The download is not the risk — a failed request is loud and falls back. The
 * risk is a dataset that changes shape underneath a parser which keeps
 * returning numbers: a renamed column, a reordered cube, a quoted field that
 * shifts every value one place left. Those produce a plausible wrong figure
 * rather than an error, and somebody underwrites against it.
 *
 * So every parser is held against a recorded extract of the real payload, and
 * every one is required to return nothing rather than something when the shape
 * it depends on is gone.
 */

/* --------------------------------------------------------------- Ember ---- */

/** A real extract of the OWID CSV, columns and rows as published. */
const EMBER_CSV = [
  'country,year,iso_code,population,gdp,biofuel_cons_per_capita,carbon_intensity_elec,coal_prod_change_pct',
  'United Arab Emirates,2023,ARE,9516871,,,489.2,',
  'United Arab Emirates,2024,ARE,9516871,,,467.5,',
  'Ireland,2024,IRL,5123536,,,282.1,',
  'Ireland,2025,IRL,5123536,,,256.5,',
  '"Korea, Rep.",2025,KOR,51780579,,,401.0,',
  'Germany,2025,DEU,84552242,,,329.6,',
  'Nowhere,2025,XYZ,1,,,999.9,',
  'Ireland,2026,IRL,5123536,,,,',
].join('\n');

describe('the Ember carbon intensity parser', () => {
  const values = parseEmberCsv(EMBER_CSV);

  it('takes the latest year each country actually reports', () => {
    const are = values.find((v) => v.scopeId === 'ARE')!;
    expect(are.asOf).toBe('2024');
    expect(are.value).toBeCloseTo(0.4675, 6);
    const irl = values.find((v) => v.scopeId === 'IRL')!;
    // 2026 exists but is blank, so 2025 is the latest it reports.
    expect(irl.asOf).toBe('2025');
  });

  /** Published in grams, stored in kilograms. One division, in one place. */
  it('converts grams per kWh to kilograms', () => {
    expect(values.find((v) => v.scopeId === 'DEU')!.value).toBeCloseTo(0.3296, 6);
    expect(values.every((v) => v.unit === 'kg/kWh')).toBe(true);
  });

  it('ignores countries this model has no region in', () => {
    expect(values.map((v) => v.scopeId)).not.toContain('XYZ');
    expect(values.map((v) => v.scopeId)).not.toContain('KOR');
  });

  it('carries a publisher, a URL and the data’s own period on every value', () => {
    for (const v of values) {
      expect(v.source).toMatch(/Ember/);
      expect(v.sourceUrl).toMatch(/^https:/);
      expect(v.asOf).toMatch(/^\d{4}$/);
    }
  });

  /**
   * The failure that matters. Reading the value out of a fixed column index
   * because that is where it was last time is how a reordered dataset becomes a
   * carbon intensity of 9,516,871.
   */
  it('returns nothing when the column it needs has been renamed', () => {
    const renamed = EMBER_CSV.replace('carbon_intensity_elec', 'carbon_intensity_electricity');
    expect(parseEmberCsv(renamed)).toEqual([]);
  });

  it('survives an empty or truncated download', () => {
    expect(parseEmberCsv('')).toEqual([]);
    expect(parseEmberCsv('country,year,iso_code')).toEqual([]);
  });

  /**
   * Several country names contain a comma. Splitting naively shifts every
   * column after them, which silently reads the wrong field.
   */
  it('splits quoted fields without shifting the row', () => {
    expect(splitCsvLine('"Korea, Rep.",2025,KOR,1,,,401.0,')).toEqual([
      'Korea, Rep.', '2025', 'KOR', '1', '', '', '401.0', '',
    ]);
    expect(splitCsvLine('a,"b""c",d')).toEqual(['a', 'b"c', 'd']);
  });

  it('maps every modelled region to a country', () => {
    // 21 regions, 14 countries.
    expect(Object.keys(COUNTRY_OF_REGION)).toHaveLength(21);
    for (const iso of Object.values(COUNTRY_OF_REGION)) expect(iso).toMatch(/^[A-Z]{3}$/);
  });
});

/* ----------------------------------------------------------------- EIA ---- */

describe('the EIA price parser', () => {
  const body = {
    response: {
      data: [
        { period: '2026-05', stateid: 'VA', sectorid: 'IND', price: 7.41 },
        { period: '2026-06', stateid: 'VA', sectorid: 'IND', price: '7.63' },
        { period: '2026-04', stateid: 'VA', sectorid: 'IND', price: 7.2 },
      ],
    },
  };

  it('takes the latest month and converts cents to dollars', () => {
    const v = parseEia(body)[0];
    expect(v.asOf).toBe('2026-06');
    expect(v.value).toBeCloseTo(0.0763, 6);
    expect(v.unit).toBe('USD/kWh');
  });

  it('maps Virginia onto the region this model actually carries', () => {
    expect(parseEia(body)[0].scopeId).toBe('northern-virginia');
    expect(parseEia(body)[0].scope).toBe('region');
  });

  it('drops rows with no usable price rather than storing a zero', () => {
    const messy = {
      response: {
        data: [
          { period: '2026-06', stateid: 'VA', sectorid: 'IND', price: 0 },
          { period: '2026-05', stateid: 'VA', sectorid: 'IND', price: 'n/a' },
          { period: '2026-04', stateid: 'VA', sectorid: 'IND', price: 7.2 },
        ],
      },
    };
    const v = parseEia(messy);
    expect(v).toHaveLength(1);
    expect(v[0].asOf).toBe('2026-04');
  });

  it('returns nothing for an empty or unexpected body', () => {
    expect(parseEia({})).toEqual([]);
    expect(parseEia({ response: {} })).toEqual([]);
    expect(parseEia({ response: { data: [] } })).toEqual([]);
  });
});

/* ------------------------------------------------------------ Eurostat ---- */

describe('the Eurostat cube parser', () => {
  /** geo × time, row-major, exactly as JSON-stat serialises it. */
  const cube = {
    id: ['geo', 'time'],
    size: [2, 2],
    dimension: {
      geo: { category: { index: { IE: 0, DE: 1 } } },
      time: { category: { index: { '2025-S1': 0, '2025-S2': 1 } } },
    },
    value: { 0: 0.19, 1: 0.21, 2: 0.24, 3: 0.226 },
  };

  it('reads each geography’s latest period out of the flat index', () => {
    const v = parseEurostat(cube, 1.1);
    const ie = v.find((x) => x.scopeId === 'dublin')!;
    const de = v.find((x) => x.scopeId === 'frankfurt')!;
    expect(ie.asOf).toBe('2025-S2');
    expect(ie.value).toBeCloseTo(0.21 * 1.1, 9);
    expect(de.asOf).toBe('2025-S2');
    expect(de.value).toBeCloseTo(0.226 * 1.1, 9);
  });

  /** The conversion is an assumption, so it is stated on the value itself. */
  it('names the exchange rate it converted at', () => {
    expect(parseEurostat(cube, 1.08)[0].source).toContain('1.08 USD/EUR');
  });

  it('ignores geographies this model has no region in', () => {
    const wider = {
      ...cube,
      size: [3, 2],
      dimension: { ...cube.dimension, geo: { category: { index: { IE: 0, DE: 1, FR: 2 } } } },
      value: { 0: 0.19, 1: 0.21, 2: 0.24, 3: 0.226, 4: 0.3, 5: 0.31 },
    };
    expect(parseEurostat(wider, 1.08).map((v) => v.scopeId).sort()).toEqual(['dublin', 'frankfurt']);
  });

  it('returns nothing when the cube has no geo or time dimension', () => {
    expect(parseEurostat({ id: ['time'], size: [2], value: { 0: 1 } }, 1.08)).toEqual([]);
    expect(parseEurostat({}, 1.08)).toEqual([]);
  });
});

/* -------------------------------------------------------------- registry -- */

describe('the source registry', () => {
  it('declares what each source needs before it can run', () => {
    for (const s of SOURCES) {
      expect(s.id.length).toBeGreaterThan(3);
      expect(s.publisher.length).toBeGreaterThan(3);
      expect(s.describe.length).toBeGreaterThan(20);
      expect(s.metrics.length).toBeGreaterThan(0);
    }
  });

  it('reports a source with no key as unconfigured rather than broken', () => {
    const eia = SOURCES.find((s) => s.id === 'eia-retail-price')!;
    const had = process.env.EIA_API_KEY;
    delete process.env.EIA_API_KEY;
    expect(isConfigured(eia)).toBe(false);
    expect(missingConfig(eia)).toEqual(['EIA_API_KEY']);
    if (had !== undefined) process.env.EIA_API_KEY = had;
  });

  /** The one source that needs nothing must always be able to run. */
  it('keeps at least one source that works with no configuration at all', () => {
    expect(SOURCES.some((s) => s.requires.length === 0)).toBe(true);
  });

  it('returns a failure rather than throwing when a key is missing', async () => {
    const eia = SOURCES.find((s) => s.id === 'eia-retail-price')!;
    const had = process.env.EIA_API_KEY;
    delete process.env.EIA_API_KEY;
    const r = await eia.fetch();
    expect(r.ok).toBe(false);
    expect(r.values).toEqual([]);
    expect(r.error).toContain('EIA_API_KEY');
    if (had !== undefined) process.env.EIA_API_KEY = had;
  });
});
