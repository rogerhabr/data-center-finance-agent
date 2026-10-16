import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { resolveFigure } from '../../../../src/knowledge/rules.js';
import type { KnowledgeDraft } from '../../../../src/knowledge/types.js';
import { SCHEMA } from '../../db.js';
import { decide, events, figuresFor, get, list, submit } from '../store.js';

/**
 * The knowledge store against a real SQL engine, on the real DDL — so the CHECK
 * constraints and the guarded UPDATE are what is tested, not a recording of them.
 */

const NOW = new Date('2026-10-16T12:00:00Z');
const ROGER = { email: 'roger@gdh', isApprover: true };
const COLLEAGUE = { email: 'eng@gdh', isApprover: false };

let pool: Pool;
beforeEach(async () => {
  pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await pool.query(SCHEMA);
});

const tariff = (over: Partial<KnowledgeDraft> = {}): KnowledgeDraft => ({
  kind: 'figure',
  title: 'MEW tariff, large consumers',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  basis: 'estimated',
  source: { from: 'MEW account manager', description: 'Call on large-load tariff', format: 'call', receivedAt: '2026-10-10' },
  validUntil: '2027-10-01',
  ...over,
});

const statusOf = async (id: number) => (await get(pool, { client: null, isApprover: true }, id)).status;

