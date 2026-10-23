// Rodge, as a shape.
//
// A thing that moves constantly on every screen has to earn it. Decoration that pulses
// forever is a battery cost, an accessibility problem and, after ten minutes, invisible.
// So the mark is a status indicator: its speed, colour and the word beside it all say what
// Rodge is doing, and a reader who glances at the corner learns something rather than
// watching an ornament.
//
// It is also the one piece of this interface that will be on screen for the whole demo
// video, so it says the product's thesis without a caption: Rodge is always there, it is
// never pretending to work when it is not, and when it is waiting on a person it says so
// in a different colour and a different rhythm.
import type { RunView } from './runView.js';
import { voiceMarkView, type VoiceState } from './voice.js';

export type MarkState =
  | 'idle'
  | 'working'
  | 'waiting'
  | 'settled'
  | 'stopped'
  // The voice states. They are part of this union rather than a parallel one so that no
  // screen can show a shape outside it, and so the CSS has exactly one list of states to
  // colour. `armed` is the microphone being open without anything being taken down.
  | 'armed'
  | 'listening'
  | 'speaking'
  | 'thinking';

export interface MarkView {
  state: MarkState;
  /** Read by a screen reader, and the title on hover. Always a full sentence. */
  label: string;
  /**
   * Seconds for one full cycle of the slowest layer. Lower is more urgent.
   *
   * Carried as data rather than left to CSS so the relationship between states is
   * visible in one place: waiting is faster than working on purpose, because it is the
   * only state that needs a person to notice it.
   */
  period: number;
}

/**
 * The equaliser Rodge shows while he speaks: seven bars across the core, each on its own
 * period and phase so they rise and fall out of step, like a level meter on a mixing desk.
 *
 * Synthetic, and said so: browser speech synthesis exposes no audio stream, so no bar can
 * follow the real waveform. What the bars carry is the state — they exist only while he is
 * speaking — and the colours are the product's own tokens, one per bar. The periods are
 * `estimated`: short enough to read as sound, mutually incommensurate so the pattern never
 * visibly repeats, as the petals' rates are.
 */
export const EQ_BARS: readonly { x: number; period: number; delay: number }[] = Object.freeze([
  { x: 30, period: 0.47, delay: -0.1 },
  { x: 36, period: 0.61, delay: -0.3 },
  { x: 42, period: 0.38, delay: -0.2 },
  { x: 48, period: 0.53, delay: -0.5 },
  { x: 54, period: 0.71, delay: -0.15 },
  { x: 60, period: 0.44, delay: -0.4 },
  { x: 66, period: 0.58, delay: -0.25 },
]);

const VIEWS: Record<MarkState, Omit<MarkView, 'state'>> = {
  idle: {
    label: 'Rodge is idle. Nothing is running.',
    // Slow enough to read as breathing rather than as progress. An idle agent that
    // looks busy is a lie told every second it is on screen.
    period: 12,
  },
  working: {
    label: 'Rodge is working.',
    period: 4,
  },
  waiting: {
    // The only state that needs a person, so it is the fastest and the warmest.
    label: 'Rodge is waiting on you to approve a change.',
    period: 2,
  },
  settled: {
    label: 'Rodge has finished.',
    period: 16,
  },
  stopped: {
    label: 'Rodge stopped.',
    period: 20,
  },
  /*
   * The voice states' periods and labels live in `voice.ts`, next to the reasoning about
   * why listening is the most urgent thing this interface can be doing. These entries are
   * the fallbacks for a state asked for without a voice session, which should not happen
   * and must not produce an undefined period if it does.
   */
  armed: { label: 'Your microphone is open and Rodge is waiting to be called by name.', period: 4.2 },
  listening: { label: 'Rodge is listening.', period: 1.4 },
  speaking: { label: 'Rodge is speaking.', period: 2.6 },
  thinking: { label: 'Rodge is working out an answer.', period: 3.2 },
};

