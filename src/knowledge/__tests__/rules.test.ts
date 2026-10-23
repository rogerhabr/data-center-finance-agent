import { describe, expect, it } from 'vitest';
import {
  canDecide,
  isExpired,
  ledgerEntryFor,
  normaliseClient,
  problemsWith,
  resolveFigure,
  scopeAllowed,
  visibleTo,
} from '../rules.js';
import type { KnowledgeDraft, KnowledgeEntry } from '../types.js';

const NOW = new Date('2026-10-16T12:00:00Z');

/** A published DEWA tariff, admissible as it stands. Each test breaks one thing. */
const tariff = (over: Partial<KnowledgeDraft> = {}): KnowledgeDraft => ({
  kind: 'figure',
  title: 'DEWA large-load tariff',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'dubai',
  path: 'energy.tariffUsdPerKwh',
  value: 0.078,
  unit: 'USD per kWh',
  basis: 'published',
  source: {
    from: 'DEWA',
    description: 'Tariff schedule, industrial slab',
    format: 'document',
    receivedAt: '2026-09-01',
    document: 'DEWA tariff 2026.pdf',
    page: 3,
    quote: 'Energy charge: 0.078 USD per kWh',
  },
  validUntil: '2027-09-01',
  ...over,
});

const note = (over: Partial<KnowledgeDraft> = {}): KnowledgeDraft => ({
  kind: 'statement',
  title: 'Gearing appetite in Kuwait',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'kuwait-city',
  statement: 'Local banks resist gearing above seventy percent on colocation.',
  basis: 'estimated',
  source: { from: 'Roger Habr', description: 'Own notes from lender meetings', format: 'note', receivedAt: '2026-10-01' },
  validUntil: '2027-10-01',
  ...over,
});

let nextId = 1;
const entry = (draft: KnowledgeDraft, over: Partial<KnowledgeEntry> = {}): KnowledgeEntry => ({
  ...draft,
  id: nextId++,
  status: 'approved',
  submittedBy: 'a@x',
  submittedAt: '2026-10-01T00:00:00Z',
  decidedBy: 'roger@x',
  decidedAt: '2026-10-02T00:00:00Z',
  decisionNote: null,
  supersededBy: null,
  ...over,
});

describe('a draft is admissible only with its provenance', () => {
  it('admits a published figure whose quote carries it', () => {
    expect(problemsWith(tariff(), NOW)).toEqual([]);
    expect(problemsWith(note(), NOW)).toEqual([]);
  });

  it('refuses a published figure the quote does not contain', () => {
    const why = problemsWith(tariff({ value: 0.085 }), NOW);
    expect(why.join(' ')).toMatch(/does not appear in the quoted passage/);
  });

  it('refuses a published entry with nothing anyone else could look up', () => {
    const why = problemsWith(tariff({ source: { ...tariff().source, document: undefined, url: undefined } }), NOW);
    expect(why.join(' ')).toMatch(/URL or a named document/);
    expect(problemsWith(tariff({ source: { ...tariff().source, quote: undefined } }), NOW).join(' ')).toMatch(/quoted verbatim/);
  });

  it('takes the same figure as an estimate without a quote, and a derivation for derived', () => {
    const est = tariff({ basis: 'estimated', source: { from: 'Site engineer', description: 'Phone call', format: 'call', receivedAt: '2026-10-10' } });
    expect(problemsWith(est, NOW)).toEqual([]);
    expect(problemsWith({ ...est, basis: 'derived' }, NOW).join(' ')).toMatch(/derivation/);
    expect(problemsWith({ ...est, basis: 'derived', derivation: '78 fils / 1000' }, NOW)).toEqual([]);
  });

  it('refuses a field the model does not have, a derived one, and the wrong unit', () => {
    expect(problemsWith(tariff({ path: 'energy.tariff' }), NOW).join(' ')).toMatch(/not a numeric input/);
    expect(problemsWith(tariff({ path: 'technical.region' }), NOW).join(' ')).toMatch(/not a numeric input/);
    expect(problemsWith(tariff({ path: 'technical.itLoadMw', unit: 'MW', value: 10, basis: 'estimated' }), NOW).join(' ')).toMatch(/derived by the engine/);
    expect(problemsWith(tariff({ unit: 'fils per kWh' }), NOW).join(' ')).toMatch(/held in USD per kWh/);
  });

  it('refuses an entry already out of date, and one with no source', () => {
    expect(problemsWith(tariff({ validUntil: '2026-01-01' }), NOW).join(' ')).toMatch(/already passed/);
    expect(problemsWith(note({ source: { from: '', description: '', format: 'other', receivedAt: 'x' } }), NOW)).toHaveLength(3);
  });

  it('keeps a statement and a figure apart', () => {
    expect(problemsWith(note({ statement: ' ' }), NOW).join(' ')).toMatch(/needs its text/);
    expect(problemsWith(note({ path: 'finance.gearingPct' }), NOW).join(' ')).toMatch(/carries no field/);
    expect(problemsWith(tariff({ statement: 'x' }), NOW).join(' ')).toMatch(/carries no statement/);
  });
});

