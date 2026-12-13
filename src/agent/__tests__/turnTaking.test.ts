import { describe, expect, it } from 'vitest';
import { beginFlow, closeMic, openTalk, reopenMic, toSpeak, type TalkState } from '../talk.js';
import { closeQueue, drained, openQueue, queued, spokeOne } from '../speakQueue.js';
import { lineUnchanged, openIntake } from '../intakeTurn.js';
import { defaultInputs } from '../../engine/defaults.js';

/**
 * Who has the floor, replayed with the real reducers.
 *
 * The stalls Roger hit were not in any one function: each reducer was right, and the
 * microphone still stayed shut because the only thing that reopened it was the end of an
 * utterance, and some turns end without one. These replay the hook's own rules (the two
 * effects in useTalk.ts and the streaming queue) against the reducers, so a stall shows
 * up as a microphone left idle with the conversation still flowing. Not a browser run:
 * CI's verify-voice audit is the browser run.
 */

const support = { canListen: true, canSpeak: true, note: null };

/** useTalk's two effects after a render with `line`: speak it, or reopen when speech is off. */
function render(state: TalkState, line: string, lastSpoken: string | null): { state: TalkState; lastSpoken: string | null } {
  if (toSpeak(state, line, lastSpoken) !== null) return { state: reopenMic(state), lastSpoken: line };
  if (!state.speaks && line.trim()) return { state: reopenMic(state), lastSpoken };
  return { state, lastSpoken };
}

describe('the intake screen', () => {
  it('reopened nothing after a refused turn with speech on, which was the stall', () => {
    let r = render(beginFlow(openTalk(support, true)), 'What are you building?', null);
    expect(r.state.mic).toBe('listening');
    const sent = closeMic(r.state);
    r = render(sent, 'What are you building?', r.lastSpoken);
    // The bug, kept as a fact about the reducers: on their own they leave it shut.
    expect(r.state.mic).not.toBe('listening');
    expect(r.state.flowing).toBe(true);
  });

  it('now hands the microphone back whenever a turn leaves his line as it was', () => {
    const before = { ...openIntake(defaultInputs('dubai')), line: 'What are you building?' };
    const refused = { ...before, retry: 'That figure is not possible for the gearing.' };
    expect(lineUnchanged(before, refused)).toBe(true);
    let r = render(beginFlow(openTalk(support, true)), before.line, null);
    let state = closeMic(r.state);
    r = render(state, refused.line, r.lastSpoken);
    // IntakeScreen.take: lineUnchanged -> talk.settle(), which is reopenMic.
    state = lineUnchanged(before, refused) ? reopenMic(r.state) : r.state;
    expect(state.mic).toBe('listening');
  });

  it('leaves it to the speaking when the line did change', () => {
    const before = { ...openIntake(defaultInputs('dubai')), line: 'What are you building?' };
    expect(lineUnchanged(before, { ...before, line: 'And how big is the hall?' })).toBe(false);
  });
});

describe('a streamed answer', () => {
  it('does not reopen the microphone between sentences, only after the last one is spoken', () => {
    let q = openQueue();
    q = queued(q); // first sentence arrives and is spoken
    q = spokeOne(q); // ...and finishes before the second arrives
    expect(drained(q)).toBe(false); // the answer is not over: the mic stays shut
    q = queued(q);
    q = closeQueue(q); // the server says done while the second is still being spoken
    expect(drained(q)).toBe(false);
    q = spokeOne(q);
    expect(drained(q)).toBe(true);
  });

  it('reopens at once when the answer closes with nothing to say aloud (speech off, or an error)', () => {
    expect(drained(closeQueue(openQueue()))).toBe(true);
  });

  it('cannot go negative when the synthesiser reports an end twice', () => {
    expect(spokeOne(spokeOne(queued(openQueue()))).pending).toBe(0);
  });
});
