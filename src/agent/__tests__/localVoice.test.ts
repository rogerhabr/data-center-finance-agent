import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WorkerIn, WorkerOut } from '../kokoro.worker.js';
import {
  DEFAULT_VOICE,
  GRACE_MS,
  PREF_KEY,
  SENTENCE_BUDGET_MS,
  SPEECH_CHARS_PER_SECOND,
  allowanceMs,
  createNaturalVoice,
  naturalLabel,
  type NaturalDeps,
  type WorkerLike,
} from '../localVoice.js';

/**
 * The natural voice's state machine against a scripted worker: what the panel sees as the
 * model loads, answers, fails, or is late. The worker itself (Kokoro) is not run here; its
 * contract is the two message types, and this is the test of everything either side of it.
 */

class FakeWorker implements WorkerLike {
  sent: WorkerIn[] = [];
  onmessage: ((event: MessageEvent<WorkerOut>) => void) | null = null;
  terminated = false;
  postMessage(message: WorkerIn): void {
    this.sent.push(message);
  }
  terminate(): void {
    this.terminated = true;
  }
  reply(message: WorkerOut): void {
    this.onmessage?.({ data: message } as MessageEvent<WorkerOut>);
  }
}

const store = (initial: Record<string, string> = {}) => {
  const m = new Map(Object.entries(initial));
  return {
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
    dump: () => Object.fromEntries(m),
  };
};

const tick = () => new Promise((r) => setTimeout(r, 0));

function harness(over: Partial<NaturalDeps> = {}) {
  const workers: FakeWorker[] = [];
  const changes: string[] = [];
  const deps: NaturalDeps = {
    spawn: () => {
      const w = new FakeWorker();
      workers.push(w);
      return w;
    },
    store: store(),
    supported: true,
    ortBase: 'https://example.test/ort/',
    budgetMs: 30,
    ...over,
  };
  let voice: ReturnType<typeof createNaturalVoice> | undefined;
  voice = createNaturalVoice({ ...deps, onChange: () => changes.push(voice?.status() ?? 'constructing') });
  return { voice, workers, changes, deps };
}

describe('before anything is pressed', () => {
  it('is downloadable and spawns nothing', () => {
    const h = harness();
    expect(h.voice.status()).toBe('downloadable');
    expect(h.voice.wanted()).toBe(false);
    expect(h.workers).toHaveLength(0);
  });
  it('is unsupported where the browser has no worker, and enable does nothing', async () => {
    const h = harness({ supported: false });
    expect(h.voice.status()).toBe('unsupported');
    expect(await h.voice.enable()).toBe('unsupported');
    expect(h.workers).toHaveLength(0);
    expect(await h.voice.synthesise('Hello.')).toBeNull();
  });
});

describe('switching it on', () => {
  it('saves the preference, tells the worker where the runtime is, and becomes ready', async () => {
    const h = harness();
    const done = h.voice.enable();
    expect(h.voice.status()).toBe('loading');
    expect((h.deps.store as ReturnType<typeof store>).dump()).toEqual({ [PREF_KEY]: 'on' });
    expect(h.workers[0].sent).toEqual([{ type: 'load', ortBase: 'https://example.test/ort/' }]);
    h.workers[0].reply({ type: 'progress', file: 'model.onnx', loaded: 45, total: 90 });
    expect(h.voice.progress()).toEqual({ loaded: 45, total: 90 });
    h.workers[0].reply({ type: 'ready', ms: 1200 });
    expect(await done).toBe('ready');
    expect(h.voice.progress()).toBeNull();
    expect(h.changes).toEqual(['loading', 'loading', 'ready']);
  });
  it('spawns one worker however many times enable is pressed while loading', async () => {
    const h = harness();
    void h.voice.enable();
    void h.voice.enable();
    await tick();
    expect(h.workers).toHaveLength(1);
    expect(h.workers[0].sent).toHaveLength(1);
  });
  it('reports a failed load and lets enable try again with a fresh worker', async () => {
    const h = harness();
    const first = h.voice.enable();
    h.workers[0].reply({ type: 'failed', reason: 'fetch refused' });
    expect(await first).toBe('failed');
    const second = h.voice.enable();
    expect(h.workers).toHaveLength(2);
    h.workers[1].reply({ type: 'ready', ms: 5 });
    expect(await second).toBe('ready');
  });
  it('loads at once for a reader who switched it on last time', () => {
    const h = harness({ store: store({ [PREF_KEY]: 'on' }) });
    expect(h.voice.wanted()).toBe(true);
    expect(h.voice.status()).toBe('loading');
    expect(h.workers).toHaveLength(1);
  });
});

