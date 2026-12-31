import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VercelRequest, VercelResponse } from '@vercel/node';

/**
 * The corpus now has a screen. It must not have a wider door.
 *
 * Adding a UI to an admin endpoint is the moment a permission check quietly
 * becomes decorative: the client knows whether to render, and it is a short
 * step from there to the server trusting it. So the tests here are about the
 * boundary rather than the browsing — every new format re-checks the token, and
 * a colleague who is not an admin gets the same 404 from all of them that they
 * got before any of this existed.
 */

const query = vi.fn();
const authenticateAdmin = vi.fn();

vi.mock('../../_lib/db.js', () => ({
  db: () => ({ query }),
  ensureSchema: async () => undefined,
}));
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return { ...actual, authenticateAdmin: (...a: unknown[]) => authenticateAdmin(...a) };
});

const { default: corpus } = await import('../corpus.js');

function call(query_: Record<string, string>) {
  const res = { status: 0, body: undefined as unknown, headers: {} as Record<string, string> };
  const fake = {
    status(code: number) { res.status = code; return this; },
    setHeader(k: string, v: string) { res.headers[k] = v; return this; },
    send(payload: unknown) {
      res.body = typeof payload === 'string' ? safeParse(payload) : payload;
      return this;
    },
  } as unknown as VercelResponse;
  const req = { method: 'GET', query: query_, headers: {} } as unknown as VercelRequest;
  return corpus(req, fake).then(() => res);
}
const safeParse = (s: string): unknown => {
  try { return JSON.parse(s); } catch { return s; }
};

beforeEach(() => {
  query.mockReset();
  authenticateAdmin.mockReset();
  authenticateAdmin.mockResolvedValue({ email: 'owner@gulfdatahubfzco.ae', oid: 'o', name: 'R' });
});

describe('the door is the same width it was', () => {
  /**
   * The one that matters. A non-admin must get 404 — not 403, which would
   * confirm the corpus exists — from every format, including the two added for
   * the browser.
   */
  it('answers 404 to a non-admin on every format', async () => {
    const { AuthError } = await import('../../_lib/auth.js');
    const cases: Array<Record<string, string>> = [
      {},
      { format: 'models' },
      { format: 'stats' },
      { format: 'jsonl' },
      { format: 'tree' },
      { model: 'model-1' },
    ];
    for (const q of cases) {
      authenticateAdmin.mockRejectedValue(new AuthError(404, 'Not found.'));
      const res = await call(q);
      expect(res.status, JSON.stringify(q)).toBe(404);
      expect(query, JSON.stringify(q)).not.toHaveBeenCalled();
    }
  });

  it('checks the token before touching the database, on the new formats too', async () => {
    const order: string[] = [];
    authenticateAdmin.mockImplementation(async () => { order.push('auth'); return { email: 'a', oid: 'o', name: 'n' }; });
    query.mockImplementation(async () => { order.push('query'); return { rows: [] }; });
    await call({ format: 'models' });
    expect(order[0]).toBe('auth');
  });
});

