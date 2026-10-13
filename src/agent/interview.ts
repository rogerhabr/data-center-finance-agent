import { REGIONS } from '../engine/reference';
import type { ModelInputs } from '../engine/types';
import type { Change } from './voice';

/**
 * Building a case from nothing, one question at a time.
 *
 * The product's normal path is twelve stages of forms, which is the right shape for
 * somebody who knows what they are building. It is the wrong shape for somebody who has
 * just arrived and wants a number: they do not know which of eighty fields matter, and the
 * empty model cannot tell them because every field looks equally blank.
 *
 * So Rodge can ask instead. Ten questions, in the order a project is actually decided —
 * where, how big, for how long, at what rate, on what power, on what debt — and at the end
 * there is a case that prices.
 *
 * **One definition per field, and no second copy of the field registry.** A step carries a
 * question and the stored key of the field it fills, and nothing else: no units, no
 * sections, no read-back wording. Resolving that key to a field, converting the spoken
 * number and composing the read-back are all `voice.ts`'s job, through the same
 * `changeFor` the dictated path uses — so a number given in an interview is stored and
 * read back identically to one dictated at a form.
 *
 * That split is also what keeps the two modules acyclic. An earlier version imported the
 * field registry here to build the script at module load, which made `voice.ts` and this
 * file import each other the moment the session needed to carry an interview. The
 * conversion is injected instead.
 *
 * **It is pure.** The whole interview can be driven in a test with no microphone and no
 * browser, which is the only way the Web Speech API half of this product can be proven at
 * all.
 */

export interface InterviewStep {
  /** Stable id, and the stored key of the field it fills. */
  id: string;
  /** What Rodge asks, out loud. */
  ask: string;
}

/**
 * Turns a spoken answer into a change to one named field.
 *
 * Injected rather than imported, so this module never reaches into the field registry.
 * `voice.ts` supplies `changeFor` against its own `SETTABLE`.
 */
export type Convert = (key: string, said: string) => Change | null;

/**
 * The questions, in the order a project is decided rather than the order the stages run.
 *
 * Region first because it moves the cost index, the tariff, the grid intensity, the tax
 * rate and the climate at once — answering it later would mean re-deriving everything
 * already given. Load next because every quantity downstream is sized off it. Money last,
 * because a rate and a gearing mean nothing until there is something to apply them to.
 */
const QUESTIONS: readonly InterviewStep[] = Object.freeze([
  { id: 'region', ask: 'Which market is this in? I know Dubai, Riyadh, Frankfurt, Dublin, Singapore and sixteen others.',
  },
  { id: 'dlcLoadKw', ask: 'How much direct liquid cooled IT load? You can say it in megawatts or kilowatts.',
  },
  { id: 'airLoadKw', ask: 'And how much air cooled load?' },
  { id: 'horizonYears', ask: 'Over how many years should the model run?' },
  { id: 'priceUsdPerKwMonth', ask: 'What colocation rate are you assuming, in dollars per kilowatt per month?' },
  { id: 'tariffUsdPerKwh', ask: 'What is the power tariff, in dollars per kilowatt hour?' },
  { id: 'gearingPct', ask: 'What gearing — debt as a percentage of funded cost?' },
  { id: 'interestRatePct', ask: 'At what interest rate?' },
  { id: 'debtTenorYears', ask: 'Over what debt tenor, in years?' },
  { id: 'taxRatePct', ask: 'And the corporate tax rate?' },
]);

/** The script: a question and the field it fills. Order is the order above. */
export const INTERVIEW: readonly InterviewStep[] = QUESTIONS;

export interface InterviewState {
  /** True while Rodge is driving the questions. */
  active: boolean;
  /** Step ids already answered in this run, in the order they were answered. */
  answered: readonly string[];
}

export const idleInterview = (): InterviewState => ({ active: false, answered: [] });

export const beginInterview = (): InterviewState => ({ active: true, answered: [] });

