import { describe, expect, it } from 'vitest';
import { populateProject } from '../../agents/populate.js';
import { entryFor, handEntry, writeField } from '../../engine/ledger.js';
import type { LedgerEntry, ModelInputs } from '../../engine/types.js';
import { applyKnowledge } from '../apply.js';
import type { KnowledgeEntry } from '../types.js';

const NOW = new Date('2026-10-16T12:00:00Z');

/** A case as the New project stage writes it: every field from the populator. */
const kuwait = (): ModelInputs =>
  populateProject(
    { projectName: 'K', region: 'kuwait-city', itLoadMw: 6.5, liquidSharePct: 70, constructionMonths: 18, phases: 1, startDate: '2027-01-01' },
    '2026-10-16T00:00:00Z',
  ).inputs;

let nextId = 100;
const figure = (over: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  id: nextId++,
  kind: 'figure',
  title: 'MEW large-load tariff',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  basis: 'estimated',
  source: { from: 'MEW account manager', description: 'Call on large-load tariff', format: 'call', receivedAt: '2026-10-10' },
  validUntil: '2027-10-01',
  status: 'approved',
  submittedBy: 'eng@gdh',
  submittedAt: '2026-10-11T00:00:00Z',
  decidedBy: 'roger@gdh',
  decidedAt: '2026-10-12T00:00:00Z',
  decisionNote: null,
  supersededBy: null,
  ...over,
});

describe('knowledge replaces the references\' estimates, cited', () => {
  it('writes the approved figure and names the entry in the ledger', () => {
    const before = kuwait();
    expect(entryFor(before, 'energy.tariffUsdPerKwh')?.agent).toBe('populate');
    const f = figure();
    const out = applyKnowledge(before, [f], { client: null, at: NOW });
    expect(out.inputs.energy.tariffUsdPerKwh).toBe(0.0165);
    expect(out.applied).toEqual([{ path: 'energy.tariffUsdPerKwh', entry: f, before: before.energy.tariffUsdPerKwh }]);
    const ledger = entryFor(out.inputs, 'energy.tariffUsdPerKwh')!;
    expect(ledger.agent).toBe('knowledge');
    expect(ledger.basis).toBe('estimated');
    expect(ledger.source).toMatch(new RegExp(`^knowledge:${f.id} — MEW large-load tariff\\.`));
  });

  it('records the citation even when the figure equals the estimate it replaces', () => {
    const before = kuwait();
    const same = figure({ value: before.energy.tariffUsdPerKwh!, basis: 'derived', derivation: 'x' });
    const out = applyKnowledge(before, [same], { client: null, at: NOW });
    expect(out.inputs.energy.tariffUsdPerKwh).toBe(before.energy.tariffUsdPerKwh);
    expect(entryFor(out.inputs, 'energy.tariffUsdPerKwh')?.source).toMatch(new RegExp(`^knowledge:${same.id} `));
    expect(entryFor(out.inputs, 'energy.tariffUsdPerKwh')?.basis).toBe('derived');
  });

  it('is idempotent: applying the same knowledge twice changes nothing the second time', () => {
    const once = applyKnowledge(kuwait(), [figure()], { client: null, at: NOW });
    const twice = applyKnowledge(once.inputs, [figure({ id: once.applied[0].entry.id })], { client: null, at: NOW });
    expect(twice.applied).toEqual([]);
    expect(twice.inputs).toEqual(once.inputs);
  });
});

describe('a person\'s figure outranks the knowledge base', () => {
  it('leaves a figure typed by hand, and says it held the knowledge back', () => {
    const typed = writeField(kuwait(), 'energy', 'tariffUsdPerKwh', 0.02, handEntry('2026-10-15T00:00:00Z'));
    const f = figure();
    const out = applyKnowledge(typed, [f], { client: null, at: NOW });
    expect(out.inputs.energy.tariffUsdPerKwh).toBe(0.02);
    expect(out.applied).toEqual([]);
    expect(out.heldBack).toEqual([{ path: 'energy.tariffUsdPerKwh', entry: f, why: 'given' }]);
  });
});

describe('only what this case may see, and only while it is current', () => {
  it('uses the client\'s own figure over the shared one, and never another client\'s', () => {
    const shared = figure({ value: 0.0165 });
    const abc = figure({ value: 0.012, scope: { kind: 'client', client: 'abc' } });
    const xyz = figure({ value: 0.03, scope: { kind: 'client', client: 'xyz' } });
    expect(applyKnowledge(kuwait(), [shared, abc, xyz], { client: 'ABC', at: NOW }).inputs.energy.tariffUsdPerKwh).toBe(0.012);
    expect(applyKnowledge(kuwait(), [shared, abc, xyz], { client: null, at: NOW }).inputs.energy.tariffUsdPerKwh).toBe(0.0165);
    expect(applyKnowledge(kuwait(), [xyz], { client: 'ABC', at: NOW }).applied).toEqual([]);
  });

  it('falls back to the estimate when the figure has lapsed, and says so', () => {
    const before = kuwait();
    const lapsed = figure({ validUntil: '2026-10-01' });
    const out = applyKnowledge(before, [lapsed], { client: null, at: NOW });
    expect(out.inputs.energy.tariffUsdPerKwh).toBe(before.energy.tariffUsdPerKwh);
    expect(out.heldBack).toEqual([{ path: 'energy.tariffUsdPerKwh', entry: lapsed, why: 'expired' }]);
  });

  it('ignores another region\'s figure', () => {
    const out = applyKnowledge(kuwait(), [figure({ region: 'riyadh' })], { client: null, at: NOW });
    expect(out.applied).toEqual([]);
  });
});

describe('withKnowledge, the interview\'s overlay', () => {
  it('replaces the populator\'s figure with the cited one, and leaves a field the person answered', async () => {
    const { withKnowledge } = await import('../apply.js');
    const changes: Array<{ section: string; key: string; value: number; origin?: LedgerEntry }> = [
      { section: 'energy', key: 'tariffUsdPerKwh', value: 0.055 },
      { section: 'finance', key: 'taxRatePct', value: 15 },
    ];
    const tax = figure({ path: 'finance.taxRatePct', unit: '%', value: 9 });
    const k = { entries: [figure(), tax], client: null };
    const out = withKnowledge(changes, k, { region: 'kuwait-city', given: new Set(['finance.taxRatePct']), at: NOW });
    expect(out.supplied).toBe(1);
    expect(out.changes[0].value).toBe(0.0165);
    expect(out.changes[0].origin?.source).toMatch(/^knowledge:/);
    expect(out.changes[1]).toEqual(changes[1]);
    expect(withKnowledge(changes, undefined, { region: 'kuwait-city', given: new Set(), at: NOW })).toEqual({ changes, supplied: 0 });
  });
});
