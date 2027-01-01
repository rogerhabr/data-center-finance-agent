import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createVoice, type VoiceState } from '../speech.js';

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
  const voice = createVoice({ onHeard: () => {}, onState: (s) => states.push(s), onTrouble: (m) => trouble.push(m) });
  return { voice, states, trouble, rec: () => FakeRecognition.instances[0] };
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
    expect(h.trouble).toEqual(['The microphone did not start. Tap the cloud to try again.']);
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
  it('reports any other failure and settles to idle', () => {
    const h = channel();
    h.voice.listen();
    h.rec().onstart?.();
    h.rec().onerror?.({ error: 'not-allowed' });
    expect(h.trouble).toEqual(['The microphone is blocked for this site. Allow it in the address bar and try again.']);
    expect(h.states.at(-1)).toBe('idle');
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
  it('primes the audio element and queues nothing on the browser synthesiser', () => {
    const played: string[] = [];
    class FakeAudio {
      preload = '';
      paused = true;
      src = '';
      play() {
        played.push(this.src);
        this.paused = false;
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
