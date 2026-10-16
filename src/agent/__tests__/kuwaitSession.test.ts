import { describe, expect, it } from 'vitest';
import { blankInputs, withDerivedInputs } from '../../engine/defaults';
import { writeField } from '../../engine/ledger';
import { runModel } from '../../engine/model';
import type { ModelInputs } from '../../engine/types';
import { asksHelp, navigationIn, stageNamedIn } from '../explain';
import { idleInterview } from '../interview';
import { actOnConverse, interpret, parseSpokenNumber, respond, settleHandoff, type Reply, type Session } from '../voice';

/**
 * Roger's Kuwait City session, 2026-10-16, and what it exposed.
 *
 * Thirty-one utterances, typed here exactly as the recogniser delivered them. Replaying them
 * through `interpret` and `respond` reproduced the transcript line for line, and with it six
 * defects: a price of "200 and 5" written as 200; a closing line that named a blocker the
 * last answer had already cleared, which sent the session into the help line; every missed
 * answer said twice; "go back to the exit here" reading "here" as an answer; stage names
 * matched only verbatim; and help recognised only in fixed phrases. Each test below is one
 * of those, on the sentence that found it.
 */

export const SESSION: readonly string[] = [
  'build me a model',
  'Kuwait City',
  '6.5 megawatt',
  '70%',
  '70%',
  'for an over 3',
  'keep',
  '7 7 years',
  '200 and 5 Dollars per kilowatt',
  '100%',
  '7 years',
  '100%',
  'Keep keep it',
  '80%',
  'hello',
  'pavata',
  '6.5%',
  'seven years',
  '15%',
  'Facebook',
  'go back',
  '15%',
  '7 years',
  '7 years',
  'go back to the exit here',
  '7 years',
  'yes',
  'can you tell me what is the topics',
  'done',
  'architecture',
  'go to cast bases',
];

export interface Replayed {
  inputs: ModelInputs;
  session: Session;
  replies: Reply[];
}

/** Drive lines through the parser, applying what Rodge writes, as the app does. */
export function replay(lines: readonly string[]): Replayed {
  let inputs = withDerivedInputs(blankInputs());
  let session: Session = { pending: null, turns: [], interview: idleInterview() };
  const replies: Reply[] = [];
  for (const line of lines) {
    const reply = respond(session, interpret(line), runModel(inputs), new Date('2026-10-16T12:00:00Z'), inputs);
    session = reply.session;
    for (const c of reply.apply ?? []) inputs = writeField(inputs, c.section as never, c.key as never, c.value as never, c.origin);
    replies.push(reply);
  }
  return { inputs, session, replies };
}

describe('stage 1: a figure said in digits and words is read whole, or not at all', () => {
  it('reads the price Roger said: "200 and 5" is 205, not 200', () => {
    expect(parseSpokenNumber('200 and 5 Dollars per kilowatt')).toBe(205);
    const { inputs } = replay(SESSION.slice(0, 9));
    expect(inputs.commercial.priceUsdPerKwMonth).toBe(205);
  });

  it('joins digits across "and" only where the place is free', () => {
    expect(parseSpokenNumber('100 and 90')).toBe(190);
    expect(parseSpokenNumber('200 and five dollars')).toBe(205);
    expect(parseSpokenNumber('1 thousand and 50')).toBe(1_050);
  });

  it('applies a scale word after digits: "1 thousand" was read as 1', () => {
    expect(parseSpokenNumber('1 thousand')).toBe(1_000);
    expect(parseSpokenNumber('2 million')).toBe(2_000_000);
    expect(parseSpokenNumber('1.5 thousand')).toBe(1_500);
  });

  it('reads a figure said digit by digit: "two oh five" was summed to seven', () => {
    expect(parseSpokenNumber('two oh five')).toBe(205);
    expect(parseSpokenNumber('one oh one')).toBe(101);
  });

  it('reads "a hundred" and "a thousand" as one of each', () => {
    expect(parseSpokenNumber('a hundred and five')).toBe(105);
    expect(parseSpokenNumber('a thousand and fifty')).toBe(1_050);
  });

  it('refuses two figures joined by "and" rather than keep one or sum them', () => {
    // Before: "5 and 7" kept 5, "five and seven" summed to 12, "ten and fifteen" to 25.
    expect(parseSpokenNumber('5 and 7')).toBeNull();
    expect(parseSpokenNumber('10 and 15 years')).toBeNull();
    expect(parseSpokenNumber('five and seven')).toBeNull();
    expect(parseSpokenNumber('ten and fifteen')).toBeNull();
  });

  it('asks again on an ambiguous figure instead of writing one', () => {
    // At the price question, "5 and 7" must leave the price where the references put it.
    const before = replay(SESSION.slice(0, 8));
    const after = replay([...SESSION.slice(0, 8), '150 and 70 dollars']);
    expect(after.inputs.commercial.priceUsdPerKwMonth).toBe(before.inputs.commercial.priceUsdPerKwMonth);
    expect(after.replies.at(-1)?.say).toMatch(/missed|not getting/i);
  });

  it('leaves the readings that were already right alone', () => {
    expect(parseSpokenNumber('7 7 years')).toBe(7);
    expect(parseSpokenNumber('6.5 megawatt')).toBe(6.5);
    expect(parseSpokenNumber('six and a half')).toBe(6.5);
    expect(parseSpokenNumber('one ninety')).toBe(190);
    expect(parseSpokenNumber('four thousand five hundred and fifty')).toBe(4_550);
    expect(parseSpokenNumber('200 and dollars')).toBe(200);
  });
});