/**
 * What a conversation is waiting on, when it is waiting on the person.
 *
 * The mark knew about the agent's runs and the microphone, and nothing else — so a typed
 * conversation left it reading "Rodge is idle. Nothing is running." while Rodge had just
 * asked a question and was waiting for the answer.
 *
 * The worse of the two cases was not the interview. It was `pending`: a dictated change is
 * read back and held until it is confirmed, and that safeguard only works if somebody
 * notices it is there. The mark said idle through all of it.
 */
export interface ConversationMark {
  /** A change has been read back and is waiting to be confirmed. */
  pending: boolean;
  /** An interview is running, so a question is on the table. */
  interviewing: boolean;
}

/**
 * Which shape to draw, given a run, a microphone and a conversation.
 *
 * Takes the run rather than a status string so there is one mapping from the engine's
 * states to the visible ones, and no screen can invent its own.
 *
 * **Order is urgency, and it is deliberate.** Voice first: a live microphone and a
 * speaking agent are the two things a person has to see without going looking. Then the
 * conversation, because both of its states are ones only a person can clear. The run last,
 * because something grinding away underneath is the least urgent of the three.
 *
 * Both conversation states reuse `waiting` rather than introducing a shape of their own.
 * That is not economy — `waiting` already means "this needs a person to notice it", which
 * is exactly what a held change and an unanswered question both are. Only the sentence
 * differs, because what the person has to do differs.
 */
export function markStateOf(
  run: RunView | null,
  voice: VoiceState = 'off',
  conversation?: ConversationMark,
): MarkView {
  const spoken = voiceMarkView(voice);
  if (spoken) return spoken;

  if (conversation?.pending) {
    return { state: 'waiting', ...VIEWS.waiting };
  }
  if (conversation?.interviewing) {
    return {
      state: 'waiting',
      label: 'Rodge has asked you a question and is waiting for the answer.',
      period: VIEWS.waiting.period,
    };
  }

  const state = stateFor(run);
  return { state, ...VIEWS[state] };
}

function stateFor(run: RunView | null): MarkState {
  if (!run) return 'idle';
  switch (run.status) {
    case 'awaiting_approval':
      return 'waiting';
    case 'done':
      return 'settled';
    case 'failed':
    case 'cancelled':
      return 'stopped';
    default:
      return 'working';
  }
}

/**
 * The three petals the mark is built from.
 *
 * Three overlapping ellipses on independent rotations produce a silhouette that reads as
 * morphing without animating a path, which is the part browsers disagree about. The
 * offsets are deliberately not equal thirds: at 120° apart the shape returns to itself
 * every third of a turn and the motion reads as spinning rather than changing.
 */
export interface Petal {
  rx: number;
  ry: number;
  /** Degrees of initial rotation. */
  turn: number;
  /** Multiplier on the base period, so the layers drift out of phase and back. */
  rate: number;
  opacity: number;
}

export const PETALS: readonly Petal[] = Object.freeze([
  { rx: 42, ry: 19, turn: 0, rate: 1, opacity: 0.5 },
  { rx: 36, ry: 24, turn: 67, rate: 1.47, opacity: 0.38 },
  { rx: 22, ry: 40, turn: 139, rate: 0.83, opacity: 0.32 },
]);

/**
 * How elongated the petals are.
 *
 * Near-circular layers produce no morph: rotating a circle leaves the silhouette
 * unchanged, so three almost-round ellipses read as a blob with a core, which is what the
 * first version of this shipped. Eccentricity is what makes the outline change as the
 * layers turn, and it is asserted rather than left to whoever next adjusts the numbers.
 */
export const eccentricityOf = (p: Petal): number => Math.max(p.rx, p.ry) / Math.min(p.rx, p.ry);

/**
 * Does any pair of petals share a period?
 *
 * If two layers return to their starting angle together the silhouette repeats and the
 * morph becomes a rotation. Exported so a test can assert the rates stay incommensurate
 * rather than trusting that nobody rounds one of them later.
 */
export function ratesAreDistinct(petals: readonly Petal[] = PETALS): boolean {
  const rates = petals.map((p) => p.rate);
  return new Set(rates).size === rates.length;
}
