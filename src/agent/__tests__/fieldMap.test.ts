import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { FIELD_SECTIONS } from '../../engine/ledger.js';
import { ASKABLE, FIELDS, FIELD_BY_PATH, NOT_ASKED } from '../fieldMap.js';
import { SETTABLE } from '../settable.js';

describe('the navigation map', () => {
  /*
   * The done condition from AGENT_BRIEF.md, invariant 1.
   *
   * A set difference rather than a count, because a count passes while the wrong field is
   * missing. Adding an input to ModelInputs fails this test in the commit that adds it,
   * which is the whole point: the thirty-field table went stale silently for months.
   */
  it('addresses every assumption input the engine reads', () => {
    const sample = defaultInputs('dubai') as unknown as Record<string, Record<string, unknown>>;
    const engineFields = new Set<string>();
    for (const section of FIELD_SECTIONS) {
      for (const key of Object.keys(sample[section] ?? {})) engineFields.add(`${section}.${key}`);
    }
    const mapped = new Set(FIELDS.map((f) => f.path));
    expect([...engineFields].filter((p) => !mapped.has(p))).toEqual([]);
    expect([...mapped].filter((p) => !engineFields.has(p))).toEqual([]);
  });

  it('keeps every field the old table could set, and widens it', () => {
    for (const s of SETTABLE) {
      const f = FIELD_BY_PATH.get(`${s.section}.${s.key}`);
      expect(f, `${s.section}.${s.key} lost`).toBeDefined();
      // The curated phrasing is kept, not replaced by the derived floor.
      for (const phrase of s.phrases) expect(f!.phrases).toContain(phrase);
      expect(f!.name).toBe(s.name);
    }
    /*
     * Strictly wider, not wider by a multiple.
     *
     * This read `> SETTABLE.length * 3` and broke on 30 Dec when twelve criteria fields were
     * CURATED - the map did not shrink, the hand-written table caught up a little, and a test
     * meant to prove the map is wider than the old table failed because the old table improved.
     * A gate that fires when somebody does the right thing teaches people to stop doing it.
     *
     * The multiple was a proxy for "the derived map covers things nobody curated", and the test
     * above proves that exactly - every section key the engine reads is addressed, by set
     * difference rather than by count. What is left for this line to say is only that curating a
     * field does not remove it, which is what the loop above checks, and that the map is not
     * merely the table copied out.
     */
    expect(FIELDS.length).toBeGreaterThan(SETTABLE.length);
  });

  it('excuses only what it says it excuses, and every excuse is a real field', () => {
    for (const path of Object.keys(NOT_ASKED)) expect(FIELD_BY_PATH.has(path)).toBe(true);
    expect(ASKABLE.length).toBe(FIELDS.length - Object.keys(NOT_ASKED).length);
  });

  it('gives every field something to say and something to be called', () => {
    for (const f of FIELDS) {
      expect(f.phrases.length, `${f.path} is unsayable`).toBeGreaterThan(0);
      for (const p of f.phrases) expect(p.trim(), `${f.path} has a blank phrase`).not.toBe('');
      expect(f.name.trim(), `${f.path} is unnameable`).not.toBe('');
    }
  });

  it('gives every option field every one of its values, each sayable', () => {
    for (const f of FIELDS.filter((x) => x.kind === 'option')) {
      const values = Object.keys(f.options ?? {});
      expect(values.length, `${f.path} has no options`).toBeGreaterThan(1);
      for (const v of values) {
        expect(f.options![v].length, `${f.path}=${v} is unsayable`).toBeGreaterThan(0);
      }
    }
  });

  /*
   * The tariff lesson, generalised.
   *
   * "Nine cents" was once written as nine dollars a kilowatt hour because the field was
   * stored as `plain`. Every per-unit suffix now has to resolve to its own unit, so a
   * `UsdPerMwYear` opex line can never again be read as a one-off dollar figure.
   */
  it('reads the longest unit suffix, not the shortest', () => {
    const expected: Record<string, string> = {
      'opex.fixedOpexUsdPerMwYear': 'usd-per-mw-year',
      'opex.landLeaseUsdPerYear': 'usd-per-year',
      'energy.tariffUsdPerKwh': 'usd-per-kwh',
      'energy.carbonPriceUsdPerTon': 'usd-per-ton',
      'energy.gridIntensityKgPerKwh': 'kg-per-kwh',
      'commercial.priceUsdPerKwMonth': 'usd-per-kw-month',
      'cost.shellUsdPerMw': 'usd-per-mw',
      'cost.landUsd': 'usd',
      'technical.rackPressureDropKpa': 'kpa',
      'technical.designDryBulbC': 'celsius',
      'finance.debtTenorYears': 'years',
      'commercial.leaseUpMonths': 'months',
    };
    for (const [path, unit] of Object.entries(expected)) {
      expect(FIELD_BY_PATH.get(path)?.unit, path).toBe(unit);
    }
  });

  it('knows which fields the engine will derive when left alone', () => {
    expect(FIELD_BY_PATH.get('energy.tariffUsdPerKwh')?.nullable).toBe(true);
    expect(FIELD_BY_PATH.get('commercial.priceUsdPerKwMonth')?.nullable).toBe(true);
    expect(FIELD_BY_PATH.get('finance.gearingPct')?.nullable).toBe(false);
  });
});