describe('stage 2: the closing reads the case as it will stand, and asks for what still stops it', () => {
  /** Roger's answers up to the exit question, with the misses and the go-back left out. */
  const TO_EXIT = SESSION.slice(0, 14).concat(['6.5%', 'seven years', '15%']);

  it('does not name a blocker the last answer has just cleared', () => {
    const { replies, inputs } = replay([...TO_EXIT, '7 years']);
    const closing = replies.at(-1)!.say ?? '';
    expect(closing).toMatch(/That is me done/);
    expect(closing).not.toMatch(/still stops? it/);
    expect(inputs.finance.exitYear).toBe(7);
    expect(inputs.technical.horizonYears).toBe(7);
  });

  it('names a real blocker and opens its question, so the next answer is read', () => {
    // An exit in year ten of a seven-year horizon is a real stop.
    const ten = replay([...TO_EXIT, '10 years']);
    const closing = ten.replies.at(-1)!.say ?? '';
    expect(closing).toMatch(/One thing still stops it: exit year/);
    // The exit question is asked again, in the same breath, and is the one now open.
    expect(closing).toMatch(/year of operation/);
    expect(ten.session.interview.active).toBe(true);
    expect(ten.session.interview.confirm).toBe(true);

    // The figure that follows is read as the exit — not handed to the help line.
    const six = replay([...TO_EXIT, '10 years', '6 years']);
    expect(six.replies.at(-1)!.handoff).toBeNull();
    expect(six.replies.at(-1)!.say).toMatch(/exit in year 6 of operation — yes or no\?/);

    const done = replay([...TO_EXIT, '10 years', '6 years', 'yes']);
    expect(done.inputs.finance.exitYear).toBe(6);
    expect(done.replies.at(-1)!.say).toMatch(/That is everything again/);
    expect(done.replies.at(-1)!.say).not.toMatch(/still stops? it/);
  });

  it('after a confirmed correction, reads the stops off the corrected case too', () => {
    // Re-open the exit after finishing, and confirm a year that is still past the horizon.
    const r = replay([...TO_EXIT, '7 years', 'go back to the exit', '9 years', 'yes']);
    expect(r.inputs.finance.exitYear).toBe(9);
    expect(r.replies.at(-1)!.say).toMatch(/One thing still stops it: exit year/);
    expect(r.session.interview.active).toBe(true);
  });
});

describe('stage 3: a missed answer is said once', () => {
  /**
   * The session as the app records it: each reply from `respond`, and for a handed-off
   * sentence the hook's second step — the language layer unreachable, as it was in Roger's
   * session, so the fallback is settled through `settleHandoff` exactly as the hook does.
   */
  function recorded(lines: readonly string[]): Session {
    let inputs = withDerivedInputs(blankInputs());
    let session: Session = { pending: null, turns: [], interview: idleInterview() };
    for (const line of lines) {
      const reply = respond(session, interpret(line), runModel(inputs), new Date('2026-10-16T12:00:00Z'), inputs);
      session = reply.session;
      for (const c of reply.apply ?? []) inputs = writeField(inputs, c.section as never, c.key as never, c.value as never, c.origin);
      if (reply.handoff) {
        const action = actOnConverse({ kind: 'unclear', why: 'unreachable' }, reply.say);
        const text = action.kind === 'say' ? action.text : reply.say ?? '';
        session = settleHandoff(session, reply.say, text, null, '2026-10-16T12:00:00Z');
      }
    }
    return session;
  }

  const doubled = (session: Session) =>
    session.turns.filter((t, i, all) => i > 0 && t.who === 'rodge' && all[i - 1].who === 'rodge' && all[i - 1].text === t.text);

  it('records no line twice across the whole of Roger\'s session', () => {
    const session = recorded(SESSION);
    expect(doubled(session)).toEqual([]);
    // Every one of Roger's thirty-one sentences has exactly one reply after it.
    const rodgeAfterYou = session.turns.filter((t, i, all) => t.who === 'you' && all[i + 1]?.who === 'rodge').length;
    expect(session.turns.filter((t) => t.who === 'you')).toHaveLength(SESSION.length);
    expect(rodgeAfterYou).toBe(SESSION.length);
    expect(session.turns.filter((t) => t.who === 'rodge')).toHaveLength(SESSION.length);
  });

  it('replaces the parser\'s placeholder with a model answer, rather than adding to it', () => {
    const before: Session = {
      pending: null,
      interview: idleInterview(),
      turns: [
        { who: 'you', text: 'hello', at: 'a' },
        { who: 'rodge', text: 'Sorry — I missed that. The interest rate, as a percentage.', at: 'a' },
      ],
    };
    const after = settleHandoff(before, 'Sorry — I missed that. The interest rate, as a percentage.', 'Hello. The interest rate, as a percentage.', null, 'b');
    expect(after.turns).toHaveLength(2);
    expect(after.turns[1].text).toBe('Hello. The interest rate, as a percentage.');
  });

  it('appends when the parser wrote nothing, as it does outside the interview', () => {
    const before: Session = { pending: null, interview: idleInterview(), turns: [{ who: 'you', text: 'what is the topic', at: 'a' }] };
    const after = settleHandoff(before, null, 'I can set a field', null, 'b');
    expect(after.turns.map((t) => t.who)).toEqual(['you', 'rodge']);
  });

  it('does not overwrite an earlier turn that happens to match the placeholder', () => {
    // The last turn is Roger's, so there is no placeholder to replace even if an earlier
    // Rodge turn had the same text.
    const before: Session = {
      pending: null,
      interview: idleInterview(),
      turns: [
        { who: 'rodge', text: 'X', at: 'a' },
        { who: 'you', text: 'y', at: 'a' },
      ],
    };
    expect(settleHandoff(before, 'X', 'Z', null, 'b').turns.map((t) => t.text)).toEqual(['X', 'y', 'Z']);
  });
});

