import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults';
import {
  INTERVIEW,
  abandonInterview,
  answerFor,
  beginInterview,
  closingLine,
  currentStep,
  idleInterview,
  interviewProgress,
  recordAnswer,
} from '../interview';
import {
  SETTABLE,
  changeFor,
  emptySession,
  interpret,
  respond,
  settableByKey,
  type Session,
} from '../voice';
import { runModel } from '../../engine/model';

/*
 * The converter the product injects, wired up here exactly as `respond` wires it.
 *
 * The interview module deliberately does not import the field registry — that is what
 * keeps it and `voice.ts` from importing each other — so the test supplies the same
 * function the product does rather than a stub. A stub would pass while the real wiring
 * was broken, which is the failure this arrangement is most exposed to.
 */
const convert = (key: string, said: string) => {
  const field = settableByKey(key);
  return field ? changeFor(field, said) : null;
};

describe('the interview script', () => {
  it('asks about every field the voice grammar can set, and the region', () => {
    // The point of deriving from SETTABLE: a field that can be dictated but never asked
    // about is a hole in the interview that nothing else would reveal.
    const asked = new Set(INTERVIEW.map((s) => s.id));
    for (const field of SETTABLE) expect(asked.has(field.key), field.key).toBe(true);
    expect(asked.has('region')).toBe(true);
    expect(INTERVIEW).toHaveLength(SETTABLE.length + 1);
  });

  /*
   * The script names only a key and a question. Everything else about a field — its
   * section, its units, how it is read back — stays in SETTABLE, and this is the test
   * that a step never names a field that does not exist there. A step whose key matched
   * nothing would silently convert to null on every answer and loop on that question.
   */
  it('names only fields the registry actually carries', () => {
    for (const step of INTERVIEW) {
      if (step.id === 'region') continue;
      expect(settableByKey(step.id), step.id).toBeDefined();
    }
    for (const step of INTERVIEW) {
      expect(Object.keys(step).sort(), step.id).toEqual(['ask', 'id']);
    }
  });

  it('asks for the region first, because it moves six other things at once', () => {
    expect(INTERVIEW[0].id).toBe('region');
  });

  it('asks for the load before the money', () => {
    const at = (id: string) => INTERVIEW.findIndex((s) => s.id === id);
    expect(at('dlcLoadKw')).toBeLessThan(at('priceUsdPerKwMonth'));
    expect(at('dlcLoadKw')).toBeLessThan(at('gearingPct'));
  });

  it('gives every step a question that is actually a question', () => {
    for (const step of INTERVIEW) {
      expect(step.ask.length, step.id).toBeGreaterThan(15);
      expect(step.ask, step.id).toMatch(/\?/);
    }
  });
});

describe('driving the interview', () => {
  it('asks nothing until it is started', () => {
    expect(currentStep(idleInterview())).toBeNull();
  });

  it('asks the first question when it starts', () => {
    const state = beginInterview();
    expect(state.active).toBe(true);
    expect(currentStep(state)!.id).toBe('region');
  });

  it('moves to the next question only once one is answered', () => {
    let state = beginInterview();
    expect(currentStep(state)!.id).toBe('region');
    state = recordAnswer(state, 'region');
    expect(currentStep(state)!.id).toBe('dlcLoadKw');
  });

  it('counts progress with its denominator, never as a bare percentage', () => {
    let state = beginInterview();
    expect(interviewProgress(state)).toEqual({ done: 0, total: INTERVIEW.length });
    state = recordAnswer(state, 'region');
    expect(interviewProgress(state)).toEqual({ done: 1, total: INTERVIEW.length });
  });

  it('runs through every question and then stops', () => {
    let state = beginInterview();
    const asked: string[] = [];
    for (let i = 0; i < INTERVIEW.length + 3; i += 1) {
      const step = currentStep(state);
      if (!step) break;
      asked.push(step.id);
      state = recordAnswer(state, step.id);
    }
    expect(asked).toEqual(INTERVIEW.map((s) => s.id));
    expect(currentStep(state)).toBeNull();
    expect(state.active).toBe(false);
  });

  it('ignores a repeated answer rather than skipping a question', () => {
    let state = beginInterview();
    state = recordAnswer(state, 'region');
    const again = recordAnswer(state, 'region');
    expect(again.answered).toEqual(['region']);
    expect(currentStep(again)!.id).toBe('dlcLoadKw');
  });

  it('can be abandoned, keeping what was already answered', () => {
    let state = beginInterview();
    state = recordAnswer(state, 'region');
    const stopped = abandonInterview(state);
    expect(stopped.active).toBe(false);
    expect(stopped.answered).toEqual(['region']);
    expect(currentStep(stopped)).toBeNull();
  });
});

