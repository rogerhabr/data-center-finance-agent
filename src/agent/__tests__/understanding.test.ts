import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { runChecks } from '../../engine/checks.js';
import { writeField } from '../../engine/ledger.js';
import { PUE_ANNUAL_LABEL, PUE_DESIGN_DAY_LABEL } from '../../engine/reference.js';
import type { ModelInputs } from '../../engine/types.js';
import { EXPLAINS, QUESTION_LIKE, explainTerm, helpLine, navigationIn, termIn } from '../explain.js';
import { INTERVIEW, idleInterview } from '../interview.js';
import { populateProject } from '../../agents/populate.js';
import { entryFor } from '../../engine/ledger.js';
import { interpret, parseSpokenNumber, respond, type Session } from '../voice.js';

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

/** A whole interview, answered the way a person would: eighteen answers to eighteen questions, the design ambient skipped. */
const FULL = ['build me a model', 'Abu Dhabi', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'keep', 'keep', 'twenty', 'one ninety', 'ninety', 'ten', 'eighty', 'keep', 'sixty five', 'six and a half', 'fifteen', 'nine', 'ten'];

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
    const { session, said, inputs } = converse(['build me a model', 'Dubai', 'skip', 'what does N plus one mean']);
    expect(said[3]).toMatch(/Electrical redundancy: Spare capacity/);
    expect(said[3]).toMatch(/How much IT capacity, all in\?$/);
    expect(session.interview.attempts).toBe(0);
    expect(session.interview.captured.totalItLoadKw).toBeUndefined();
    // And nothing was written as a load.
    expect(inputs.technical.dlcLoadKw).toBe(0);
  });

  it('answers a figure mid-interview and carries on', () => {
    const { said } = converse(['build me a model', 'Dubai', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'what is the total IT load']);
    expect(said[6]).toMatch(/critical IT load is 10,000 kW|critical IT load is 10/);
    expect(said[6]).toMatch(/On the electrical side I have/);
  });

  it('reads back an input by name, inside and outside the interview', () => {
    const inside = converse(['build me a model', 'Dubai', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'what is the UPS efficiency']);
    expect(inside.said[6]).toMatch(/^The UPS efficiency is 96 percent\./);
    const outside = converse(['what is the gearing'], withDerivedInputs(defaultInputs('dubai')));
    expect(outside.last).toMatch(/share of the cost funded by debt is \d/);
    // A field not set yet says so rather than reading nought.
    const unset = converse(["what's the colocation price"]);
    expect(unset.last).toMatch(/not set yet/);
  });

  it('offers to the language layer a question it cannot read, with the step still open', () => {
    const { session, said } = converse(['build me a model', 'Dubai', 'skip', 'why would anyone build in the desert?']);
    expect(said[3]).toMatch(/^I cannot answer that one myself\. How much IT capacity/);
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
    const kept = converse(['build me a model', 'Dubai', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'keep']);
    expect(kept.said[5]).toMatch(/On the electrical side I have 5N\/4/);
    expect(kept.said[6]).toMatch(/^Keeping 5N\/4 on the electrical side\. For losses I will use 96 percent UPS efficiency and 1.2 percent switchgear/);
    const changed = converse(['build me a model', 'Dubai', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'two N']);
    expect(changed.inputs.technical.electricalRedundancy).toBe('2N');
    expect(changed.said[6]).toMatch(/^The electrical redundancy to 2N\./);
    const ups = converse(['build me a model', 'Dubai', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'keep', 'ninety seven']);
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

  it('writes the populator’s whole case, so a hall built by voice is the hall the New project page builds', () => {
    const { inputs } = converse(['build me a model', 'Abu Dhabi', 'skip', 'ten megawatts', 'seventy percent', 'the rest']);
    const page = populateProject({ projectName: inputs.technical.projectName, region: 'abu-dhabi', itLoadMw: 10, liquidSharePct: 70 }).inputs;
    const differences: string[] = [];
    for (const section of ['technical', 'cost', 'commercial', 'energy', 'opex', 'finance', 'criteria'] as const) {
      const a = inputs[section] as unknown as Record<string, unknown>;
      const b = page[section] as unknown as Record<string, unknown>;
      for (const key of Object.keys(b)) {
        const same = typeof b[key] === 'number' && typeof a[key] === 'number' ? Math.abs((a[key] as number) - (b[key] as number)) < 1e-6 : a[key] === b[key];
        if (!same) differences.push(`${section}.${key}: voice ${String(a[key])} vs page ${String(b[key])}`);
      }
    }
    // The capacities and the mechanical rate are the split's own, struck at the hybrid
    // capture rate rather than the populator's; everything else is the same case.
    const own = new Set(['technical.liquidCapacityPct', 'technical.airCapacityPct', 'cost.mechanicalUsdPerMw', 'cost.mechanicalDeliverySharePct']);
    expect(differences.filter((d) => !own.has(d.split(':')[0]))).toEqual([]);
    // And the unlisted figures carry a record saying what they are.
    expect(inputs.finance.exitYear).toBe(10);
    expect(entryFor(inputs, 'finance.exitYear')).toMatchObject({ agent: 'populate', basis: 'estimated' });
    expect(entryFor(inputs, 'finance.exitYear')?.source).toMatch(/no per-field basis/);
    expect(entryFor(inputs, 'energy.tariffUsdPerKwh')?.source).not.toMatch(/no per-field basis/);
  });

  it('offers the populated occupancy and utilisation, keeps them on "keep", and takes a figure', () => {
    const kept = converse(['build me a model', 'Abu Dhabi', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'keep', 'keep', 'twenty', 'one ninety', 'keep', 'ten', 'keep']);
    expect(kept.said[10]).toMatch(/^Keeping the occupancy at 95 percent, our estimate\./);
    expect(kept.inputs.commercial.targetOccupancyPct).toBe(95);
    expect(kept.said[12]).toMatch(/^Keeping the utilisation at 80 percent, our estimate\./);
    expect(kept.said[10]).toMatch(/What is the lease term, in years from each phase going live\?/);
  });

  it('keeps the published design day when the ambient is skipped, and a given figure when it is not', () => {
    const skipped = converse(['build me a model', 'Abu Dhabi', 'skip', 'ten megawatts', 'seventy percent', 'the rest']);
    const page = populateProject({ projectName: 'x', region: 'abu-dhabi', itLoadMw: 10, liquidSharePct: 70 }).inputs;
    expect(page.technical.designDryBulbC).toBeGreaterThan(0);
    expect(skipped.inputs.technical.designDryBulbC).toBeCloseTo(page.technical.designDryBulbC, 6);
    // A figure given survives the populator's own fill of the case.
    const given = converse(['build me a model', 'Abu Dhabi', 'fifty degrees', 'ten megawatts', 'seventy percent', 'the rest']);
    expect(given.inputs.technical.designDryBulbC).toBe(50);
    expect(given.inputs.technical.designDryBulbC).not.toBeCloseTo(page.technical.designDryBulbC, 1);
  });

  it('names the lease-versus-exit trap at the close, and takes a dictated change mid-interview with a yes', () => {
    // Leases of five years against a twenty-year horizon, with the exit cleared by a
    // dictated change half-way through: the building sits empty from year seven.
    // The exit is now asked as the last question; "hold" keeps the dictated nought.
    const run = converse(['build me a model', 'Abu Dhabi', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'keep', 'keep', 'twenty', 'one ninety', 'keep', 'five', 'keep', 'set the exit year to zero', 'yes', 'keep', 'sixty five', 'six and a half', 'fifteen', 'nine', 'hold']);
    expect(run.said[13]).toBe('The exit year to 0 years — yes or no?');
    expect(run.said[14]).toMatch(/^Done\. I have set the exit year to 0 years\. Power in Abu Dhabi/);
    expect(run.inputs.finance.exitYear).toBe(0);
    expect(run.last).toMatch(/One thing still stops it: lease term/);
    // The blocking question is opened again, so the answer invited by "you can give it to
    // me now" is read as its answer. It used to stay closed, and in Roger's Kuwait City
    // session the figure that followed drew the help line (kuwaitSession.test.ts, stage 2).
    expect(run.session.interview.active).toBe(true);
    expect(run.session.interview.confirm).toBe(true);
    // "No" to a pending change drops the change and keeps the interview.
    const dropped = converse(['build me a model', 'Abu Dhabi', 'skip', 'set the gearing to seventy percent', 'no']);
    expect(dropped.said[4]).toMatch(/^Dropped\. Nothing was changed\. How much IT capacity/);
    expect(dropped.session.interview.active).toBe(true);
    // And on the default path the populator's exit year keeps the trap shut.
    const plain = converse(FULL);
    expect(plain.inputs.finance.exitYear).toBe(10);
    expect(plain.last).not.toMatch(/still stops? it/);
  });

  it('refuses a money figure at zero occupancy and says why', () => {
    const { said } = converse(['build me a model', 'Abu Dhabi', 'skip', 'ten megawatts', 'seventy percent', 'the rest', 'keep', 'keep', 'twenty', 'one ninety', 'zero', 'ten', 'eighty', 'keep', 'sixty five', 'six and a half', 'fifteen', 'nine', 'what is the minimum dscr']);
    expect(said[said.length - 1]).toMatch(/is unknown: the stabilised occupancy is zero/);
    // Written as an acronym, not as the lower-case phrase it was matched by.
    expect(said[said.length - 1]).toMatch(/^Minimum DSCR is unknown/);
    expect(said[said.length - 1]).not.toMatch(/-0\.3/);
  });

  it('reads the case back when it is done: the load, its split and the electrical side', () => {
    const { last, inputs } = converse(FULL);
    expect(inputs.technical.itLoadMw).toBe(10);
    expect(last).toMatch(/10 MW of IT, 7 MW on liquid and 3 MW on air, 5N\/4 electrical and N\+1 mechanical/);
    expect(last).toMatch(/Abu Dhabi/);
  });

  it('opens with capabilities, method, outcomes and how to interact, with no digit and no question list', () => {
    const { said } = converse(['build me a model']);
    expect(said[0]).toMatch(/^Rodge here\. /);
    // The four parts, in order: what he does, how, what you get, how to steer him.
    expect(said[0]).toMatch(/I size a data centre from its load and cooling, build the electrical and mechanical plant around it, price the build and the running cost, and run the project finance\./);
    expect(said[0]).toMatch(/I ask only for what cannot be derived, derive the rest, and give every figure a basis: published, derived, or an estimate flagged as one\./);
    expect(said[0]).toMatch(/You get a full case, capex, opex, debt cover, returns and exit value, with every assumption traceable, ready for a lender to check\./);
    expect(said[0]).toMatch(/"skip" .* "go back" .* "stop"/);
    // Not a list of the questions, in any form: no count, no categories, no "I will ask".
    expect(said[0]).not.toMatch(/questions|the site, the IT|commercial terms|I will ask|take you through/);
    // Roger's two words to avoid, and the opening stays spoken: under a minute at the rate.
    expect(said[0]).not.toMatch(/\bthings\b|\bmoney\b/);
    expect(said[0].split(/\s+/).length).toBeLessThan(120);
    expect(said[0]).toMatch(/skip/);
    expect(said[0]).toMatch(/stop/);
    expect(said[0]).toMatch(/In which city is the data centre built\?$/);
    expect(said[0].replace(/In which city is the data centre built\?$/, '')).not.toMatch(/\d/);
    expect(INTERVIEW).toHaveLength(18);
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

  it('sets the design day and the rack powers', () => {
    const { inputs } = converse(['set the design ambient to 46', 'yes', 'set the liquid rack power to 130 kilowatts', 'yes'], withDerivedInputs(defaultInputs('dubai')));
    expect(inputs.technical.designDryBulbC).toBe(46);
    expect(inputs.technical.dlcRackKw).toBe(130);
  });

  /*
   * PUE dropped out of the settable set when it stopped being an input. Asserted rather
   * than just removed from the test above: a dictated number that silently writes nothing
   * is worse than one the grammar refuses, because `respond` reads a change back as
   * applied before anything checks whether the field exists.
   */
  it('refuses to set the PUE, because it is derived', () => {
    const before = withDerivedInputs(defaultInputs('dubai'));
    const { inputs } = converse(['set the design pue to 1.25', 'yes'], before);
    expect(inputs.technical).toEqual(before.technical);
  });
});

describe('what Rodge knows and where he can take you', () => {
  it('explains a term from the lexicon, and only when asked what it means', () => {
    /*
     * One question, one answer. Until 2026-11-30 the lexicon carried a bare 'PUE' entry
     * beside the stage-03 one, so these two phrasings of the same question returned
     * different entries with different definitions pointing at different places — the
     * literal match won for the abbreviation and the alias for the words. Asserted as
     * equal to each other, not merely as matching /PUE/, which both of them did while
     * they disagreed.
     */
    expect(explainTerm('what is PUE')?.term).toBe(PUE_ANNUAL_LABEL);
    expect(explainTerm('what is power usage effectiveness')?.term).toBe(explainTerm('what is PUE')?.term);
    // The design-day figure is a different quantity and is reachable under its own name.
    expect(explainTerm('what is PUE at the design day')?.term).toBe(PUE_DESIGN_DAY_LABEL);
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
    expect(last).toMatch(new RegExp(`^${PUE_ANNUAL_LABEL}: Facility power over IT power`));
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
    const { said, session } = converse(['build me a model', 'Dubai', 'skip', 'open the architecture', 'carry on']);
    expect(said[4]).toBe('Where we were: How much IT capacity, all in?');
    expect(session.interview.active).toBe(true);
    expect(converse(['continue']).last).toMatch(/no question open/);
  });

  it('keeps the interview where it was when the person goes somewhere mid-way', () => {
    const { session, navigated } = converse(['build me a model', 'Dubai', 'skip', 'open the architecture']);
    expect(navigated).toEqual(['architecture']);
    expect(session.interview.active).toBe(true);
    expect(session.interview.answered).toEqual(['region', 'designDryBulbC']);
  });

  it('says what it can do when asked, and when it cannot read a sentence', () => {
    expect(converse(['help']).last).toBe(helpLine());
    expect(converse(['what can you do']).last).toBe(helpLine());
    expect(helpLine()).not.toMatch(/\d/);
  });
});

/*
 * Going back, as Roger asked for it: "I need to be able to let him go back to a question
 * that he did not get the right answer for, or I gave a wrong answer."
 *
 * Driven as whole conversations, because what matters is what the case holds afterwards:
 * which answers moved, which stood, and where the interview picked up.
 */
describe('going back to a question', () => {
  /** The interview up to and including the gearing. */
  const TO_GEARING = FULL.slice(0, 15);

  it('re-opens the total, offers the old share, re-fills the case and resumes where it was', () => {
    const { said, inputs } = converse([...TO_GEARING, 'go back to the total', 'forty megawatts', 'keep', 'the rest']);
    expect(said[15]).toMatch(/^Going back to the total IT load\. How much IT capacity, all in\?/);
    expect(said[16]).toMatch(/40 MW in total\. How much of the 40 MW is on liquid cooling now\? Last time it was 70 percent; say "keep"/);
    expect(said[17]).toMatch(/^70 percent on liquid cooling, 28 MW\. And how much of the 40 MW is air-cooled\?/);
    expect(said[18]).toMatch(/Back to where we were: At what rate\?$/);
    expect(inputs.technical.dlcLoadKw).toBe(28_000);
    expect(inputs.technical.airLoadKw).toBe(12_000);
    // The answers given as figures stand through the re-fill; the populator fills around them.
    expect(inputs.finance.gearingPct).toBe(65);
    expect(inputs.commercial.priceUsdPerKwMonth).toBe(190);
    expect(inputs.commercial.targetOccupancyPct).toBe(90);
    expect(inputs.technical.horizonYears).toBe(20);
  });

  it('a bare "go back" and "that is wrong" re-open the question answered last', () => {
    const { said, inputs } = converse([...TO_GEARING, 'go back', 'sixty', 'that is wrong', 'seventy']);
    expect(said[15]).toMatch(/^Going back to the gearing\./);
    expect(said[17]).toMatch(/^Going back to the gearing\./);
    expect(inputs.finance.gearingPct).toBe(70);
    // As the recogniser writes it, with the apostrophe, and the other ways of saying so.
    for (const said of ["that's wrong", 'I gave the wrong answer', 'wrong answer', 'I meant seventy', 'sorry, go back']) {
      expect(converse([...TO_GEARING, said]).last, said).toMatch(/^Going back to the gearing\./);
    }
    /*
     * What Chrome's recogniser has made of "go back", his name said mid-conversation, and
     * the other words for it. Roger said "go back" on the live site and got "Sorry — I
     * missed that", so every one of these has to reach the same place.
     */
    for (const said of ['Go back', 'go bak', 'go bag', 'goback', 'Go back.', 'step back', 'back', 'undo that', 'undo', 'previous question', 'last question', 'take that back', 'Rodge, go back', 'Roger go back', 'okay Rodge go back']) {
      expect(converse([...TO_GEARING, said]).last, said).toMatch(/^Going back to the gearing\./);
    }
    expect(converse([...TO_GEARING, 'Rodge, go back to the total']).last).toMatch(/^Going back to the total IT load\./);
  });

  it('"change", "fix" and "correct" need an object; alone they re-open nothing', () => {
    for (const said of ['change', 'fix', 'correct', 'adjust']) {
      const { last, session } = converse([...TO_GEARING, said]);
      expect(last, said).not.toMatch(/Going back/);
      expect(session.interview.answered, said).toContain('gearingPct');
    }
    // "No change" is the stop word it always was, not a request to re-open the gearing.
    expect(converse([...TO_GEARING, 'no change']).last).toMatch(/^Stopped\./);
  });

  it('takes the corrected answer in the same breath', () => {
    const { said, session } = converse([...TO_GEARING, 'change the total to forty megawatts']);
    expect(said[15]).toMatch(/^Going back to the total IT load\. 40 MW in total\. How much of the 40 MW is on liquid cooling now\?/);
    // The transcript carries what was said, not the fragment the step was handed.
    expect(session.turns[session.turns.length - 2].text).toBe('change the total to forty megawatts');
    expect(session.turns[session.turns.length - 1].text).toBe(said[15]);
  });

  it('asks which question when the one named is not one it has', () => {
    const { last, inputs } = converse([...TO_GEARING, 'go back to the chillers']);
    expect(last).toMatch(/^Which question\? I can go back to the region, the design ambient temperature, the total IT load, .* or the exit year\.$/);
    expect(inputs.finance.gearingPct).toBe(65);
  });

  it('after the interview has finished, a corrected answer waits for a yes', () => {
    const { said, inputs, session } = converse([...FULL, 'go back to the gearing', 'sixty', 'yes']);
    expect(said[19]).toMatch(/^Going back to the gearing\./);
    expect(said[20]).toBe('The share of the cost funded by debt to 60 percent — yes or no?');
    expect(said[21]).toMatch(/^Done\. I have set the share of the cost funded by debt to 60 percent\. That is everything again/);
    expect(inputs.finance.gearingPct).toBe(60);
    expect(session.interview.active).toBe(false);
    expect(session.pending).toBeNull();
  });

  it('and nothing is written until the yes, or at all on a no', () => {
    const held = converse([...FULL, 'go back to the gearing', 'sixty']);
    expect(held.inputs.finance.gearingPct).toBe(65);
    expect(held.session.pending?.key).toBe('gearingPct');
    const dropped = converse([...FULL, 'go back to the gearing', 'sixty', 'no']);
    expect(dropped.inputs.finance.gearingPct).toBe(65);
    expect(dropped.last).toMatch(/^Dropped\. Nothing was changed\. How much of the build will you fund with debt/);
  });

  it('a new region after the fill re-seeds the estimates that were kept, never a figure that was given', () => {
    // The tariff was kept (Rodge's estimate); the tax rate was given. Both are regional.
    const { said, inputs } = converse([...FULL, 'the region is wrong', 'Riyadh', 'yes']);
    expect(said[19]).toMatch(/^Going back to the region\./);
    // Said truly: the grid intensity re-seeded here is Ember's published figure, and this
    // used to call all of them estimates.
    expect(said[21]).toMatch(/now follow Riyadh\. The grid carbon intensity rests on a published or derived source; the rest are estimates\. The figures you gave me stand\./);
    expect(said[21]).toMatch(/electricity tariff/i);
    expect(said[21]).not.toMatch(/\btax rate\b/);
    expect(inputs.technical.region).toBe('riyadh');
    expect(inputs.finance.taxRatePct).toBe(9);
    expect(inputs.energy.tariffUsdPerKwh).toBe(populateProject({ projectName: 'x', region: 'riyadh', itLoadMw: 10, liquidSharePct: 70 }).inputs.energy.tariffUsdPerKwh);
  });

  it('a tariff given in cents is stored in dollars and read back in cents', () => {
    const { said, inputs } = converse([...FULL.slice(0, 13), 'nine cents']);
    expect(said[13]).toMatch(/^The power tariff to 9 cents a kilowatt hour\./);
    expect(inputs.energy.tariffUsdPerKwh).toBe(0.09);
    expect(converse([...FULL.slice(0, 13), 'nine']).inputs.energy.tariffUsdPerKwh).toBe(0.09);
    expect(converse([...FULL.slice(0, 13), 'zero point zero seven']).inputs.energy.tariffUsdPerKwh).toBeCloseTo(0.07, 6);
  });

  it('has nothing to go back to before the first answer, and "correct" alone is not a request', () => {
    expect(converse(['build me a model', 'go back']).last).toBe('Nothing to go back to yet. In which city is the data centre built?');
    const { last, inputs } = converse([...TO_GEARING, 'correct']);
    expect(last).not.toMatch(/Going back/);
    expect(inputs.finance.gearingPct).toBe(65);
  });

  it('is said in the opening and in the help', () => {
    expect(converse(['build me a model']).last).toMatch(/"go back" to change an answer/);
    expect(helpLine()).toMatch(/go back to the total/);
  });
});

/*
 * An arrangement as the recogniser writes it. Roger said "four N over three" to the
 * electrical question on the live site and the transcript read "for n over 3"; Rodge
 * missed it and asked again, for every answer he tried.
 */
describe('an arrangement as the recogniser writes it', () => {
  const TO_ELECTRICAL = FULL.slice(0, 6);

  it.each([
    ['for n over 3', '4N/3'],
    ['for n over three', '4N/3'],
    ['4 and over 3', '4N/3'],
    ['foreign over three', '4N/3'],
    ['n + 1', 'N+1'],
    ['and + 1', 'N+1'],
    ['in plus one', 'N+1'],
    ['N + 2', 'N+2'],
    ['to n', '2N'],
    ['tune', '2N'],
    ['2 and', '2N'],
    ['2 and + 1', '2N+1'],
    ['to n plus one', '2N+1'],
    ['2 n + 1', '2N+1'],
    ['2 (n + 1)', '2(N+1)'],
    ['three and over two', '3N/2'],
  ])('reads "%s" as %s', (said, stored) => {
    const { inputs, last } = converse([...TO_ELECTRICAL, said]);
    expect(inputs.technical.electricalRedundancy).toBe(stored);
    expect(last).toMatch(new RegExp(`^The electrical redundancy to ${stored.replace(/[+()/]/g, '\\$&')}\\.`));
  });

  it('never downgrades a homophone to the bare N', () => {
    // "for n over 3" contains an "n"; taking the text as said would have stored N.
    expect(converse([...TO_ELECTRICAL, 'for n over 3']).inputs.technical.electricalRedundancy).not.toBe('N');
  });

  it('leaves the cooling technology alone, where "to" and "and" are words', () => {
    expect(converse(['set the cooling technology to direct to chip', 'yes']).inputs.technical.coolingType).toBe('liquid-dlc');
    expect(converse(['set the cooling technology to dlc and air', 'yes']).inputs.technical.coolingType).toBe('hybrid');
  });
});

/*
 * Finishing, the exit, and the arrangement by number. Roger: "he is stuck on
 * understanding the answer of the exit year, and after that he enters into a loop of
 * explanatory steps about the platform help. He should be able to say I'm done and ask
 * which section the user would like to open, and close the conversational page."
 */
describe('finishing', () => {
  const TO_TAX = FULL.slice(0, 18);

  it('asks for the exit as the last question, and reads a year of operation or a hold', () => {
    const { said, inputs } = converse(TO_TAX);
    expect(said[17]).toMatch(/Last one: what is the exit year\? It is counted in years from the first phase going live, the start of the first lease, not from contract closing\./);
    expect(converse([...TO_TAX, 'ten']).inputs.finance.exitYear).toBe(10);
    expect(converse([...TO_TAX, 'ten']).said[18]).toMatch(/^The exit year to 10 years from first go-live, model year \d+, where the terminal value is taken\./);
    expect(converse([...TO_TAX, 'hold']).inputs.finance.exitYear).toBe(0);
    expect(converse([...TO_TAX, 'hold']).said[18]).toMatch(/^The exit year to hold, so no terminal value is taken within the horizon\./);
    // Until it is answered the populator's estimate stands, as for every other field.
    expect(inputs.finance.exitYear).toBe(10);
  });

  it('refuses a calendar year for the exit and says what it needs instead', () => {
    const { said, inputs, session } = converse([...TO_TAX, '2035']);
    expect(said[18]).toMatch(/^2035 is a calendar year\. I need the exit year/);
    expect(inputs.finance.exitYear).toBe(10);
    // Said in words, the parser sums them to fifty-five; past any horizon, so refused too.
    expect(converse([...TO_TAX, 'twenty thirty five']).said[18]).toMatch(/^55 is past any horizon I run\. I need the exit year/);
    expect(session.interview.active).toBe(true);
  });

  it('a year said after the interview is over is no longer a trap: the exit was asked', () => {
    const { last } = converse(FULL);
    // The exit is read back as set; it is never named as something that still stops the case.
    expect(last).not.toMatch(/(stops|need)[^.]*exit year/i);
    expect(last).toMatch(/The exit year to \d+ years from first go-live, model year \d+, where the terminal value is taken/);
  });

  it('"I\'m done" asks which stage to open, opens it on the answer, and closes the panel', () => {
    const { said, navigated, session } = converse([...FULL, "I'm done", 'the architecture']);
    expect(said[19]).toMatch(/^Which stage shall I open — New project, Case grid, Architecture, .* or Excel model\? Or say "none"/);
    expect(said[20]).toMatch(/^Opening Architecture\./);
    expect(navigated).toEqual(['architecture']);
    expect(session.closing).toBe(false);
  });

  it('closes without going anywhere on "none", and asks once more on anything else', () => {
    const none = converse([...FULL, "that's all", 'none']);
    expect(none.last).toMatch(/^Closing\./);
    expect(none.navigated).toEqual([]);
    const other = converse([...FULL, "we're done", 'the weather']);
    expect(other.last).toMatch(/^Which one\? .* Or say "none" and I will just close\.$/);
    expect(other.session.closing).toBe(true);
  });

  it('mid-interview, "I\'m done" keeps what was given and ends the interview', () => {
    const { said, inputs, session } = converse([...FULL.slice(0, 15), "I'm done", 'the financing']);
    expect(said[15]).toMatch(/^I have kept what you gave me; the rest is yours to set on the stages\. Which stage shall I open/);
    expect(inputs.finance.gearingPct).toBe(65);
    expect(session.interview.active).toBe(false);
    expect(said[16]).toMatch(/^Opening Financing\./);
  });

  it('does not read "done" inside an answer as finishing', () => {
    expect(interpret('the design is done at eighty percent').kind).not.toBe('done');
    expect(interpret('done').kind).toBe('done');
    expect(interpret('okay, that is all for now').kind).toBe('done');
  });

  it('takes the electrical arrangement by number after a miss, and only as a bare number', () => {
    const TO_ELECTRICAL = FULL.slice(0, 6);
    const missed = converse([...TO_ELECTRICAL, 'blah']);
    expect(missed.last).toMatch(/By number, then: one for N plus one, two for two N/);
    expect(converse([...TO_ELECTRICAL, 'blah', 'four']).inputs.technical.electricalRedundancy).toBe('4N/3');
    expect(converse([...TO_ELECTRICAL, '2']).inputs.technical.electricalRedundancy).toBe('2N');
    expect(converse([...TO_ELECTRICAL, 'number three']).inputs.technical.electricalRedundancy).toBe('2N+1');
    // Not a bare number: "for n over 3" carries a digit and is 4N/3, never number three.
    expect(converse([...TO_ELECTRICAL, 'for n over 3']).inputs.technical.electricalRedundancy).toBe('4N/3');
  });
});

describe('the owner\'s 6.5 MW case: 70% liquid, 70% air (2026-10-18)', () => {
  it('shows the hall at its IT load and the shares as stated, with the heat grounded', () => {
    const { inputs, said } = converse(['build me a model', 'Dubai', 'skip', 'six point five megawatts', 'seventy percent', 'seventy percent', 'yes']);
    expect(inputs.technical.itLoadMw).toBeCloseTo(6.5, 9);
    const r = runModel(inputs);
    const d = r.architecture.coolingDelivery;
    expect(d.totalItCoolingKw).toBe(6500);
    expect(d.liquidShareOfLoadPct).toBeCloseTo(70, 6);
    expect(d.airShareOfLoadPct).toBeCloseTo(70, 6);
    expect(d.overlapKw).toBeCloseTo(2600, 6);
    const check = runChecks(inputs, r).find((c) => c.id === 'cooling-capacity-covers-hall')!;
    expect(check.value).toBe('IT load 6,500 kW · liquid up to 70% · air up to 70%');
    expect(check.detail).toMatch(/^Shares of the IT load, as entered\. At the 80% capture rate of the liquid cooling \(the topology default, an estimate\) that is 3,640 kW to the liquid loop and 5,460 kW of air delivery/);
    const last = said[said.length - 1];
    expect(last).toMatch(/built for up to 70 percent of the IT load on liquid and up to 70 percent on air/);
    expect(last).toMatch(/At the 80 percent capture rate of the liquid cooling, 910 kW of the liquid racks' heat still goes to air/);
    expect(last).not.toMatch(/\b56\b|\b84\b/);
  });
});
