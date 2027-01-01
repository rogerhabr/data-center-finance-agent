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

let gum: ReturnType<typeof vi.fn>;
let stopped = 0;

beforeEach(() => {
  FakeRecognition.instances = [];
  FakeRecognition.throwOnTrackArg = false;
  FakeRecognition.ignoreTrackArg = false;
  stopped = 0;
  const track = { readyState: 'live', stop: () => void (stopped += 1) };
  gum = vi.fn(async () => ({ getAudioTracks: () => [track], getTracks: () => [track] }));
  Object.defineProperty(globalThis, 'window', { value: { webkitSpeechRecognition: FakeRecognition }, configurable: true, writable: true });
  Object.defineProperty(globalThis, 'navigator', { value: { mediaDevices: { getUserMedia: gum } }, configurable: true, writable: true });
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  delete (globalThis as { window?: unknown }).window;
  delete (globalThis as { navigator?: unknown }).navigator;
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