describe('stage 4: going back re-opens the question, and only an answer answers it', () => {
  const FINISHED = SESSION.slice(0, 14).concat(['6.5%', 'seven years', '15%', '7 years']);

  it('reads "go back to the exit here" as a go-back, not as an answer of "here"', () => {
    const r = replay([...FINISHED, 'go back to the exit here']);
    const last = r.replies.at(-1)!;
    expect(last.say).toMatch(/^Going back to the exit year\./);
    expect(last.say).not.toMatch(/missed|not getting/i);
    expect(last.handoff).toBeNull();
    // The very next figure answers it, read back for a yes because the case is live.
    const then = replay([...FINISHED, 'go back to the exit here', '9 years']);
    expect(then.replies.at(-1)!.say).toMatch(/exit in year 9 of operation — yes or no\?/);
  });

  it('still takes an answer given in the same breath as the go-back', () => {
    const r = replay([...FINISHED, 'go back to the exit, 9 years']);
    expect(r.replies.at(-1)!.say).toMatch(/^Going back to the exit year\. The exit in year 9 of operation — yes or no\?/);
  });

  it('treats please, now and again the same way', () => {
    for (const tail of ['please', 'now', 'again']) {
      const r = replay([...FINISHED, `go back to the tax rate ${tail}`]);
      expect(r.replies.at(-1)!.say).toMatch(/^Going back to the tax rate\./);
      expect(r.replies.at(-1)!.say).not.toMatch(/missed/i);
    }
  });
});

describe('stage 5: a stage is found by a near name, and help by any of its askings', () => {
  it('opens the cost basis for "go to cast bases", as the recogniser wrote it', () => {
    const r = replay(SESSION);
    const last = r.replies.at(-1)!;
    expect(last.navigate).toBe('cost');
    expect(last.say).toBe('Opening Cost basis.');
    expect(last.handoff).toBeNull();
  });

  it('takes a plural or a single slipped letter in each word of a stage name', () => {
    expect(navigationIn('open the cost bases')).toBe('cost');
    expect(navigationIn('go to costs basis')).toBe('cost');
    expect(navigationIn('open bill of quantity')).toBe('boq');
    expect(navigationIn('go to sensitivities')).toBe('sensitivity');
    expect(navigationIn('take me to procurment')).toBe('procurement');
    expect(stageNamedIn('assumption')).toBe('assumptions');
  });

  it('does not guess between two stages a slip could mean', () => {
    // "cast" is one letter from both "cost" and "case": with no second word, neither.
    expect(navigationIn('go to cast')).toBeNull();
    expect(navigationIn('go to cast grid')).toBe('grid');
    // Two letters out is not a slip.
    expect(navigationIn('go to financials')).toBeNull();
  });

  it('still prefers the exact label', () => {
    expect(navigationIn('go to case grid')).toBe('grid');
    expect(navigationIn('go to cost basis')).toBe('cost');
  });

  it('reads "can you tell me what is the topics" as asking for help', () => {
    const r = replay(SESSION.slice(0, 28));
    expect(r.replies.at(-1)!.handoff).toBeNull();
    expect(r.replies.at(-1)!.say).toMatch(/^I can set a field/);
    expect(asksHelp('what are my options')).toBe(true);
    expect(asksHelp('what is the gearing')).toBe(false);
    expect(asksHelp('set the gearing to sixty')).toBe(false);
  });
});
