import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVoice, lineAllowanceMs, type VoiceState } from '../speech.js';

/**
 * The channel against a scripted recogniser, in node: `window` carries only the constructor,
 * so nothing is synthesised and no element is primed. What is under test is the start: that
 * the engine is asked inside the call (the tap), that "armed" is announced only once the
 * engine confirms, that a start the engine never confirms is reported, and that an engine
 * refusing to open a microphone beside ours is given the device back and asked once more.
 */

class FakeRecognition {
  static instances: FakeRecognition[] = [];
  static throwOnTrackArg = false;
  static ignoreTrackArg = false;
  continuous = false;
  interimResults = false;
  maxAlternatives = 1;
  lang = '';
  onstart: (() => void) | null = null;
  onaudiostart: (() => void) | null = null;
  onsoundstart: (() => void) | null = null;
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  onspeechstart: (() => void) | null = null;
  onspeechend: (() => void) | null = null;
  starts: unknown[][] = [];
  aborted = 0;
  stopped = 0;
  constructor() {
    FakeRecognition.instances.push(this);
  }
  start(...args: unknown[]) {
    if (args.length > 0 && FakeRecognition.throwOnTrackArg) throw new TypeError('no overload');
    this.starts.push(args);
  }
  stop() {
    this.stopped += 1;
  }
  abort() {
    this.aborted += 1;
  }
}

/**
 * The base class is Safari's shape: no `processLocally` on the prototype, so no sign of the
 * track overload. Chrome's shape adds it, on the prototype as the real attribute is.
 */
class ChromeRecognition extends FakeRecognition {}
Object.defineProperty(ChromeRecognition.prototype, 'processLocally', { value: false, writable: true, configurable: true });

let gum: ReturnType<typeof vi.fn>;
let stopped = 0;
/** A document whose visibility the tests flip; the channel listens on it and on window. */
let visibility: 'visible' | 'hidden' = 'visible';
const docListeners = new Map<string, Set<() => void>>();
const winListeners = new Map<string, Set<() => void>>();
const listen = (map: Map<string, Set<() => void>>) => ({
  addEventListener: (type: string, fn: () => void) => void (map.get(type) ?? map.set(type, new Set()).get(type))!.add(fn),
  removeEventListener: (type: string, fn: () => void) => void map.get(type)?.delete(fn),
});
const fire = (map: Map<string, Set<() => void>>, type: string) => map.get(type)?.forEach((fn) => fn());
const setVisibility = (v: 'visible' | 'hidden') => {
  visibility = v;
  fire(docListeners, 'visibilitychange');
};

beforeEach(() => {
  FakeRecognition.instances = [];
  FakeRecognition.throwOnTrackArg = false;
  FakeRecognition.ignoreTrackArg = false;
  stopped = 0;
  const track = { readyState: 'live', stop: () => void (stopped += 1) };
  gum = vi.fn(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }));
  visibility = 'visible';
  docListeners.clear();
  winListeners.clear();
  Object.defineProperty(globalThis, 'window', { value: { webkitSpeechRecognition: ChromeRecognition, ...listen(winListeners) }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'document', { value: { get visibilityState() { return visibility; }, ...listen(docListeners) }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: gum } }, configurable: true, writable: true });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
  delete (globalThis as { document?: unknown }).document;
});

function channel() {
  const states: VoiceState[] = [];
  const trouble: string[] = [];
  const unheard: string[] = [];
  const voice = createVoice({
    onHeard: () => {},
    onState: (s) => states.push(s),
    onTrouble: (m) => trouble.push(m),
    onUnheard: (text, why) => unheard.push(`${text} (${why})`),
  });
  return { voice, states, trouble, unheard, rec: () => FakeRecognition.instances[0] };
}

describe('asking the engine to start', () => {
  it('happens inside the call to listen, before any microphone permission is awaited', () => {
    const h = channel();
    h.voice.listen();
    expect(h.rec().starts).toEqual([[]]);
    expect(gum).toHaveBeenCalledTimes(1);
  });
  it('takes no capture of its own where the engine cannot be handed one (Safari)', () => {
    Object.defineProperty(globalThis, 'window', { value: { webkitSpeechRecognition: FakeRecognition, ...listen(winListeners) }, configurable: true, writable: true });
    const h = channel();
    h.voice.listen();
    expect(h.rec().starts).toEqual([[]]);
    expect(gum).not.toHaveBeenCalled();
    h.rec().onstart?.();
    expect(h.states.at(-1)).toBe('armed');
    expect(h.voice.duplex()).toBe('half');
  });
  it('is not "armed" until the engine says it has started', async () => {
    const h = channel();
    h.voice.listen();
    expect(h.states.at(-1)).toBe('idle');
    h.rec().onstart?.();
    expect(h.states.at(-1)).toBe('armed');
    expect(h.voice.listening()).toBe(true);
  });
  it('gives up, and says so, when the engine never confirms', () => {
    const h = channel();
    h.voice.listen();
    vi.advanceTimersByTime(3_999);
    expect(h.trouble).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(h.trouble).toEqual(['The microphone did not start. Tap to try again.']);
    expect(h.voice.listening()).toBe(false);
    expect(h.states.at(-1)).toBe('idle');
    expect(h.rec().aborted).toBe(1);
  });
  it('does not fire the watchdog once the engine has started', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    vi.advanceTimersByTime(10_000);
    expect(h.trouble).toEqual([]);
    expect(h.voice.listening()).toBe(true);
  });
});

