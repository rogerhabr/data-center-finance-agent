import { describe, expect, it, vi } from 'vitest';

vi.mock('../../auth/msal.js', () => ({ silentApiToken: async () => 'token' }));

import { MISS_STRIKES, REST_MS, ROUND_TRIP_MS, SENTENCE_CEILING_MS, SPEECH_CHARS_PER_SECOND, allowanceMs, createServerVoice, missReason } from '../serverVoice.js';

const wavBytes = (n: number) => new Uint8Array(44 + n).fill(1);
const wav = (bytes = 2000) => new Response(wavBytes(bytes), { status: 200, headers: { 'Content-Type': 'audio/wav' } });
const ok = (bytes = 2000) => (async () => wav(bytes)) as unknown as typeof fetch;
const refusal = (status: number, error: string) => new Response(JSON.stringify({ error }), { status, headers: { 'Content-Type': 'application/json' } });
const refused = (status: number, error: string) => (async () => refusal(status, error)) as unknown as typeof fetch;

describe("a sentence's allowance", () => {
  it('is the round trip plus the time the sentence takes to say, under the ceiling', () => {
    expect(allowanceMs(0)).toBe(ROUND_TRIP_MS);
    expect(allowanceMs(120)).toBe(ROUND_TRIP_MS + (120 / SPEECH_CHARS_PER_SECOND) * 1000);
    expect(allowanceMs(100_000)).toBe(SENTENCE_CEILING_MS);
    expect(allowanceMs(100_000, 5_000)).toBe(5_000);
  });
});