describe('understanding an answer', () => {
  const step = (id: string) => INTERVIEW.find((s) => s.id === id)!;
  /** The change, when one was heard. Throws loudly rather than returning undefined. */
  const changed = (id: string, said: string) => {
    const out = answerFor(step(id), said, convert);
    if (out.kind !== 'change') throw new Error(`expected a change for "${said}", got ${out.kind}`);
    return out.change;
  };

  it('takes a region by name', () => {
    const change = changed('region', 'Frankfurt');
    expect(change.key).toBe('region');
    expect(change.value).toBe('frankfurt');
    expect(change.spoken).toContain('Frankfurt');
  });

  it('prefers the longest matching region name', () => {
    // "Abu Dhabi" contains no "Dubai", but this is the rule that stops a shared fragment
    // picking the wrong market, and it is the same rule the dictated path uses.
    expect(changed('region', 'Abu Dhabi').value).toBe('abu-dhabi');
  });

  it('reads a load in megawatts and stores it in kilowatts', () => {
    expect(changed('dlcLoadKw', '48 megawatts').value).toBe(48_000);
  });

  it('reads a load given in kilowatts as kilowatts', () => {
    expect(changed('dlcLoadKw', '48000 kilowatts').value).toBe(48_000);
  });

  it('reads a plain number for a year count', () => {
    expect(changed('horizonYears', '20 years').value).toBe(20);
  });

  /*
   * The sentinel rule, in the one place an interview could reintroduce it.
   *
   * An answer with no number in it must not be recorded, because recording it would store
   * a zero and move on — and a zero tariff is free electricity, which is the exact defect
   * the whole nullability change in this repository was made to kill. Rodge has to ask
   * again instead.
   */
  it('asks again when nothing usable was said, rather than storing anything', () => {
    for (const said of ['er', 'mmm', '', 'go on then']) {
      expect(answerFor(step('tariffUsdPerKwh'), said, convert).kind, said).toBe('unclear');
    }
  });

  /*
   * A limitation, written down rather than papered over.
   *
   * `parseSpokenNumber` reads a word-number anywhere in the sentence, so a reply that
   * happens to contain one is read as that number: "the one on the left" gives 1. The
   * decline guard above catches the evasions people actually say, and nothing here can
   * catch an incidental number inside a genuine attempt at an answer.
   *
   * It was tempting to invent a rule — only accept short utterances, only accept digits —
   * and that rule would have been a guess dressed as a safeguard. What makes this
   * acceptable instead is that the value is immediately written into the field and read
   * back in the transcript, both visible, so a wrong figure is seen rather than silently
   * carried. This test exists so the limitation is a recorded fact with a failing example
   * attached, not a surprise for whoever meets it first.
   */
  it('known limitation: an incidental number word inside a sentence is read as a number', () => {
    const out = answerFor(step('tariffUsdPerKwh'), 'the one on the left', convert);
    expect(out.kind).toBe('change');
    if (out.kind === 'change') expect(out.change.value).toBe(1);
  });

  /*
   * The sentinel defect arriving through a new door.
   *
   * "Skip that one" contains the word "one", and `parseSpokenNumber` reads it as 1 — so
   * before the decline guard existed, declining to give a power tariff set it to one
   * dollar per kilowatt hour and moved on. A number nobody chose, stored as though
   * somebody had. These are matched before any attempt to read a number, and this test
   * asserts the outcome is `skip` rather than merely not-a-change, because `unclear`
   * would loop on the same question forever.
   */
  it('treats declining as declining, and never as a number', () => {
    for (const said of [
      'skip that one',
      'skip',
      'pass',
      'I do not know',
      "don't know",
      'not sure',
      'leave it for now',
      'whatever you think',
      'move on',
    ]) {
      expect(answerFor(step('tariffUsdPerKwh'), said, convert).kind, said).toBe('skip');
    }
  });

  it('does not take a decline as a region either', () => {
    expect(answerFor(step('region'), 'skip that', convert).kind).toBe('skip');
  });

  it('asks again for a region it does not know', () => {
    expect(answerFor(step('region'), 'Milton Keynes', convert).kind).toBe('unclear');
  });

  it('reads the answer back with its units, so a mishearing is audible', () => {
    const change = changed('gearingPct', '60 percent');
    expect(change.spoken).toContain('gearing');
    expect(change.spoken).toContain('60');
  });
});

