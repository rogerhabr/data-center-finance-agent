import { describe, expect, it } from 'vitest';
import { problemsWith } from '../rules.js';
import type { KnowledgeEntry } from '../types.js';
import { describeEntry, draftFromForm, emptyForm, matches, orderForList, type KnowledgeForm } from '../view.js';

const NOW = new Date('2026-10-16T12:00:00Z');
const form = (over: Partial<KnowledgeForm> = {}): KnowledgeForm => ({
  ...emptyForm(NOW),
  title: 'MEW tariff',
  region: 'kuwait-city',
  value: '0.0165',
  from: 'MEW account manager',
  description: 'Call',
  format: 'call',
  ...over,
});

describe('the form makes the draft the server will file', () => {
  it('starts a year out, so nothing is filed to last for ever', () => {
    expect(emptyForm(NOW).validUntil).toBe('2027-10-16');
  });

  it('gives a figure the field\'s own unit, never a typed one', () => {
    const d = draftFromForm(form(), { modelId: null, client: null });
    expect(d).toMatchObject({ kind: 'figure', path: 'energy.tariffUsdPerKwh', value: 0.0165, unit: 'USD per kWh', scope: { kind: 'shared' }, origin: { kind: 'direct' } });
    expect(problemsWith(d, NOW)).toEqual([]);
    expect(draftFromForm(form({ value: '1,250' }), { modelId: null, client: null }).value).toBe(1250);
  });

  it('treats an empty value as missing, not as nought', () => {
    const d = draftFromForm(form({ value: '' }), { modelId: null, client: null });
    expect(Number.isNaN(d.value)).toBe(true);
    expect(problemsWith(d, NOW).join(' ')).toMatch(/needs a number/);
  });

  it('files a capture from the case under the case\'s client', () => {
    const d = draftFromForm(form({ scope: 'case' }), { modelId: 'm1', client: ' ABC  Holdings ' });
    expect(d.scope).toEqual({ kind: 'client', client: 'abc holdings' });
    expect(d.origin).toEqual({ kind: 'case', modelId: 'm1' });
    expect(problemsWith(d, NOW)).toEqual([]);
  });

  it('never turns a client-only entry into a shared one: with no case, or no client, it is refused', () => {
    for (const ctx of [{ modelId: null, client: null }, { modelId: 'm1', client: null }, { modelId: null, client: 'abc' }]) {
      const d = draftFromForm(form({ scope: 'case' }), ctx);
      expect(d.scope.kind).toBe('client');
      if (!ctx.client) expect(problemsWith(d, NOW).join(' ')).toMatch(/needs the client named/);
    }
  });

  it('makes a statement from words, with topics', () => {
    const d = draftFromForm(form({ kind: 'statement', statement: '  Banks cap gearing.  ', topics: 'gearing, lenders, ' }), { modelId: null, client: null });
    expect(d).toMatchObject({ kind: 'statement', statement: 'Banks cap gearing.', topics: ['gearing', 'lenders'] });
    expect(d.path).toBeUndefined();
    expect(problemsWith(d, NOW)).toEqual([]);
  });

  it('carries the quote, page and derivation only when given', () => {
    const d = draftFromForm(form({ basis: 'derived', derivation: '16.5 fils / 1000', page: '3', quote: '' }), { modelId: null, client: null });
    expect(d.derivation).toBe('16.5 fils / 1000');
    expect(d.source.page).toBe(3);
    expect('quote' in d.source).toBe(false);
    expect('derivation' in draftFromForm(form(), { modelId: null, client: null })).toBe(false);
  });
});

let nextId = 1;
const entry = (over: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  ...draftFromForm(form(), { modelId: null, client: null }),
  id: nextId++,
  status: 'approved',
  submittedBy: 'a',
  submittedAt: '2026-10-11T00:00:00Z',
  decidedBy: 'roger',
  decidedAt: '2026-10-12T00:00:00Z',
  decisionNote: null,
  supersededBy: null,
  ...over,
});

describe('what an entry says on screen', () => {
  it('names the figure, its unit, its field, its basis, scope and source', () => {
    const v = describeEntry(entry({ source: { from: 'MEW', description: 'Schedule', format: 'document', receivedAt: '2026-09-01', document: 'mew.pdf', page: 2 } }), NOW);
    expect(v.body).toBe('0.0165 USD per kWh — Electricity tariff');
    expect(v).toMatchObject({ basis: 'Estimate', scope: 'Shared expertise', region: 'Kuwait City', live: true, note: null });
    expect(v.source).toBe('MEW · Schedule · mew.pdf, p. 2 · 2026-09-01');
  });

  /*
   * Who filed it, on every row. The agent can propose an entry now
   * (src/agent/propose.ts), so an approver weighing one has to be able to see whether a
   * person wrote it or a model proposed it — without reading the run.
   */
  it('says who filed it and when, person or agent alike', () => {
    expect(describeEntry(entry({ submittedBy: 'eng@gdh' }), NOW).submitted).toBe('Filed by eng@gdh on 2026-10-11');
    expect(describeEntry(entry({ submittedBy: 'agent run r9 (for roger@gdh)' }), NOW).submitted).toBe(
      'Filed by agent run r9 (for roger@gdh) on 2026-10-11',
    );
  });

  it('says why a case would not use it', () => {
    expect(describeEntry(entry({ status: 'submitted' }), NOW)).toMatchObject({ live: false, note: 'Waiting for the approver.' });
    expect(describeEntry(entry({ status: 'rejected', decisionNote: 'Send the schedule.' }), NOW).note).toBe('Rejected: Send the schedule.');
    expect(describeEntry(entry({ status: 'superseded', supersededBy: 9 }), NOW).note).toBe('Superseded by #9.');
    expect(describeEntry(entry({ validUntil: '2026-10-01' }), NOW)).toMatchObject({ live: false, note: expect.stringMatching(/^Lapsed on 2026-10-01; cases are back on their estimate/) });
    expect(describeEntry(entry({ scope: { kind: 'client', client: 'abc' } }), NOW).scope).toBe('Client: abc');
  });

  it('lists what cases use now first, then what waits, then what no longer applies', () => {
    const lapsed = entry({ validUntil: '2026-10-01', submittedAt: '2026-10-15T00:00:00Z' });
    const pending = entry({ status: 'submitted', submittedAt: '2026-10-14T00:00:00Z' });
    const old = entry({ submittedAt: '2026-10-01T00:00:00Z' });
    const fresh = entry({ submittedAt: '2026-10-13T00:00:00Z' });
    expect(orderForList([lapsed, pending, old, fresh], NOW).map((e) => e.id)).toEqual([fresh.id, old.id, pending.id, lapsed.id]);
  });

  it('finds an entry by its field\'s name, its source or its client', () => {
    const e = entry({ scope: { kind: 'client', client: 'abc holdings' } });
    expect(matches(e, 'electricity')).toBe(true);
    expect(matches(e, 'MEW')).toBe(true);
    expect(matches(e, 'abc')).toBe(true);
    expect(matches(e, 'riyadh')).toBe(false);
    expect(matches(e, '  ')).toBe(true);
  });
});
