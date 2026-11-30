import type { ModelInputs } from '../engine/types.js';
import { fieldLabel } from '../grid/labels.js';
import type { IntakeOutcome, IntakeRequest } from './client.js';

/**
 * Taking the brief, as a state machine rather than as a component.
 *
 * Pure, because every other decision in this product is tested without a browser and this
 * one is no different: what a turn does to the thread, to the case and to the line on
 * screen is logic, and `BriefScreen.tsx` only draws it and calls the server. The repository has
 * no DOM test harness and this does not need one.
 */

export interface BriefTurn {
  /** Distinct per turn, not per line: a model that says the same sentence twice still moves. */
  id: string;
  /** What Rodge said. */
  line: string;
  /** What was said back. */
  said: string;
}

export interface BriefState {
  /** The case, with everything taken down so far on it. */
  scenario: ModelInputs;
  /** The exchange so far, oldest first. */
  past: BriefTurn[];
  /** The line on screen now. */
  line: string;
  /** The field being asked about, as `section.key`, or null. */
  want: string | null;
  /** Why the last answer was not taken, shown under the field. */
  retry: string | null;
  /** Rodge has what it needs, or the person asked to stop. */
  done: boolean;
  /** Set when there is no conversation to be had at all. */
  unavailable: string | null;
}

/** Said before anybody has said anything. Every line after it is the model's own. */
export const FIRST_LINE = 'What are you building?';

export function openBrief(scenario: ModelInputs): BriefState {
  return { scenario, past: [], line: FIRST_LINE, want: null, retry: null, done: false, unavailable: null };
}

/**
 * The request a turn makes.
 *
 * The thread is built from the exchange rather than kept alongside it, so there is one
 * record of what was said and no second copy to fall out of step with the screen.
 */
export function requestFor(state: BriefState, said: string): IntakeRequest {
  return {
    said,
    scenario: state.scenario,
    transcript: state.past.flatMap((t) => [
      { role: 'rodge' as const, text: t.line },
      { role: 'person' as const, text: t.said },
    ]),
  };
}

/**
 * What a turn does to the state.
 *
 * A refusal keeps the line where it was and shows the reason, because nothing was taken
 * down: moving on would leave the person looking at a new question with their last answer
 * silently dropped. The case is taken from the response either way — the server applies
 * the writes to the copy it was sent, so this is how the screen learns what was recorded.
 */
export function applyTurn(state: BriefState, said: string, out: IntakeOutcome): BriefState {
  if (out.result.kind === 'refused') {
    return { ...state, scenario: out.scenario, retry: out.result.why };
  }
  return {
    ...state,
    scenario: out.scenario,
    past: [...state.past, { id: `t${state.past.length + 1}`, line: state.line, said }],
    line: out.result.say,
    want: out.result.want,
    retry: null,
    done: out.result.done,
  };
}

/** What a failed turn does to it. `unconfigured` is the deployment, not the sentence. */
export function applyFailure(state: BriefState, unconfigured: boolean, message: string): BriefState {
  return {
    ...state,
    unavailable: unconfigured
      ? 'There is no model configured for this deployment, so Rodge cannot take the brief here.'
      : message,
  };
}

/**
 * The words under the field: the engine's own name for what is being asked about.
 *
 * From the grid's labels rather than from the model, so the word under the field is the
 * word on every other screen for the same quantity. A model-written label would drift from
 * the product's vocabulary one synonym at a time, and the person would be told two names
 * for one thing.
 */
export function labelFor(state: BriefState): string {
  const asked = state.want ? fieldLabel(state.want) : null;
  if (!asked) return 'in your own words';
  return asked.unit ? `${asked.label}, in ${asked.unit}` : asked.label;
}