describe('the browsing list', () => {
  /**
   * The fixture deliberately carries inputs, results and checks even though the
   * real index query does not select them.
   *
   * An earlier version of this test used a row without them, and a mutation that
   * copied `r.inputs` straight into the response went undetected: the value was
   * undefined, and `JSON.stringify` drops undefined keys, so the leak vanished
   * in transit rather than being caught. A test for "this field must not appear"
   * is worthless unless the field has something in it to appear.
   */
  it('returns one row per model, without any case contents', async () => {
    query.mockResolvedValue({
      rows: [
        {
          model_id: 'm1', model_name: 'Kuwait DC', owner_email: 'a@x.ae', owner_name: 'A',
          last_saved: new Date('2026-09-20T10:00:00Z'), versions: 4,
          inputs: { technical: { projectName: 'Kuwait DC' } },
          results: { equityIrr: 0.18 },
          checks: [{ id: 'dscr', severity: 'pass' }],
        },
      ],
    });
    const res = await call({ format: 'models' });
    const body = res.body as { models: Array<Record<string, unknown>> };
    expect(res.status).toBe(200);
    expect(body.models).toHaveLength(1);
    expect(body.models[0]).toEqual({
      modelId: 'm1',
      name: 'Kuwait DC',
      ownerEmail: 'a@x.ae',
      ownerName: 'A',
      lastSaved: '2026-09-20T10:00:00.000Z',
      versions: 4,
    });
    // The index is an index. Inputs, results and checks belong to the formats
    // that exist to carry them.
    for (const key of ['inputs', 'results', 'checks']) {
      expect(Object.keys(body.models[0])).not.toContain(key);
    }
  });

  /**
   * A model that was renamed must be listed under the name it has now.
   *
   * `model_name` is stored per version, so grouping by model leaves a choice of
   * which version's name to show, and the obvious-looking aggregates get it
   * wrong: `min(model_name)` shows whichever name sorts first alphabetically,
   * which for a case renamed "Kuwait DC" → "Kuwait Phase 2" is the name nobody
   * uses any more. Only an ordered aggregate picks the current one.
   *
   * This asserts the shape of the SQL rather than the result, because the choice
   * is made by Postgres and there is no database here to make it. It is the
   * weaker kind of test and it is here because the alternative was no test: a
   * mutation to `min(model_name)` passed everything else in this file.
   */
  it('takes each name from the most recent save, not an arbitrary one', async () => {
    query.mockResolvedValue({ rows: [] });
    await call({ format: 'models' });
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toMatch(/array_agg\(model_name ORDER BY saved_at DESC\)/);
    expect(sql).not.toMatch(/\b(?:min|max)\(model_name\)/);
  });
});

describe('opening one model', () => {
  it('returns the latest saved version and its inputs', async () => {
    // results and checks are present on the row for the same reason as above:
    // so that shipping them would actually show up here.
    query.mockResolvedValue({
      rows: [{
        model_id: 'm1', model_name: 'Kuwait DC', owner_email: 'a@x.ae', owner_name: 'A',
        saved_at: new Date('2026-09-20T10:00:00Z'), app_version: '1.0.0',
        inputs: { technical: { projectName: 'Kuwait DC' } },
        results: { equityIrr: 0.18 },
        checks: [{ id: 'dscr', severity: 'pass' }],
      }],
    });
    const res = await call({ model: 'm1' });
    const body = res.body as Record<string, unknown>;
    expect(res.status).toBe(200);
    expect(body.savedAt).toBe('2026-09-20T10:00:00.000Z');
    expect((body.inputs as Record<string, unknown>).technical).toBeDefined();
    // Results and checks are derived and the app recomputes them, so sending
    // them would be shipping a second, possibly staler copy.
    expect(body.results).toBeUndefined();
    expect(body.checks).toBeUndefined();
  });

  it('asks for the newest version, not an arbitrary one', async () => {
    query.mockResolvedValue({ rows: [] });
    await call({ model: 'm1' });
    const sql = String(query.mock.calls[0][0]);
    expect(sql).toMatch(/ORDER BY saved_at DESC/);
    expect(sql).toMatch(/LIMIT 1/);
  });

  it('answers 404 for a model with no saved version', async () => {
    query.mockResolvedValue({ rows: [] });
    const res = await call({ model: 'nope' });
    expect(res.status).toBe(404);
  });

  /** The id comes from a caller; it must never be concatenated into the SQL. */
  it('passes the model id as a parameter', async () => {
    query.mockResolvedValue({ rows: [] });
    await call({ model: "m1'; DROP TABLE model_versions; --" });
    const [sql, params] = query.mock.calls[0];
    expect(String(sql)).not.toContain('DROP TABLE');
    expect(params).toEqual(["m1'; DROP TABLE model_versions; --"]);
  });
});
