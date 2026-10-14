/**
 * The timing and chunking rules that keep Rodge from hanging.
 *
 * Pure, so each can be held to a number in a test. The failures they answer were all
 * found by reading `useVoice.ts` and `client.ts` for what happens when a browser API or
 * a server does not do what it is supposed to — which, for the Web Speech API, is daily:
 *
 *  - the server call had no timeout, so a slow or stuck function (Vercel allows 60 s)
 *    parked him in "thinking" with nothing said;
 *  - the recogniser restarted itself on every `onend` with no backoff and no cap, so a
 *    repeating `network` error became a tight start/error/end loop;
 *  - synthesis `onend` is not guaranteed to fire in Chromium (a garbage-collected
 *    utterance, a paused engine), and while it has not the microphone stays suspended;
 *  - Chromium stops an utterance longer than roughly fifteen seconds unless it is
 *    paused and resumed, which cut his longer sentences off mid-figure;
 *  - no voice was ever chosen, so he spoke in whatever the platform's first voice was.
 *
 * Every constant here is `estimated`: a judgement about a conversation, not a
 * measurement, and each says so beside its value.
 */

/**
 * How long a turn may wait on the model before the parser's own fallback is spoken.
 *
 * `estimated`: long enough for a warm function (sub-second) and a cold one (two to four
 * seconds); short enough that a person waiting in silence has not yet concluded he is
 * broken. The parser's reworded question is always ready, so waiting longer buys only
 * the chance of a better answer, and after eight seconds that chance is not worth the
 * silence.
 */
export const CONVERSE_TIMEOUT_MS = 8_000;

/** How long a run step may take. Vercel's own ceiling is 60 s; this sits just past it. */
export const RUN_CALL_TIMEOUT_MS = 65_000;

/**
 * Restarts of the recogniser allowed with nothing heard in between.
 *
 * A healthy session restarts often — Chromium ends a continuous session on its own every
 * minute or so — but each of those is followed by a result. Six in a row with no result
 * is a recogniser that cannot run, and restarting it a seventh time only hides that.
 * `estimated`.
 */
export const MAX_RESTARTS_WITHOUT_RESULT = 6;

/**
 * The pause before the n-th consecutive restart, ms: none for the first, then doubling
 * from a quarter second and capped at four. `estimated`.
 */
export function restartDelayMs(attempt: number): number {
  if (!Number.isFinite(attempt) || attempt <= 0) return 0;
  return Math.min(4_000, 250 * 2 ** (attempt - 1));
}

/**
 * Speaking rate assumed for the watchdog, words per minute at rate 1.0.
 *
 * `estimated`: British English synthesis voices run between 150 and 180 at the default
 * rate; the low end is taken so the watchdog never fires on a voice that is merely slow.
 */
export const WORDS_PER_MINUTE = 150;

/** Margin added to the expected duration before the watchdog gives up on `onend`. `estimated`. */
export const WATCHDOG_MARGIN_MS = 2_000;

/**
 * How long to wait for synthesis to report the end of `text` before assuming it never
 * will: the time the words should take at the rate, plus a margin.
 */
export function speechWatchdogMs(text: string, rate: number): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
  return Math.ceil((words / (WORDS_PER_MINUTE * safeRate)) * 60_000) + WATCHDOG_MARGIN_MS;
}

/**
 * Longest chunk handed to synthesis in one utterance, characters.
 *
 * `estimated`: about twelve seconds of speech at the rate above, under Chromium's cut-off
 * with room for a slow voice.
 */
export const SPEECH_CHUNK_CHARS = 180;

/**
 * Split a reply into utterances short enough to finish, on sentence boundaries.
 *
 * Breaks only after sentence punctuation, or after a clause separator when a sentence
 * is itself too long, and never inside a number — "7,000" and "1.39" are one token. A
 * sentence that still cannot be broken is spoken whole rather than torn.
 */
export function chunkForSpeech(text: string, maxChars: number = SPEECH_CHUNK_CHARS): string[] {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (!clean) return [];
  // A sentence ends at .!? followed by a space and a capital, so "2.83 million" and
  // "7,000 kilowatts" stay whole. The first cut split on every full stop and broke a
  // figure at its decimal point, which the test for lost words caught.
  const sentences = clean.split(/(?<=[.!?])\s+(?=[A-Z"“(])/).map((s) => s.trim()).filter(Boolean);
  const out: string[] = [];
  let current = '';
  const push = () => {
    if (current.trim()) out.push(current.trim());
    current = '';
  };
  for (const sentence of sentences) {
    const pieces = sentence.length > maxChars ? splitClauses(sentence, maxChars) : [sentence];
    for (const piece of pieces) {
      if (current && current.length + 1 + piece.length > maxChars) push();
      current = current ? `${current} ${piece}` : piece;
    }
  }
  push();
  return out;
}

/** Break one over-long sentence after clause separators — dashes, semicolons, commas. */
function splitClauses(sentence: string, maxChars: number): string[] {
  const clauses = sentence.split(/(?<=[;,—–-])\s+/);
  const out: string[] = [];
  let current = '';
  for (const clause of clauses) {
    if (current && current.length + 1 + clause.length > maxChars) {
      out.push(current.trim());
      current = clause;
    } else {
      current = current ? `${current} ${clause}` : clause;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

/** The subset of `SpeechSynthesisVoice` the choice needs, so it can be tested without a browser. */
export interface VoiceLike {
  name: string;
  lang: string;
  localService?: boolean;
  default?: boolean;
}

/**
 * Names that identify a natural-sounding voice on the platforms this runs on, in
 * preference order. Chromium's "Google UK English" voices and the neural voices Apple
 * and Microsoft ship are the ones that do not sound like a modem.
 */
const PREFERRED_VOICE_NAMES = [
  /google uk english female/i,
  /google uk english male/i,
  /\bnatural\b/i,
  /\bneural\b/i,
  /\bonline\b/i,
  /\b(daniel|serena|kate|oliver|arthur|martha)\b/i,
  /\bsamantha\b/i,
];

/**
 * The voice to speak with, or null to leave the platform's default in place.
 *
 * British English first, then any English, each by the preference list, then any
 * British voice at all. Never a non-English voice: the figures would be read in the
 * wrong language, which is worse than the default.
 */
export function pickVoice(voices: readonly VoiceLike[], lang = 'en-GB'): VoiceLike | null {
  // `en-GB`, `en_GB` and bare `en`; `\b` alone rejected the underscore form Chromium uses.
  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (english.length === 0) return null;
  const local = english.filter((v) => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase());
  for (const pool of [local, english]) {
    for (const pattern of PREFERRED_VOICE_NAMES) {
      const hit = pool.find((v) => pattern.test(v.name));
      if (hit) return hit;
    }
  }
  return local[0] ?? null;
}