describe('a sentence', () => {
  async function ready() {
    const h = harness();
    const done = h.voice.enable();
    h.workers[0].reply({ type: 'ready', ms: 1 });
    await done;
    return h;
  }
  it('is sent to the worker with the chosen voice and comes back as a wav blob with its timing', async () => {
    const h = await ready();
    const out = h.voice.synthesise('Two things are broken.');
    const say = h.workers[0].sent[1];
    expect(say).toMatchObject({ type: 'say', id: 1, text: 'Two things are broken.', voice: DEFAULT_VOICE, speed: 1 });
    h.workers[0].reply({ type: 'audio', id: 1, wav: new Uint8Array([1, 2, 3]).buffer, ms: 850, seconds: 1.6 });
    const got = await out;
    expect(got?.blob.type).toBe('audio/wav');
    expect(got?.blob.size).toBe(3);
    expect(got?.ms).toBe(850);
    expect(h.voice.lastMs()).toBe(850);
  });
  it('answers the right waiter when two are out and they come back out of order', async () => {
    const h = await ready();
    const a = h.voice.synthesise('A.');
    const b = h.voice.synthesise('B.');
    h.workers[0].reply({ type: 'audio', id: 2, wav: new Uint8Array([2, 2]).buffer, ms: 1, seconds: 1 });
    h.workers[0].reply({ type: 'audio', id: 1, wav: new Uint8Array([1]).buffer, ms: 1, seconds: 1 });
    expect((await a)?.blob.size).toBe(1);
    expect((await b)?.blob.size).toBe(2);
  });
  it('gives up on a sentence that is late, so the browser can say it instead', async () => {
    const h = await ready();
    const out = h.voice.synthesise('Slow.');
    await new Promise((r) => setTimeout(r, 60));
    expect(await out).toBeNull();
    /* The late answer, when it comes, lands on nobody. */
    h.workers[0].reply({ type: 'audio', id: 1, wav: new Uint8Array([1]).buffer, ms: 1, seconds: 1 });
    expect(h.voice.lastMs()).toBe(1);
  });
  it('is null when the voice is off, when the worker errs, and for an empty text', async () => {
    const h = await ready();
    expect(await h.voice.synthesise('   ')).toBeNull();
    const out = h.voice.synthesise('X.');
    h.workers[0].reply({ type: 'error', id: 1, reason: 'boom' });
    expect(await out).toBeNull();
    h.voice.disable();
    const before = h.workers[0].sent.length;
    expect(await h.voice.synthesise('Y.')).toBeNull();
    /* Off means off: nothing is sent to the worker to time out quietly. */
    expect(h.workers[0].sent.length).toBe(before);
    expect((h.deps.store as ReturnType<typeof store>).dump()).toEqual({ [PREF_KEY]: 'off' });
  });
  it('dispose settles the waiters, ends the worker, and leaves the voice downloadable', async () => {
    const h = await ready();
    const out = h.voice.synthesise('Z.');
    h.voice.dispose();
    expect(await out).toBeNull();
    expect(h.workers[0].terminated).toBe(true);
    expect(h.voice.status()).toBe('downloadable');
  });
});