describe('nothing from a case is shared', () => {
  it('refuses a shared entry captured from a case, and says how to share it properly', () => {
    const fromCase = tariff({ origin: { kind: 'case', modelId: 'm1' } });
    expect(scopeAllowed(fromCase)).toBe(false);
    expect(problemsWith(fromCase, NOW).join(' ')).toMatch(/stays with that client.*Enter it directly from its public source/);
  });

  it('admits it scoped to the client, and refuses a client entry with no client', () => {
    expect(problemsWith(tariff({ origin: { kind: 'case', modelId: 'm1' }, scope: { kind: 'client', client: 'ABC' } }), NOW)).toEqual([]);
    expect(scopeAllowed({ scope: { kind: 'client', client: '  ' }, origin: { kind: 'direct' } })).toBe(false);
  });
});

describe('a client\'s knowledge is visible to that client only', () => {
  const abc = entry(tariff({ scope: { kind: 'client', client: 'ABC Holdings' } }));
  const shared = entry(tariff());

  it('shows a client entry to its own client however the name is typed', () => {
    expect(normaliseClient('  ABC   Holdings ')).toBe('abc holdings');
    expect(visibleTo(abc, { client: 'abc holdings', isApprover: false })).toBe(true);
  });

  it('hides it from another client, from outside a case, and from an unassigned case', () => {
    expect(visibleTo(abc, { client: 'XYZ', isApprover: false })).toBe(false);
    expect(visibleTo(abc, { client: null, isApprover: false })).toBe(false);
  });

  it('shows shared entries to everyone, and everything to the approver', () => {
    expect(visibleTo(shared, { client: null, isApprover: false })).toBe(true);
    expect(visibleTo(abc, { client: null, isApprover: true })).toBe(true);
  });
});

describe('a case uses the most specific approved, current figure', () => {
  const ask = { path: 'energy.tariffUsdPerKwh', client: 'ABC', region: 'dubai' as const, at: NOW };
  const sharedAny = entry(tariff({ region: null, value: 0.08 }));
  const sharedDubai = entry(tariff({ value: 0.078 }));
  const abcDubai = entry(tariff({ scope: { kind: 'client', client: 'abc' }, value: 0.07, basis: 'estimated' }));
  const xyzDubai = entry(tariff({ scope: { kind: 'client', client: 'XYZ' }, value: 0.05, basis: 'estimated' }));

  it('prefers the client\'s own over shared, and the region\'s own over every region', () => {
    expect(resolveFigure([sharedAny, sharedDubai, abcDubai, xyzDubai], ask)?.id).toBe(abcDubai.id);
    expect(resolveFigure([sharedAny, sharedDubai, xyzDubai], ask)?.id).toBe(sharedDubai.id);
    expect(resolveFigure([sharedAny, xyzDubai], ask)?.id).toBe(sharedAny.id);
  });

  it('never uses another client\'s figure, even when it is the only one', () => {
    expect(resolveFigure([xyzDubai], ask)).toBeNull();
    // Nor because the approver is the one looking: resolution follows the case's client.
    expect(resolveFigure([xyzDubai], { ...ask, client: null })).toBeNull();
  });

  it('ignores what is not approved, what has expired, and another region', () => {
    const pending = entry(tariff({ value: 0.06 }), { status: 'submitted' });
    const expired = entry(tariff({ value: 0.06, validUntil: '2026-10-01' }));
    const riyadh = entry(tariff({ value: 0.06, region: 'riyadh' }));
    const superseded = entry(tariff({ value: 0.06 }), { status: 'superseded' });
    expect(resolveFigure([pending, expired, riyadh, superseded], ask)).toBeNull();
    expect(isExpired(expired, NOW)).toBe(true);
  });

  it('takes the most recently decided among equals', () => {
    const older = entry(tariff({ value: 0.07 }), { decidedAt: '2026-09-01T00:00:00Z' });
    const newer = entry(tariff({ value: 0.072 }), { decidedAt: '2026-10-10T00:00:00Z' });
    expect(resolveFigure([newer, older], ask)?.id).toBe(newer.id);
    expect(resolveFigure([older, newer], ask)?.id).toBe(newer.id);
  });
});

describe('decisions and citations', () => {
  it('decides only from the state each decision is taken from', () => {
    expect(canDecide('submitted', 'approve')).toBe(true);
    expect(canDecide('submitted', 'reject')).toBe(true);
    expect(canDecide('approved', 'supersede')).toBe(true);
    expect(canDecide('approved', 'approve')).toBe(false);
    expect(canDecide('rejected', 'approve')).toBe(false);
    expect(canDecide('superseded', 'supersede')).toBe(false);
  });

  it('records the entry\'s own basis and names the entry, the source and the date', () => {
    const e = entry(tariff({ basis: 'estimated', source: { from: 'Site engineer', description: 'Phone call', format: 'call', receivedAt: '2026-10-10' } }));
    const l = ledgerEntryFor(e, NOW);
    expect(l.basis).toBe('estimated');
    expect(l.agent).toBe('knowledge');
    expect(l.source).toMatch(new RegExp(`^knowledge:${e.id} — DEWA large-load tariff\\. Phone call, from Site engineer, 2026-10-10$`));
    const p = ledgerEntryFor(entry(tariff()), NOW);
    expect(p.basis).toBe('published');
    expect(p.quote).toBe('Energy charge: 0.078 USD per kWh');
    expect(p.source).toMatch(/\(DEWA tariff 2026\.pdf, p\. 3\)/);
  });
});
