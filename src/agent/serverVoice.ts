/**
 * The natural voice, made on the server and played here.
 *
 * Every sentence the ear gets is sent to `/api/agent/voice-speak`, which answers with a WAV
 * made by Kokoro through the native runtime (`api/_lib/voice/speak.ts`). The phone, or the
 * desktop, only plays it. Always on: there is no preference to set and no button to press,
 * because the voice was the one thing every listen of 2027-01-01 said was wrong.
 *
 * The browser's own voice is the fallback, sentence by sentence, never the plan: a sentence
 * whose audio is not back inside its allowance is said by the browser, and after two such
 * misses in a row the server is rested for a while, so a dead server costs one gap and not
 * one per sentence. The rest ends by itself.
 *
 * One sentence at a time. The queue hands every sentence of a line over at once, and sent
 * together they shared one core: the first production log (2027-01-01) shows eight
 * sentences in flight at 0.27× to 0.9× realtime, three instances loading the model, and
 * the longer sentences missing their allowance. Sent one after another, each has the core
 * to itself and comes back at about 1.5× while the one before it is still playing.
 */
import { silentApiToken } from '../auth/msal.js';

export const DEFAULT_VOICE = 'bm_george';
/**
 * A sentence's allowance: a fixed part for the round trip and a function start, plus the
 * time the sentence takes to say, since the server makes speech at about 1.5× the rate
 * it plays (measured 2027-01-01 on one core: 1.49× to 1.58×). Capped by the ceiling.
 */
export const ROUND_TRIP_MS = 3_000;
export const SPEECH_CHARS_PER_SECOND = 12;
export const SENTENCE_CEILING_MS = 20_000;
/** Misses in a row before the server is rested. */
export const MISS_STRIKES = 2;
/** How long the server is rested after the strikes. */
export const REST_MS = 60_000;

export function allowanceMs(chars: number, ceilingMs = SENTENCE_CEILING_MS): number {
  return Math.min(ceilingMs, ROUND_TRIP_MS + (chars / SPEECH_CHARS_PER_SECOND) * 1000);
}

export interface ServerVoiceCounts {
  /** Sentences whose audio came back in time. */
  spoken: number;
  /** Sentences the browser had to say. */
  missed: number;
  lastFailure: string | null;
  /** Time the last sentence took to come back, ms. */
  lastMs: number | null;
}

export interface ServerVoiceDeps {
  doFetch?: typeof fetch;
  token?: () => Promise<string | null>;
  now?: () => number;
  voice?: string;
  onChange?: () => void;
}

export interface ServerVoice {
  /** The audio for one sentence, or null when the browser should say it. Never throws. */
  synthesise: (sentence: string) => Promise<Blob | null>;
  /** A word or two for the counter line: "ready", "warming", "resting (timed out)". */
  state: () => string;
  counts: () => ServerVoiceCounts;
}

async function bearer(): Promise<string | null> {
  try {
    return await silentApiToken();
  } catch {
    return null;
  }
}

/** The failure in a few words, for the counter line. */
export function missReason(status: number | null, detail: string | null, timedOut: boolean): string {
  if (timedOut) return 'timed out';
  if (status === 401 || status === 403) return 'not signed in';
  if (status !== null && status >= 500) return `server ${status}`;
  if (status !== null && status !== 200) return `http ${status}`;
  if (detail) return detail.slice(0, 48);
  return 'unknown';
}

export function createServerVoice(deps: ServerVoiceDeps = {}): ServerVoice {
  const doFetch = deps.doFetch ?? ((input, init) => fetch(input, init));
  const token = deps.token ?? bearer;
  const now = deps.now ?? (() => Date.now());
  const voice = deps.voice ?? DEFAULT_VOICE;
  const counts: ServerVoiceCounts = { spoken: 0, missed: 0, lastFailure: null, lastMs: null };
  let strikes = 0;
  let restingUntil = 0;
  let warmed = false;
  const changed = () => deps.onChange?.();

  const miss = (why: string): null => {
    counts.missed += 1;
    counts.lastFailure = why;
    strikes += 1;
    if (strikes >= MISS_STRIKES) {
      restingUntil = now() + REST_MS;
      strikes = 0;
    }
    changed();
    return null;
  };

  const speakOne = async (text: string): Promise<Blob | null> => {
    if (now() < restingUntil) return null;
    const auth = await token();
    if (!auth) return miss('not signed in');
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), allowanceMs(text.length));
    const started = now();
    try {
      const response = await doFetch('/api/agent/voice-speak', {
        method: 'POST',
        headers: { Authorization: `Bearer ${auth}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ text, voice }),
        signal: controller.signal,
      });
      if (!response.ok) {
        let detail: string | null = null;
        try {
          detail = ((await response.json()) as { error?: string }).error ?? null;
        } catch {
          detail = null;
        }
        return miss(missReason(response.status, detail, false));
      }
      const wav = await response.blob();
      if (wav.size <= 44) return miss('empty audio');
      counts.lastMs = now() - started;
      counts.spoken += 1;
      strikes = 0;
      warmed = true;
      changed();
      return wav.type ? wav : new Blob([wav], { type: 'audio/wav' });
    } catch (error) {
      return miss(missReason(null, error instanceof Error ? error.message : String(error), controller.signal.aborted));
    } finally {
      clearTimeout(timer);
    }
  };

  /* The chain every sentence joins. `speakOne` settles every failure to null, so it never breaks. */
  let queue: Promise<unknown> = Promise.resolve();
  const synthesise = (sentence: string): Promise<Blob | null> => {
    const text = sentence.trim();
    if (!text) return Promise.resolve(null);
    const turn = queue.then(() => speakOne(text));
    queue = turn;
    return turn;
  };

  const state = (): string => {
    if (now() < restingUntil) return `resting (${counts.lastFailure ?? 'missed'})`;
    if (!warmed) return counts.lastFailure ? `retrying (${counts.lastFailure})` : 'warming';
    return counts.lastMs === null ? 'ready' : `ready ${(counts.lastMs / 1000).toFixed(1)}s`;
  };

  return { synthesise, state, counts: () => ({ ...counts }) };
}