describe('an engine that will not open a microphone beside ours', () => {
  it('is given the device back and asked once more, plainly', async () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    await vi.advanceTimersByTimeAsync(0); /* the permission call resolves: a track is held */
    /* The session lapses and restarts with the track, as it does after every spoken line. */
    h.rec().onend?.();
    expect(h.rec().starts.at(-1)).toHaveLength(1);
    h.rec().onerror?.({ error: 'audio-capture' });
    expect(stopped).toBe(1);
    expect(h.rec().starts.at(-1)).toEqual([]);
    expect(h.trouble).toEqual([]);
    expect(h.voice.listening()).toBe(true);
    expect(h.voice.duplex()).toBe('half');
    /* Only once: the second refusal is reported. */
    h.rec().onerror?.({ error: 'audio-capture' });
    expect(h.trouble).toEqual(['No microphone was found.']);
    expect(h.voice.listening()).toBe(false);
  });
  it('asks once more after a lost microphone even with no capture held, and the end that follows does not undo it', () => {
    /* Safari on an iPhone: no track overload, no capture, the first session loses the microphone. */
    Object.defineProperty(globalThis, 'window', { value: { webkitSpeechRecognition: FakeRecognition, ...listen(winListeners) }, configurable: true, writable: true });
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    h.rec().onaudiostart?.();
    h.rec().onerror?.({ error: 'audio-capture' });
    expect(h.rec().starts).toEqual([[], []]);
    expect(h.trouble).toEqual([]);
    expect(h.voice.listening()).toBe(true);
    /* The engine reports the end of the lost session after the retry was asked for. */
    h.rec().onend?.();
    expect(h.rec().starts).toHaveLength(2);
    expect(h.voice.listening()).toBe(true);
    h.rec().onstart?.();
    expect(h.states.at(-1)).toBe('armed');
    expect(h.voice.diagnostics().asked).toBe(2);
    /* A second loss is reported, not retried. */
    h.rec().onerror?.({ error: 'audio-capture' });
    expect(h.trouble).toEqual(['No microphone was found.']);
    expect(h.voice.listening()).toBe(false);
  });
  it('keeps the microphone closed between the sentences of a held reply, and re-arms when the hold lifts', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    h.voice.hold(true);
    expect(h.states.at(-1)).toBe('speaking');
    /* The sentence stopped the session; its end must not bring the red face back mid-reply. */
    h.rec().onend?.();
    expect(h.rec().starts).toHaveLength(1);
    expect(h.states.at(-1)).toBe('speaking');
    h.voice.hold(false);
    expect(h.rec().starts).toHaveLength(2);
    h.rec().onstart?.();
    expect(h.states.at(-1)).toBe('armed');
    /* Lifting a hold that is not held asks for nothing. */
    h.voice.hold(false);
    expect(h.rec().starts).toHaveLength(2);
  });
  it('does not re-arm after a spoken sentence while the reply is held', async () => {
    const queued: Array<{ onend?: () => void }> = [];
    class FakeUtterance {
      onend?: () => void;
      constructor(public text: string) {}
    }
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', {
      value: {
        webkitSpeechRecognition: ChromeRecognition,
        speechSynthesis: { speak: (u: { onend?: () => void }) => queued.push(u), cancel: () => {}, getVoices: () => [], speaking: false, pending: false },
        ...listen(winListeners),
      },
      configurable: true,
      writable: true,
    });
    try {
      const h = channel();
      h.voice.listen();
      h.rec().onstart?.();
      h.voice.hold(true);
      const line = h.voice.say('One sentence.');
      expect(h.rec().stopped).toBe(1);
      /* The engine reports the end of the stopped session, then the sentence finishes. */
      h.rec().onend?.();
      expect(h.rec().starts).toHaveLength(1);
      queued[0]?.onend?.();
      await line;
      /* The sentence is over; the reply is not. No new start yet. */
      expect(h.rec().starts).toHaveLength(1);
      expect(h.states.at(-1)).toBe('speaking');
      h.voice.hold(false);
      expect(h.rec().starts).toHaveLength(2);
    } finally {
      delete (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    }
  });
  it('reports any other failure and settles to idle', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    h.rec().onerror?.({ error: 'not-allowed' });
    expect(h.trouble).toEqual(['The microphone is blocked for this site. Allow it in the address bar and try again.']);
    expect(h.states.at(-1)).toBe('idle');
  });
});

