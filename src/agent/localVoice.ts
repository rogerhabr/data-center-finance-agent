import type { WorkerIn, WorkerOut } from './kokoro.worker.js';

/**
 * The natural voice as the panel sees it: a status, a switch, and a way to turn a sentence
 * into audio.
 *
 * Nothing here knows about Kokoro; that is the worker's business. This holds the state
 * machine (not supported → downloadable → loading → ready, or failed), the saved preference
 * so a returning reader gets the voice without pressing the button again, and the
 * measurement the panel prints: how long the last sentence took to synthesise on THIS
 * device, which is the number that decides whether the voice is usable on a phone, and the
 * one nobody can measure from anywhere else.
 */

export type NaturalStatus = 'unsupported' | 'downloadable' | 'loading' | 'ready' | 'failed';

export interface NaturalProgress {
  loaded: number;
  total: number;
}

export interface WorkerLike {
  postMessage(message: WorkerIn, transfer?: Transferable[]): void;
  onmessage: ((event: MessageEvent<WorkerOut>) => void) | null;
  terminate(): void;
}

export interface NaturalDeps {
  spawn: () => WorkerLike;
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'> | null;
  supported: boolean;
  /** Where the WebAssembly runtime is served from, as an absolute URL ending in a slash. */
  ortBase: string;
  voice?: string;
  /** A sentence that has not come back by then is spoken by the browser instead. */
  budgetMs?: number;
  onChange?: () => void;
}

export interface Synthesised {
  blob: Blob;
  ms: number;
  seconds: number;
}

export interface NaturalVoice {
  status: () => NaturalStatus;
  wanted: () => boolean;
  /**
   * Why the voice has stepped aside on this device, or null while it keeps up. Set after two
   * sentences in a row came back later than they would take to say; cleared by `enable`.
   */
  slow: () => string | null;
  progress: () => NaturalProgress | null;
  /** Synthesis time of the last sentence, in milliseconds, or null before the first. */
  lastMs: () => number | null;
  /** Switch on: saves the preference and loads the model. Resolves with the status reached. */
  enable: () => Promise<NaturalStatus>;
  disable: () => void;
  /** Audio for one sentence, or null when the voice is off, not ready, failed, or late. */
  synthesise: (text: string) => Promise<Synthesised | null>;
  dispose: () => void;
}

export const PREF_KEY = 'conv.naturalVoice';
/** George: the British male voice, picked by ear from the five samples. A choice, not a measurement. */
export const DEFAULT_VOICE = 'bm_george';
/** A ceiling, not the usual wait: the usual wait is `allowanceMs`, which is shorter for every sentence under 220 characters. */
export const SENTENCE_BUDGET_MS = 20_000;
/**
 * How fast the voice speaks, derived from the four sentences measured in headless Chromium
 * on 2027-01-01 (59 chars in 4.65 s, 63 in 4.75 s, 28 in 2.02 s, 69 in 6.35 s: 12.7, 13.3,
 * 13.9 and 10.9 chars/s; mean 12.7, rounded down so the allowance errs generous).
 */
export const SPEECH_CHARS_PER_SECOND = 12;
/** Added to every allowance: the worker's round trip and the first word's latency. Estimated. */
export const GRACE_MS = 1_500;
/** Late sentences in a row before the voice steps aside. Two, so one slow sentence is not a verdict. */
export const LATE_STRIKES = 2;

/**
 * How long a sentence may take to make before the browser says it instead: as long as it
 * would take to say, plus the grace. A device that makes speech slower than it plays it would
 * leave a pause before every line longer than the line, and that was the twenty-second wait
 * the owner heard; a device at or above realtime keeps up, because the next sentence is made
 * while this one plays.
 */
export function allowanceMs(chars: number, ceilingMs = SENTENCE_BUDGET_MS): number {
  return Math.min(ceilingMs, GRACE_MS + (chars / SPEECH_CHARS_PER_SECOND) * 1000);
}
/** What the download is, said before it starts. The eight-bit model is 89 MB; the voice file is under one. */
export const DOWNLOAD_MB = 90;

