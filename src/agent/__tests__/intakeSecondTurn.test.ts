// The brief's second turn, end to end through the browser's half of it.
//
// Found in production on 2026-12-13: Rodge opened, the person answered his first question,
// and the screen said "The server did not answer within 8 seconds." with only "Fill it in
// myself" left to press. Three things stacked up, and each is pinned here:
//  - the question being answered never reached the model on the turn that answered it;
//  - one turn that did not come back ended the whole conversation;
//  - the deadline was the spoken one, eight seconds, shared with a call that has a
//    fallback ready, which this one does not.
import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import type { IntakeOutcome } from '../client.js';
import { applyFailure, applyTurn, openIntake, requestFor } from '../intakeTurn.js';
import { CONVERSE_TIMEOUT_MS, INTAKE_TIMEOUT_MS } from '../speech.js';

const OPENING = 'Where is the site, and how many megawatts are you planning?';

const turn = (say: string, scenario = defaultInputs('dubai')): IntakeOutcome => ({
  scenario,
  result: { kind: 'turn', say, writes: [], told: [], ready: false } as never,
});

/** The state after Rodge has opened and is waiting on his first question. */
function opened() {
  const start = openIntake(defaultInputs('dubai'));
  return applyTurn(start, '', turn(OPENING));
}

describe('the second turn carries the question it answers', () => {
  it('sends the opening question ahead of the first answer', () => {
    const req = requestFor(opened(), 'Dubai, forty megawatts');
    expect(req.said).toBe('Dubai, forty megawatts');
    // The line on screen is the last thing in the transcript: the model reads its own
    // question and then the answer, not a bare "forty megawatts" out of nowhere.
    expect(req.transcript).toEqual([{ role: 'rodge', text: OPENING }]);
  });

  it('stays one question ahead, not one behind, on the third turn', () => {
    const second = applyTurn(opened(), 'Dubai, forty megawatts', turn('Forty in Dubai. Liquid cooled?'));
    const req = requestFor(second, 'Mostly liquid');
    expect(req.transcript).toEqual([
      { role: 'rodge', text: OPENING },
      { role: 'person', text: 'Dubai, forty megawatts' },
      { role: 'rodge', text: 'Forty in Dubai. Liquid cooled?' },
    ]);
  });

  it('sends nothing for Rodge before he has said anything', () => {
    expect(requestFor(openIntake(defaultInputs('dubai')), '').transcript).toEqual([]);
  });
});

describe('a second turn that does not come back', () => {
  it('keeps the conversation and the question, and says why under it', () => {
    const before = opened();
    const after = applyFailure(before, false, 'The server did not answer within 30 seconds.');
    expect(after.unavailable).toBeNull();
    expect(after.line).toBe(OPENING);
    expect(after.retry).toContain('did not answer');
    expect(after.retry).toContain('Say that again');
  });

  it('then takes the answer when it is said again, and clears the reason', () => {
    const failed = applyFailure(opened(), false, 'Could not reach the server: offline');
    const next = applyTurn(failed, 'Dubai, forty megawatts', turn('Forty in Dubai. Liquid cooled?'));
    expect(next.retry).toBeNull();
    expect(next.line).toBe('Forty in Dubai. Liquid cooled?');
    expect(next.past).toEqual([{ id: 't1', line: OPENING, said: 'Dubai, forty megawatts' }]);
  });

  it('still ends it when the deployment has no model', () => {
    expect(applyFailure(opened(), true, 'ignored').unavailable).toMatch(/no model configured/);
  });

  it('still ends it when the opening itself fails, because there is no question to stay on', () => {
    const start = openIntake(defaultInputs('dubai'));
    expect(applyFailure(start, false, 'The server did not answer within 30 seconds.').unavailable).toMatch(/did not answer/);
  });
});

describe('the deadline a turn of the brief gets', () => {
  it('is its own, longer than the spoken one and inside the function ceiling', () => {
    expect(INTAKE_TIMEOUT_MS).toBeGreaterThan(CONVERSE_TIMEOUT_MS);
    // vercel.json gives api/agent sixty seconds.
    expect(INTAKE_TIMEOUT_MS).toBeLessThan(60_000);
  });
});
