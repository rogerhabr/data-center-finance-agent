import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import { writeField } from '../../engine/ledger';
import type { ModelInputs } from '../../engine/types';
import { EXPLAINS, QUESTION_LIKE, explainTerm, helpLine, navigationIn, termIn } from '../explain';
import { INTERVIEW, idleInterview } from '../interview';
import { interpret, parseSpokenNumber, respond, type Session } from '../voice';

/**
 * What Roger heard, measured and fixed.
 *
 * A session with Rodge produced five complaints: he reads like a rule engine, he cannot
 * decipher figures, he loops with no answer, he starts confusingly, he never fills or asks
 * for the IT load and the electrical side. Driving the grammar with the sentences speech
 * recognition actually delivers reproduced each one and found two worse than described:
 * "what does N plus one mean" in the middle of the interview was read as a one-megawatt
 * hall, and "one ninety" was written as a ninety-one dollar price. These tests are those
 * sentences, with the behaviour they now get.
 */

const fresh = (): Session => ({ pending: null, turns: [], interview: idleInterview() });

/** A whole interview, answered the way a person would: fifteen answers to fifteen questions. */
const FULL = ['build me a model', 'Abu Dhabi', 'ten megawatts', 'seventy percent', 'keep', 'keep', 'twenty', 'one ninety', 'ninety', 'ten', 'eighty', 'keep', 'sixty five', 'six and a half', 'fifteen', 'nine'];

/** Drive a whole conversation, applying what Rodge writes, as the app does. */
function converse(lines: readonly string[], start: ModelInputs = withDerivedInputs(blankInputs())) {
  let inputs = start;
  let session = fresh();
  const said: string[] = [];
  const navigated: string[] = [];
  for (const line of lines) {
    const reply = respond(session, interpret(line), runModel(inputs), new Date('2026-10-14T12:00:00Z'), inputs);
    session = reply.session;
    for (const c of reply.apply ?? []) inputs = writeField(inputs, c.section as never, c.key as never, c.value as never, c.origin);
    if (reply.navigate) navigated.push(reply.navigate);
    said.push(reply.say ?? '');
  }
  return { inputs, session, said, navigated, last: said[said.length - 1] };
}

describe('figures as people say them', () => {
  it('reads a spoken hundred, not a sum: one ninety is a hundred and ninety', () => {
    expect(parseSpokenNumber('one ninety')).toBe(190);
    expect(parseSpokenNumber('two fifty')).toBe(250);
    expect(parseSpokenNumber('one fifty five')).toBe(155);
    // The plain forms still read as before.
    expect(parseSpokenNumber('sixty five')).toBe(65);
    expect(parseSpokenNumber('ninety')).toBe(90);
    expect(parseSpokenNumber('one hundred and ninety')).toBe(190);
  });

  it('keeps the half: six and a half is six point five', () => {
    expect(parseSpokenNumber('six and a half')).toBe(6.5);
    expect(parseSpokenNumber('6 and a half')).toBe(6.5);
    expect(parseSpokenNumber('ten and a quarter')).toBe(10.25);
    expect(parseSpokenNumber('two and three quarters')).toBe(2.75);
  });

  it('writes those figures correctly through the interview', () => {
    const { inputs } = converse(FULL);
    expect(inputs.commercial.priceUsdPerKwMonth).toBe(190);
    expect(inputs.finance.interestRatePct).toBe(6.5);
    expect(inputs.technical.itLoadMw).toBe(10);
  });
});

