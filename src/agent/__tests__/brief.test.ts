import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { applyFailure, applyTurn, FIRST_LINE, labelFor, openBrief, requestFor } from '../brief.js';
import type { IntakeOutcome } from '../client.js';

/**
 * The turn loop, without a browser.
 *
 * What is tested is what a turn does to the thread, the case and the line — the decisions.
 * `BriefScreen.tsx` calls the server and draws the result and holds no judgement of its own,
 * which is what keeps this testable the way everything else in this repository is.
 *
 * Not tested, because it cannot be from here: whether the conversation is any good. That
 * needs a key.
 */

const scenario = () => defaultInputs('dubai');

const turn = (say: string, over: Partial<Record<string, unknown>> = {}, s = scenario()): IntakeOutcome =>
  ({ result: { kind: 'turn', say, writes: [], want: null, done: false, ...over }, scenario: s }) as IntakeOutcome;

const refused = (why: string, s = scenario()): IntakeOutcome => ({ result: { kind: 'refused', why }, scenario: s });

describe('the thread', () => {
  it('opens with a line nobody had to ask for', () => {
    const s = openBrief(scenario());
    expect(s.line).toBe(FIRST_LINE);
    expect(s.past).toEqual([]);
    expect(s.want).toBeNull();
  });

  it('sends the case and an empty thread on the first turn', () => {
    const r = requestFor(openBrief(scenario()), 'Dubai, forty megawatts, mostly liquid');
    expect(r.said).toBe('Dubai, forty megawatts, mostly liquid');
    expect(r.scenario.technical.region).toBe('dubai');
    expect(r.transcript).toEqual([]);
  });

  /*
   * The thread is built from the exchange rather than kept beside it, so there is one
   * record of what was said. A second copy is a second thing to fall out of step with the
   * screen, and the screen is what the person is reading.
   */
  it('builds the thread out of the exchange on the turn after', () => {
    const first = applyTurn(openBrief(scenario()), 'Dubai', turn('Then the load.'));
    const r = requestFor(first, 'forty megawatts');
    expect(r.transcript).toEqual([
      { role: 'rodge', text: FIRST_LINE },
      { role: 'person', text: 'Dubai' },
    ]);
  });

  it('moves the line on and remembers what was said against it', () => {
    const s = applyTurn(openBrief(scenario()), 'Dubai', turn('And the hottest hour.', { want: 'technical.designDryBulbC' }));
    expect(s.line).toBe('And the hottest hour.');
    expect(s.want).toBe('technical.designDryBulbC');
    expect(s.past).toEqual([{ id: 't1', line: FIRST_LINE, said: 'Dubai' }]);
  });

  /*
   * Distinct per turn and not per line. A model that asks the same thing twice — which it
   * does after a refusal — would otherwise reuse a key, and the screen would sit frozen at
   * exactly the moment the person needs to see that something happened.
   */
  it('gives every turn its own id even when the line repeats', () => {
    let s = applyTurn(openBrief(scenario()), 'Dubai', turn('Say more.'));
    s = applyTurn(s, 'it is a campus', turn('Say more.'));
    expect(s.past.map((t) => t.id)).toEqual(['t1', 't2']);
  });

  it('keeps the case the server sends back, writes and all', () => {
    const written = scenario();
    written.technical.dlcLoadKw = 36_000;
    const s = applyTurn(openBrief(scenario()), 'thirty six megawatts of direct-to-chip', turn('Noted.', {}, written));
    expect(s.scenario.technical.dlcLoadKw).toBe(36_000);
  });

  it('reports when Rodge has enough', () => {
    expect(applyTurn(openBrief(scenario()), 'that is everything', turn('Then I have what I need.', { done: true })).done).toBe(true);
    expect(applyTurn(openBrief(scenario()), 'Dubai', turn('And the load.')).done).toBe(false);
  });
});

describe('a turn that could not be taken', () => {
  /*
   * Shown, not swallowed. The refusal reasons are written for a person as well as for the
   * model, and a screen that hid them would leave somebody retyping a figure that is never
   * going to be accepted.
   */
  it('shows the reason and leaves the question where it was', () => {
    const before = applyTurn(openBrief(scenario()), 'Dubai', turn('How much of it?'));
    const after = applyTurn(before, 'three hundred per cent', refused('That figure is not possible for the liquid share.'));
    expect(after.retry).toMatch(/not possible for the liquid share/);
    expect(after.line).toBe('How much of it?');
    // Nothing was taken down, so nothing joins the thread.
    expect(after.past).toEqual(before.past);
  });

  it('clears the reason once a turn is taken', () => {
    const stuck = applyTurn(openBrief(scenario()), 'three hundred per cent', refused('No.'));
    expect(stuck.retry).toBe('No.');
    expect(applyTurn(stuck, 'ninety per cent', turn('Good.')).retry).toBeNull();
  });

  /*
   * No model, no conversation, and no deterministic fallback: degrading into a fixed list
   * of questions would be serving the thing this replaced while still calling it Rodge.
   */
  it('says the deployment has no model, rather than anything about the sentence', () => {
    const s = applyFailure(openBrief(scenario()), true, 'No model is configured for this deployment.');
    expect(s.unavailable).toMatch(/no model configured for this deployment/i);
    expect(s.unavailable).toMatch(/cannot take the brief here/);
  });

  it('passes an ordinary failure through in its own words', () => {
    expect(applyFailure(openBrief(scenario()), false, 'The server returned 500.').unavailable).toBe('The server returned 500.');
  });
});

describe('what the field says it wants', () => {
  /*
   * The engine's own name, not the model's. A model-written label would drift from the
   * product's vocabulary one synonym at a time, and the person would be told two names for
   * one quantity.
   */
  it('names the field the way every other screen names it', () => {
    const s = applyTurn(openBrief(scenario()), 'Dubai', turn('And the hottest hour.', { want: 'technical.designDryBulbC' }));
    expect(labelFor(s)).toMatch(/Design ambient/);
    expect(labelFor(s)).toMatch(/°C/);
  });

  it('asks in plain words when no field is being asked about', () => {
    expect(labelFor(openBrief(scenario()))).toBe('in your own words');
    const s = applyTurn(openBrief(scenario()), 'Dubai', turn('Tell me more.', { want: 'technical.notAField' }));
    expect(labelFor(s)).toBe('in your own words');
  });
});
