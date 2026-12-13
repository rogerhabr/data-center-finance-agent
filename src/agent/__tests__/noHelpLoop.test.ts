// The help sections taking turns, in place of a conversation.
//
// Reported on 2026-12-13: Rodge kept going back to "the help sections". The grammar's
// answer to anything it could not parse is the menu of what it can hear, and its partner
// line, alternating by design. With a model on the deployment that should never be what a
// person hears for an ordinary sentence, but it was whenever a language call was slow or
// failed: the call fell back to the grammar and the grammar recited the menu.
import { describe, expect, it } from 'vitest';
import { helpLine, stillNotLine } from '../explain.js';
import { MISSED_AGAIN_LINE, MISSED_LINE, afterChatFailure, missedLine, unreadableLine } from '../voice.js';

describe('a sentence nothing could read, with a model behind Rodge', () => {
  it('gets one plain line, not the help list', () => {
    expect(missedLine(helpLine(), null, 'the thing about the cooling', true)).toBe(MISSED_LINE);
  });

  it('never says the same line twice running, and never falls back into the menu', () => {
    let last: string | null = null;
    const heard: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      last = missedLine(helpLine(), last, 'mumble', true);
      heard.push(last);
    }
    expect(heard).not.toContain(helpLine());
    expect(heard).not.toContain(stillNotLine());
    for (let i = 1; i < heard.length; i += 1) {
      // The partner line may repeat once the first has been said, but the first never
      // follows itself: two turns and then a steady, different line.
      if (heard[i - 1] === MISSED_LINE) expect(heard[i]).toBe(MISSED_AGAIN_LINE);
    }
  });

  it('also replaces the short partner line', () => {
    expect(missedLine(stillNotLine(), helpLine(), 'mumble', true)).toBe(MISSED_LINE);
  });

  it('still gives the menu to somebody who asks for help', () => {
    expect(missedLine(helpLine(), helpLine(), 'help', true)).toBe(helpLine());
  });

  it('leaves every other line alone', () => {
    expect(missedLine('The minimum DSCR is one point three.', null, 'what is the DSCR', true)).toBe('The minimum DSCR is one point three.');
  });
});

describe('with no model on the deployment', () => {
  it('behaves exactly as before: the menu, then its partner', () => {
    expect(missedLine(helpLine(), null, 'mumble', false)).toBe(unreadableLine(null));
    expect(missedLine(helpLine(), helpLine(), 'mumble', false)).toBe(unreadableLine(helpLine()));
  });
});

describe('a conversation turn that failed', () => {
  it('goes back to the grammar only when there is no model', () => {
    expect(afterChatFailure(new Error('501'), false, true)).toBe('grammar');
  });

  it('says it did not come back, instead of reciting the menu, on a timeout', () => {
    expect(afterChatFailure(new Error('The server did not start answering in time.'), false, false)).toBe('no-answer');
  });

  it('notes an answer cut short, and does nothing on success', () => {
    expect(afterChatFailure(new Error('dropped'), true, false)).toBe('incomplete');
    expect(afterChatFailure(null, true, false)).toBe('none');
  });
});
