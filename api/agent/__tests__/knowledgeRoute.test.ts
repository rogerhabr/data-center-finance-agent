import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The knowledge route, with only sign-in stubbed: the access check and the store run for
 * real against pg-mem. Isolation is decided here — the client a request may see comes
 * from a case the caller can open, never from the request — so it is tested here.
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
const { default: modelRoute } = await import('../../models/[id].js');

const ROGER = { oid: 'o-roger', email: 'roger@gdh', name: 'Roger', isAdmin: true };
const ABC_OWNER = { oid: 'o-abc', email: 'abc-lead@gdh', name: 'A', isAdmin: false };
const XYZ_OWNER = { oid: 'o-xyz', email: 'xyz-lead@gdh', name: 'X', isAdmin: false };

async function call(
  fn: typeof route,
  principal: unknown,
  method: string,
  query: Record<string, string>,
  body?: unknown,
): Promise<{ status: number; body: Record<string, unknown> }> {
  state.principal = principal;
  const out = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    status(code: number) { out.status = code; return this; },
    setHeader() { return this; },
    send(payload: string) { out.body = JSON.parse(payload); return this; },
  } as unknown as VercelResponse;
  await fn({ method, query, headers: {}, body } as unknown as VercelRequest, res);
  return out;
}

const k = (principal: unknown, method: string, action: string, query: Record<string, string> = {}, body?: unknown) =>
  call(route, principal, method, { action: `knowledge-${action}`, ...query }, body);

const draft = (value: number) => ({
  kind: 'figure',
  title: 'Large-load tariff',
  scope: { kind: 'shared' },
  origin: { kind: 'direct' },
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value,
  unit: 'USD per kWh',
  basis: 'estimated',
  source: { from: 'Utility contact', description: 'Call', format: 'call', receivedAt: '2026-10-10' },
  validUntil: '2030-01-01',
});

beforeEach(async () => {
  state.pool = new (newDb().adapters.createPg().Pool)() as Pool;
  await state.pool.query(SCHEMA);
  for (const [id, owner] of [['m-abc', ABC_OWNER], ['m-xyz', XYZ_OWNER]] as const) {
    await state.pool.query(`INSERT INTO models (id, owner_oid, owner_email, name, inputs) VALUES ($1, $2, $3, $1, '{}')`, [id, owner.oid, owner.email]);
  }
});

/** Assign clients through the real PATCH, approve one capture per client and one shared. */
async function seed() {
  expect((await call(modelRoute, ABC_OWNER, 'PATCH', { id: 'm-abc' }, { client: 'ABC' })).status).toBe(200);
  expect((await call(modelRoute, XYZ_OWNER, 'PATCH', { id: 'm-xyz' }, { client: 'XYZ' })).status).toBe(200);
  const ids: Record<string, number> = {};
  for (const [name, who, modelId, value] of [
    ['abc', ABC_OWNER, 'm-abc', 0.012],
    ['xyz', XYZ_OWNER, 'm-xyz', 0.03],
    ['shared', ABC_OWNER, '', 0.0165],
  ] as const) {
    const filed = await k(who, 'POST', 'submit', {}, { draft: draft(value), ...(modelId ? { modelId } : {}) });
    expect(filed.status).toBe(201);
    const id = (filed.body.entry as { id: number }).id;
    expect((await k(ROGER, 'POST', 'decide', {}, { id, action: 'approve' })).status).toBe(200);
    ids[name] = id;
  }
  return ids;
}

const values = (r: { body: Record<string, unknown> }, key: string) => ((r.body[key] as Array<{ value: number }>) ?? []).map((e) => e.value).sort();

describe('a case sees its own client\'s knowledge and the shared base, nothing else', () => {
  it('serves each case its client\'s figures and the shared ones', async () => {
    await seed();
    expect(values(await k(ABC_OWNER, 'GET', 'figures', { modelId: 'm-abc' }), 'figures')).toEqual([0.012, 0.0165]);
    expect(values(await k(XYZ_OWNER, 'GET', 'figures', { modelId: 'm-xyz' }), 'figures')).toEqual([0.0165, 0.03]);
  });

  it('ignores a client named in the request: only the case decides', async () => {
    await seed();
    const r = await k(XYZ_OWNER, 'GET', 'figures', { modelId: 'm-xyz', client: 'ABC' });
    expect(values(r, 'figures')).not.toContain(0.012);
    const listed = await k(XYZ_OWNER, 'GET', 'entries', { client: 'abc' });
    expect(values(listed, 'entries')).toEqual([0.0165]);
  });

  it('will not open another client\'s case to borrow its client: 404, as if absent', async () => {
    await seed();
    const r = await k(XYZ_OWNER, 'GET', 'figures', { modelId: 'm-abc' });
    expect(r.status).toBe(404);
    expect(values(r, 'figures')).toEqual([]);
  });

  it('still refuses when the other client\'s case is shared, but not with the caller', async () => {
    await seed();
    await state.pool.query(`INSERT INTO model_shares (model_id, invited_email, invited_by) VALUES ('m-abc', 'third@gdh', 'abc-lead@gdh')`);
    expect((await k(XYZ_OWNER, 'GET', 'figures', { modelId: 'm-abc' })).status).toBe(404);
  });

  it('answers another client\'s entry as it answers a missing one', async () => {
    const ids = await seed();
    const theirs = await k(XYZ_OWNER, 'GET', 'entry', { id: String(ids.abc), modelId: 'm-xyz' });
    const missing = await k(XYZ_OWNER, 'GET', 'entry', { id: '999999', modelId: 'm-xyz' });
    expect(theirs).toEqual(missing);
    expect(theirs.status).toBe(404);
  });

  it('shows the approver everything, with its history', async () => {
    const ids = await seed();
    expect(values(await k(ROGER, 'GET', 'entries'), 'entries')).toEqual([0.012, 0.0165, 0.03]);
    const one = await k(ROGER, 'GET', 'entry', { id: String(ids.abc) });
    expect((one.body.events as Array<{ action: string }>).map((e) => e.action)).toEqual(['submit', 'approve']);
  });
});

describe('who may do what', () => {
  it('lets only the case\'s owner say which client it belongs to', async () => {
    await state.pool.query(`INSERT INTO model_shares (model_id, invited_email, invited_by) VALUES ('m-abc', 'xyz-lead@gdh', 'abc-lead@gdh')`);
    const r = await call(modelRoute, XYZ_OWNER, 'PATCH', { id: 'm-abc' }, { client: 'XYZ' });
    expect(r.status).toBe(403);
    const { rows } = await state.pool.query(`SELECT client FROM models WHERE id = 'm-abc'`);
    expect(rows[0].client).toBeNull();
  });

  it('refuses a capture from an unassigned case, and any decision by a non-approver', async () => {
    const capture = await k(ABC_OWNER, 'POST', 'submit', {}, { draft: draft(0.01), modelId: 'm-abc' });
    expect(capture.status).toBe(409);
    const filed = await k(ABC_OWNER, 'POST', 'submit', {}, { draft: draft(0.01) });
    const id = (filed.body.entry as { id: number }).id;
    expect((await k(ABC_OWNER, 'POST', 'decide', {}, { id, action: 'approve' })).status).toBe(403);
  });

  it('returns the reasons when a submission is refused', async () => {
    const r = await k(ABC_OWNER, 'POST', 'submit', {}, { draft: { ...draft(0.01), unit: 'fils' } });
    expect(r.status).toBe(422);
    expect(r.body.problems).toEqual([expect.stringMatching(/held in USD per kWh/)]);
  });
});
