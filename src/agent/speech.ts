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

/**
 * How long a turn of the brief may wait on the server.
 *
 * `estimated`. Not the spoken deadline above, which it used to share: that one is short
 * because the parser's reworded question is ready the whole time, and the brief has no
 * fallback — a turn that does not come back is a turn lost. It also has more to do than a
 * spoken reply: read the answer, record the figures, check every figure in the reply
 * against the case, and ask again (up to twice) when one does not hold. Eight seconds
 * passed the opening turn and failed the first answer, in production, on 2026-12-13.
 * Thirty is half the function's sixty-second ceiling.
 */
export const INTAKE_TIMEOUT_MS = 30_000;

/**
 * How long the sign-in may take to produce a token before the call goes without one.
 *
 * `estimated`. Renewing a token silently runs in a hidden frame that some browsers stall,
 * and that wait used to be counted against the server's deadline: a stalled renewal
 * reported itself as "the server did not answer" with no request ever sent. Bounded on
 * its own now, and a call that goes without a token gets the route's own refusal, which
 * says to sign in again.
 */
export const TOKEN_WAIT_MS = 10_000;

/** How long a run step may take. Vercel's own ceiling is 60 s; this sits just past it. */
export const RUN_CALL_TIMEOUT_MS = 65_000;

/**
 * How long the conversation route may take to start answering. The first sentence of a
 * streamed answer usually arrives in one to three seconds; past this, the person hears
 * that the server is slow rather than silence.
 */
export const CHAT_FIRST_BYTE_MS = 20_000;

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
 * How long a held microphone waits after a phrase before handing it on, ms.
 *
 * The recogniser returns a final result at every pause, and a pause is not the end of a
 * thought: "a new campus in Dubai" arrives, then half a second later "about twelve
 * megawatts". Sending the first the instant it lands is how an interface talks over
 * somebody, and it is what the previous build did — it ended the whole session at that
 * same pause, so the second half was never heard at all.
 *
 * `estimated`: conversational pauses within a sentence run to about half a second, and
 * the gap before somebody expects an answer is around two. This sits between, long enough
 * to carry a clause boundary and short enough that nobody wonders whether it heard them.
 */
export const SETTLE_MS = 1_200;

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
 * The female voices the platforms this runs on ship, by name.
 *
 * Roger: "Rodge should have a deep female voice without metallic accents." The metallic
 * ones are the local SAPI voices Windows has carried since XP (David, Zira, Hazel on a
 * bad day); the ones that do not sound like a modem are Edge's "Online (Natural)" voices,
 * Chromium's "Google UK English" voices and Apple's premium voices. A name is the only
 * handle the Web Speech API gives for any of this: there is no gender field.
 */
const FEMALE_NAMES =
  /\b(sonia|libby|maisie|hazel|susan|aria|jenny|michelle|ana|emma|ava|zira|kate|serena|martha|moira|fiona|tessa|karen|samantha|allison|victoria|susan|female)\b/i;
const NATURAL = /\b(natural|neural|online|premium|enhanced)\b/i;
const GOOGLE_UK_FEMALE = /google uk english female/i;
/** Google's American voice is female; there is no "female" in its name. */
const GOOGLE_US = /google us english/i;

/** The accent asked for. Roger: "I need a California accent": General American, en-US. */
export const SPEECH_LANG = 'en-US';

/**
 * The preference, as (which voices, which rule) in order. The accent asked for comes
 * first and a natural voice comes before a metallic one in either accent, because the
 * metallic voice was the first complaint and an American SAPI voice would bring it back:
 *
 *  1. a natural female voice in the accent (Edge's Aria, Jenny, Michelle, Ana, Emma, Ava);
 *  2. Google's voice in the accent (Google US English, female);
 *  3. a natural female voice in any English (Sonia, Libby…);
 *  4. Google's British female voice;
 *  5. a female voice in the accent (Samantha, Zira);
 *  6. any female voice, then any natural voice, then the Google and named male voices.
 */