describe('finishing', () => {
  it('names the market it built, and claims no figure it has not seen', () => {
    const line = closingLine(defaultInputs('dubai'));
    expect(line).toContain('Dubai');
    // No digits: this module computes nothing, and a closing line that quoted a return
    // would be quoting a number it never had.
    expect(line).not.toMatch(/\d/);
  });
});

/*
 * The wiring, not the pieces.
 *
 * Every test above drives the interview module directly. This drives it the way the
 * product does — through `interpret` and `respond` — because that is the seam where a
 * mutation survives twenty passing unit tests: a step that is never routed, an answer
 * read as a question, an apply that never reaches the model.
 */
describe('the interview through the conversation', () => {
  const inputs = defaultInputs('dubai');
  const results = runModel(inputs);
  const at = new Date('2026-10-13T00:00:00Z');

  const say = (session: Session, text: string) =>
    respond(session, interpret(text), results, at, inputs);

  it('starts on a spoken request to build something', () => {
    for (const asked of [
      'build me a model',
      'build a case',
      'start a new project',
      'walk me through it',
      'help me build a model',
    ]) {
      const out = respond(emptySession(), interpret(asked), results, at, inputs);
      expect(out.session.interview.active, asked).toBe(true);
      expect(out.say, asked).toContain(INTERVIEW[0].ask);
    }
  });

  it('does not start on an ordinary question', () => {
    const out = say(emptySession(), 'what is the capex');
    expect(out.session.interview.active).toBe(false);
  });

  /*
   * The answer to Rodge's own question is neither a question nor an instruction, so the
   * ordinary grammar reads it as nothing at all. If the interview did not take precedence
   * the whole feature would be inert — which is exactly the mutation this asserts against.
   */
  it('takes a bare answer that the ordinary grammar would discard', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    expect(out.apply).not.toBeNull();
    expect(out.apply!.key).toBe('region');
    expect(out.apply!.value).toBe('frankfurt');
    // And it has moved on to the next question rather than repeating itself.
    expect(out.say).toContain(INTERVIEW[1].ask);
  });

  it('reads each answer back as it asks the next question', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    expect(out.say).toContain('Frankfurt');
    out = say(out.session, '48 megawatts');
    expect(out.say).toMatch(/48/);
  });

  it('asks again, and applies nothing, when it hears no figure', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    const before = out.session.interview.answered.length;
    out = say(out.session, 'mmm');
    expect(out.apply).toBeNull();
    expect(out.session.interview.answered.length).toBe(before);
    expect(out.say).toContain(INTERVIEW[1].ask);
  });

  it('moves on without applying anything when a question is declined', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'skip');
    expect(out.apply).toBeNull();
    expect(out.session.interview.answered).toEqual(['region']);
    expect(out.say).toContain(INTERVIEW[1].ask);
  });

  it('can be stopped, and keeps what was already given', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    out = say(out.session, 'no');
    expect(out.session.interview.active).toBe(false);
    expect(out.session.interview.answered).toEqual(['region']);
  });

  it('runs to the end and then closes, rather than asking forever', () => {
    let out = say(emptySession(), 'build me a model');
    for (let i = 0; i < INTERVIEW.length; i += 1) out = say(out.session, 'skip');
    expect(out.session.interview.active).toBe(false);
    expect(out.say).toContain('everything I need');
    // And the ordinary grammar is reachable again.
    const after = say(out.session, 'what is the capex');
    expect(after.session.interview.active).toBe(false);
  });

  it('writes both sides of every turn down', () => {
    let out = say(emptySession(), 'build me a model');
    out = say(out.session, 'Frankfurt');
    const who = out.session.turns.map((t) => t.who);
    expect(who).toEqual(['you', 'rodge', 'you', 'rodge']);
  });
});
