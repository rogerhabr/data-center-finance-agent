import { describe, expect, it } from 'vitest';
import { blankInputs, withDerivedInputs } from '../../engine/defaults';
import { writeField } from '../../engine/ledger';
import { runModel } from '../../engine/model';
import { asksHelp, navigationIn, stageNamedIn } from '../explain';
import { idleInterview } from '../interview';
import { actOnConverse, interpret, parseSpokenNumber, respond, settleHandoff, type Session } from '../voice';
import { NOW, replay, SESSION } from './kuwaitSession.fixture';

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

describe('stage 1: a figure said in digits and words is read whole, or not at all', () => {
  it('reads the price Roger said: "200 and 5" is 205, not 200', () => {
    expect(parseSpokenNumber('200 and 5 Dollars per kilowatt')).toBe(205);
    const { inputs } = replay(NOW.slice(0, 10));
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
    const before = replay(NOW.slice(0, 9));
    const after = replay([...NOW.slice(0, 9), '150 and 70 dollars']);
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
  const TO_EXIT = NOW.slice(0, 15).concat(['6.5%', 'seven years', '15%']);

  it('does not name a blocker the last answer has just cleared', () => {
    // Five, not seven. The exit counts from first go-live and the 7-year horizon from
    // contract closing, so with this case's 18-month build five years is the last exit that
    // fits (model year 7). Roger's own "7 years" now lands in model year 9, past the horizon.
    const { replies, inputs } = replay([...TO_EXIT, '5 years']);
    const closing = replies.at(-1)!.say ?? '';
    expect(closing).toMatch(/That is me done/);
    expect(closing).not.toMatch(/still stops? it/);
    expect(closing).toMatch(/The exit year to 5 years from first go-live, model year 7, where the terminal value is taken\./);
    expect(inputs.finance.exitYear).toBe(5);
    expect(inputs.technical.horizonYears).toBe(7);
  });

  it('names a real blocker and opens its question, so the next answer is read', () => {
    // An exit in year ten of a seven-year horizon is a real stop.
    const ten = replay([...TO_EXIT, '10 years']);
    const closing = ten.replies.at(-1)!.say ?? '';
    expect(closing).toMatch(/One thing still stops it: exit year/);
    // The exit question is asked again, in the same breath, and is the one now open.
    expect(closing).toMatch(/counted in years from the first phase going live, the start of the first lease, not from contract closing/);
    expect(ten.session.interview.active).toBe(true);
    expect(ten.session.interview.confirm).toBe(true);

    // The figure that follows is read as the exit — not handed to the help line.
    const five = replay([...TO_EXIT, '10 years', '5 years']);
    expect(five.replies.at(-1)!.handoff).toBeNull();
    expect(five.replies.at(-1)!.say).toMatch(/exit year to 5 years from first go-live, model year 7, where the terminal value is taken — yes or no\?/);

    const done = replay([...TO_EXIT, '10 years', '5 years', 'yes']);
    expect(done.inputs.finance.exitYear).toBe(5);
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

  it('records no line twice across the whole of Roger\'s session, as it runs now', () => {
    const session = recorded(NOW);
    expect(doubled(session)).toEqual([]);
    // Every one of Roger's thirty-one sentences has exactly one reply after it.
    const rodgeAfterYou = session.turns.filter((t, i, all) => t.who === 'you' && all[i + 1]?.who === 'rodge').length;
    expect(session.turns.filter((t) => t.who === 'you')).toHaveLength(NOW.length);
    expect(rodgeAfterYou).toBe(NOW.length);
    expect(session.turns.filter((t) => t.who === 'rodge')).toHaveLength(NOW.length);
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
  const FINISHED = NOW.slice(0, 15).concat(['6.5%', 'seven years', '15%', '7 years']);

  it('reads "go back to the exit here" as a go-back, not as an answer of "here"', () => {
    const r = replay([...FINISHED, 'go back to the exit here']);
    const last = r.replies.at(-1)!;
    expect(last.say).toMatch(/^Going back to the exit year\./);
    expect(last.say).not.toMatch(/missed|not getting/i);
    expect(last.handoff).toBeNull();
    // The very next figure answers it, read back for a yes because the case is live.
    const then = replay([...FINISHED, 'go back to the exit here', '9 years']);
    expect(then.replies.at(-1)!.say).toMatch(/exit year to 9 years from first go-live, model year 11, where the terminal value is taken — yes or no\?/);
  });

  it('still takes an answer given in the same breath as the go-back', () => {
    const r = replay([...FINISHED, 'go back to the exit, 9 years']);
    expect(r.replies.at(-1)!.say).toMatch(/^Going back to the exit year\. The exit year to 9 years from first go-live, model year 11, where the terminal value is taken — yes or no\?/);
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
    const r = replay(NOW);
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
    // Both "Cost basis" and "Case grid" are within a slip of every word here: a tie.
    expect(navigationIn('go to cast grid basis')).toBeNull();
  });

  it('still prefers the exact label', () => {
    expect(navigationIn('go to case grid')).toBe('grid');
    expect(navigationIn('go to cost basis')).toBe('cost');
  });

  it('reads "can you tell me what is the topics" as asking for help', () => {
    const r = replay(NOW.slice(0, 29));
    expect(r.replies.at(-1)!.handoff).toBeNull();
    expect(r.replies.at(-1)!.say).toMatch(/^I can set a field/);
    expect(asksHelp('what are my options')).toBe(true);
    expect(asksHelp('what is the gearing')).toBe(false);
    expect(asksHelp('set the gearing to sixty')).toBe(false);
  });
});

describe('stage 6: the close says whether the debt is covered, and over-provided air is checked', () => {
  /** Roger's answers to the exit, with a gearing of the caller's choosing. */
  const closingWith = (gearing: string, occupancy = '100%') => {
    const lines = [...NOW.slice(0, 15), '6.5%', 'seven years', '15%', '7 years'];
    lines[14] = gearing;
    lines[10] = occupancy;
    return replay(lines);
  };
  const runs = (r: ReturnType<typeof replay>) => runModel(r.inputs);

  it('says Roger\'s case does not cover its debt, with the engine\'s own figures', () => {
    const r = closingWith('80%');
    const say = r.replies.at(-1)!.say ?? '';
    const stable = runs(r).minDscrStabilised!;
    expect(stable).toBeLessThan(1);
    // The live session read 0.86 at N+1. The replay builds at the house 5N/4 arrangement
    // (electrical capex +17%), so the same answers now give 0.81.
    expect(say).toMatch(/It does not clear its debt covenant: the lowest stabilised cover is 0\.81 times against a covenant of 1\.3\./);
    expect(say).toContain(`${Number(stable.toFixed(2))} times`);
    expect(say).toMatch(/below one: the operating cash does not meet the debt service at all/);
  });

  it('agrees with the Review stage\'s covenant check, which it reads rather than re-derives', async () => {
    const { runChecks } = await import('../../engine/checks');
    for (const gearing of ['80%', '60%', '40%']) {
      const r = closingWith(gearing);
      const check = runChecks(r.inputs, runs(r)).find((c) => c.id === 'dscr-covenant')!;
      const say = r.replies.at(-1)!.say ?? '';
      expect(say.includes('It clears its debt covenant')).toBe(check.status === 'pass');
      expect(say.includes('It does not clear its debt covenant')).toBe(check.status !== 'pass');
    }
  });

  it('says a covered case clears, without the below-one warning', () => {
    const say = closingWith('40%').replies.at(-1)!.say ?? '';
    // 1.74 at N+1; 1.65 at the house 5N/4 arrangement.
    expect(say).toMatch(/It clears its debt covenant: the lowest stabilised cover is 1\.65 times against a covenant of 1\.3\./);
    expect(say).not.toMatch(/below one/);
  });

  it('says nothing about cover on an all-equity case', () => {
    const say = closingWith('0%').replies.at(-1)!.say ?? '';
    expect(say).not.toMatch(/covenant/);
  });

  it('calls the cover unknown, not minus a third, when the hall earns nothing', () => {
    const r = closingWith('80%', '0%');
    const say = r.replies.at(-1)!.say ?? '';
    expect(runs(r).minDscrStabilised).toBeLessThan(0);
    expect(say).toMatch(/cover against the debt covenant is unknown: the stabilised occupancy is zero/);
    expect(say).not.toMatch(/-0\.\d+ times/);
  });

  it('holds Roger\'s second "70%" — 140 percent in cooling delivery — for a yes', () => {
    const asked = replay(SESSION.slice(0, 5));
    const say = asked.replies.at(-1)!.say ?? '';
    expect(say).toMatch(/The IT load stays at 6\.5 MW\. Liquid cooling is built for up to 70 percent of it and air for up to 70 percent, so 2\.6 MW of air is spare capacity for the ramp, not extra load/);
    // The sum of the two capacities is never said as if it were the facility.
    expect(say).not.toMatch(/140 percent/);
    expect(say).toMatch(/Say yes to keep it, or give me the air share again\.$/);
    expect(asked.replies.at(-1)!.apply).toBeNull();
    expect(asked.inputs.technical.dlcLoadKw).not.toBe(4_550);

    const kept = replay([...SESSION.slice(0, 5), 'yes']);
    expect(kept.inputs.technical.dlcLoadKw).toBe(4_550);
    expect(kept.inputs.technical.airLoadKw).toBe(1_950);
    // The first pass moves straight on: no "back to where we were" when nobody went back.
    expect(kept.replies.at(-1)!.say).toMatch(/^Done\. I have set the direct liquid cooled load/);
    expect(kept.replies.at(-1)!.say).not.toMatch(/Back to where we were/);
    expect(kept.replies.at(-1)!.say).toMatch(/On the electrical side I have/);
  });

  it('drops it on a no and asks the air share again, and takes a corrected share outright', () => {
    const dropped = replay([...SESSION.slice(0, 5), 'no']);
    expect(dropped.replies.at(-1)!.say).toMatch(/^Dropped\. Nothing was changed\. And how much of the 6\.5 MW is air-cooled\?/);
    expect(dropped.inputs.technical.dlcLoadKw).not.toBe(4_550);

    const corrected = replay([...SESSION.slice(0, 5), '30%']);
    expect(corrected.inputs.technical.dlcLoadKw).toBe(4_550);
    expect(corrected.inputs.technical.airCapacityPct).toBeLessThan(84);
    expect(corrected.replies.at(-1)!.say).not.toMatch(/cooling delivery/);
  });

  it('does not ask when the shares add up to the whole', () => {
    const r = replay([...SESSION.slice(0, 4), 'the rest']);
    expect(r.replies.at(-1)!.say).not.toMatch(/spare capacity for the ramp, not extra load/);
    expect(r.inputs.technical.dlcLoadKw).toBe(4_550);
  });
});