type Prefers = (name: string) => boolean;
const naturalFemale: Prefers = (n) => NATURAL.test(n) && FEMALE_NAMES.test(n);
const PREFERENCE: readonly { pool: 'accent' | 'english'; prefers: Prefers }[] = [
  { pool: 'accent', prefers: naturalFemale },
  { pool: 'accent', prefers: (n) => GOOGLE_US.test(n) || GOOGLE_UK_FEMALE.test(n) },
  { pool: 'english', prefers: naturalFemale },
  { pool: 'english', prefers: (n) => GOOGLE_UK_FEMALE.test(n) || GOOGLE_US.test(n) },
  { pool: 'accent', prefers: (n) => FEMALE_NAMES.test(n) },
  { pool: 'english', prefers: (n) => FEMALE_NAMES.test(n) },
  { pool: 'english', prefers: (n) => NATURAL.test(n) },
  { pool: 'english', prefers: (n) => /google uk english male/i.test(n) },
  { pool: 'english', prefers: (n) => /\b(daniel|oliver|arthur)\b/i.test(n) },
];

/**
 * The voice to speak with, or null to leave the platform's default in place.
 *
 * The accent asked for first, then any English, by the preference above, then any voice
 * in the accent at all. Never a non-English voice: the figures would be read in the
 * wrong language, which is worse than the default.
 */
export function pickVoice(voices: readonly VoiceLike[], lang: string = SPEECH_LANG): VoiceLike | null {
  // `en-GB`, `en_GB` and bare `en`; `\b` alone rejected the underscore form Chromium uses.
  const english = voices.filter((v) => /^en([-_]|$)/i.test(v.lang));
  if (english.length === 0) return null;
  const accent = english.filter((v) => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase());
  for (const { pool, prefers } of PREFERENCE) {
    const hit = (pool === 'accent' ? accent : english).find((v) => prefers(v.name));
    if (hit) return hit;
  }
  return accent[0] ?? null;
}

/**
 * Pitch, below the default. `estimated`: "deep" is Roger's word for it; 1.0 is the
 * voice's own register and 0.85 is the lowest setting at which the Google and Natural
 * voices still sound like themselves rather than slowed tape.
 */
export const SPEECH_PITCH = 0.85;

/**
 * Rate, well under the default: about 128 words a minute at the 150 the estimate assumes.
 * `estimated`: the owner asked for slower speech (2026-10-18); 0.95 read as fast to him.
 */
export const SPEECH_RATE = 0.85;

const DIGIT_WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
const digitWord = (d: string) => DIGIT_WORDS[Number(d)] ?? d;

/**
 * The reply as it should be read in the transcript.
 *
 * Rodge's lines are written with spaced em dashes and semicolons, which read as one long
 * breath on screen. Roger: work more on the natural punctuation in the written
 * transcript. A pair of dashes around an aside becomes a pair of commas; a lone dash
 * becomes a comma; a semicolon ends the sentence. Unspaced dashes are left alone,
 * because "35–45" is a range, not a pause. Applied to what the transcript displays only:
 * the stored text, the tests and the voice are unchanged.
 */
export function forReading(text: string): string {
  return (
    text
      .replace(/\s+[—–]\s+/g, ', ')
      .replace(/;\s+([a-z])/g, (_, c: string) => `. ${c.toUpperCase()}`)
      .replace(/;\s+/g, '. ')
      // A comma meeting other punctuation is the dash's leftover, not a pause.
      .replace(/,\s*([.,:?!])/g, '$1')
      .replace(/:\s*,\s*/g, ': ')
  );
}