describe('a question in the interview is a question', () => {
  it('answers a meaning and asks the step again, without counting a miss', () => {
    const { session, said, inputs } = converse(['build me a model', 'Dubai', 'what does N plus one mean']);
    expect(said[2]).toMatch(/Electrical redundancy: Spare capacity/);
    expect(said[2]).toMatch(/How much IT capacity, all in\?$/);
    expect(session.interview.attempts).toBe(0);
    expect(session.interview.captured.totalItLoadKw).toBeUndefined();
    // And nothing was written as a load.
    expect(inputs.technical.dlcLoadKw).toBe(0);
  });

  it('answers a figure mid-interview and carries on', () => {
    const { said } = converse(['build me a model', 'Dubai', 'ten megawatts', 'seventy percent', 'what is the total IT load']);
    expect(said[4]).toMatch(/critical IT load is 10,000 kW|critical IT load is 10/);
    expect(said[4]).toMatch(/On the electrical side I have/);
  });

  it('reads back an input by name, inside and outside the interview', () => {
    const inside = converse(['build me a model', 'Dubai', 'ten megawatts', 'seventy percent', 'what is the UPS efficiency']);
    expect(inside.said[4]).toMatch(/^The UPS efficiency is 96 percent\./);
    const outside = converse(['what is the gearing'], withDerivedInputs(defaultInputs('dubai')));
    expect(outside.last).toMatch(/share of the cost funded by debt is \d/);
    // A field not set yet says so rather than reading nought.
    const unset = converse(["what's the colocation price"]);
    expect(unset.last).toMatch(/not set yet/);
  });

  it('offers to the language layer a question it cannot read, with the step still open', () => {
    const { session, said } = converse(['build me a model', 'Dubai', 'why would anyone build in the desert?']);
    expect(said[2]).toMatch(/^I cannot answer that one myself\. How much IT capacity/);
    expect(session.interview.attempts).toBe(0);
  });

  it('knows a question when it hears one, and an answer when it hears one', () => {
    expect(QUESTION_LIKE.test('what does N plus one mean')).toBe(true);
    expect(QUESTION_LIKE.test('is that a lot?')).toBe(true);
    expect(QUESTION_LIKE.test('ten megawatts')).toBe(false);
    expect(QUESTION_LIKE.test('how much? ten megawatts')).toBe(false);
    expect(QUESTION_LIKE.test('seventy percent')).toBe(false);
  });
});

describe('the electrical side is offered, and the case is read back', () => {
  it('states the arrangement it holds, keeps it on "keep", and replaces it on an arrangement', () => {
    const kept = converse(['build me a model', 'Dubai', 'ten megawatts', 'seventy percent', 'keep']);
    expect(kept.said[3]).toMatch(/On the electrical side I have N\+1/);
    expect(kept.said[4]).toMatch(/^Keeping N\+1 on the electrical side\. For losses I will use 96 percent UPS efficiency and 1.2 percent switchgear/);
    const changed = converse(['build me a model', 'Dubai', 'ten megawatts', 'seventy percent', 'two N']);
    expect(changed.inputs.technical.electricalRedundancy).toBe('2N');
    expect(changed.said[4]).toMatch(/^The electrical redundancy to 2N\./);
    const ups = converse(['build me a model', 'Dubai', 'ten megawatts', 'seventy percent', 'keep', 'ninety seven']);
    expect(ups.inputs.technical.upsEfficiencyPct).toBe(97);
  });

  it('asks for the occupancy, the lease term and the utilisation, so the case it builds earns something', () => {
    const { inputs, last } = converse(FULL);
    expect(inputs.commercial.targetOccupancyPct).toBe(90);
    expect(inputs.commercial.leaseTermYears).toBe(10);
    expect(inputs.technical.itUtilisationPct).toBe(80);
    // Nothing stop-level is left unsaid at the close.
    expect(last).not.toMatch(/still stops? it/);
    const r = runModel(inputs);
    expect(r.stabilisedRevenue).toBeGreaterThan(0);
    expect(r.minDscr).not.toBeNull();
  });

  it('names what still stops the case when a stop-level answer was skipped', () => {
    const skipped = converse(['build me a model', 'Abu Dhabi', 'ten megawatts', 'seventy percent', 'keep', 'keep', 'twenty', 'one ninety', 'skip', 'ten', 'skip', 'keep', 'sixty five', 'six and a half', 'fifteen', 'nine']);
    expect(skipped.last).toMatch(/Two things still stop it: /);
    expect(skipped.last).toMatch(/stabilised occupancy/);
    expect(skipped.last).toMatch(/average IT utilisation/);
  });

  it('refuses a money figure at zero occupancy and says why', () => {
    const { said } = converse(['build me a model', 'Abu Dhabi', 'ten megawatts', 'seventy percent', 'keep', 'keep', 'twenty', 'one ninety', 'skip', 'ten', 'eighty', 'keep', 'sixty five', 'six and a half', 'fifteen', 'nine', 'what is the minimum dscr']);
    expect(said[said.length - 1]).toMatch(/is unknown: the stabilised occupancy is nought/);
    expect(said[said.length - 1]).not.toMatch(/-0\.3/);
  });

  it('reads the case back when it is done: the load, its split and the electrical side', () => {
    const { last, inputs } = converse(FULL);
    expect(inputs.technical.itLoadMw).toBe(10);
    expect(last).toMatch(/10 MW of IT, 7 MW on liquid and 3 MW on air, N\+1 electrical and N\+1 mechanical/);
    expect(last).toMatch(/Abu Dhabi/);
  });

  it('opens by saying who is talking, what will be asked and how to get out, with no digit', () => {
    const { said } = converse(['build me a model']);
    expect(said[0]).toMatch(/^I'm Rodge\. I'll ask you fifteen things/);
    expect(said[0]).toMatch(/skip/);
    expect(said[0]).toMatch(/stop/);
    expect(said[0]).toMatch(/Where is this one going\?$/);
    expect(said[0].replace(/Where is this one going\?$/, '')).not.toMatch(/\d/);
    expect(INTERVIEW).toHaveLength(15);
  });
});

