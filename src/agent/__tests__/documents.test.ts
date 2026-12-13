import { describe, expect, it } from 'vitest';
import { populateProject } from '../../agents/populate.js';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import { DOCUMENTS, LIFECYCLE, documentStatus, documentsFor, documentsSettling, missingDocuments, spokenDocumentList } from '../documents.js';

/*
 * The registry is the placeholder layer: every estimate the populator writes must have a
 * document that would settle it, every path it names must exist on the case, and what
 * The agent says about it must carry no digit. Read against the populator's actual output,
 * not a list, so the next estimated field it starts writing fails here until a document
 * is named for it.
 */
describe('the document registry', () => {
  const populated = populateProject({ projectName: 'x', region: 'abu-dhabi', itLoadMw: 10, liquidSharePct: 70 });

  it('names a document for every estimate the populator writes', () => {
    const estimates = populated.fields.filter((f) => f.basis === 'estimated').map((f) => f.path);
    expect(estimates.length).toBeGreaterThan(10);
    for (const path of estimates) {
      expect(documentsSettling(path).length, `${path} has no document that settles it`).toBeGreaterThan(0);
    }
  });

  it('names only fields that exist on the case', () => {
    const inputs = defaultInputs('dubai') as unknown as Record<string, Record<string, unknown>>;
    for (const d of DOCUMENTS) {
      for (const path of d.settles) {
        const [section, key] = path.split('.');
        expect(inputs[section], `${d.id}: no section ${section}`).toBeDefined();
        expect(key in inputs[section], `${d.id}: ${path} is not a field`).toBe(true);
      }
    }
  });

  it('has unique ids, a lifecycle step for each, and the steps in project order', () => {
    const ids = DOCUMENTS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    const steps = LIFECYCLE.map((s) => s.id);
    for (const d of DOCUMENTS) expect(steps).toContain(d.step);
    expect(steps[0]).toBe('site');
    expect(steps[steps.length - 1]).toBe('tax');
  });

  it('reads provided status off the case, and missing otherwise', () => {
    const blank = blankInputs('dubai');
    expect(documentStatus(blank, 'utility-tariff')).toBe('missing');
    const withTariff = { documents: { provided: { 'utility-tariff': { name: 'DEWA 2026 tariff.pdf', at: '2026-10-14T00:00:00Z' } } } };
    expect(documentStatus(withTariff, 'utility-tariff')).toBe('provided');
    expect(documentStatus({ documents: { provided: { 'utility-tariff': { name: 'x', at: 'y', status: 'confirmed' } } } }, 'utility-tariff')).toBe('confirmed');
    expect(missingDocuments(withTariff).map((d) => d.id)).not.toContain('utility-tariff');
    expect(documentsFor(withTariff).find((d) => d.id === 'utility-tariff')?.status).toBe('provided');
  });

  it('speaks the documents to ask for with no digit and the biggest first', () => {
    const line = spokenDocumentList(blankInputs('dubai'));
    expect(line).not.toBeNull();
    expect(line).not.toMatch(/\d/);
    expect(line).toMatch(/lender term sheet/i);
    expect(line).toMatch(/more on the new project page/i);
    expect(spokenDocumentList(blankInputs('dubai'), 20)).not.toMatch(/more on the new project page/i);
  });

  it('has nothing to say once everything is provided', () => {
    const provided = Object.fromEntries(DOCUMENTS.map((d) => [d.id, { name: d.id, at: 'now' }]));
    expect(spokenDocumentList({ documents: { provided } })).toBeNull();
  });

  it('asks for each document without a figure in the sentence', () => {
    for (const d of DOCUMENTS) expect(d.ask, d.id).not.toMatch(/\d/);
  });
});