describe('submitting', () => {
  it('files an admissible draft as submitted, and records who filed it', async () => {
    const e = await submit(pool, COLLEAGUE.email, tariff(), NOW);
    expect(e.status).toBe('submitted');
    expect(e.submittedBy).toBe('eng@gdh');
    expect(e.value).toBe(0.0165);
    expect((await events(pool, e.id)).map((x) => x.action)).toEqual(['submit']);
  });

  it('refuses an inadmissible draft with every reason, and stores nothing', async () => {
    await expect(submit(pool, COLLEAGUE.email, tariff({ basis: 'published', unit: 'fils' }), NOW)).rejects.toMatchObject({
      status: 422,
      problems: expect.arrayContaining([expect.stringMatching(/URL or a named document/), expect.stringMatching(/held in USD per kWh/)]),
    });
    expect(await list(pool, { client: null, isApprover: true })).toHaveLength(0);
  });

  it('puts a capture from a case under that case\'s client, whatever the draft said', async () => {
    const e = await submit(pool, COLLEAGUE.email, tariff({ scope: { kind: 'shared' } }), NOW, { modelId: 'm1', client: ' ABC  Holdings' });
    expect(e.scope).toEqual({ kind: 'client', client: 'abc holdings' });
    expect(e.origin).toEqual({ kind: 'case', modelId: 'm1' });
  });

  it('refuses a capture from an unassigned case, and a direct draft posing as one', async () => {
    await expect(submit(pool, COLLEAGUE.email, tariff(), NOW, { modelId: 'm1', client: null })).rejects.toMatchObject({ status: 409 });
    await expect(submit(pool, COLLEAGUE.email, tariff({ origin: { kind: 'case', modelId: 'm9' } }), NOW)).rejects.toMatchObject({ status: 400 });
  });

  it('cannot store a shared row from a case even bypassing the rules: the table refuses it', async () => {
    await expect(
      pool.query(
        `INSERT INTO knowledge_entries (kind, title, scope_kind, origin_kind, basis, source, valid_until, submitted_by)
         VALUES ('statement', 't', 'shared', 'case', 'estimated', '{}', '2030-01-01', 'x')`,
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe('deciding: the approver only, once', () => {
  it('lets only the approver decide', async () => {
    const e = await submit(pool, COLLEAGUE.email, tariff(), NOW);
    await expect(decide(pool, COLLEAGUE, e.id, 'approve', NOW)).rejects.toMatchObject({ status: 403 });
    expect(await statusOf(e.id)).toBe('submitted');
    const approved = await decide(pool, ROGER, e.id, 'approve', NOW);
    expect(approved.status).toBe('approved');
    expect(approved.decidedBy).toBe('roger@gdh');
  });

  it('refuses a second decision, and a rejection with no reason', async () => {
    const e = await submit(pool, COLLEAGUE.email, tariff(), NOW);
    await expect(decide(pool, ROGER, e.id, 'reject', NOW)).rejects.toMatchObject({ status: 422 });
    await decide(pool, ROGER, e.id, 'reject', NOW, { note: 'A call is not a tariff; send the schedule.' });
    await expect(decide(pool, ROGER, e.id, 'approve', NOW)).rejects.toMatchObject({ status: 409 });
    expect((await events(pool, e.id)).map((x) => x.action)).toEqual(['submit', 'reject']);
  });

  it('supersedes only with an approved entry for the same field and scope', async () => {
    const old = await decide(pool, ROGER, (await submit(pool, COLLEAGUE.email, tariff(), NOW)).id, 'approve', NOW);
    const pending = await submit(pool, COLLEAGUE.email, tariff({ value: 0.02 }), NOW);
    await expect(decide(pool, ROGER, old.id, 'supersede', NOW, { supersededBy: pending.id })).rejects.toMatchObject({ status: 409 });

    const otherField = await decide(pool, ROGER, (await submit(pool, COLLEAGUE.email, tariff({ path: 'finance.taxRatePct', unit: '%', value: 15 }), NOW)).id, 'approve', NOW);
    await expect(decide(pool, ROGER, old.id, 'supersede', NOW, { supersededBy: otherField.id })).rejects.toMatchObject({ status: 422 });

    const clientOne = await decide(pool, ROGER, (await submit(pool, COLLEAGUE.email, tariff({ value: 0.02 }), NOW, { modelId: 'm1', client: 'ABC' })).id, 'approve', NOW);
    await expect(decide(pool, ROGER, old.id, 'supersede', NOW, { supersededBy: clientOne.id })).rejects.toMatchObject({ status: 422 });

    const replacement = await decide(pool, ROGER, pending.id, 'approve', NOW);
    const done = await decide(pool, ROGER, old.id, 'supersede', NOW, { supersededBy: replacement.id });
    expect(done.status).toBe('superseded');
    expect(done.supersededBy).toBe(replacement.id);
    const figures = await figuresFor(pool, null);
    expect(resolveFigure(figures, { path: 'energy.tariffUsdPerKwh', client: null, region: 'kuwait-city', at: NOW })?.value).toBe(0.02);
  });
});

describe('isolation between clients', () => {
  async function seed() {
    const shared = await decide(pool, ROGER, (await submit(pool, COLLEAGUE.email, tariff({ value: 0.0165 }), NOW)).id, 'approve', NOW);
    const abc = await decide(pool, ROGER, (await submit(pool, COLLEAGUE.email, tariff({ value: 0.012 }), NOW, { modelId: 'm-abc', client: 'ABC' })).id, 'approve', NOW);
    const xyz = await decide(pool, ROGER, (await submit(pool, COLLEAGUE.email, tariff({ value: 0.03 }), NOW, { modelId: 'm-xyz', client: 'XYZ' })).id, 'approve', NOW);
    return { shared, abc, xyz };
  }

  it('lists a client\'s entries to that client\'s case only', async () => {
    const { shared, abc, xyz } = await seed();
    const ids = async (client: string | null) => (await list(pool, { client, isApprover: false })).map((e) => e.id).sort();
    expect(await ids('abc')).toEqual([shared.id, abc.id].sort());
    expect(await ids('xyz')).toEqual([shared.id, xyz.id].sort());
    expect(await ids(null)).toEqual([shared.id]);
    expect((await list(pool, { client: null, isApprover: true })).map((e) => e.id).sort()).toEqual([shared.id, abc.id, xyz.id].sort());
  });

  it('answers another client\'s entry exactly as it answers a missing one: 404', async () => {
    const { abc } = await seed();
    await expect(get(pool, { client: 'xyz', isApprover: false }, abc.id)).rejects.toMatchObject({ status: 404, message: 'Not found.' });
    await expect(get(pool, { client: 'xyz', isApprover: false }, 999_999)).rejects.toMatchObject({ status: 404, message: 'Not found.' });
  });

  it('gives a case its client\'s figure, never another\'s, and shared to an unassigned case', async () => {
    const { shared, abc } = await seed();
    const ask = { path: 'energy.tariffUsdPerKwh', region: 'kuwait-city' as const, at: NOW };
    expect(resolveFigure(await figuresFor(pool, 'ABC'), { ...ask, client: 'ABC' })?.id).toBe(abc.id);
    expect(resolveFigure(await figuresFor(pool, null), { ...ask, client: null })?.id).toBe(shared.id);
    expect((await figuresFor(pool, 'abc')).map((e) => e.value).sort()).toEqual([0.012, 0.0165]);
    expect((await figuresFor(pool, 'XYZ')).map((e) => e.value)).not.toContain(0.012);
  });
});
