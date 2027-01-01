/**
 * From a stream of recognition results to one utterance the panel can act on.
 *
 * The defect this replaces: the first final segment was acted on the moment it arrived.
 * Safari finalises on the shortest pause, so "Build a fifty megawatt campus in Dubai" came
 * back as "Build a 50 me", the panel answered that, the answer stopped the microphone (half
 * duplex stops it for every spoken line), and the rest of the sentence was never heard. A
 * person is done speaking when they have been quiet for a moment, not when the engine has
 * finished a segment, so the segments are gathered and handed over after a quiet gap.
 *
 * Results are read as the whole list each time, not from `resultIndex`: Safari rewrites
 * earlier entries, Chrome appends, and a reading of the whole list is right under both. A
 * session's list is stable and grows, so what has been committed is remembered as a count
 * of leading final entries, reset when a session starts.
 *
 * Pure: time and the scheduler are injected, so the gap is tested without a browser.
 */

export interface Segment {
  text: string;
  final: boolean;
}

export interface CollectorDeps {
  onUtterance: (utterance: string) => void;
  /** The running guess, committed words included, for showing what is being heard. */
  onGuess?: (guess: string) => void;
  /** Quiet after the last change before a finished utterance is handed over. */
  quietMs?: number;
  /** Shorter wait once the engine itself has said speech ended. */
  afterSpeechEndMs?: number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

export interface Collector {
  /** The whole results list, as the engine reports it. */
  results: (segments: readonly Segment[]) => void;
  /** The engine's own end-of-speech event: the final result is usually a moment behind it. */
  speechEnd: () => void;
  /** The session ended: whatever is held is handed over now, interim included. */
  ended: () => void;
  /** A session started: its results list begins again at zero. */
  session: () => void;
  /** Drop what is held without handing it over. */
  clear: () => void;
}

/** A defect on this number is a sentence cut in two or two sentences run together; it is estimated and tuned by ear. */
export const QUIET_MS = 900;
export const AFTER_SPEECH_END_MS = 350;
/** How many times a word still in progress may hold the sentence back before it is taken as it stands. */
export const MAX_HOLDS = 3;

const join = (parts: readonly string[]): string => parts.map((p) => p.trim()).filter(Boolean).join(' ');

export function createCollector(deps: CollectorDeps): Collector {
  const quietMs = deps.quietMs ?? QUIET_MS;
  const afterEndMs = deps.afterSpeechEndMs ?? AFTER_SPEECH_END_MS;
  const schedule = deps.schedule ?? ((fn, ms) => setTimeout(fn, ms));
  const cancel = deps.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>));

  let committedUpTo = 0;
  let finals: string[] = [];
  let interim = '';
  let lastGuess = '';
  let timer: unknown = null;
  let holds = 0;

  const stop = () => {
    if (timer !== null) cancel(timer);
    timer = null;
  };

  const guess = () => {
    const now = join([...finals, interim]);
    if (now !== lastGuess) {
      lastGuess = now;
      deps.onGuess?.(now);
    }
  };

  const commit = (withInterim: boolean) => {
    stop();
    holds = 0;
    const utterance = join(withInterim ? [...finals, interim] : finals);
    committedUpTo += finals.length;
    if (withInterim && interim.trim()) committedUpTo += 1;
    finals = [];
    interim = '';
    if (utterance) {
      lastGuess = '';
      deps.onGuess?.('');
      deps.onUtterance(utterance);
    }
  };

  const wait = (ms: number) => {
    stop();
    timer = schedule(() => {
      timer = null;
      /* Still mid-word: wait for it to settle rather than cut it, but not for ever. */
      if (interim.trim()) {
        holds += 1;
        if (holds <= MAX_HOLDS) {
          wait(ms);
          return;
        }
        commit(true);
        return;
      }
      if (finals.length > 0) commit(false);
    }, ms);
  };

  return {
    results: (segments) => {
      const fresh = segments.slice(committedUpTo);
      const nextFinals = fresh.filter((s) => s.final).map((s) => s.text);
      const nextInterim = join(fresh.filter((s) => !s.final).map((s) => s.text));
      const changed = nextInterim !== interim || nextFinals.join('\u0000') !== finals.join('\u0000');
      finals = nextFinals;
      interim = nextInterim;
      if (!changed) return;
      holds = 0;
      guess();
      if (finals.length > 0 || interim) wait(quietMs);
    },
    speechEnd: () => {
      if (finals.length > 0 || interim) wait(afterEndMs);
    },
    ended: () => {
      if (finals.length > 0 || interim.trim()) commit(true);
      else stop();
      committedUpTo = 0;
    },
    session: () => {
      stop();
      committedUpTo = 0;
      finals = [];
      interim = '';
    },
    clear: () => {
      stop();
      finals = [];
      interim = '';
      if (lastGuess) {
        lastGuess = '';
        deps.onGuess?.('');
      }
    },
  };
}
