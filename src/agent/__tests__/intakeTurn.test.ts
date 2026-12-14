import { describe, expect, it } from 'vitest';
import { applyFailure, openIntake } from '../intakeTurn.js';
import { defaultInputs } from '../../engine/defaults.js';

/*
 * What a failed turn of the brief is allowed to cost.
 *
 * THE REPORT: a conversation that was going fine — he had asked, it had been answered
 * out loud and transcribed — came back with "The server did not answer within 8 seconds."
 * and nothing else. Not the reply missing: the whole screen gone, thread, composer,
 * microphone and everything said so far, replaced by that line and a button out of the
 * conversation.
 *
 * Two separate faults met there. The deadline was the spoken one, which is short because
 * a spoken turn that misses it is answered by the parser instead — and this path has no
 * parser behind it, so the deadline produced no answer at all. And every failure, however
 * ordinary, was treated as "there is no conversation to be had here".
 */

const open = () => openIntake(defaultInputs('dubai'));

describe('a turn of the brief that failed', () => {
  it('keeps the conversation, because a timeout is this turn failing and not the end of it', () => {
    const asked = { ...open(), line: 'What are you building, and where?', told: ['technical.region'] };
    const after = applyFailure(asked, false, 'The server did not answer within 30 seconds.');

    expect(after.unavailable).toBeNull();
    expect(after.retry).toBe('The server did not answer within 30 seconds.');
    // The things the screen renders the conversation from, all still here.
    expect(after.line).toBe(asked.line);
    expect(after.past).toEqual(asked.past);
    expect(after.told).toEqual(asked.told);
    expect(after.scenario).toEqual(asked.scenario);
  });

  it('ends it only when the deployment has no model, which trying again cannot fix', () => {
    const after = applyFailure(open(), true, 'No model is configured for this deployment.');

    expect(after.unavailable).toMatch(/no model configured/i);
    expect(after.retry).toBeNull();
  });

  it('does not take the screen down for a refused sign-in, which the person can act on', () => {
    const after = applyFailure(open(), false, 'Rodge could not be reached with your sign-in.');

    expect(after.unavailable).toBeNull();
    expect(after.retry).toMatch(/sign-in/i);
  });

  it('replaces the previous reason rather than stacking them, so the screen says one thing', () => {
    const once = applyFailure(open(), false, 'The server did not answer within 30 seconds.');
    const twice = applyFailure(once, false, 'Could not reach the server: network error');

    expect(twice.retry).toBe('Could not reach the server: network error');
  });
});