describe('a line that never plays', () => {
  const synth = () => {
    const cancel = vi.fn();
    class FakeUtterance {
      onend?: () => void;
      constructor(public text: string) {}
    }
    Object.defineProperty(globalThis, 'SpeechSynthesisUtterance', { value: FakeUtterance, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { webkitSpeechRecognition: ChromeRecognition, speechSynthesis: { speak: () => {}, cancel, getVoices: () => [], speaking: false, pending: false }, ...listen(winListeners) },
      configurable: true,
      writable: true,
    });
    return cancel;
  };
  afterEach(() => {
    delete (globalThis as { SpeechSynthesisUtterance?: unknown }).SpeechSynthesisUtterance;
    delete (globalThis as { Audio?: unknown }).Audio;
  });
  it('gives a browser line its allowance, then cuts it, says so and moves on', async () => {
    const cancel = synth();
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    let over = false;
    void h.voice.say('Hello there.').then(() => void (over = true));
    expect(h.states.at(-1)).toBe('speaking');
    await vi.advanceTimersByTimeAsync(lineAllowanceMs('Hello there.') - 1);
    expect(over).toBe(false);
    expect(cancel).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(cancel).toHaveBeenCalledTimes(1);
    expect(over).toBe(true);
    expect(h.unheard).toEqual(['Hello there. (the browser voice never finished)']);
    /* The conversation goes on: the microphone is asked for again. */
    expect(h.rec().starts).toHaveLength(2);
    expect(h.voice.diagnostics().trail.some((t) => t.endsWith('synth-stuck'))).toBe(true);
  });
  it('does the same for audio that never ends, and says so at once when the element refuses', async () => {
    let refuse = false;
    let paused = 0;
    class FakeAudio {
      preload = '';
      paused = true;
      src = '';
      currentTime = 0;
      onended: (() => void) | null = null;
      onerror: (() => void) | null = null;
      play() {
        this.paused = false;
        return refuse ? Promise.reject(new Error('NotAllowedError')) : Promise.resolve();
      }
      pause() {
        paused += 1;
        this.paused = true;
      }
    }
    Object.defineProperty(globalThis, 'Audio', { value: FakeAudio, configurable: true, writable: true });
    Object.defineProperty(globalThis.URL, 'createObjectURL', { value: () => 'blob:line', configurable: true, writable: true });
    Object.defineProperty(globalThis.URL, 'revokeObjectURL', { value: () => undefined, configurable: true, writable: true });
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    let over = false;
    void h.voice.play('Hello there.', new Blob([new Uint8Array(64)], { type: 'audio/wav' })).then(() => void (over = true));
    await vi.advanceTimersByTimeAsync(lineAllowanceMs('Hello there.'));
    expect(over).toBe(true);
    expect(paused).toBe(1);
    expect(h.unheard).toEqual(['Hello there. (the audio never finished)']);
    refuse = true;
    over = false;
    void h.voice.play('Again.', new Blob([new Uint8Array(64)], { type: 'audio/wav' })).then(() => void (over = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(over).toBe(true);
    expect(h.unheard.at(-1)).toBe('Again. (the audio was refused)');
  });
  it('clears the watch when a line ends on time', async () => {
    synth();
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    const queued: Array<{ onend?: () => void }> = [];
    (globalThis.window as unknown as { speechSynthesis: { speak: (u: { onend?: () => void }) => void } }).speechSynthesis.speak = (u) => queued.push(u);
    void h.voice.say('Hello there.');
    queued[0]?.onend?.();
    await vi.advanceTimersByTimeAsync(lineAllowanceMs('Hello there.') + 1);
    expect(h.unheard).toEqual([]);
  });
});

describe('the diagnostics', () => {
  it('count what the engine fired and nothing else', () => {
    const h = channel();
    expect(h.voice.diagnostics()).toMatchObject({ asked: 0, started: 0, running: false, sinceAskS: null, captureHeld: false });
    h.voice.listen();
    expect(h.voice.diagnostics()).toMatchObject({ asked: 1, started: 0, running: false, sinceAskS: 0 });
    h.rec().onstart?.();
    h.rec().onaudiostart?.();
    h.rec().onsoundstart?.();
    h.rec().onspeechstart?.();
    h.rec().onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'for' }], { isFinal: false })] });
    h.rec().onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'forty' }], { isFinal: false })] });
    h.rec().onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'forty megawatts' }], { isFinal: true })] });
    vi.advanceTimersByTime(3_000);
    expect(h.voice.diagnostics()).toMatchObject({ asked: 1, started: 1, audio: 1, sound: 1, speech: 1, results: 3, finals: 1, running: true, sinceAskS: 3, lastError: null });
    h.rec().onerror?.({ error: 'network' });
    expect(h.voice.diagnostics()).toMatchObject({ lastError: 'network', running: false });
  });
});

