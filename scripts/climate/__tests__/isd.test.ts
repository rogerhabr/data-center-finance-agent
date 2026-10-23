/**
 * Does the climate derivation compute what it says it computes?
 *
 * Every `climate` block in `src/engine/reference.ts` came out of `../isd.ts`. The figures
 * are not ASHRAE's — ASHRAE's design values are licensed and unread here — so there is no
 * authority to check them against. What there is instead is this: the percentile
 * convention proved against a series whose answer can be counted by hand, the parser
 * proved against real NOAA bytes, and `reference.ts` pinned to the derivation manifest so
 * a hand-edited design condition cannot pass unnoticed.
 *
 * The one thing this file deliberately does NOT do is hit the network. A test that needs
 * 48 MB of S3 to say anything is a test that gets skipped. The network path has its own
 * command, `derive-climate.ts --rederive`, which is the real end-to-end check and belongs
 * in a human's hands rather than in CI.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import {
  coldTail,
  derive,
  exceeded,
  FIELDS,
  hoursInYear,
  MISSING,
  parseStationYear,
  QC_FLOOR,
  STATIONS,
} from '../isd.js';
import { compare, readReferenceBlocks, type Manifest } from '../derive-climate.js';

const FIXTURE = join('scripts', 'climate', '__tests__', 'fixtures', '405820-99999-2024.gz');
const MANIFEST = join('scripts', 'climate', 'derived.json');
const REFERENCE = join('src', 'engine', 'reference.ts');

/** A synthetic station-year, as `parseStationYear` would return one. */
function synthetic(temps: number[], year = 2001) {
  const hours = new Map<string, number>();
  temps.forEach((t, i) => {
    // Spread across hours-of-day so diurnal coverage is complete unless a test says not.
    hours.set(`${year}-1-${Math.floor(i / 24) + 1}-${i % 24}`, t);
  });
  return { hours, rows: temps.length };
}

describe('the percentile convention', () => {
  /*
   * 1000 hours at 0.0degC..99.9degC in 0.1degC steps. Every expected answer below is
   * arrived at by counting, not by running the function and recording what came out —
   * which is the difference between a test and a snapshot.
   */
  const ramp = Array.from({ length: 1000 }, (_, i) => i);

  it('puts exactly p% of hours above a cooling percentile', () => {
    for (const [pct, expected, above] of [
      [2, 979, 20],
      [1, 989, 10],
      [0.4, 995, 4],
    ] as const) {
      const got = exceeded(ramp, pct);
      expect(got, `cooling ${pct}%`).toBe(expected);
      // The definition, restated as a measurement: this many hours are strictly warmer.
      expect(ramp.filter((t) => t > got).length, `hours above cooling ${pct}%`).toBe(above);
    }
  });

  it('puts exactly p% of hours below a heating percentile', () => {
    for (const [pct, expected, below] of [
      [0.4, 4, 4],
      [1, 10, 10],
    ] as const) {
      const got = coldTail(ramp, pct);
      expect(got, `heating at ${pct}% cold tail`).toBe(expected);
      expect(ramp.filter((t) => t < got).length, `hours below ${pct}%`).toBe(below);
    }
  });

  /*
   * The mutation this convention is most likely to suffer.
   *
   * `exceeded` is `n - 1 - k`. Written as `n - k` it returns one rank warmer and every
   * cooling design condition in the model shifts with it — a change no ordering check
   * could see, because the block stays monotonic. Pinning the difference means the
   * off-by-one cannot be reintroduced silently.
   */
  it('detects an off-by-one in the warm-tail index', () => {
    const mutated = (asc: readonly number[], pct: number) =>
      asc[Math.max(0, Math.min(asc.length - 1, asc.length - Math.floor((pct / 100) * asc.length)))];
    expect(exceeded(ramp, 2)).toBe(979);
    expect(mutated(ramp, 2)).toBe(980);
    expect(mutated(ramp, 2)).not.toBe(exceeded(ramp, 2));
  });

  it('refuses an empty series rather than returning a number', () => {
    // A missing measurement is not a measurement of zero.
    expect(() => exceeded([], 1)).toThrow(/empty series/);
    expect(() => coldTail([], 1)).toThrow(/empty series/);
  });

  it('holds at the ends, where floor() could walk off the array', () => {
    expect(exceeded([5], 0.4)).toBe(5);
    expect(coldTail([5], 0.4)).toBe(5);
    // 100% of hours exceeded is the coldest reading, not an undefined index.
    expect(exceeded(ramp, 100)).toBe(0);
  });
});

