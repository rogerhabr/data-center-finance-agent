import type { Pool } from 'pg';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshPool } from '../../_lib/__tests__/support/testPool.js';
import { defaultInputs } from '../../../src/engine/defaults.js';
import { MODEL_KEY_ENV } from '../../_lib/modelKey.js';

/**
 * The intake route, at its edges.
 *
 * The turn itself is tested in api/_lib/agent/__tests__/converseIntake.test.ts. What is tested here
 * is what the route does before and around it: that a deployment with no model says so
 * rather than pretending, that it refuses a request with no case to take the brief against,
 * and that the case goes back with the turn — which is the only way the browser learns what
 * was recorded.
 */

const state = vi.hoisted(() => ({ pool: null as unknown as Pool, principal: null as unknown, reply: '' }));
vi.mock('../../_lib/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/db.js')>('../../_lib/db.js');
  return { ...actual, db: () => state.pool, ensureSchema: async () => undefined };
});
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return { ...actual, authenticate: async () => state.principal };
});
vi.mock('../../_lib/agent/anthropic.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/agent/anthropic.js')>('../../_lib/agent/anthropic.js');
  return { ...actual, anthropicCall: () => async () => ({ content: [{ type: 'text', text: state.reply }] }) };
});

const { default: route } = await import('../[action].js');

const OWNER = { oid: 'o', email: 'a@gdh', name: 'A', isAdmin: false };

async function call(body: unknown) {
  const out = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    status(code: number) { out.status = code; return this; },
    setHeader() { return this; },
    send(payload: string) { out.body = JSON.parse(payload); return this; },
  } as unknown as VercelResponse;
  await route({ method: 'POST', query: { action: 'intake' }, headers: {}, body } as unknown as VercelRequest, res);
  return out;
}

beforeEach(async () => {
  state.pool = await freshPool();
  state.principal = OWNER;
  state.reply = JSON.stringify({ say: 'Noted.', writes: [], ready: false });
  process.env.ANTHROPIC_API_KEY = 'test-key-not-used';
});

describe('the route around a turn of the brief', () => {
  it('says so when the deployment has no model, rather than failing', async () => {
    /*
     * Every name, not just the canonical one. The route reads MODEL_KEY_ENV in order, so
     * deleting ANTHROPIC_API_KEY alone left this passing or failing depending on what else
     * happened to be set in the environment it ran in — and on a machine with
     * RODGE_API_KEY exported it found a key and never reached the 501 this asserts.
     * Driven off the list so a name added there cannot leave the test measuring nothing.
     */
    const saved = MODEL_KEY_ENV.map((name) => [name, process.env[name]] as const);
    for (const name of MODEL_KEY_ENV) delete process.env[name];
    try {
      const r = await call({ said: 'Dubai', scenario: defaultInputs('dubai'), transcript: [] });
      expect(r.status).toBe(501);
      expect(String(r.body.error)).toMatch(/no model is configured/i);
    } finally {
      for (const [name, value] of saved) if (value !== undefined) process.env[name] = value;
    }
  });

  /*
   * The other half of the same behaviour: a deployment configured under one of the
   * alternative names is a configured deployment, not a silent "no model".
   */
  it.each(['RODGE_ANTHROPIC_KEY', 'RODGE_API_KEY'])('accepts the key under %s', async (name) => {
    const saved = MODEL_KEY_ENV.map((n) => [n, process.env[n]] as const);
    for (const n of MODEL_KEY_ENV) delete process.env[n];
    process.env[name] = 'test-key-not-used';
    try {
      const r = await call({ said: 'Dubai', scenario: defaultInputs('dubai'), transcript: [] });
      expect(r.status, `${name} should configure the deployment`).not.toBe(501);
    } finally {
      for (const [n, value] of saved) {
        if (value === undefined) delete process.env[n];
        else process.env[n] = value;
      }
    }
  });

  it('refuses a request with no case to take the brief against', async () => {
    const r = await call({ said: 'Dubai', transcript: [] });
    expect(r.status).toBe(400);
  });

  /*
   * The case goes back with the turn. The server applies the turn's writes to the copy it
   * was sent and returns it; without that the browser would show a line about a figure it
   * had not recorded.
   */
  it('returns the case with what the turn recorded on it', async () => {
    state.reply = JSON.stringify({
      say: 'A hall, not a room.',
      writes: [{ section: 'technical', key: 'dlcLoadKw', value: 36000 }],
      ready: false,
    });
    const r = await call({
      said: 'thirty six megawatts of direct-to-chip',
      scenario: defaultInputs('dubai'),
      transcript: [],
      told: [],
    });
    expect(r.status).toBe(200);
    const { result, scenario } = r.body as {
      result: { kind: string; told: string[] };
      scenario: { technical: { dlcLoadKw: number } };
    };
    expect(result.kind).toBe('turn');
    expect(scenario.technical.dlcLoadKw).toBe(36_000);
    // The ledger comes back with it. Without this the browser cannot tell a figure the
    // person gave from one the region's reference case supplied.
    expect(result.told).toContain('technical.dlcLoadKw');
  });

  it('hands a refusal back rather than throwing it', async () => {
    // A write the engine cannot hold is now handed back to the model and asked again, so
    // a reply that keeps making it is what reaches the route as a refusal. The turn has
    // its own tests for the retry; what matters here is that the route returns it as a
    // body rather than throwing it at the caller.
    state.reply = JSON.stringify({ say: 'Fine.', writes: [{ section: 'technical', key: 'vibes', value: 1 }] });
    const r = await call({ said: 'some vibes', scenario: defaultInputs('dubai'), transcript: [], told: [] });
    expect(r.status).toBe(200);
    expect((r.body.result as { kind: string; why: string }).kind).toBe('refused');
  });
});