describe('a device slower than speech', () => {
  afterEach(() => {
    vi.useRealTimers();
  });
  it('allows a sentence as long as it takes to say, plus the grace, under the ceiling', () => {
    expect(allowanceMs(0)).toBe(GRACE_MS);
    expect(allowanceMs(60)).toBe(GRACE_MS + (60 / SPEECH_CHARS_PER_SECOND) * 1000);
    expect(allowanceMs(100_000)).toBe(SENTENCE_BUDGET_MS);
    expect(allowanceMs(60, 30)).toBe(30);
  });
  it('steps aside after two late sentences in a row, says the measured pace, and comes back on enable', async () => {
    const h = harness();
    const done = h.voice.enable();
    h.workers[0].reply({ type: 'ready', ms: 1 });
    await done;
    /* One on time: the strike count stays at zero. */
    const a = h.voice.synthesise('A.');
    h.workers[0].reply({ type: 'audio', id: 1, wav: new Uint8Array([1]).buffer, ms: 400, seconds: 1.2 });
    expect(await a).not.toBeNull();
    expect(await h.voice.synthesise('Late one.')).toBeNull();
    expect(h.voice.slow()).toBeNull();
    expect(await h.voice.synthesise('Late two.')).toBeNull();
    expect(h.voice.slow()).toBe('This device makes speech at 3.0× realtime, slower than it is said.');
    /* Aside means aside: nothing more is asked of the worker. */
    const sent = h.workers[0].sent.length;
    expect(await h.voice.synthesise('Another.')).toBeNull();
    expect(h.workers[0].sent.length).toBe(sent);
    expect(naturalLabel('ready', true, null, 400, h.voice.slow())).toBe(
      'Natural voice paused. This device makes speech at 3.0× realtime, slower than it is said. Tap to try again.',
    );
    await h.voice.enable();
    expect(h.voice.slow()).toBeNull();
    expect(h.workers[0].sent.length).toBe(sent);
    void h.voice.synthesise('Again.');
    expect(h.workers[0].sent.length).toBe(sent + 1);
  });
  it('waits for a short sentence only as long as it would take to say, not the whole ceiling', async () => {
    vi.useFakeTimers();
    const h = harness({ budgetMs: 5000 });
    const done = h.voice.enable();
    h.workers[0].reply({ type: 'ready', ms: 1 });
    await done;
    let settled = false;
    const out = h.voice.synthesise('Hi.').then((r) => {
      settled = true;
      return r;
    });
    /* 3 chars: 1,500 ms grace + 250 ms of speech. Not the 5,000 ms ceiling. */
    await vi.advanceTimersByTimeAsync(1700);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(60);
    expect(settled).toBe(true);
    expect(await out).toBeNull();
  });
  it('resets the strike count when a sentence comes back in time', async () => {
    const h = harness();
    const done = h.voice.enable();
    h.workers[0].reply({ type: 'ready', ms: 1 });
    await done;
    expect(await h.voice.synthesise('Late.')).toBeNull();
    const b = h.voice.synthesise('On time.');
    h.workers[0].reply({ type: 'audio', id: 2, wav: new Uint8Array([1]).buffer, ms: 5, seconds: 1 });
    expect(await b).not.toBeNull();
    expect(await h.voice.synthesise('Late again.')).toBeNull();
    expect(h.voice.slow()).toBeNull();
  });
});

describe('the button', () => {
  it('says what is observed, in order of the state machine', () => {
    expect(naturalLabel('unsupported', false, null, null)).toBe('This browser cannot run the natural voice.');
    expect(naturalLabel('downloadable', false, null, null)).toBe('Use the natural voice (downloads about 90 MB once).');
    expect(naturalLabel('loading', true, null, null)).toBe('Loading the natural voice…');
    expect(naturalLabel('loading', true, { loaded: 30, total: 90 }, null)).toBe('Downloading the natural voice… 33%');
    expect(naturalLabel('ready', true, null, null)).toBe('Natural voice on.');
    expect(naturalLabel('ready', true, null, 1234)).toBe('Natural voice on · 1.2 s to make the last sentence.');
    expect(naturalLabel('ready', false, null, 1234)).toBe('Natural voice off. Turn it on.');
    expect(naturalLabel('failed', true, null, null)).toBe('The natural voice could not be loaded. Try again.');
  });
});
