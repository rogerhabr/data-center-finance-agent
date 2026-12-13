import { defaultInputs } from '../engine/defaults.js';
import { fieldLabel } from '../grid/labels.js';
import type { ModelInputs } from '../engine/types.js';
import { progress, type Progress } from './needed.js';
import type { IntakeOutcome, IntakeRequest } from './client.js';

/**
 * The conversation, as a state machine rather than as a component.
 *
 * Pure, because every other decision in this product is tested without a browser and the
 * repository has no DOM harness. The screen draws this and calls the server; it holds no
 * judgement of its own.
 *
 * WHAT CHANGED FROM THE VERSION THIS REPLACES, beyond the wording. Three things, and each
 * is why the old one could not hold a conversation:
 *
 *  - **Rodge speaks first, and the line is his.** The old brief opened on a hardcoded
 *    "What are you building?" and then sat there: nothing happened, and no model had been
 *    asked anything, until the person typed. A conversation that has not started cannot
 *    sound natural, and the screenshot of it waiting is what started this rewrite.
 *  - **The case opens on the region's reference figures**, so the ninety-odd inputs a
 *    person could not answer from memory already hold a defensible number and the
 *    conversation is about the dozen that are theirs.
 *  - **`told` is kept.** It is the record of what was actually said, separate from what
 *    the case holds, and it is the only honest way to show a lender which figures came
 *    from the client and which came off a benchmark.
 */

export interface IntakeTurn {
  /** Distinct per turn: a model that says the same sentence twice still moves. */
  id: string;
  line: string;
  said: string;
}

export interface IntakeState {
  /** The case, with everything taken down so far on it. */
  scenario: ModelInputs;
  /** The exchange so far, oldest first. */
  past: IntakeTurn[];
  /** The line on screen now, or null before he has said anything. */
  line: string | null;
  /** Paths the person has actually stated. */
  told: string[];
  /** What the last turn recorded, for the screen to show. */
  justTook: Array<{ path: string; label: string; value: number | string }>;
  /** The ledger says there is enough to run the case. */
  ready: boolean;
  /** Why the last thing said could not be taken. */
  retry: string | null;
  /** Set when there is no conversation to be had at all. */
  unavailable: string | null;
}

export function openIntake(scenario: ModelInputs): IntakeState {
  return {
    scenario,
    past: [],
    // Deliberately null, not a greeting written here. The first thing on screen is the
    // model's own opening, and until it arrives the screen says it is starting rather
    // than putting words in his mouth.
    line: null,
    told: [],
    justTook: [],
    ready: false,
    retry: null,
    unavailable: null,
  };
}

/**
 * The request a turn makes.
 *
 * The thread is built from the exchange rather than kept beside it, so there is one
 * record of what was said and no second copy to fall out of step with the screen.
 */
export function requestFor(state: IntakeState, said: string): IntakeRequest {
  return {
    said,
    scenario: state.scenario,
    told: state.told,
    transcript: [
      ...state.past.flatMap((t) => [
        { role: 'rodge' as const, text: t.line },
        { role: 'person' as const, text: t.said },
      ]),
      /*
       * The question being answered.
       *
       * It was left out, and that is why the second turn went wrong: `past` only gains an
       * exchange once its answer is back, so the line on screen — the one the person is
       * answering — never reached the model. Turn two arrived as a bare "fifteen" with no
       * question in front of it, and every later turn was one question behind.
       */
      ...(state.line ? [{ role: 'rodge' as const, text: state.line }] : []),
    ],
  };
}

/**
 * What a turn does to the state.
 *
 * A refusal keeps the line where it was and shows why, because nothing was taken down:
 * moving on would leave the person looking at a new question with their last answer
 * silently dropped.
 */
export function applyTurn(state: IntakeState, said: string, out: IntakeOutcome): IntakeState {
  if (out.result.kind === 'refused') {
    return { ...state, scenario: out.scenario, retry: out.result.why };
  }
  const result = out.result;
  const past =
    state.line === null
      ? state.past
      : [...state.past, { id: `t${state.past.length + 1}`, line: state.line, said }];
  return {
    ...state,
    scenario: out.scenario,
    past,
    line: result.say,
    told: [...result.told],
    justTook: result.writes.map((w) => ({
      path: `${w.section}.${w.key}`,
      label: w.name,
      value: w.value,
    })),
    ready: result.ready,
    retry: null,
  };
}