/**
 * The question to ask now, or null when there are none left.
 *
 * Driven by what has been answered IN THIS RUN rather than by what the model currently
 * holds. That is deliberate: every field already has a value, because an empty model is
 * full of defaults and zeroes, so "is it set" cannot distinguish a figure somebody chose
 * from one nobody has looked at. Asking the question is what makes the answer the user's.
 */
export function currentStep(state: InterviewState): InterviewStep | null {
  if (!state.active) return null;
  return INTERVIEW.find((step) => !state.answered.includes(step.id)) ?? null;
}

/** How far through, for the screen. Both numbers, never a bare percentage. */
export function interviewProgress(state: InterviewState): { done: number; total: number } {
  return { done: state.answered.length, total: INTERVIEW.length };
}

/** Mark a step answered and move on. */
export function recordAnswer(state: InterviewState, stepId: string): InterviewState {
  if (state.answered.includes(stepId)) return state;
  const answered = [...state.answered, stepId];
  return { active: answered.length < INTERVIEW.length, answered };
}

/** Stop asking, leaving whatever has been answered in place. */
export const abandonInterview = (state: InterviewState): InterviewState => ({
  ...state,
  active: false,
});

/**
 * Declining to answer, as opposed to answering badly.
 *
 * These are matched BEFORE any attempt to read a number, and that order is the whole
 * point. "Skip that one" contains the word "one", and `parseSpokenNumber` reads it as 1 —
 * so without this guard, declining to give a power tariff set it to one dollar per
 * kilowatt hour and moved on. That is the sentinel defect this repository has already paid
 * for twice, arriving through a new door: a number that nobody chose, stored as though
 * somebody had.
 */
const DECLINES =
  /\b(skip|pass|next|leave it|leave that|not sure|no idea|don'?t know|do not know|dunno|later|move on|whatever you think|you decide|unsure)\b/i;

export type AnswerOutcome =
  /** A value was heard. */
  | { kind: 'change'; change: Change }
  /** The user declined. Move on, and remember it was never answered. */
  | { kind: 'skip' }
  /** Nothing usable. Ask again rather than storing anything. */
  | { kind: 'unclear' };

/**
 * Turn what was said into the change this step is waiting for.
 *
 * Three outcomes rather than two, because "I don't know" and "mmm" are different events
 * and treating them alike gets one of them wrong. A decline moves on with the field left
 * as it was; anything merely unusable is asked again. Neither ever stores a number.
 */
export function answerFor(step: InterviewStep, said: string, convert: Convert): AnswerOutcome {
  if (DECLINES.test(said)) return { kind: 'skip' };

  if (step.id === 'region') {
    const key = matchRegionName(said);
    if (!key) return { kind: 'unclear' };
    return {
      kind: 'change',
      change: {
        section: 'technical',
        key: 'region',
        value: key,
        spoken: `the region to ${REGIONS[key].label}`,
      },
    };
  }
  const change = convert(step.id, said);
  return change ? { kind: 'change', change } : { kind: 'unclear' };
}

/**
 * The region named in a sentence, by the longest label that matches.
 *
 * Longest wins so "Abu Dhabi" is not taken as "Dubai" on the strength of a shared
 * fragment, which is the same rule the dictated path uses.
 */
function matchRegionName(said: string): keyof typeof REGIONS | null {
  const text = said.toLowerCase();
  let best: keyof typeof REGIONS | null = null;
  let bestLength = 0;
  for (const [key, region] of Object.entries(REGIONS)) {
    const name = region.label.toLowerCase();
    if (text.includes(name) && name.length > bestLength) {
      best = key as keyof typeof REGIONS;
      bestLength = name.length;
    }
  }
  return best;
}

/**
 * What Rodge says when the questions run out.
 *
 * It names what it is about to do rather than claiming a result, because the model is
 * computed by the engine from what was just entered and this file has not seen it.
 */
export function closingLine(inputs: ModelInputs): string {
  const region = REGIONS[inputs.technical.region]?.label ?? 'the region you gave me';
  return (
    `That is everything I need. I have built the case for ${region} — the figures are on the ` +
    'stages now, and every one of them is yours rather than a default. Ask me for the capex, ' +
    'the equity return or the cover whenever you want them.'
  );
}
