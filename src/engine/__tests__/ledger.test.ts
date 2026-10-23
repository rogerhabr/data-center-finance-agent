import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import {
  emptyLedger,
  entryFor,
  extractEntry,
  handEntry,
  isFieldSection,
  ledgerFromFields,
  recordEntry,
  rodgeEntry,
  tallyLedger,
  writeField,
} from '../ledger.js';
import { populateProject } from '../../agents/populate.js';
import { hydrate } from '../../state.js';
import { changedFields } from '../../autosave.js';
import type { ModelInputs } from '../types.js';

describe('the case ledger', () => {
  it('starts empty on every constructor, and a missing one is backfilled empty rather than left undefined', () => {
    expect(blankInputs().ledger).toEqual({ entries: {} });
    expect(defaultInputs().ledger).toEqual({ entries: {} });
    const legacy = { ...defaultInputs() } as Partial<ModelInputs>;
    delete legacy.ledger;
    expect(withDerivedInputs(legacy as ModelInputs).ledger).toEqual({ entries: {} });
    expect(hydrate(legacy).ledger).toEqual({ entries: {} });
  });

  it('records without mutating, and a path with no entry is null — not an estimate', () => {
    const before = emptyLedger();
    const after = recordEntry(before, 'energy.tariffUsdPerKwh', handEntry('2026-10-14T00:00:00Z'));
    expect(before.entries).toEqual({});
    expect(after.entries['energy.tariffUsdPerKwh']?.agent).toBe('hand');
    expect(entryFor({ ledger: after }, 'energy.tariffUsdPerKwh')?.basis).toBe('estimated');
    expect(entryFor({ ledger: after }, 'finance.gearingPct')).toBeNull();
    expect(tallyLedger({ ledger: after }, ['energy.tariffUsdPerKwh', 'finance.gearingPct'])).toEqual({
      published: 0, derived: 0, estimated: 1, unrecorded: 1,
    });
  });

  it('gives a hand edit and a dictated figure no better basis than an estimate, and says no source was stated', () => {
    expect(handEntry().basis).toBe('estimated');
    expect(handEntry().source).toMatch(/no source stated/);
    expect(rodgeEntry().basis).toBe('estimated');
    expect(rodgeEntry().agent).toBe('rodge');
  });

  it('records a reading with the document, the page and the quote, and only a quoted reading earns published', () => {
    const e = extractEntry({ id: 'utility-tariff', name: 'DEWA tariff.pdf' }, { quote: '38 fils per kWh', page: 2 }, '2026-10-14T00:00:00Z');
    expect(e).toMatchObject({ basis: 'published', agent: 'extract', document: 'utility-tariff', page: 2, quote: '38 fils per kWh' });
    expect(e.source).toBe('DEWA tariff.pdf, page 2: “38 fils per kWh”');
    const unpaged = extractEntry({ id: 'land', name: 'offer.pdf' }, { quote: null, page: null });
    expect(unpaged.source).toBe('offer.pdf');
    expect(unpaged.page).toBeUndefined();
  });

  it('builds from the populator’s field list, dropping fields outside the figure-bearing sections', () => {
    const ledger = ledgerFromFields([
      { path: 'energy.tariffUsdPerKwh', basis: 'estimated', source: 'ADDC schedule, unverified' },
      { path: 'procurement.packages', basis: 'derived', source: 'split from capex' },
    ], '2026-10-14T00:00:00Z');
    expect(Object.keys(ledger.entries)).toEqual(['energy.tariffUsdPerKwh']);
    expect(ledger.entries['energy.tariffUsdPerKwh']).toEqual({
      basis: 'estimated', source: 'ADDC schedule, unverified', agent: 'populate', at: '2026-10-14T00:00:00Z',
    });
    expect(isFieldSection('procurement')).toBe(false);
    expect(isFieldSection('finance')).toBe(true);
  });

  it('is carried by a populated case, one entry per populated figure, with the populator’s own basis', () => {
    const result = populateProject({ projectName: 'Grid test', region: 'abu-dhabi', itLoadMw: 10, liquidSharePct: 70 });
    const figures = result.fields.filter((f) => isFieldSection(f.path.split('.')[0]));
    expect(figures.length).toBeGreaterThan(20);
    for (const f of figures) {
      const entry = entryFor(result.inputs, f.path);
      expect(entry, f.path).not.toBeNull();
      expect(entry?.basis, f.path).toBe(f.basis);
      expect(entry?.agent).toBe('populate');
    }
    // And nothing for a field it did not list.
    expect(entryFor(result.inputs, 'finance.interestRatePct')).toBeNull();
  });

  it('records a hand edit on a figure field, keeps an unchanged write off the ledger, and records nothing for a non-figure section', () => {
    const a = defaultInputs();
    const b = writeField(a, 'finance', 'gearingPct', a.finance.gearingPct + 5);
    expect(b.finance.gearingPct).toBe(a.finance.gearingPct + 5);
    expect(entryFor(b, 'finance.gearingPct')?.agent).toBe('hand');
    expect(a.ledger.entries).toEqual({});
    // An origin is recorded as given.
    const c = writeField(a, 'finance', 'gearingPct', 70, rodgeEntry('2026-10-14T00:00:00Z'));
    expect(entryFor(c, 'finance.gearingPct')).toMatchObject({ agent: 'rodge', at: '2026-10-14T00:00:00Z' });
    // The same value again is not a hand edit over the extractor's entry.
    const read = { ...a, ledger: recordEntry(a.ledger, 'finance.gearingPct', extractEntry({ id: 'lender-terms', name: 't.pdf' }, { quote: '70%', page: 1 })) };
    const same = writeField(read, 'finance', 'gearingPct', read.finance.gearingPct);
    expect(entryFor(same, 'finance.gearingPct')?.agent).toBe('extract');
    // The documents checklist is not a figure.
    const docs = writeField(a, 'documents', 'provided', { land: { name: 'x', at: 'y' } });
    expect(docs.ledger.entries).toEqual({});
  });

  it('is not itself a change in the version history', () => {
    const a = defaultInputs();
    const b = { ...a, ledger: recordEntry(a.ledger, 'finance.gearingPct', handEntry()) };
    expect(changedFields(a, b)).toEqual([]);
    const c = { ...b, finance: { ...b.finance, gearingPct: b.finance.gearingPct + 1 } };
    expect(changedFields(a, c).map((x) => x.path)).toEqual(['finance.gearingPct']);
  });
});
