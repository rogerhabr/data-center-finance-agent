import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * A run tied to a case may draw on that case's client's knowledge, so creating one checks
 * the caller can open the case. Unchecked, another client's case id was a way in.
 */

const state = vi.hoisted(() => ({ pool: null as unknown as Pool, principal: null as unknown }));
vi.mock('../../_lib/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/db.js')>('../../_lib/db.js');
  return { ...actual, db: () => state.pool, ensureSchema: async () => undefined };
});
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return { ...actual, authenticate: async () => state.principal };
});

const { SCHEMA } = await vi.importActual<typeof import('../../_lib/db.js')>('../../_lib/db.js');
const { default: route } = await import('../[action].js');

const ABC_OWNER = { oid: 'o-abc', email: 'abc@gdh', name: 'A', isAdmin: false };
const XYZ_OWNER = { oid: 'o-xyz', email: 'xyz@gdh', name: 'X', isAdmin: false };

async function createRun(principal: unknown, modelId: string) {
  state.principal = principal;
  const out = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    status(code: number) { out.status = code; return this; },
    setHeader() { return this; },
    send(payload: string) { out.body = JSON.parse(payload); return this; },
  } as unknown as VercelResponse;
  await route({ method: 'POST', query: { action: 'runs' }, headers: {}, body: { goal: 'Size it', mode: 'supervised', modelId } } as unknown as VercelRequest, res);
  return out;
}

beforeEach(async () => {
  state.pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await state.pool.query(SCHEMA);
  await state.pool.query(`INSERT INTO models (id, owner_oid, owner_email, name, inputs, client) VALUES ('m-abc', 'o-abc', 'abc@gdh', 'A', '{}', 'abc')`);
});

describe('a run on a case', () => {
  it('is created for the case\'s owner', async () => {
    const r = await createRun(ABC_OWNER, 'm-abc');
    expect(r.status).toBeLessThan(300);
  });

  it('is refused on another client\'s case, as if the case did not exist, and nothing is stored', async () => {
    const r = await createRun(XYZ_OWNER, 'm-abc');
    expect(r.status).toBe(404);
    const { rows } = await state.pool.query(`SELECT count(*)::int AS n FROM agent_runs`);
    expect(rows[0].n).toBe(0);
  });
});

const { runKnowledge } = await import('../../_lib/knowledge/run.js');
const { submit, decide } = await import('../../_lib/knowledge/store.js');

describe('the knowledge a step draws on', () => {
  const NOW = new Date('2026-10-16T12:00:00Z');
  const draft = (value: number) => ({
    kind: 'figure' as const, title: 'Tariff', scope: { kind: 'shared' as const }, origin: { kind: 'direct' as const }, region: 'kuwait-city' as const,
    path: 'energy.tariffUsdPerKwh', value, unit: 'USD per kWh', basis: 'estimated' as const,
    source: { from: 'x', description: 'y', format: 'call' as const, receivedAt: '2026-10-10' }, validUntil: '2030-01-01',
  });
  const ROGER = { email: 'roger@gdh', isApprover: true };

  it('is the case\'s client\'s and the shared, and only the shared once access is withdrawn', async () => {
    await state.pool.query(`INSERT INTO model_shares (model_id, invited_email, invited_by) VALUES ('m-abc', 'xyz@gdh', 'abc@gdh')`);
    await decide(state.pool, ROGER, (await submit(state.pool, 'abc@gdh', draft(0.012), NOW, { modelId: 'm-abc', client: 'abc' })).id, 'approve', NOW);
    await decide(state.pool, ROGER, (await submit(state.pool, 'abc@gdh', draft(0.0165), NOW)).id, 'approve', NOW);

    const shared = await runKnowledge(state.pool, XYZ_OWNER as never, 'm-abc', NOW);
    expect(shared.client).toBe('abc');
    expect(shared.entries.map((e) => e.value).sort()).toEqual([0.012, 0.0165]);

    await state.pool.query(`DELETE FROM model_shares WHERE model_id = 'm-abc'`);
    const withdrawn = await runKnowledge(state.pool, XYZ_OWNER as never, 'm-abc', NOW);
    expect(withdrawn.client).toBeNull();
    expect(withdrawn.entries.map((e) => e.value)).toEqual([0.0165]);
  });
});