/**
 * What a failed turn does to it. `unconfigured` is the deployment, not the sentence.
 *
 * Only a deployment with no model ends the conversation. Anything else — a slow turn, a
 * dropped connection, a refused sign-in — is one turn that did not come back, and it used
 * to end the brief too: one slow answer and the person was looking at "Fill it in myself"
 * with everything they had said so far still on the case but no way to go on saying it.
 * Now the question stays, the reason shows under it, and they say it again.
 */
export function applyFailure(state: IntakeState, unconfigured: boolean, message: string): IntakeState {
  if (unconfigured) {
    return {
      ...state,
      unavailable: 'There is no model configured for this deployment, so Rodge cannot take the brief here.',
    };
  }
  // Before he has said anything there is no question to stay on, so the opening failing
  // is still the end of it.
  if (state.line === null) return { ...state, unavailable: message };
  return { ...state, retry: `${message} Say that again, or press Send.` };
}

/**
 * Re-benchmark the case when the region changes.
 *
 * The whole design rests on the untold fields holding the right region's figures. A
 * person who opens in Dubai and then says Riyadh must not be left with Dubai
 * construction rates behind a conversation that has moved on, and nothing else in the
 * screen is watching for it.
 *
 * Built on `defaultInputs(region)` rather than on `withRegion`, which was the first
 * attempt and does not do this job: it moves the region key and the design day and
 * leaves every benchmarked figure where it was, so a case moved from Dubai to Riyadh
 * would have kept Dubai's construction rates, tariff and tax behind a conversation that
 * had plainly moved on. Taking the whole reference case and writing the stated values
 * back over it is the only version that holds the property this design rests on: an
 * untold field holds the right region's figure.
 */
export function rebenchmark(state: IntakeState, previousRegion: string): IntakeState {
  const region = state.scenario.technical.region;
  if (region === previousRegion) return state;

  const live = state.scenario as unknown as Record<string, Record<string, unknown>>;
  const stated = new Map<string, unknown>();
  for (const path of state.told) {
    const [section, key] = path.split('.');
    if (section && key) stated.set(path, live[section]?.[key]);
  }

  const rebased = defaultInputs(region) as unknown as Record<string, Record<string, unknown>>;
  rebased.technical = { ...rebased.technical, region };
  for (const [path, value] of stated) {
    const [section, key] = path.split('.');
    if (section && key && rebased[section]) rebased[section] = { ...rebased[section], [key]: value };
  }
  return { ...state, scenario: rebased as unknown as ModelInputs };
}

/** How far the conversation has got, for the screen. */
export function stateProgress(state: IntakeState): Progress {
  return progress(state.scenario, new Set(state.told));
}

/**
 * What the person has told Rodge, in the product's own words.
 *
 * From the grid's labels rather than from the model, so the word on this screen is the
 * word on every other screen for the same quantity. A model-written label would drift
 * from the product's vocabulary one synonym at a time.
 */
export function toldSoFar(state: IntakeState): Array<{ path: string; label: string; value: unknown }> {
  const live = state.scenario as unknown as Record<string, Record<string, unknown>>;
  return state.told.map((path) => {
    const [section, key] = path.split('.');
    const label = fieldLabel(path);
    return {
      path,
      label: label ? (label.unit ? `${label.label}, ${label.unit}` : label.label) : path,
      value: section && key ? live[section]?.[key] : undefined,
    };
  });
}

/**
 * True when a turn left his line as it was: a refusal, a failure, a reply that repeated
 * itself. Nothing new is spoken then, and the screen has to hand the microphone back
 * itself, because it was the speaking that used to.
 */
export function lineUnchanged(before: IntakeState, after: IntakeState): boolean {
  return (after.line ?? '').trim() === (before.line ?? '').trim();
}