describe('a page that goes to the background', () => {
  it('lets the microphone go, and does not ask for it again until the page is back', async () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    await vi.advanceTimersByTimeAsync(0); /* the capture for full duplex is held */
    setVisibility('hidden');
    expect(h.rec().aborted).toBe(1);
    expect(stopped).toBe(1);
    expect(h.voice.listening()).toBe(false);
    expect(h.states.at(-1)).toBe('idle');
    /* The engine's end after the abort must not restart it. */
    const asks = h.rec().starts.length;
    h.rec().onend?.();
    expect(h.rec().starts.length).toBe(asks);
    setVisibility('visible');
    expect(h.rec().starts.length).toBe(asks + 1);
    expect(h.voice.listening()).toBe(true);
  });
  it('does the same on pagehide', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    fire(winListeners, 'pagehide');
    expect(h.rec().aborted).toBe(1);
    expect(h.voice.listening()).toBe(false);
  });
  it('does not re-arm a voice the person turned off while the page was hidden', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    setVisibility('hidden');
    h.voice.hush();
    const asks = h.rec().starts.length;
    setVisibility('visible');
    expect(h.rec().starts.length).toBe(asks);
    expect(h.voice.listening()).toBe(false);
  });
  it('stops listening to the page once disposed', () => {
    const h = channel();
    h.voice.listen();
    h.voice.dispose();
    expect(docListeners.get('visibilitychange')?.size ?? 0).toBe(0);
    expect(winListeners.get('pagehide')?.size ?? 0).toBe(0);
  });
});

describe('unlocking inside the tap', () => {
  it('primes the audio element with a clip that ends, stops it at once, once, and queues nothing on the browser synthesiser', async () => {
    const played: string[] = [];
    class FakeAudio {
      preload = '';
      paused = true;
      src = '';
      currentTime = 0;
      play() {
        played.push(this.src);
        this.paused = false;
        this.currentTime = 0.05;
        return Promise.resolve();
      }
      pause() {
        this.paused = true;
      }
    }
    const speak = vi.fn();
    Object.defineProperty(globalThis, 'Audio', { value: FakeAudio, configurable: true, writable: true });
    Object.defineProperty(globalThis, 'window', {
      value: { webkitSpeechRecognition: ChromeRecognition, speechSynthesis: { speak, cancel: () => {}, getVoices: () => [], speaking: false, pending: false }, ...listen(winListeners) },
      configurable: true,
      writable: true,
    });
    try {
      const h = channel();
      h.voice.unlock();
      expect(played).toHaveLength(1);
      expect(played[0]).toMatch(/^data:audio\/wav;base64,/);
      /* A finite clip: the old primer's data chunk was 0 bytes long and never ended. */
      const bytes = Buffer.from(played[0].slice(played[0].indexOf(',') + 1), 'base64');
      expect(bytes.readUInt32LE(40)).toBe(1600);
      expect(bytes.length).toBe(44 + 1600);
      await vi.advanceTimersByTimeAsync(0);
      const element = h.voice.diagnostics().player;
      expect(element).toEqual({ paused: true, at: 0, length: 0 });
      /* Once: the second arm must not hand the audio session back to the element. */
      h.voice.unlock();
      expect(played).toHaveLength(1);
      expect(speak).not.toHaveBeenCalled();
    } finally {
      delete (globalThis as { Audio?: unknown }).Audio;
    }
  });
});

describe('the trail', () => {
  it('records the sequence, oldest first, and keeps the last fourteen', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    h.rec().onaudiostart?.();
    h.rec().onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'for' }], { isFinal: false })] });
    h.rec().onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'forty' }], { isFinal: false })] });
    h.rec().onresult?.({ resultIndex: 0, results: [Object.assign([{ transcript: 'forty megawatts' }], { isFinal: true })] });
    h.rec().onerror?.({ error: 'network' });
    expect(h.voice.diagnostics().trail.map((e) => e.replace(/^\d+s /, ''))).toEqual(['ask', 'start', 'audio', 'result 1/0', 'result 3/1', 'error network']);
    for (let i = 0; i < 20; i += 1) h.rec().onaudiostart?.();
    expect(h.voice.diagnostics().trail).toHaveLength(14);
    expect(h.voice.diagnostics().trail.at(-1)).toMatch(/audio$/);
  });
  it('reports the synthesiser flags and no player before one is made', () => {
    const h = channel();
    expect(h.voice.diagnostics().synth).toBeNull();
    expect(h.voice.diagnostics().player).toBeNull();
  });
});
