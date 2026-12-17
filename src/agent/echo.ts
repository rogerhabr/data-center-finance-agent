import { isBareAssent, isBareRefusal } from './conversation.js';

/*
 * Telling the agent's own voice apart from somebody interrupting it.
 *
 * Barge-in means leaving the microphone open while the synthesiser talks, and the moment you
 * do that the recogniser hears the synthesiser and hands back the agent's own sentence as the
 * next thing the reader said. The half-duplex version of this surface avoided the problem by
 * stopping the microphone; this module is what makes it safe not to.
 *
 * **Why acoustic echo cancellation is not the answer on its own.** The browser's canceller
 * subtracts what the browser is rendering. `speechSynthesis` is not rendered by the browser —
 * on Windows it goes out through the OS speech engine, on macOS through the system
 * synthesiser — so there is often no reference signal for it and nothing to subtract. AEC is
 * still asked for, because it costs nothing and it does work where the platform routes TTS
 * through the render path or the reader is on headphones. But the mechanism that has to hold
 * when it does not is this one, at the text layer, where we have something AEC never does:
 * we know exactly what the agent is saying.
 *
 * **The rule that cannot be got wrong.** A bare yes or a bare no is never suppressed. Those
 * are the two utterances the whole platform turns on — they answer a gate — and swallowing
 * one as an echo would be the single worst failure available to this module. They are checked
 * against the same closed sets the typed path uses, so the ear and the keyboard cannot drift
 * apart on what counts as an answer.
 */

/** Words whose only purpose is to stop the agent talking. Never echo, whatever was being said. */
const BARGE: ReadonlySet<string> = new Set([
  'stop', 'wait', 'hold', 'hold on', 'enough', 'quiet', 'shut up', 'pause', 'skip',
  'hang on', 'never mind', 'nevermind', 'forget it', 'shush', 'silence',
]);

/** The longest a barge command can be before it is just a sentence that starts with "stop". */
const MAX_BARGE_TOKENS = 3;