/**
 * The reply as it should be spoken, which is not as it is written.
 *
 * The transcript is the written record and keeps "4N/3", "30 MW" and "DSCR". The voice
 * reads those as "four n slash three", "thirty M W" and "disker", and an em-dash as
 * nothing at all, so the clause after it runs into the one before. Roger: "the flow of
 * the words should respect natural punctuation." A dash becomes a comma, which every
 * voice pauses on; the arrangements, the units and the acronyms are spelled the way an
 * engineer says them. Applied to the text handed to synthesis only.
 */
export function forSpeech(text: string): string {
  return (
    text
      // A dash is a pause. Most voices skip it; some say "dash".
      .replace(/\s+[—–]\s+/g, ', ')
      .replace(/[—–]/g, ', ')
      // The arrangements, longest shape first so "2(N+1)" is not read as "2" then "N+1".
      .replace(/\b(\d)\(N\+(\d)\)/g, (_, a: string, b: string) => `${digitWord(a)} times N plus ${digitWord(b)}`)
      .replace(/\b(\d)N\/(\d)\b/g, (_, a: string, b: string) => `${digitWord(a)} N over ${digitWord(b)}`)
      .replace(/\b(\d)N\+(\d)\b/g, (_, a: string, b: string) => `${digitWord(a)} N plus ${digitWord(b)}`)
      .replace(/\bN\+(\d)\b/g, (_, b: string) => `N plus ${digitWord(b)}`)
      .replace(/\b(\d)N\b/g, (_, a: string) => `${digitWord(a)} N`)
      // Units.
      .replace(/\bMWh\b/g, 'megawatt hour')
      .replace(/\bkWh\b/g, 'kilowatt hour')
      .replace(/\bMW\b/g, 'megawatts')
      .replace(/\bkW\b/g, 'kilowatts')
      .replace(/(\d)×/g, '$1 times')
      // Acronyms a voice would try to pronounce as words. "IT" is the one that matters:
      // "thirty megawatts of IT" was read as "of it".
      .replace(/\b(DSCR|IRR|NPV|PUE|UPS|BOQ|CRAH|CDU|DLC|EPC|IT)\b/g, (m: string) => m.split('').join(' '))
  );
}

export interface VoiceSupport {
  /** Speech to text. Chromium and Safari, prefixed; absent in Firefox. */
  canListen: boolean;
  /** Text to speech. Near-universal. */
  canSpeak: boolean;
  /** Said on screen when either is missing. */
  note: string | null;
}

/**
 * What this browser can do, reported as two capabilities rather than one flag.
 *
 * Support is uneven and the halves fail separately: `SpeechRecognition` is Chromium and
 * Safari, prefixed, and absent from Firefox, while `speechSynthesis` is near-universal.
 * A reader on Firefox can still be spoken to and is entitled to be told which half is
 * missing rather than that "voice does not work".
 *
 * It lives here, beside the rest of the Web Speech knowledge, because it used to live in
 * `useVoice.ts` — and that file was a hook. So the only way for anything to ask what the
 * browser supported was to import from a React hook module, which is how the second
 * microphone implementation came to import from the first one it replaced.
 */
export function detectSupport(
  w: typeof globalThis & Record<string, unknown> = globalThis as never,
): VoiceSupport {
  const canListen = Boolean(w.SpeechRecognition ?? w.webkitSpeechRecognition);
  const canSpeak = typeof w.speechSynthesis !== 'undefined';
  if (canListen && canSpeak) return { canListen, canSpeak, note: null };
  if (!canListen && canSpeak) {
    return {
      canListen,
      canSpeak,
      note: 'This browser cannot transcribe speech, so Rodge can answer out loud but cannot hear you. Type instead, or use Chrome or Edge. Firefox has no speech recognition.',
    };
  }
  if (canListen && !canSpeak) {
    return {
      canListen,
      canSpeak,
      note: 'This browser cannot speak, so Rodge will answer in writing. Everything it would have said appears in the transcript.',
    };
  }
  return {
    canListen,
    canSpeak,
    note: 'This browser supports neither speech recognition nor speech synthesis. The conversation works as text.',
  };
}
