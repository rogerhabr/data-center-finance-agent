import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { DOCUMENTS } from '../documents.js';
import { changesFromFindings } from '../extraction.js';
import { FIELD_HINTS, fieldsFor } from '../fieldHints.js';

describe('field hints', () => {
  it('brief the extractor on every field any document settles, and on nothing else', () => {
    const settled = new Set(DOCUMENTS.flatMap((d) => d.settles));
    for (const path of settled) expect(FIELD_HINTS[path], `${path} has no hint`).toBeDefined();
    for (const path of Object.keys(FIELD_HINTS)) expect(settled.has(path), `${path} is hinted but no document settles it`).toBe(true);
  });

  it('carry no figure, so the extractor has no prior', () => {
    for (const [path, h] of Object.entries(FIELD_HINTS)) {
      // A unit may say "1 to 4"; a hint must not say what a typical value is.
      expect(h.hint, path).not.toMatch(/\d/);
      expect(h.label, path).not.toMatch(/\d/);
    }
  });

  it('name fields that exist on the case', () => {
    const inputs = defaultInputs('dubai') as unknown as Record<string, Record<string, unknown>>;
    for (const path of Object.keys(FIELD_HINTS)) {
      const [section, key] = path.split('.');
      expect(key in (inputs[section] ?? {}), path).toBe(true);
    }
  });

  it('assemble a document\'s brief and refuse an unknown document', () => {
    const fields = fieldsFor('utility-tariff');
    expect(fields.map((f) => f.path)).toEqual(['energy.tariffUsdPerKwh', 'energy.tariffEscalationPct']);
    expect(fields[0].unit).toMatch(/kWh/);
    expect(fieldsFor('no-such-document')).toEqual([]);
  });
});

describe('changes from findings', () => {
  it('proposes a change only for a found, finite figure, read back with its evidence', () => {
    const changes = changesFromFindings(
      [
        { path: 'energy.tariffUsdPerKwh', found: true, value: 0.078, unit: 'USD/kWh', quote: '0.078', page: 3 },
        { path: 'energy.tariffEscalationPct', found: false, value: null, unit: null, quote: null, page: null },
        { path: 'finance.gearingPct', found: true, value: Number.NaN, unit: '%', quote: 'x', page: 1 },
      ],
      'DEWA tariff.pdf',
    );
    expect(changes).toHaveLength(1);
    expect(changes[0]).toMatchObject({ section: 'energy', key: 'tariffUsdPerKwh', value: 0.078 });
    expect(changes[0].spoken).toMatch(/page 3 of DEWA tariff\.pdf/);
    expect(changes[0].quiet).toBeUndefined();
  });

  it('names the document alone when there is no page', () => {
    const [c] = changesFromFindings([{ path: 'finance.taxRatePct', found: true, value: 9, unit: '%', quote: '9%', page: null }], 'memo.txt');
    expect(c.spoken).toMatch(/from memo\.txt$/);
  });
});

/*
 * The unit guard, added after the first live run read the DEWA table as 0.38 AED/kWh and
 * Apply would have written 0.38 into a field stored in USD per kWh.
 */
import { unitMismatch } from '../extraction.js';