/** Case, punctuation and spacing carry no meaning here, exactly as on the typed path. */
function plainly(utterance: string): string {
  return utterance
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/*
 * Every way a figure can come back, reduced to one token.
 *
 * The agent writes "1.45" and the synthesiser says "one point four five"; Chrome's recogniser
 * then returns either the digits or the words, unpredictably and sometimes both within a
 * sentence. Comparing the written form against the heard form therefore matches nothing, which
 * is the defect the first version of this module shipped with and the tests caught. Numbers are
 * collapsed to a single class so that a figure matches a figure however either side spelt it.
 *
 * The cost is that two different figures now look alike, which is paid for by MIN_CONTENT_TOKENS
 * below.
 */
const NUMBER_WORDS: ReadonlySet<string> = new Set([
  'zero', 'oh', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen', 'eighteen',
  'nineteen', 'twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
  'hundred', 'thousand', 'million', 'billion', 'point', 'minus', 'negative', 'per', 'cent',
]);

const NUMBER = '#';

/**
 * Words as both sides would have them.
 *
 * Single letters are joined up because the agent says acronyms spelt out — "D S C R" — and the
 * recogniser hands back the word it heard, "dscr". Without this the app's most distinctive
 * vocabulary is exactly the part that never matches.
 */
function canonical(text: string): string[] {
  const plain = plainly(text).replace(/\b[a-z]( [a-z]\b)+/g, (run) => run.replace(/ /g, ''));
  if (!plain) return [];
  return plain
    .split(' ')
    .map((word) => (/^\d+$/.test(word) || NUMBER_WORDS.has(word) ? NUMBER : word));
}

/** An interruption whose whole content is "be quiet". */
export function isBargeCommand(utterance: string): boolean {
  const plain = plainly(utterance);
  if (!plain) return false;
  if (BARGE.has(plain)) return true;
  const words = plain.split(' ');
  return words.length <= MAX_BARGE_TOKENS && words.every((w) => BARGE.has(w));
}

/**
 * How much of what was heard also appears in what is being said.
 *
 * A bag rather than a sequence because a recogniser returns a stretch of the middle of a
 * sentence as often as its start, and because somebody talking over the agent produces words
 * the agent is not saying — which is the signal, and it survives reordering.
 */
export function overlapRatio(heard: string, spoken: string): number {
  const heardWords = canonical(heard);
  if (heardWords.length === 0) return 0;
  const spokenWords = new Set(canonical(spoken));
  const shared = heardWords.filter((w) => spokenWords.has(w)).length;
  return shared / heardWords.length;
}

/** Words that are not figures. What is left of an utterance once the numbers are set aside. */
const contentCount = (heard: string): number => canonical(heard).filter((w) => w !== NUMBER).length;

/** Above this share of words in common, it is the agent's voice coming back. */
const ECHO_THRESHOLD = 0.6;

/**
 * Below this many non-figure words, an utterance is never suppressed.
 *
 * This is what pays for collapsing every number into one class. "Sixty megawatts" and "fifty
 * megawatts" are identical once the figures match each other, so a reader changing a value
 * would be silenced by the agent having just said the old one — and that is the reader's most
 * common interruption, not a rare one.
 *
 * The other side of the trade is that a two-word fragment of the agent's own sentence can get
 * through. Taken deliberately: a stray fragment reaches the agent as steering, which it reads
 * and answers, while a swallowed instruction simply never happens and leaves no trace.
 */
const MIN_CONTENT_TOKENS = 3;

/**
 * Recognition lags the audio, so an echo can arrive after the sentence has finished playing.
 * The window is generous because the cost of closing it early is acting on the agent's own
 * words, and the cost of leaving it open is ignoring a sentence said in the second after the
 * agent stopped — which the reader will simply repeat.
 */
const TAIL_MS = 2500;

/** A few sentences. Enough to cover what could still be in the air, and no more. */
const MAX_RECENT_CHARS = 1200;

export interface EchoGuard {
  /** The synthesiser has begun this sentence. */
  spoke: (text: string) => void;
  /** It has stopped. The tail window starts now. */
  finished: () => void;
  /** True where this transcript is the agent hearing itself. */
  isEcho: (heard: string) => boolean;
  /** Forget everything said so far — used when a turn ends and the slate is clean. */
  clear: () => void;
}

export function createEchoGuard(clock: () => number = Date.now): EchoGuard {
  /* What is being said, and what was said recently enough still to be coming back. */
  let recent = '';
  let speaking = false;
  let endedAt = 0;

  return {
    spoke: (text) => {
      /*
       * What is kept has to stay small, and this is why.
       *
       * A run speaks a line per step, and left to accumulate the corpus becomes a few hundred
       * words of finance vocabulary. Overlap against a corpus that size climbs towards one for
       * almost anything a reader could say about the case, so the guard would quietly turn
       * into a gag somewhere around the tenth step. Only speech recent enough still to be
       * echoing is of any use, so anything older than the tail window is dropped outright and
       * the remainder is capped.
       */
      if (!speaking && clock() - endedAt > TAIL_MS) recent = '';
      recent = `${recent} ${text}`.trim();
      if (recent.length > MAX_RECENT_CHARS) recent = recent.slice(-MAX_RECENT_CHARS);
      speaking = true;
    },
    finished: () => {
      speaking = false;
      endedAt = clock();
    },
    clear: () => {
      recent = '';
      speaking = false;
      endedAt = 0;
    },
    isEcho: (heard) => {
      if (!speaking && clock() - endedAt > TAIL_MS) return false;
      if (!recent.trim()) return false;
      /* The three kinds of utterance that are always the reader, never the speaker. */
      if (isBareAssent(heard) || isBareRefusal(heard) || isBargeCommand(heard)) return false;
      if (contentCount(heard) < MIN_CONTENT_TOKENS) return false;
      return overlapRatio(heard, recent) >= ECHO_THRESHOLD;
    },
  };
}
