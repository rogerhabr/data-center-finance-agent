import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults';
import { DOCUMENTS } from '../documents';
import { changesFromFindings } from '../extraction';
import { FIELD_HINTS, fieldsFor } from '../fieldHints';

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
