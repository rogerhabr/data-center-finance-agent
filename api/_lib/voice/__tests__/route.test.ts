import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The route with sign-in and the composer stubbed: what is tested here is
 * the shape of each request and reply, that an unsigned caller is refused before any money
 * is spent, and that a server with no model key says so rather than failing.
 */
const state = vi.hoisted(() => ({
  principal: null as unknown,
  key: 'k' as string | undefined,
  composed: { spoken: 'Said.' as string | null, reason: null as string | null, ms: 5, model: 'm' },
  calls: [] as unknown[],
  spoken: [] as Array<{ text: string; voice: string }>,
}));

vi.mock('../../auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../auth.js')>('../../auth.js');
  return {
    ...actual,
    authenticate: async () => {
      if (!state.principal) throw new actual.AuthError(401, 'Missing bearer token.');
      return state.principal;
    },
  };
});
vi.mock('../../modelKey.js', () => ({ modelKeyFromEnv: () => state.key }));
vi.mock('../speak.js', async () => {
  const actual = await vi.importActual<typeof import('../speak.js')>('../speak.js');
  return {
    ...actual,
    speak: async (text: string, voice: string) => {
      state.spoken.push({ text, voice });
      return { wav: Buffer.from('RIFF....WAVEfake'), seconds: 1.25, ms: 800, loadMs: null };
    },
  };
});
vi.mock('../compose.js', () => ({
  anthropicAsk: () => async () => 'unused',
  compose: async (input: unknown) => { state.calls.push(input); return state.composed; },
}));

const { voiceRoute: route } = await import('../route.js');
const { default: agentRoute } = await import('../../../agent/[action].js');

async function call(action: string, body: unknown, method = 'POST', through: typeof route = route) {
  const out = { status: 0, body: null as unknown, headers: {} as Record<string, string>, raw: null as Buffer | null };
  const res = {
    status(code: number) { out.status = code; return this; },
    setHeader(k: string, v: string) { out.headers[k.toLowerCase()] = v; return this; },
    send(payload: unknown) {
      if (Buffer.isBuffer(payload)) out.raw = payload;
      else out.body = typeof payload === 'string' ? JSON.parse(payload) : payload;
    },
  } as unknown as VercelResponse;
  const req = { method, query: { action }, headers: { authorization: 'Bearer t' }, body } as unknown as VercelRequest;
  await through(req, res);
  return out;
}

beforeEach(() => {
  state.principal = { oid: 'o', email: 'owner@example.com', name: 'Owner', isAdmin: false };
  state.key = 'k';
  state.composed = { spoken: 'Said.', reason: null, ms: 5, model: 'm' };
  state.calls = [];
  state.spoken = [];
});

describe('POST /api/agent/voice-speak', () => {
  it('refuses an unsigned caller before speaking', async () => {
    state.principal = null;
    const out = await call('speak', { text: 'Right.' });
    expect(out.status).toBe(401);
    expect(state.spoken).toEqual([]);
  });
  it('answers with the wav, its length in a header, and no store', async () => {
    const out = await call('speak', { text: '  Right. Three things do not pass. ' });
    expect(out.status).toBe(200);
    expect(out.headers['content-type']).toBe('audio/wav');
    expect(out.headers['cache-control']).toBe('private, no-store');
    expect(out.headers['x-voice-seconds']).toBe('1.250');
    expect(out.headers['x-voice-ms']).toBe('800');
    expect(out.raw?.toString('ascii', 0, 4)).toBe('RIFF');
    expect(state.spoken).toEqual([{ text: 'Right. Three things do not pass.', voice: 'bm_george' }]);
  });
  it('takes one of its own voices and refuses any other', async () => {
    expect((await call('speak', { text: 'Right.', voice: 'bf_emma' })).status).toBe(200);
    expect(state.spoken.at(-1)?.voice).toBe('bf_emma');
    const out = await call('speak', { text: 'Right.', voice: 'hal_9000' });
    expect(out.status).toBe(400);
    expect((out.body as { error: string }).error).toMatch(/voice must be one of/);
  });
  it('refuses an empty or over-long text without speaking', async () => {
    expect((await call('speak', { text: '   ' })).status).toBe(400);
    expect((await call('speak', { text: 'x'.repeat(401) })).status).toBe(400);
    expect(state.spoken).toEqual([]);
  });
});

describe('POST /api/agent/voice-say', () => {
  it('refuses an unsigned caller before composing anything', async () => {
    state.principal = null;
    const out = await call('say', { role: 'gate', text: 'Q?', history: [] });
    expect(out.status).toBe(401);
    expect(state.calls).toEqual([]);
  });
  it('rejects a malformed turn', async () => {
    expect((await call('say', { role: 'poet', text: 'x', history: [] })).status).toBe(400);
    expect((await call('say', { role: 'gate', text: '', history: [] })).status).toBe(400);
    expect((await call('say', { role: 'gate', text: 'x', history: 'no' })).status).toBe(400);
    expect((await call('say', { role: 'gate', text: 'x', detail: 3, history: [] })).status).toBe(400);
    expect(state.calls).toEqual([]);
  });
  it('says so when the server holds no model key', async () => {
    state.key = undefined;
    const out = await call('say', { role: 'gate', text: 'Q?', history: [] });
    expect(out.status).toBe(503);
    expect(out.body).toMatchObject({ spoken: null, reason: 'no model key on the server' });
  });
  it('passes a well-formed turn through, trimmed to the history the brief keeps, and returns the composition', async () => {
    const history = Array.from({ length: 12 }, (_, i) => `engine: line ${i}`);
    const out = await call('say', { role: 'engine', text: 'Where the case stands.', detail: 'Minimum DSCR', history });
    expect(out.status).toBe(200);
    expect(out.body).toEqual({ spoken: 'Said.', reason: null, ms: 5, model: 'm' });
    expect(state.calls[0]).toEqual({ role: 'engine', text: 'Where the case stands.', detail: 'Minimum DSCR', history: history.slice(-8) });
  });
  it('returns a refusal as a 200 with a null line, so the browser falls back without treating it as an error', async () => {
    state.composed = { spoken: null, reason: 'refused (figure not on screen: 4): x', ms: 7, model: 'm' };
    const out = await call('say', { role: 'gate', text: 'Q?', history: [] });
    expect(out.status).toBe(200);
    expect(out.body).toMatchObject({ spoken: null });
  });
});

describe('riding on the agent function', () => {
  it('is handed a voice- action before the agent route authenticates or opens the database', async () => {
    const said = await call('voice-say', { role: 'gate', text: 'Q?', history: [] }, 'POST', agentRoute);
    expect(said.status).toBe(200);
    expect(said.body).toMatchObject({ spoken: 'Said.' });
  });
});

describe('the route', () => {
  it('allows POST only and names unknown actions', async () => {
    expect((await call('say', {}, 'GET')).status).toBe(405);
    expect((await call('hum', { text: 'x' })).status).toBe(404);
    expect((await call('sing', { text: 'x' })).status).toBe(404);
  });
});