describe('the ISD-Lite parser, on real NOAA bytes', () => {
  const parsed = parseStationYear(readFileSync(FIXTURE));

  it('reads the fixture station-year', () => {
    // Kuwait Intl 2024. Counts, not approximations: if the parser starts dropping rows
    // these move, and a percentile off a short series fails quietly otherwise.
    expect(parsed.rows).toBe(8372);
    expect(parsed.hours.size).toBe(8372);
  });

  it('reads the first observation as tenths of a degree', () => {
    // First line of the file: 2024 01 01 00  157 — 15.7degC, not 157.
    expect(parsed.hours.get('2024-01-01-00')).toBe(157);
  });

  it('observes all 24 hours of the day, which the percentiles assume', () => {
    const hod = new Set([...parsed.hours.keys()].map((k) => Number(k.slice(k.lastIndexOf('-') + 1))));
    expect(hod.size).toBe(24);
  });

  it('derives the pinned block for that single year', () => {
    const d = derive(new Map([[2024, parsed]]));
    expect(d.pooledHours).toBe(8372);
    expect(d.meanCompleteness).toBeCloseTo(0.9531, 4);
    expect({
      heating996C: d.heating996C,
      heating99C: d.heating99C,
      meanC: d.meanC,
      cooling2C: d.cooling2C,
      cooling1C: d.cooling1C,
      cooling04C: d.cooling04C,
    }).toEqual({
      heating996C: 6.3,
      heating99C: 8,
      meanC: 28.5,
      cooling2C: 47.2,
      cooling1C: 48,
      cooling04C: 49,
    });
  });

  /*
   * The sentinel test cannot use the fixture, and finding that out is the point.
   *
   * Kuwait 2024 reports 8372 rows and 8372 valid temperatures — it contains no -9999 at
   * all. Asserting "no sentinel survived parsing" against it therefore passes whether the
   * parser filters them or not, which a mutation proved: replacing the `t === MISSING`
   * guard with a constant that never matches left all 22 tests green. That is a vacuous
   * assertion of exactly the kind this repository has shipped twice.
   *
   * So the sentinel is tested against bytes that actually contain one, gzipped here rather
   * than committed as a second fixture: a fixture is only worth carrying when it holds
   * something real data gives us, and this holds something a synthetic file states more
   * clearly.
   */
  it('drops the missing sentinel instead of averaging it in', () => {
    const lines = [
      // year mo dy hr  temp  dew   slp   dir  spd  sky  p1     p6
      '2010 01 01 00   150    76 10204   320    21     2 -9999 -9999',
      `2010 01 01 01 ${MISSING}    80 -9999   340    15 -9999 -9999 -9999`,
      '2010 01 01 02   250    80 -9999   360    21 -9999 -9999 -9999',
      `2010 01 01 03 ${MISSING}    80 -9999   360    21 -9999 -9999 -9999`,
    ].join('\n');
    const { hours, rows } = parseStationYear(gzipSync(Buffer.from(`${lines}\n`, 'utf8')));

    // All four rows were read; only the two with a temperature were kept.
    expect(rows).toBe(4);
    expect(hours.size).toBe(2);
    expect([...hours.values()].sort((a, b) => a - b)).toEqual([150, 250]);
    expect([...hours.values()]).not.toContain(MISSING);

    // And it must not reach the arithmetic. -9999 tenths is -999.9degC: if one leaked in,
    // the mean would be visibly absurd but the block would still be monotonic, so the
    // ordering check in audit:climate could not see it.
    const d = derive(new Map([[2010, { hours, rows }]]), 0);
    expect(d.meanC).toBe(20);
    expect(d.heating996C).toBe(15);
  });

  it('has a fixture that genuinely contains no missing temperatures', () => {
    // Pinned so the comment above stays true. If a future fixture does carry sentinels,
    // this fails and the synthetic test above is no longer the only coverage.
    expect(parsed.rows).toBe(parsed.hours.size);
  });
});