describe('the unit guard', () => {
  const finding = (path: string, unit: string | null, value = 1): Parameters<typeof unitMismatch>[0] =>
    ({ path, found: true, value, unit, quote: 'q', page: 1 });

  it('refuses the live finding: AED into a USD field', () => {
    const why = unitMismatch(finding('energy.tariffUsdPerKwh', 'AED/kWh', 0.38));
    expect(why).toMatch(/AED\/kWh/);
    expect(why).toMatch(/USD per kWh/);
  });

  it.each([
    ['the stored spelling', 'USD/kWh'],
    ['per instead of a slash', 'USD per kWh'],
    ['a dollar sign', '$/kWh'],
    ['different case and spacing', 'usd / kwh'],
  ])('accepts %s', (_label, unit) => {
    expect(unitMismatch(finding('energy.tariffUsdPerKwh', unit))).toBeNull();
  });

  // "USD cents" is the case that needs the subunit branch: its leading unit is the field's.
  it.each(['fils', 'AED fils', 'US cents per kWh', 'cents/kWh', 'USD cents per kWh', '$ cents'])('refuses a fraction of a currency: %s', (unit) => {
    expect(unitMismatch(finding('energy.tariffUsdPerKwh', unit))).toMatch(/Convert|fraction/);
  });

  it('refuses a finding that states no unit for a field that has one', () => {
    expect(unitMismatch(finding('energy.tariffUsdPerKwh', null))).toMatch(/not stated/);
    expect(unitMismatch(finding('technical.itLoadMw', ''))).toMatch(/not stated/);
  });

  it('accepts a percentage however the time basis is phrased', () => {
    expect(unitMismatch(finding('finance.interestRatePct', '%'))).toBeNull();
    expect(unitMismatch(finding('finance.interestRatePct', 'percent per annum'))).toBeNull();
    expect(unitMismatch(finding('finance.interestRatePct', 'bps'))).not.toBeNull();
  });

  it('refuses a physical unit that is not the field\'s', () => {
    expect(unitMismatch(finding('technical.itLoadMw', 'MVA'))).not.toBeNull();
    expect(unitMismatch(finding('technical.itLoadMw', 'kW'))).not.toBeNull();
    expect(unitMismatch(finding('technical.itLoadMw', 'megawatts'))).toBeNull();
  });

  it('lets a dimensionless field take an unstated or a plain unit, but not a currency or a percentage', () => {
    // Was `technical.pue`, which has no hint now because it is not a field; a hintless
    // path returns null from every branch, so the assertions would have held vacuously.
    expect(unitMismatch(finding('cost.regionalCostIndex', null))).toBeNull();
    expect(unitMismatch(finding('cost.regionalCostIndex', 'ratio'))).toBeNull();
    expect(unitMismatch(finding('technical.phases', 'phases'))).toBeNull();
    expect(unitMismatch(finding('cost.regionalCostIndex', '%'))).not.toBeNull();
    expect(unitMismatch(finding('cost.regionalCostIndex', 'USD'))).not.toBeNull();
  });

  /*
   * Temperature, which only became extractable when PUE stopped being a field: the loop
   * the figure is derived from is what a basis of design actually tabulates.
   *
   * The Fahrenheit case is the one worth having. 32 and 90 are both plausible chilled
   * water figures, so a scale read off the wrong column is not caught by a sanity band —
   * only by the unit. "deg C" and "degrees F" share their leading token, which is all
   * `leadingUnit` reads, so this is checked against the whole string.
   */
  it.each(['°C', 'degC', 'deg C', 'degrees C', 'C', 'celsius', '℃'])(
    'accepts a Celsius loop temperature written as %s',
    (unit) => {
      expect(unitMismatch(finding('technical.fwsLiquidSupplyTempC', unit, 30))).toBeNull();
    },
  );

  it.each(['°F', 'degF', 'deg F', 'degrees F', 'F', 'fahrenheit'])(
    'refuses a loop temperature in Fahrenheit written as %s, and says which scale',
    (unit) => {
      const why = unitMismatch(finding('technical.fwsLiquidSupplyTempC', unit, 86));
      expect(why).toMatch(/Fahrenheit/);
      expect(why).toMatch(/Convert/);
    },
  );

  it('refuses a loop temperature that states a unit of some other dimension', () => {
    expect(unitMismatch(finding('technical.fwsLiquidSupplyTempC', 'kW', 30))).toMatch(/Convert/);
    // Unstated is refused by the general branch, which is the right answer for a figure
    // whose scale cannot be inferred.
    expect(unitMismatch(finding('technical.fwsLiquidSupplyTempC', null, 30))).toMatch(/not stated/);
  });

  it('does not check a field it has no hint for', () => {
    expect(unitMismatch(finding('finance.noSuchField', 'AED'))).toBeNull();
  });

  it('keeps a mismatched finding out of the proposed changes', () => {
    const changes = changesFromFindings(
      [finding('energy.tariffUsdPerKwh', 'AED/kWh', 0.38), finding('technical.constructionMonths', 'months', 18)],
      'DEWA tariff.pdf',
    );
    expect(changes).toHaveLength(1);
    expect(changes[0].key).toBe('constructionMonths');
  });
});

import { applyBlocker } from '../extraction.js';

describe('a document finding for a field the engine derives', () => {
  it('cannot be applied, and says what to set instead', () => {
    const f = { path: 'technical.itLoadMw', found: true, value: 30, unit: 'MW', quote: '30 MW', page: 2 };
    expect(applyBlocker(f)).toMatch(/dlcLoadKw/);
    expect(changesFromFindings([f], 'offer.pdf')).toHaveLength(0);
  });

  /*
   * PUE is the case this guard exists for now, and it had no test.
   *
   * A basis of design states a design PUE, so the extractor will find one and offer it.
   * There is no field to apply it to — and "no such field" is the wrong answer, because it
   * tells the reader the model does not know what PUE is. Mutation-tested: removing the
   * `technical.pue` entry from DERIVED_INPUTS passed the whole suite before this existed.
   */
  it('refuses an extracted design PUE by naming what actually moves it', () => {
    const f = { path: 'technical.pue', found: true, value: 1.25, unit: 'ratio', quote: 'Design PUE 1.25', page: 4 };
    const why = applyBlocker(f);
    expect(why).toMatch(/cannot be applied/);
    // The useful half: where the figure comes from instead.
    expect(why).toMatch(/fwsLiquidSupplyTempC/);
    expect(why).toMatch(/loop temperatures/);
    expect(changesFromFindings([f], 'basis-of-design.pdf')).toHaveLength(0);
  });

  it('is the unit guard for every other field', () => {
    const f = { path: 'energy.tariffUsdPerKwh', found: true, value: 0.38, unit: 'AED/kWh', quote: 'q', page: 1 };
    expect(applyBlocker(f)).toBe(unitMismatch(f));
  });
});