describe('the server voice', () => {
  it('sends the sentence with the bearer and plays what comes back, counting it', async () => {
    const calls: Array<{ url: string; init: RequestInit }> = [];
    let t = 1000;
    const v = createServerVoice({
      doFetch: (async (url: string, init: RequestInit) => { calls.push({ url, init }); t += 700; return wav(); }) as unknown as typeof fetch,
      now: () => t,
    });
    expect(v.state()).toBe('warming');
    const blob = await v.synthesise("  Right. Three things don't pass. ");
    expect(blob).not.toBeNull();
    expect(blob!.type).toBe('audio/wav');
    expect(blob!.size).toBe(2044);
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe('/api/agent/voice-speak');
    expect(calls[0].init.headers).toMatchObject({ Authorization: 'Bearer token' });
    expect(JSON.parse(calls[0].init.body as string)).toEqual({ text: "Right. Three things don't pass.", voice: 'bm_george' });
    expect(v.counts()).toEqual({ spoken: 1, missed: 0, lastFailure: null, lastMs: 700 });
    expect(v.state()).toBe('ready 0.7s');
  });
  it('sends one sentence at a time, in order, each with its own allowance', async () => {
    const pending: Array<{ text: string; resolve: (r: Response) => void }> = [];
    let inFlight = 0;
    let mostInFlight = 0;
    const v = createServerVoice({
      doFetch: ((_: string, init: RequestInit) => new Promise<Response>((resolve) => {
        inFlight += 1;
        mostInFlight = Math.max(mostInFlight, inFlight);
        pending.push({ text: (JSON.parse(init.body as string) as { text: string }).text, resolve: (r) => { inFlight -= 1; resolve(r); } });
      })) as unknown as typeof fetch,
    });
    const a = v.synthesise('First.');
    const b = v.synthesise('Second.');
    const c = v.synthesise('Third.');
    const settle = () => new Promise((r) => setTimeout(r, 0));
    await settle();
    expect(pending.map((p) => p.text)).toEqual(['First.']);
    pending[0].resolve(wav());
    expect(await a).not.toBeNull();
    await settle();
    expect(pending.map((p) => p.text)).toEqual(['First.', 'Second.']);
    pending[1].resolve(refusal(500, 'x'));
    expect(await b).toBeNull();
    await settle();
    expect(pending.map((p) => p.text)).toEqual(['First.', 'Second.', 'Third.']);
    pending[2].resolve(wav());
    expect(await c).not.toBeNull();
    expect(mostInFlight).toBe(1);
    expect(v.counts()).toMatchObject({ spoken: 2, missed: 1 });
  });
  it('sends nothing for an empty sentence', async () => {
    let called = 0;
    const v = createServerVoice({ doFetch: (async () => { called += 1; return wav(); }) as unknown as typeof fetch });
    expect(await v.synthesise('   ')).toBeNull();
    expect(called).toBe(0);
  });
  it('hands a refused sentence to the browser with the reason, and never throws', async () => {
    const v = createServerVoice({ doFetch: refused(400, 'text is longer than 400 characters') });
    expect(await v.synthesise('x')).toBeNull();
    expect(v.counts()).toMatchObject({ spoken: 0, missed: 1, lastFailure: 'http 400' });
    expect(v.state()).toBe('retrying (http 400)');
    const down = createServerVoice({ doFetch: (async () => { throw new TypeError('Failed to fetch'); }) as unknown as typeof fetch });
    expect(await down.synthesise('x')).toBeNull();
    expect(down.counts().lastFailure).toBe('Failed to fetch');
  });
  it('treats too small an answer as a miss', async () => {
    const v = createServerVoice({ doFetch: ok(0) });
    expect(await v.synthesise('x')).toBeNull();
    expect(v.counts().lastFailure).toBe('empty audio');
  });
  it('gives up on a sentence at its allowance and calls that timed out', async () => {
    vi.useFakeTimers();
    try {
      const v = createServerVoice({
        doFetch: ((_: string, init: RequestInit) => new Promise((_resolve, reject) => {
          init.signal!.addEventListener('abort', () => reject(new DOMException('The operation was aborted.', 'AbortError')));
        })) as unknown as typeof fetch,
      });
      const pending = v.synthesise('Twelve chars');
      await vi.advanceTimersByTimeAsync(allowanceMs(12) + 1);
      expect(await pending).toBeNull();
      expect(v.counts().lastFailure).toBe('timed out');
    } finally {
      vi.useRealTimers();
    }
  });
  it('rests after the strikes, sends nothing while resting, and tries again after', async () => {
    let t = 0;
    let called = 0;
    const v = createServerVoice({
      doFetch: (async () => { called += 1; return refusal(503, 'down'); }) as unknown as typeof fetch,
      now: () => t,
    });
    for (let i = 0; i < MISS_STRIKES; i += 1) await v.synthesise('x');
    expect(called).toBe(MISS_STRIKES);
    expect(v.state()).toBe('resting (server 503)');
    t += REST_MS - 1;
    await v.synthesise('x');
    expect(called).toBe(MISS_STRIKES);
    t += 2;
    await v.synthesise('x');
    expect(called).toBe(MISS_STRIKES + 1);
    expect(v.counts().missed).toBe(MISS_STRIKES + 1);
  });
  it('clears the strikes on a sentence that comes back', async () => {
    let fail = true;
    let called = 0;
    const v = createServerVoice({ doFetch: (async () => { called += 1; return fail ? refusal(500, 'x') : wav(); }) as unknown as typeof fetch });
    await v.synthesise('a');
    fail = false;
    await v.synthesise('b');
    fail = true;
    await v.synthesise('c');
    await v.synthesise('d');
    expect(called).toBe(4);
    expect(v.state()).toMatch(/^resting/);
  });
  it('does not call the server without a sign-in', async () => {
    let called = 0;
    const v = createServerVoice({ doFetch: (async () => { called += 1; return wav(); }) as unknown as typeof fetch, token: async () => null });
    expect(await v.synthesise('x')).toBeNull();
    expect(called).toBe(0);
    expect(v.counts().lastFailure).toBe('not signed in');
  });
});

describe('a miss in a few words', () => {
  it('names the time-out, the sign-in, the server and the rest', () => {
    expect(missReason(null, 'anything', true)).toBe('timed out');
    expect(missReason(401, null, false)).toBe('not signed in');
    expect(missReason(502, null, false)).toBe('server 502');
    expect(missReason(404, null, false)).toBe('http 404');
    expect(missReason(null, 'Failed to fetch', false)).toBe('Failed to fetch');
    expect(missReason(null, null, false)).toBe('unknown');
  });
});