describe('the QC floor and the dedupe', () => {
  it('admits a year at the floor and drops one below it', () => {
    const atFloor = Math.ceil(QC_FLOOR * hoursInYear(2001));
    const d = derive(
      new Map([
        [2001, synthetic(Array.from({ length: atFloor }, () => 200))],
        [2002, synthetic(Array.from({ length: 100 }, () => 400), 2002)],
      ]),
    );
    expect(d.yearsUsed).toBe(1);
    expect(d.yearsDropped).toEqual([2002]);
    // The dropped year was the hot one. If the floor silently admitted it, this moves.
    expect(d.cooling04C).toBe(20);
    expect(d.perYear[2002].used).toBe(false);
  });

  it('throws rather than reporting a figure when nothing clears the floor', () => {
    expect(() => derive(new Map([[2001, synthetic([200, 210, 220])]]))).toThrow(
      /nothing to take a percentile of/,
    );
  });

  it('collapses a repeated hour instead of double-weighting it', () => {
    // The archive's own merge defect repeats hours for 2005-present. A pool keyed on the
    // hour makes that inherent, and this proves the key is doing it.
    const hours = new Map<string, number>();
    for (let i = 0; i < 9000; i += 1) hours.set(`2006-1-${Math.floor(i / 24) + 1}-${i % 24}`, 200);
    const before = hours.size;
    hours.set('2006-1-1-0', 999); // same hour again, a different reading
    expect(hours.size).toBe(before);
    const d = derive(new Map([[2006, { hours, rows: 9001 }]]));
    expect(d.pooledHours).toBe(before);
  });

  it('counts leap years, so completeness is not overstated every four years', () => {
    expect(hoursInYear(2024)).toBe(8784);
    expect(hoursInYear(2023)).toBe(8760);
    expect(hoursInYear(2000)).toBe(8784);
    expect(hoursInYear(1900)).toBe(8760);
  });
});

describe('reference.ts against the derivation manifest', () => {
  const manifest: Manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  const source = readFileSync(REFERENCE, 'utf8');
  const blocks = readReferenceBlocks(source);

  it('agrees on every value, station and period of record', () => {
    // This is the drift guard. A design condition edited by hand in reference.ts, without
    // re-running the derivation, fails here and names the field.
    expect(compare(manifest, blocks)).toEqual([]);
  });

  it('covers all 21 regions in both', () => {
    expect(STATIONS).toHaveLength(21);
    expect(Object.keys(manifest.regions).sort()).toEqual(STATIONS.map((s) => s.key).sort());
  });

  it('would notice a hand-edited design condition', () => {
    // Mutation-testing the guard itself. A fixture that cannot fail is not a fixture, and
    // this repository has shipped a vacuous assertion twice.
    const tampered = structuredClone(blocks);
    tampered['rabat'].cooling04C += 3.5;
    const findings = compare(manifest, tampered);
    expect(findings).toHaveLength(1);
    expect(findings[0]).toMatch(/rabat\.cooling04C/);
  });

  it('would notice a period of record that no longer matches the figures', () => {
    const tampered = structuredClone(blocks);
    tampered['dammam'].edition = '1995-2024';
    expect(compare(manifest, tampered).join(' ')).toMatch(/dammam.*period of record/s);
  });

  it('would notice a station swapped under the figures', () => {
    const tampered = structuredClone(blocks);
    tampered['abuja'].wmo = '651250';
    expect(compare(manifest, tampered).join(' ')).toMatch(/abuja.*derived from ISD station/s);
  });

  it('records complete diurnal coverage for every region', () => {
    // Percentiles off a series that never observes part of the day are biased rather than
    // noisy, and the figure looks ordinary. Abuja's record is only two years and still
    // sees all 24 hours, which is why its figures are used at all.
    for (const { key } of STATIONS) {
      expect(manifest.regions[key].hoursOfDay, key).toBe(24);
    }
  });

  it('keeps every block monotonic, coldest to hottest', () => {
    for (const { key } of STATIONS) {
      const r = manifest.regions[key];
      for (let i = 1; i < FIELDS.length; i += 1) {
        expect(r[FIELDS[i]], `${key} ${FIELDS[i]} vs ${FIELDS[i - 1]}`).toBeGreaterThanOrEqual(
          r[FIELDS[i - 1]],
        );
      }
    }
  });

  it('states the method in the manifest, so a stale one is identifiable', () => {
    expect(manifest.method.qcFloor).toBe(QC_FLOOR);
    expect(manifest.method.dataset).toMatch(/ISD-Lite/);
    expect(manifest.method.dedupe).toMatch(/year, month, day, hour/);
    // Not ASHRAE. The manifest must not grow into something that looks like a citation.
    expect(manifest.method.dataset).not.toMatch(/ASHRAE/);
  });
});