export function createNaturalVoice(deps: NaturalDeps): NaturalVoice {
  const budget = deps.budgetMs ?? SENTENCE_BUDGET_MS;
  const voice = deps.voice ?? DEFAULT_VOICE;
  let status: NaturalStatus = deps.supported ? 'downloadable' : 'unsupported';
  let wanted = deps.supported && deps.store?.getItem(PREF_KEY) === 'on';
  let progress: NaturalProgress | null = null;
  let lastMs: number | null = null;
  let lastPace: { ms: number; seconds: number } | null = null;
  let late = 0;
  let slow: string | null = null;
  let worker: WorkerLike | null = null;
  let loading: Promise<NaturalStatus> | null = null;
  let nextId = 1;
  const pending = new Map<number, { resolve: (out: Synthesised | null) => void; timer: ReturnType<typeof setTimeout> }>();

  const changed = () => deps.onChange?.();

  const settle = (id: number, out: Synthesised | null) => {
    const waiting = pending.get(id);
    if (!waiting) return;
    pending.delete(id);
    clearTimeout(waiting.timer);
    waiting.resolve(out);
  };

  const spawn = (): Promise<NaturalStatus> =>
    new Promise((resolve) => {
      worker = deps.spawn();
      worker.onmessage = (event) => {
        const m = event.data;
        if (m.type === 'progress') {
          progress = { loaded: m.loaded, total: m.total };
          changed();
        } else if (m.type === 'ready') {
          status = 'ready';
          progress = null;
          changed();
          resolve(status);
        } else if (m.type === 'failed') {
          status = 'failed';
          progress = null;
          changed();
          resolve(status);
        } else if (m.type === 'audio') {
          lastMs = m.ms;
          lastPace = { ms: m.ms, seconds: m.seconds };
          settle(m.id, { blob: new Blob([m.wav], { type: 'audio/wav' }), ms: m.ms, seconds: m.seconds });
          changed();
        } else if (m.type === 'error') {
          settle(m.id, null);
        }
      };
      worker.postMessage({ type: 'load', ortBase: deps.ortBase });
    });

  const load = (): Promise<NaturalStatus> => {
    if (status === 'ready') return Promise.resolve(status);
    if (loading) return loading;
    status = 'loading';
    changed();
    loading = spawn().finally(() => {
      loading = null;
    });
    return loading;
  };

  /* A returning reader who switched it on last time gets it loading at once. */
  if (wanted) void load();

  const strike = () => {
    late += 1;
    if (late < LATE_STRIKES || slow) return;
    const pace = lastPace && lastPace.ms > 0 ? `${((lastPace.seconds * 1000) / lastPace.ms).toFixed(1)}× realtime` : 'slower than it plays';
    slow = `This device makes speech at ${pace}, slower than it is said.`;
    changed();
  };

  return {
    status: () => status,
    wanted: () => wanted,
    slow: () => slow,
    progress: () => progress,
    lastMs: () => lastMs,
    enable: () => {
      if (!deps.supported) return Promise.resolve(status);
      wanted = true;
      late = 0;
      slow = null;
      deps.store?.setItem(PREF_KEY, 'on');
      /* load() announces its own change; only a voice already loaded needs one here. */
      if (status === 'ready') changed();
      return load();
    },
    disable: () => {
      wanted = false;
      deps.store?.setItem(PREF_KEY, 'off');
      changed();
    },
    synthesise: (text) => {
      if (!wanted || status !== 'ready' || !worker || slow || !text.trim()) return Promise.resolve(null);
      const id = nextId++;
      const allowed = allowanceMs(text.trim().length, budget);
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          strike();
          settle(id, null);
        }, allowed);
        pending.set(id, {
          resolve: (out) => {
            if (out) late = 0;
            resolve(out);
          },
          timer,
        });
        worker!.postMessage({ type: 'say', id, text, voice, speed: 1 });
      });
    },
    dispose: () => {
      for (const id of [...pending.keys()]) settle(id, null);
      worker?.terminate();
      worker = null;
      if (status === 'ready' || status === 'loading') status = 'downloadable';
    },
  };
}

/** The button's text, from what is observed. */
export function naturalLabel(
  status: NaturalStatus,
  wanted: boolean,
  progress: NaturalProgress | null,
  lastMs: number | null,
  slow: string | null = null,
): string {
  if (status === 'unsupported') return 'This browser cannot run the natural voice.';
  if (status === 'ready' && wanted && slow) return `Natural voice paused. ${slow} Tap to try again.`;
  if (status === 'failed') return 'The natural voice could not be loaded. Try again.';
  if (status === 'loading') {
    const pct = progress && progress.total > 0 ? Math.round((100 * progress.loaded) / progress.total) : null;
    return pct === null ? 'Loading the natural voice…' : `Downloading the natural voice… ${pct}%`;
  }
  if (status === 'ready' && wanted) {
    return lastMs === null ? 'Natural voice on.' : `Natural voice on · ${(lastMs / 1000).toFixed(1)} s to make the last sentence.`;
  }
  if (status === 'ready') return 'Natural voice off. Turn it on.';
  return `Use the natural voice (downloads about ${DOWNLOAD_MB} MB once).`;
}

/** Whether this browser can run it at all: a worker and WebAssembly are the two things it needs. */
export function naturalSupported(): boolean {
  return typeof Worker !== 'undefined' && typeof WebAssembly !== 'undefined' && typeof Blob !== 'undefined';
}
