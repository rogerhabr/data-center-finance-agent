import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * The route with sign-in, the composer and the synthesiser stubbed: what is tested here is
 * the shape of each request and reply, that an unsigned caller is refused before any money
 * is spent, and that a server with no model key says so rather than failing.
 */
const state = vi.hoisted(() => ({
  principal: null as unknown,
  key: 'k' as string | undefined,
  composed: { spoken: 'Said.' as string | null, reason: null as string | null, ms: 5, model: 'm' },
  speech: { ok: true, bytes: 12 },
  calls: [] as unknown[],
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
vi.mock('../compose.js', () => ({
  anthropicAsk: () => async () => 'unused',
  compose: async (input: unknown) => { state.calls.push(input); return state.composed; },
}));
vi.mock('../speech.js', async () => {
  const actual = await vi.importActual<typeof import('../speech.js')>('../speech.js');
  return {
    ...actual,
    synthesise: async (text: string) => {
      state.calls.push({ speak: text });
      if (!state.speech.ok) throw new Error('no speech model answered — all down');
      return { audio: new Uint8Array(state.speech.bytes).fill(1), mediaType: 'audio/mpeg', model: 'voice-a', ms: 3 };
    },
  };
});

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
  state.speech = { ok: true, bytes: 12 };
  state.calls = [];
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

describe('POST /api/agent/voice-speak', () => {
  it('returns the audio bytes with their media type and the voice that made them', async () => {
    const out = await call('speak', { text: 'The debt cover is thin.' });
    expect(out.status).toBe(200);
    expect(out.headers['content-type']).toBe('audio/mpeg');
    expect(out.headers['x-voice-model']).toBe('voice-a');
    expect(out.raw?.byteLength).toBe(12);
    expect(state.calls).toEqual([{ speak: 'The debt cover is thin.' }]);
  });
  it('answers 503 with the reason when no voice answered, never a 500', async () => {
    state.speech = { ok: false, bytes: 0 };
    const out = await call('speak', { text: 'Hello.' });
    expect(out.status).toBe(503);
    expect(out.body).toMatchObject({ error: expect.stringMatching(/no speech model answered/) });
  });
  it('rejects an empty or overlong text before spending anything', async () => {
    expect((await call('speak', { text: '' })).status).toBe(400);
    expect((await call('speak', { text: 'x'.repeat(601) })).status).toBe(400);
    expect(state.calls).toEqual([]);
  });
  it('refuses an unsigned caller', async () => {
    state.principal = null;
    expect((await call('speak', { text: 'Hello.' })).status).toBe(401);
  });
});

describe('riding on the agent function', () => {
  it('is handed a voice- action before the agent route authenticates or opens the database', async () => {
    const out = await call('voice-speak', { text: 'Hello.' }, 'POST', agentRoute);
    expect(out.status).toBe(200);
    expect(out.headers['x-voice-model']).toBe('voice-a');
    const said = await call('voice-say', { role: 'gate', text: 'Q?', history: [] }, 'POST', agentRoute);
    expect(said.status).toBe(200);
    expect(said.body).toMatchObject({ spoken: 'Said.' });
  });
});

describe('the route', () => {
  it('allows POST only and names unknown actions', async () => {
    expect((await call('say', {}, 'GET')).status).toBe(405);
    expect((await call('hum', { text: 'x' })).status).toBe(404);
  });
});