describe('the electrical parameters by voice', () => {
  it('sets the UPS efficiency, the switchgear loss and the arrangement on each side, read back first', () => {
    const { inputs, said } = converse(
      ['set the UPS efficiency to 97 percent', 'yes', 'set the switchgear loss to 1 percent', 'yes', 'use 2N on the electrical side', 'yes', 'use n plus one on the mechanical side', 'yes'],
      withDerivedInputs(defaultInputs('dubai')),
    );
    expect(said[0]).toBe('The UPS efficiency to 97 percent — yes or no?');
    expect(inputs.technical.upsEfficiencyPct).toBe(97);
    expect(inputs.technical.switchgearLossPct).toBe(1);
    expect(inputs.technical.electricalRedundancy).toBe('2N');
    expect(inputs.technical.mechanicalRedundancy).toBe('N+1');
  });

  it('sets the design PUE, the design day and the rack powers', () => {
    const { inputs } = converse(['set the design pue to 1.25', 'yes', 'set the design ambient to 46', 'yes', 'set the liquid rack power to 130 kilowatts', 'yes'], withDerivedInputs(defaultInputs('dubai')));
    expect(inputs.technical.pue).toBe(1.25);
    expect(inputs.technical.designDryBulbC).toBe(46);
    expect(inputs.technical.dlcRackKw).toBe(130);
  });
});

describe('what Rodge knows and where he can take you', () => {
  it('explains a term from the lexicon, and only when asked what it means', () => {
    // The lexicon has a 'PUE' entry of its own; the literal match wins over the alias.
    expect(explainTerm('what is PUE')?.term).toBe('PUE');
    expect(explainTerm('what is power usage effectiveness')?.term).toMatch(/PUE/);
    expect(explainTerm('explain DSCR to me')?.term).toBe('DSCR');
    expect(explainTerm('what is debt service cover')?.term).toMatch(/DSCR/);
    expect(explainTerm('what does gearing mean')?.term).toBe('Debt / equity');
    expect(explainTerm('tell me about the ledger')?.term).toBe('Ledger');
    // Not an explanation: a figure asked for, or a term with no asking shape.
    expect(interpret('what is the pue').kind).toBe('question');
    expect(explainTerm('PUE')).toBeNull();
    expect(termIn('something about nothing known')).toBeNull();
    expect(EXPLAINS.test('what is')).toBe(true);
  });

  it('speaks the meaning and where it lives', () => {
    const { last } = converse(['what is PUE']);
    expect(last).toMatch(/^PUE: Power Usage Effectiveness/);
    const { last: where } = converse(['what does electrical redundancy mean']);
    expect(where).toMatch(/It is on the Architecture stage\.$/);
  });

  it('goes to the projects page or a stage when asked, and says so', () => {
    expect(navigationIn('go back to the projects')).toBe('landing');
    expect(navigationIn('take me to the landing page')).toBe('landing');
    expect(navigationIn('close this model')).toBe('landing');
    expect(navigationIn('open the cost basis')).toBe('cost');
    expect(navigationIn('take me to the case grid')).toBe('grid');
    expect(navigationIn('set the gearing to sixty')).toBeNull();
    const { navigated, last } = converse(['go back to the projects']);
    expect(navigated).toEqual(['landing']);
    expect(last).toMatch(/projects page/);
    const { navigated: stage } = converse(['open the assumptions']);
    expect(stage).toEqual(['assumptions']);
  });

  it('carries on from the open question after an aside or a move, and says so when nothing is open', () => {
    const { said, session } = converse(['build me a model', 'Dubai', 'open the architecture', 'carry on']);
    expect(said[3]).toBe('Where we were: How much IT capacity, all in?');
    expect(session.interview.active).toBe(true);
    expect(converse(['continue']).last).toMatch(/no question open/);
  });

  it('keeps the interview where it was when the person goes somewhere mid-way', () => {
    const { session, navigated } = converse(['build me a model', 'Dubai', 'open the architecture']);
    expect(navigated).toEqual(['architecture']);
    expect(session.interview.active).toBe(true);
    expect(session.interview.answered).toEqual(['region']);
  });

  it('says what it can do when asked, and when it cannot read a sentence', () => {
    expect(converse(['help']).last).toBe(helpLine());
    expect(converse(['what can you do']).last).toBe(helpLine());
    expect(helpLine()).not.toMatch(/\d/);
  });
});
