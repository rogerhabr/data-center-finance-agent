import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { REGIONS } from '../../engine/reference.js';
import type { ModelInputs, ModelResults } from '../../engine/types.js';
import {
  METRICS,
  SETTABLE,
  answerFor,
  asRecordedCall,
  emptySession,
  interpret,
  parseSpokenNumber,
  respond,
  unknownsIn,
  voiceMarkView,
  type Session,
  actOnConverse,
  changeFor,
  settableByKey,
  unreadableLine,
} from '../voice.js';
import { helpLine } from '../explain.js';
import { markStateOf } from '../mark.js';
import { detectSupport } from '../useVoice.js';

/**
 * The conversation, driven without a microphone.
 *
 * The Web Speech API has no headless implementation, so this file is the only place the
 * behaviour can be proven at all — which is exactly why the grammar, the answers and the
 * confirmation flow were put in a pure module and the browser plumbing kept to a wrapper
 * thin enough to read in one sitting.
 *
 * The property that matters most is the one about figures: a number Rodge says out loud
 * cannot be checked by whoever hears it, so it has to be impossible for it to be anything
 * other than an engine value. Several cases below exist only to try to break that.
 */

const full = (): ModelInputs => withDerivedInputs(defaultInputs());
const results = (inputs: ModelInputs = full()): ModelResults => runModel(inputs);

const say = (session: Session, text: string, r: ModelResults = results()) =>
  respond(session, interpret(text), r, new Date('2026-10-12T12:00:00Z'));

/* ------------------------------------------------------------------ hearing numbers */

describe('hearing a number the way somebody says it', () => {
  it('takes digits when the recogniser gives digits', () => {
    expect(parseSpokenNumber('set the gearing to 65 percent')).toBe(65);
    expect(parseSpokenNumber('1.3')).toBe(1.3);
    expect(parseSpokenNumber('set the load to 48,000 kilowatts')).toBe(48000);
  });

  it('takes words when it gives words', () => {
    expect(parseSpokenNumber('sixty five')).toBe(65);
    expect(parseSpokenNumber('forty')).toBe(40);
    // Recognisers emit this spelling often enough to be worth handling.
    expect(parseSpokenNumber('fourty')).toBe(40);
    expect(parseSpokenNumber('twelve')).toBe(12);
    expect(parseSpokenNumber('nineteen')).toBe(19);
  });

  it('takes scales', () => {
    expect(parseSpokenNumber('forty thousand')).toBe(40000);
    expect(parseSpokenNumber('two hundred')).toBe(200);
    expect(parseSpokenNumber('forty eight thousand')).toBe(48000);
    expect(parseSpokenNumber('one million')).toBe(1000000);
    expect(parseSpokenNumber('two hundred and fifty thousand')).toBe(250000);
  });

  /*
   * The covenant figures in this model are all of this shape — 1.30, 1.45 — and a
   * recogniser says them as words about as often as it says them as digits.
   */
  it('takes a decimal said as words', () => {
    expect(parseSpokenNumber('one point three')).toBe(1.3);
    // A unit after the decimals is not part of the number: this read "six point five
    // megawatts" as six plus five, an 11 MW hall from a 6.5 MW one (owner, 2026-10-18).
    expect(parseSpokenNumber('six point five megawatts')).toBe(6.5);
    expect(parseSpokenNumber('ten point five percent')).toBe(10.5);
    expect(parseSpokenNumber('one point two five')).toBe(1.25);
    expect(parseSpokenNumber('two point seven five million')).toBe(2_750_000);
    expect(parseSpokenNumber('one point five thousand')).toBe(1500);
    expect(parseSpokenNumber('one point four five')).toBe(1.45);
    expect(parseSpokenNumber('zero point zero seven')).toBe(0.07);
  });

  it('returns null rather than guessing when there is no number', () => {
    // The important half. A missing number read as zero would wipe whatever field the
    // instruction named.
    expect(parseSpokenNumber('set the gearing')).toBeNull();
    expect(parseSpokenNumber('what is the dscr')).toBeNull();
    expect(parseSpokenNumber('')).toBeNull();
    expect(parseSpokenNumber('hundred')).toBeNull();
  });
});

/* -------------------------------------------------------------------- the grammar */

describe('understanding what was said', () => {
  it('hears a question as a question', () => {
    const heard = interpret('what is the minimum dscr');
    expect(heard.kind).toBe('question');
    if (heard.kind === 'question') expect(heard.metric.key).toBe('minDscr');
  });

  /*
   * Longest phrase wins, and this is why.
   *
   * "minimum dscr" contains "dscr", "capex per megawatt" contains "capex". Matching the
   * first phrase that appears would collapse every specific question into a general one,
   * and the reader would be answered a different question than the one they asked.
   */
  it('prefers the most specific question when several match', () => {
    const specific = interpret('what is the capex per megawatt');
    expect(specific.kind).toBe('question');
    if (specific.kind === 'question') expect(specific.metric.key).toBe('capexPerMw');

    const general = interpret('what is the capex');
    if (general.kind === 'question') expect(general.metric.key).toBe('capex');
  });

  it('hears an instruction as an instruction, not as a question about the same field', () => {
    const asked = interpret('what is the gearing');
    const told = interpret('set the gearing to sixty five percent');
    expect(told.kind).toBe('instruction');
    // "gearing" is a settable field and not a metric, so the question form hands off
    // rather than inventing an answer — which is the honest outcome for a field this
    // grammar cannot read off the results.
    // Asking for the field by name now reads the case back rather than handing off.
    expect(asked.kind).toBe('current');
    if (told.kind === 'instruction') {
      expect(told.change.section).toBe('finance');
      expect(told.change.key).toBe('gearingPct');
      expect(told.change.value).toBe(65);
    }
  });

  it('reads megawatts as kilowatts for a load', () => {
    const heard = interpret('set the liquid cooled load to forty megawatts');
    expect(heard.kind).toBe('instruction');
    if (heard.kind === 'instruction') {
      expect(heard.change.value).toBe(40_000);
      expect(heard.change.spoken).toContain('kilowatts');
    }
  });

  it('reads kilowatts as kilowatts when they are said', () => {
    const heard = interpret('set the air cooled load to 8000 kilowatts');
    if (heard.kind === 'instruction') expect(heard.change.value).toBe(8_000);
  });

  it('hears a region by name', () => {
    const heard = interpret('set the region to dubai');
    expect(heard.kind).toBe('instruction');
    if (heard.kind === 'instruction') {
      expect(heard.change.key).toBe('region');
      expect(heard.change.value).toBe('dubai');
      expect(REGIONS[heard.change.value as keyof typeof REGIONS]).toBeDefined();
    }
  });

  it('hands off an instruction with no number rather than writing a zero', () => {
    // The field was named and no value was heard. Guessing here would empty it.
    expect(interpret('set the gearing to').kind).toBe('handoff');
    expect(interpret('change the tenor').kind).toBe('handoff');
  });

  /*
   * Confirmation and cancellation are anchored to the start of the utterance.
   *
   * "no, what is the dscr" has to cancel a pending change. Matching "no" anywhere would
   * make "what is the tenor" cancel one, because it contains "no".
   */
  it('hears yes and no', () => {
    expect(interpret('yes').kind).toBe('confirm');
    expect(interpret('go ahead').kind).toBe('confirm');
    expect(interpret("that's right").kind).toBe('confirm');
    expect(interpret('no').kind).toBe('cancel');
    expect(interpret('cancel that').kind).toBe('cancel');
    expect(interpret('what is the npv').kind).toBe('question');
  });

  /*
   * Anchored to the start of the utterance, and this is what that buys.
   *
   * The first version of this test used "what is the debt tenor" as the case that must not
   * read as a cancellation — and a mutation un-anchoring both patterns survived it, because
   * "no" inside "tenor" has no word boundary after it and never matched either way. The
   * test was checking something that could not fail.
   *
   * These are the utterances that actually distinguish the two. People say "yes please"
   * after an instruction and "no rush" after a question, and un-anchored patterns would
   * read the first as a bare confirmation — silently losing the instruction it was
   * attached to — and the second as a cancellation of something unrelated.
   */
  it('does not read a confirmation word later in a sentence as a bare confirmation', () => {
    const heard = interpret('set the gearing to sixty five percent, yes please');
    expect(heard.kind).toBe('instruction');
    if (heard.kind === 'instruction') expect(heard.change.value).toBe(65);
  });

  it('does not read a cancellation word later in a sentence as a cancellation', () => {
    expect(interpret('what is the minimum dscr, no rush').kind).toBe('question');
    expect(interpret('what is the capex, correct me if I am wrong').kind).toBe('question');
  });

  it('hears the question about what is missing', () => {
    expect(interpret('what is unknown').kind).toBe('unknowns');
    expect(interpret('which figures are missing').kind).toBe('unknowns');
  });

  it('hands off anything it does not understand, rather than picking the nearest thing', () => {
    expect(interpret('what do you think of the Dubai market in general').kind).toBe('handoff');
    expect(interpret('hello').kind).toBe('handoff');
  });

  it('hears nothing as nothing', () => {
    expect(interpret('').kind).toBe('nothing');
    expect(interpret('   ').kind).toBe('nothing');
  });

  it('can reach every metric in the registry by its own first phrase', () => {
    // The denominator. A registry entry nobody can ask for is dead weight, and a phrase
    // swallowed by a longer one elsewhere is a question that silently answers another.
    for (const metric of METRICS) {
      const heard = interpret(`what is the ${metric.phrases[0]}`);
      expect(heard.kind, metric.key).toBe('question');
      if (heard.kind === 'question') expect(heard.metric.key, metric.phrases[0]).toBe(metric.key);
    }
  });

  it('can reach every settable field by its own first phrase', () => {
    for (const field of SETTABLE) {
      /*
       * A value this field could actually take. Every field held a number until the two
       * redundancies arrived, and "twelve" is not an arrangement — so a field whose value
       * is an option has to be offered one of its own, or this test would be asserting
       * that the grammar accepts a nonsense value rather than that the phrase is reachable.
       */
      const sample = field.options ? Object.values(field.options)[0][0] : 'twelve';
      const heard = interpret(`set the ${field.phrases[0]} to ${sample}`);
      expect(heard.kind, field.key).toBe('instruction');
      if (heard.kind === 'instruction') expect(heard.change.key, field.phrases[0]).toBe(field.key);
    }
  });
});

/* --------------------------------------------------------------- what may be spoken */

describe('a figure Rodge says out loud is an engine figure', () => {
  it('answers from the engine, with the value the engine computed', () => {
    const r = results();
    const metric = METRICS.find((m) => m.key === 'capex')!;
    const spoken = answerFor(metric, r);
    expect(spoken.ok).toBe(true);
    // The actual capex, formatted — not a number from anywhere else.
    expect(spoken.text).toContain(`$${Math.round(r.capex.total).toLocaleString('en-US')}`);
  });

  it('says "unknown" rather than reading out a zero', () => {
    // No debt, so there is no cover ratio. A spoken 0.00 would say the case breaches its
    // covenant, which is the opposite of the truth.
    const base = defaultInputs();
    const r = results(withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 0 } }));
    expect(r.minDscr).toBeNull();
    const spoken = answerFor(METRICS.find((m) => m.key === 'minDscr')!, r);
    expect(spoken.ok).toBe(true);
    expect(spoken.text).toContain('unknown');
    expect(spoken.text).not.toMatch(/\b0\.00\b/);
  });

  /*
   * The property the whole design rests on.
   *
   * Every answer goes through `renderStatement`, which lints prose fragments for digits.
   * So a lead or tail carrying a quantity is rejected rather than spoken — and that is
   * what makes it impossible for a spoken figure to be anything but a resolved reference.
   */
  it('refuses to speak a sentence whose prose carries a digit', () => {
    const bad = { ...METRICS[0], lead: 'The minimum DSCR, against a 1.30 covenant, is ' };
    const spoken = answerFor(bad, results());
    expect(spoken.ok).toBe(false);
    if (!spoken.ok) {
      expect(spoken.why).toContain('1.30');
      expect(spoken.text).toMatch(/will not say a number/i);
    }
  });

  it('refuses to speak an answer whose path does not exist', () => {
    const bad = { ...METRICS[0], path: 'nope.notAThing' };
    const spoken = answerFor(bad, results());
    expect(spoken.ok).toBe(false);
    if (!spoken.ok) expect(spoken.text).toMatch(/cannot answer/i);
  });

  it('has a resolvable path for every metric in the registry', () => {
    // Otherwise a question in the help list answers with a refusal, which is honest and
    // useless. This is the test that keeps the registry and the engine in step.
    for (const metric of METRICS) {
      const spoken = answerFor(metric, results());
      expect(spoken.ok, `${metric.key} (${metric.path}) does not resolve`).toBe(true);
    }
  });

  it('carries no digit in any registry lead or tail', () => {
    // Enforced here as well as at render time, so a new entry fails in a test named after
    // the rule rather than at the moment somebody asks the question out loud.
    for (const metric of METRICS) {
      expect(metric.lead, metric.key).not.toMatch(/\d/);
      if (metric.tail) expect(metric.tail, metric.key).not.toMatch(/\d/);
    }
  });

  /*
   * The findings that a browser run produced and no unit test had.
   *
   * On a case with a load entered but no cost basis, Rodge said "total capital expenditure
   * is $0" — out loud, where nobody can check it. The engine is arithmetically right: no
   * rates were entered, so the sum is zero. The root cause is that these inputs are plain
   * numbers with no way to express "unset", so zero does double duty as a sentinel.
   *
   * Two guards at two granularities, because the two situations are different: a case with
   * nothing in it at all, and a case with a load but no rates.
   */
  it('will not say a data centre costs nothing', () => {
    const base = blankInputs();
    // A load, so the case is not blank — but no cost basis, so capex sums to zero.
    const costless = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 48_000, horizonYears: 20 },
    });
    const r = results(costless);
    expect(r.capex.total).toBe(0);
    const spoken = answerFor(METRICS.find((m) => m.key === 'capex')!, r, costless);
    expect(spoken.text).toContain('unknown');
    expect(spoken.text).toMatch(/no cost basis/i);
    expect(spoken.text).not.toMatch(/\$0\b/);
  });

  it('will not say power is free', () => {
    const base = defaultInputs();
    const noTariff = withDerivedInputs({
      ...base,
      energy: { ...base.energy, tariffUsdPerKwh: null },
    });
    // The engine returns null for the blended cost now, so the reference resolves to the
    // word on its own — this layer needs no opinion, which is the sentinel fix arriving.
    expect(results(noTariff).blendedEnergyCostUsdPerKwh).toBeNull();
    const spoken = answerFor(METRICS.find((m) => m.key === 'energyCost')!, results(noTariff), noTariff);
    expect(spoken.text).toContain('unknown');
    expect(spoken.text).not.toMatch(/\$0/);
  });

  it('says an empty case is empty, once, rather than answering with zeros', () => {
    const empty = withDerivedInputs(blankInputs());
    const r = results(empty);
    for (const metric of METRICS) {
      const spoken = answerFor(metric, r, empty);
      expect(spoken.text, metric.key).toMatch(/case is empty/i);
      // The specific thing that must never be said on an empty model.
      expect(spoken.text, metric.key).not.toMatch(/\$0\b|\b0\.00\b|\b0\.0 years\b/);
    }
  });

  it('quotes a unit price to four decimals, because two loses the figure', () => {
    // $0.1043/kWh rendered at two decimals is "0.1" — four percent of the number gone, on
    // a line that multiplies by hundreds of gigawatt hours.
    const energy = METRICS.find((m) => m.key === 'energyCost')!;
    expect(energy.format).toBe('usdPerUnit');
    const spoken = answerFor(energy, results(), full());
    expect(spoken.text).toMatch(/\$\d\.\d{4}/);
  });

  /*
   * The boundary of the guard, asserted from both sides.
   *
   * Over-reporting unknowns is the same class of error as under-reporting them, so the
   * guard is only on figures that cannot physically be zero on a real case — a data centre
   * cannot cost nothing, reject heat at a PUE of nothing, earn nothing at run rate, raise
   * capital at no cost, or pay back the instant it is built.
   *
   * An NPV and a margin genuinely can be zero or negative, and suppressing those would be
   * the error in the other direction. A mutation turning the guard on for everything
   * survived until this case existed.
   */
  /*
   * A case that is fully priced and genuinely loses money, so its NPV is a real figure that
   * happens to be negative. This is what the two tests below are really protecting: the
   * engine must keep saying a bad number out loud, and must not start calling it unknown.
   */
  const pricedButPoor = () => {
    const base = defaultInputs('dubai');
    return withDerivedInputs({
      ...base,
      commercial: { ...base.commercial, priceUsdPerKwMonth: 1 },
    });
  };

  const costless = () => {
    const base = blankInputs();
    // A load, so the case is not blank; no cost basis and no price, so the money is zero.
    return withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 48_000, horizonYears: 20 },
    });
  };

  /*
   * Rewritten 2026-10-23. It used to assert that an NPV on a costless case is spoken as a
   * figure, on the reasoning that "an NPV of nothing on a case with no cash flows is an
   * arithmetic answer rather than an absence". That was the wrong way round: this fixture
   * has no price and no cost basis, so its flows are zero because nothing has been entered,
   * and a valuation of $0.0M on an unpriced case is the same error as reading an unentered
   * tariff as free power.
   *
   * The engine now draws the line where it belongs — `projectNpv` is null when no cash flow
   * exists at all, and a number whenever one does — so `zeroMeansUnset`, which could only
   * guess from the value, no longer has to carry this case.
   */
  it('says a priced case that loses money out loud, and does not call it unknown', () => {
    const inputs = pricedButPoor();
    const r = results(inputs);
    expect(r.projectNpv, 'the control: a priced case must still be valued').not.toBeNull();
    // And genuinely bad, or this fixture would prove nothing about a negative NPV being
    // spoken. It was silently the default case until a typecheck caught the field name.
    expect(r.projectNpv!).toBeLessThan(0);
    const spoken = answerFor(METRICS.find((m) => m.key === 'npv')!, r, inputs);
    expect(spoken.text).not.toMatch(/unknown/i);
  });

  it('still says a real margin where zero is a real answer', () => {
    const inputs = costless();
    const r = results(inputs);
    const metric = METRICS.find((m) => m.key === 'margin')!;
    expect(metric.zeroMeansUnset).toBeUndefined();
    expect(answerFor(metric, r, inputs).text).not.toMatch(/unknown/i);
  });

  it('calls an unpriced case unvalued rather than putting a figure on it', () => {
    const inputs = costless();
    const r = results(inputs);
    expect(r.projectNpv).toBeNull();
    expect(answerFor(METRICS.find((m) => m.key === 'npv')!, r, inputs).text).toMatch(/unknown/i);
  });

  it('guards every figure that cannot physically be zero, and only those', () => {
    const guarded = METRICS.filter((m) => m.zeroMeansUnset).map((m) => m.key).sort();
    expect(guarded).toEqual(
      [
        'capex',
        'capexPerMw',
        'facilityLoad',
        'itLoad',
        'payback',
        'pue',
        'racks',
        'revenue',
        'wacc',
      ].sort(),
    );
    // And every guarded figure explains itself rather than saying a bare "unknown".
    for (const metric of METRICS.filter((m) => m.zeroMeansUnset)) {
      expect(metric.unsetBecause, metric.key).toBeTruthy();
      expect(metric.unsetBecause, metric.key).not.toMatch(/\d/);
    }
  });

  /*
   * "What is unknown" has to agree with the answer to the question about the same figure.
   *
   * It did not, and a mutation proved it: `unknownsIn` was reading `renderStatement`
   * directly, so a capex of zero on a costless case was answered as "unknown" when asked
   * about directly and left off the list of unknowns. Two answers to one question is worse
   * than either of them being wrong on its own.
   */
  it('lists a guarded zero among the unknowns, so the two answers agree', () => {
    const inputs = costless();
    const r = results(inputs);
    const names = unknownsIn(r, METRICS, inputs);
    expect(names).toContain('capex');
    expect(names).toContain('revenue');
    // And the direct answer says the same thing.
    expect(answerFor(METRICS.find((m) => m.key === 'capex')!, r, inputs).text).toMatch(/unknown/i);
    /*
     * The NPV of an unpriced case is among them now, and by both routes — the engine
     * returns null for it rather than zero. The property this test is named for is what
     * matters: the list and the direct answer must say the same thing.
     */
    expect(names).toContain('npv');
    expect(answerFor(METRICS.find((m) => m.key === 'npv')!, r, inputs).text).toMatch(/unknown/i);
    // And on a case that is priced, a bad NPV is a figure by both routes.
    const poor = pricedButPoor();
    expect(unknownsIn(results(poor), METRICS, poor)).not.toContain('npv');
  });

  it('shapes the engine result as the call a reference resolves against', () => {
    const r = results();
    const call = asRecordedCall(r);
    expect(call.id).toBe('model');
    expect(call.tool).toBe('run_model');
    expect(call.result).toBe(r);
  });
});

describe('what is unknown on a case', () => {
  it('names the unknown figures on an empty case', () => {
    const names = unknownsIn(results(withDerivedInputs(blankInputs())));
    expect(names.length).toBeGreaterThan(0);
    // Named, not counted — a count is a quantity and the lint rejects quantities in prose.
    for (const name of names) expect(METRICS.some((m) => m.key === name)).toBe(true);
  });

  it('reports fewer unknowns on a case that has been filled in', () => {
    const empty = unknownsIn(results(withDerivedInputs(blankInputs())));
    const filled = unknownsIn(results());
    expect(filled.length).toBeLessThan(empty.length);
  });

  /*
   * A broken path is a defect here, not a gap in the user's case.
   *
   * The distinction matters because the two produce opposite advice: telling somebody
   * their minimum DSCR is unknown sends them to fill in a field, and if the real cause is
   * a mistyped path in this file they will go looking for a problem that was never theirs.
   *
   * This needed the registry to be injectable. A mutation reporting an unresolvable path
   * as an unknown survived the whole suite, because every entry in the real registry
   * resolves — which is asserted elsewhere and is exactly what should be asserted, and is
   * also why the guard could not be reached from outside.
   */
  it('does not report an unresolvable path as an unknown on the case', () => {
    const broken = [{ ...METRICS[0], key: 'broken', path: 'nope.notAThing' }];
    expect(unknownsIn(results(), broken)).toEqual([]);
  });

  it('still reports a genuine unknown when the path is sound', () => {
    // The denominator for the case above: the injectable registry has to be capable of
    // reporting something, or the assertion that it reports nothing proves nothing.
    const base = defaultInputs();
    const noDebt = results(withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 0 } }));
    const dscr = METRICS.filter((m) => m.key === 'minDscr');
    expect(unknownsIn(noDebt, dscr)).toEqual(['minDscr']);
  });
});

/* ------------------------------------------------------------------ the safeguard */

describe('an instruction is read back before it is applied', () => {
  it('does not apply what it just heard', () => {
    const reply = say(emptySession(), 'set the gearing to sixty five percent');
    // The whole safeguard in one assertion.
    expect(reply.apply).toBeNull();
    expect(reply.session.pending).not.toBeNull();
    // Asked like a person: the figure, then the question. Not "I heard: set …".
    expect(reply.say).toMatch(/yes or no\?$/);
    expect(reply.say).not.toMatch(/I heard/);
    expect(reply.say).toMatch(/sixty five|65/i);
    expect(reply.say).toMatch(/yes or no/i);
  });

  it('applies it on a confirmation, once', () => {
    const heard = say(emptySession(), 'set the gearing to sixty five percent');
    const confirmed = say(heard.session, 'yes');
    expect(confirmed.apply).not.toBeNull();
    // `apply` is a list: one answer can settle more than one field, which the
    // interview's split question does. A confirmation still settles exactly one.
    expect(confirmed.apply).toHaveLength(1);
    expect(confirmed.apply?.[0].key).toBe('gearingPct');
    expect(confirmed.apply?.[0].value).toBe(65);
    // And the pending change is cleared, so a second "yes" cannot apply it again.
    expect(confirmed.session.pending).toBeNull();
    expect(say(confirmed.session, 'yes').apply).toBeNull();
  });

  it('drops it on a refusal, and changes nothing', () => {
    const heard = say(emptySession(), 'set the tax rate to twenty percent');
    const dropped = say(heard.session, 'no');
    expect(dropped.apply).toBeNull();
    expect(dropped.session.pending).toBeNull();
    expect(dropped.say).toMatch(/nothing was changed/i);
  });

  it('says so when there is nothing to confirm', () => {
    const reply = say(emptySession(), 'yes');
    expect(reply.apply).toBeNull();
    expect(reply.say).toMatch(/nothing waiting/i);
  });

  /*
   * A question in the middle of a pending change must not lose it.
   *
   * Asking what the DSCR is before confirming a gearing change is exactly what somebody
   * would do, and silently dropping the pending change for it would be a rude surprise
   * that costs them the instruction.
   */
  it('keeps a pending change across a question', () => {
    const heard = say(emptySession(), 'set the gearing to seventy percent');
    const asked = say(heard.session, 'what is the capex');
    expect(asked.session.pending).not.toBeNull();
    expect(asked.session.pending?.value).toBe(70);
    const confirmed = say(asked.session, 'yes');
    expect(confirmed.apply?.[0].value).toBe(70);
  });

  it('replaces one pending change with the next rather than queueing them', () => {
    const first = say(emptySession(), 'set the gearing to sixty percent');
    const second = say(first.session, 'set the gearing to seventy percent');
    expect(second.session.pending?.value).toBe(70);
    expect(say(second.session, 'yes').apply?.[0].value).toBe(70);
  });

  it('reads the value back with its units, which is what makes a mishearing audible', () => {
    // "Forty" and "fourteen" sound alike. The read-back is the only thing standing between
    // that and a repriced case, so it has to carry the unit as well as the number.
    const reply = say(emptySession(), 'set the liquid cooled load to forty megawatts');
    expect(reply.say).toContain('kilowatts');
    expect(reply.say).toMatch(/40,000/);
  });
});

describe('the transcript', () => {
  it('records both sides of every exchange', () => {
    let session = emptySession();
    session = say(session, 'what is the capex').session;
    session = say(session, 'what is the effective pue').session;
    expect(session.turns.filter((t) => t.who === 'you')).toHaveLength(2);
    expect(session.turns.filter((t) => t.who === 'rodge')).toHaveLength(2);
    // In order, and the reply follows the question it answers.
    expect(session.turns[0].who).toBe('you');
    expect(session.turns[1].who).toBe('rodge');
  });

  it('records what was handed off, so nothing said disappears', () => {
    const reply = say(emptySession(), 'what do you make of the market');
    expect(reply.handoff).toBe('what do you make of the market');
    expect(reply.session.turns.some((t) => t.who === 'you')).toBe(true);
    // Nothing is spoken, because answering would need the agent and inventing an answer
    // is the one thing that must not happen.
    expect(reply.say).toBeNull();
  });

  it('says nothing at all for an empty utterance', () => {
    const reply = say(emptySession(), '');
    expect(reply.say).toBeNull();
    expect(reply.session.turns).toHaveLength(0);
  });
});

/* ---------------------------------------------------------------------- the mark */

describe('the mark while talking', () => {
  it('is red and fastest while listening', () => {
    const view = voiceMarkView('listening');
    expect(view?.state).toBe('listening');
    expect(view?.label).toMatch(/microphone is live/i);
    // Faster than every other state in the product, including waiting-on-a-person at 2s.
    expect(view!.period).toBeLessThan(2);
  });

  it('is its own state while speaking', () => {
    expect(voiceMarkView('speaking')?.state).toBe('speaking');
  });

  it('shows nothing of its own when voice is off or blocked', () => {
    expect(voiceMarkView('off')).toBeNull();
    expect(voiceMarkView('blocked')).toBeNull();
  });

  it('takes precedence over whatever the run is doing', () => {
    const running = { status: 'running', mode: 'autonomous' } as never;
    expect(markStateOf(running).state).toBe('working');
    expect(markStateOf(running, 'listening').state).toBe('listening');
    expect(markStateOf(running, 'speaking').state).toBe('speaking');
    // And falls back when voice is off, so every existing call site is unaffected.
    expect(markStateOf(running, 'off').state).toBe('working');
  });

  it('gives every voice state a period, so none can render without motion', () => {
    for (const state of ['listening', 'speaking', 'thinking'] as const) {
      const view = markStateOf(null, state);
      expect(view.period, state).toBeGreaterThan(0);
      expect(view.label, state).toBeTruthy();
    }
  });
});

/* ------------------------------------------------------------- browser capability */

describe('what the browser can do, reported honestly', () => {
  it('reports both halves when both are there', () => {
    const support = detectSupport({ SpeechRecognition: class {}, speechSynthesis: {} } as never);
    expect(support.canListen).toBe(true);
    expect(support.canSpeak).toBe(true);
    expect(support.note).toBeNull();
  });

  it('accepts the prefixed recogniser, which is what Chromium actually exposes', () => {
    const support = detectSupport({ webkitSpeechRecognition: class {}, speechSynthesis: {} } as never);
    expect(support.canListen).toBe(true);
  });

  it('says which half is missing rather than claiming voice does not work', () => {
    // Firefox: can speak, cannot listen. A reader there can still be answered out loud.
    const firefox = detectSupport({ speechSynthesis: {} } as never);
    expect(firefox.canListen).toBe(false);
    expect(firefox.canSpeak).toBe(true);
    expect(firefox.note).toMatch(/cannot transcribe/i);
    expect(firefox.note).toMatch(/type instead/i);

    const mute = detectSupport({ SpeechRecognition: class {} } as never);
    expect(mute.canSpeak).toBe(false);
    expect(mute.note).toMatch(/answer in writing/i);

    const neither = detectSupport({} as never);
    expect(neither.note).toMatch(/neither/i);
  });
});

/*
 * What a conversational turn is worth, before any of it is said.
 *
 * `actOnConverse` is the hybrid's judgement: the parser has refused a sentence, the
 * language layer has had one attempt at it, and this decides whether what came back is
 * worth speaking. It is a pure function precisely so this can be tested — the same
 * decision wired into the hook's promise could only be exercised through a browser.
 */
describe('acting on what the language layer said', () => {
  const FALLBACK = 'Sorry — I missed that. How much IT capacity, all in?';

  it('speaks an answer, and holds nothing', () => {
    const action = actOnConverse(
      { kind: 'answer', text: 'The cover bottoms out at 1.42×, which is thin.' },
      FALLBACK,
    );
    expect(action).toEqual({
      kind: 'say',
      text: 'The cover bottoms out at 1.42×, which is thin.',
      pending: null,
    });
  });

  /*
   * A figure the model recovered is HELD, not applied — the one trust gradient in the
   * hybrid. The interview writes a PARSED answer straight into the case because the
   * parser is deterministic; a value reconstructed from a sentence it could not read
   * costs one "yes".
   */
  it('holds a recovered figure for confirmation rather than applying it', () => {
    const action = actOnConverse({ kind: 'value', key: 'gearingPct', value: 65 }, FALLBACK);
    expect(action.kind).toBe('say');
    if (action.kind !== 'say') return;
    expect(action.pending).not.toBeNull();
    expect(action.pending!.key).toBe('gearingPct');
    expect(action.pending!.value).toBe(65);
    // Read back with its unit, and asking rather than announcing.
    expect(action.text).toContain('65 percent');
    expect(action.text).toMatch(/say yes/i);
  });

  it('reads a recovered figure back in the same voice the parser uses', () => {
    const viaModel = actOnConverse({ kind: 'value', key: 'dlcLoadKw', value: 30_000 }, FALLBACK);
    const viaParser = changeFor(settableByKey('dlcLoadKw')!, '30 megawatts');
    expect(viaModel.kind).toBe('say');
    if (viaModel.kind !== 'say') return;
    // The same `spoken` string either way: one `describe`, one voice.
    expect(viaModel.pending!.spoken).toBe(viaParser!.spoken);
  });

  it('speaks a model explanation, and refuses one with a digit in it', () => {
    const said = actOnConverse({ kind: 'explain', text: 'The cover ratio is cash available against debt service.' }, FALLBACK);
    expect(said).toEqual({ kind: 'say', text: 'The cover ratio is cash available against debt service.', pending: null });
    const leaked = actOnConverse({ kind: 'explain', text: 'Lenders want 1.3 times.' }, FALLBACK);
    expect(leaked).toEqual({ kind: 'say', text: FALLBACK, pending: null });
  });

  it('falls back to the reworded question when nothing usable came back', () => {
    const action = actOnConverse({ kind: 'unclear', why: 'unreachable' }, FALLBACK);
    expect(action).toEqual({ kind: 'say', text: FALLBACK, pending: null });
  });

  /*
   * A deployment with no key gets a 501, which arrives here as `unclear`. This is the
   * assertion that the hybrid degrades to the parser rather than to silence.
   */
  it('degrades to the parser when there is no model at all', () => {
    const action = actOnConverse({ kind: 'unclear', why: 'no model configured' }, FALLBACK);
    expect(action.kind).toBe('say');
    if (action.kind === 'say') expect(action.text).toBe(FALLBACK);
  });

  it('says what it can hear when the parser had nothing to say either, instead of handing off to a panel that needs the same key', () => {
    const action = actOnConverse({ kind: 'unclear', why: 'nope' }, null);
    expect(action.kind).toBe('say');
    if (action.kind === 'say') {
      expect(action.text).toBe(helpLine());
      expect(action.pending).toBeNull();
    }
    // And the same line is never said twice running.
    expect(unreadableLine(helpLine())).not.toBe(helpLine());
    expect(unreadableLine(null)).toBe(helpLine());
    expect(unreadableLine(unreadableLine(helpLine()))).toBe(unreadableLine(helpLine()));
  });

  /*
   * A key naming no real field is not trusted into a change. The server already checks the
   * key against the outstanding question; this is the second gate, on the side that owns
   * the registry, because a field id is the one thing the model could get wrong in a way
   * that still looks well-formed.
   */
  it('refuses a recovered value for a field that does not exist', () => {
    const action = actOnConverse(
      { kind: 'value', key: 'notAFieldAtAll', value: 42 },
      FALLBACK,
    );
    expect(action).toEqual({ kind: 'say', text: FALLBACK, pending: null });
  });

  it('refuses a recovered value that is not finite', () => {
    const action = actOnConverse(
      { kind: 'value', key: 'gearingPct', value: Number.NaN },
      FALLBACK,
    );
    expect(action).toEqual({ kind: 'say', text: FALLBACK, pending: null });
  });
});

/*
 * The four fields an evaluation run could not set by voice.
 *
 * The capacities are percentages like any other field, so the interesting ones are the two
 * redundancies: the first settable fields whose value is not a number. Their spoken forms
 * are generated from the arrangement keys, and a generator is exactly the kind of thing
 * that looks right on the two cases you check by hand and is wrong on the rest — the first
 * cut dropped "plus one" from every arrangement in both tables, so saying "two n plus one"
 * stored 2N. These tests enumerate the tables rather than sampling them.
 */
describe('redundancy and cooling capacity by voice', () => {
  const REDUNDANCY_FIELDS = ['electricalRedundancy', 'mechanicalRedundancy'] as const;

  for (const key of REDUNDANCY_FIELDS) {
    const field = settableByKey(key)!;

    it(`${key}: every generated form round-trips to its own arrangement`, () => {
      const forms = field.options!;
      expect(Object.keys(forms).length).toBeGreaterThan(3);
      for (const [arrangement, spoken] of Object.entries(forms)) {
        expect(spoken.length).toBeGreaterThan(0);
        for (const form of spoken) {
          const change = changeFor(field, `set the ${field.phrases[0]} to ${form}`);
          expect(change, `"${form}" was heard as nothing`).not.toBeNull();
          expect(change!.value, `"${form}" should mean ${arrangement}`).toBe(arrangement);
        }
      }
    });

    it(`${key}: no spoken form is claimed by two arrangements`, () => {
      const seen = new Map<string, string>();
      for (const [arrangement, spoken] of Object.entries(field.options!)) {
        for (const form of spoken) {
          const prior = seen.get(form);
          expect(prior, `"${form}" means both ${prior} and ${arrangement}`).toBeUndefined();
          seen.set(form, arrangement);
        }
      }
    });

    /*
     * The actual defect, stated as a property: a digit in an arrangement must be sayable as
     * a word. Without it "2N+1" generated "two n plus 1" but never "two n plus one", and
     * nobody says "plus 1" out loud. Reverting WORD_FOR_DIGIT to the three multipliers it
     * held fails this on N+1, N+2, 2N+1 and 2(N+1).
     */
    it(`${key}: every digit in an arrangement has a spoken-word form`, () => {
      const WORDS = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine'];
      for (const [arrangement, spoken] of Object.entries(field.options!)) {
        for (const digit of new Set(arrangement.match(/\d/g) ?? [])) {
          const word = WORDS[Number(digit)];
          expect(
            spoken.some((f) => f.includes(word)),
            `${arrangement} has no form saying "${digit}" as "${word}"`,
          ).toBe(true);
        }
      }
    });

    it(`${key}: generates no form with a number-word running into a letter`, () => {
      for (const spoken of Object.values(field.options!)) {
        for (const form of spoken) {
          expect(form, 'nobody says this').not.toMatch(
            /(zero|one|two|three|four|five|six|seven|eight|nine)[a-z]/,
          );
        }
      }
    });
  }

  it('hears the arrangements the way they are actually said out loud', () => {
    const el = settableByKey('electricalRedundancy')!;
    const spoken: Record<string, string> = {
      'use 4N/3 electrical redundancy': '4N/3',
      'set the electrical redundancy to four n over three': '4N/3',
      'make the electrical redundancy two n plus one': '2N+1',
      'electrical redundancy twice n plus one': '2(N+1)',
      'electrical redundancy of n plus one': 'N+1',
      'set the power redundancy to two n': '2N',
    };
    for (const [said, want] of Object.entries(spoken)) {
      expect(changeFor(el, said)?.value, said).toBe(want);
    }
  });

  /*
   * An arrangement is not a number. "2N+1" read as a number stores 21, which is in range
   * for nothing and would be accepted by a field expecting a string.
   */
  it('never reads an arrangement as a number', () => {
    const el = settableByKey('electricalRedundancy')!;
    for (const said of ['2N+1', '4N/3', '3N/2', '2(N+1)']) {
      const change = changeFor(el, `set the electrical redundancy to ${said}`);
      expect(typeof change?.value).toBe('string');
    }
  });

  it('says nothing rather than guessing when no arrangement was named', () => {
    const el = settableByKey('electricalRedundancy')!;
    expect(changeFor(el, 'set the electrical redundancy to whatever you think')).toBeNull();
    // A bare number is not an arrangement either.
    expect(changeFor(el, 'set the electrical redundancy to 70 percent')).toBeNull();
  });

  it('sets each cooling path capacity, and keeps capacity apart from load', () => {
    const air = settableByKey('airCapacityPct')!;
    const liquid = settableByKey('liquidCapacityPct')!;
    expect(changeFor(air, 'set the air cooled capacity to 70 percent')?.value).toBe(70);
    expect(changeFor(liquid, 'set the liquid cooling capacity to 80 percent')?.value).toBe(80);

    // The utterance picks the capacity field, not the load field whose phrase it contains.
    const heardCapacity = interpret('set the air cooled capacity to 70 percent');
    expect(heardCapacity.kind).toBe('instruction');
    if (heardCapacity.kind === 'instruction') {
      expect(heardCapacity.change.key).toBe('airCapacityPct');
      expect(heardCapacity.change.value).toBe(70);
    }
    const heardLoad = interpret('set the air cooled load to 4 megawatts');
    expect(heardLoad.kind).toBe('instruction');
    if (heardLoad.kind === 'instruction') expect(heardLoad.change.key).toBe('airLoadKw');
  });

  it('reads a capacity back as a percentage so a mishearing is audible', () => {
    const change = changeFor(settableByKey('airCapacityPct')!, 'air capacity 70 percent');
    expect(change!.spoken).toContain('70');
    expect(change!.spoken).toMatch(/percent/);
  });

  it('reads an arrangement back as the arrangement, not as a number', () => {
    const change = changeFor(settableByKey('mechanicalRedundancy')!, 'cooling redundancy three n over two');
    expect(change!.spoken).toContain('3N/2');
  });
});


/*
 * The cooling technology by voice. The interview writes hybrid with a split; this is how
 * it is changed afterwards or chosen outright. The forms for hybrid include the ways
 * people say "both", and the test that matters is that "dlc and air" is heard as hybrid
 * and not as the "dlc" inside it.
 */
describe('the cooling technology by voice', () => {
  const field = settableByKey('coolingType')!;

  it('hears each technology, longest form first', () => {
    const cases: Record<string, string> = {
      'set the cooling technology to hybrid': 'hybrid',
      'set the cooling technology to dlc and air': 'hybrid',
      // Every instruction carries a verb: that is the grammar's gate for all fields, and
      // a verbless "cooling technology dlc" is a handoff by design, not a miss.
      'use direct to chip and air for the cooling technology': 'hybrid',
      'make the cooling type air and liquid': 'hybrid',
      'set the cooling technology to dlc': 'liquid-dlc',
      'change the cooling technology to direct to chip': 'liquid-dlc',
      'set the cooling topology to immersion': 'immersion',
      'set the cooling technology to air only': 'none',
      'set the cooling technology to none': 'none',
    };
    for (const [said, want] of Object.entries(cases)) {
      const heard = interpret(said);
      expect(heard.kind, said).toBe('instruction');
      if (heard.kind === 'instruction') {
        expect(heard.change.key, said).toBe('coolingType');
        expect(heard.change.value, said).toBe(want);
      }
    }
  });

  it('reads the choice back as words, not as the stored key', () => {
    const change = changeFor(field, 'set the cooling technology to dlc and air');
    expect(change?.spoken).toContain('hybrid, DLC plus air');
    expect(change?.spoken).not.toContain('liquid-dlc');
    expect(changeFor(field, 'cooling technology dlc')?.spoken).toContain('liquid cooling, cold plate');
  });

  it('never reads a technology as a number', () => {
    expect(changeFor(field, 'set the cooling technology to 2')).toBeNull();
  });

  it('every stored option is a real cooling key with a label', () => {
    for (const key of Object.keys(field.options!)) {
      expect(['none', 'liquid-dlc', 'immersion', 'hybrid']).toContain(key);
      expect(field.optionLabel?.[key], key).toBeTruthy();
    }
  });
});

describe('a cooling capacity said by voice is a share of the load', () => {
  // Owner, 2026-10-18: 70% liquid and 70% air must read back as 70 and 70, never as
  // the 56 and 84 of heat the plant is sized on.
  it('writes the heat share the stated load share needs, and reads the stated share back', () => {
    const inputs = full();
    inputs.technical.coolingType = 'hybrid';
    inputs.technical.dlcLoadKw = 4550;
    inputs.technical.airLoadKw = 1950;
    inputs.technical.liquidCapacityPct = 56;
    inputs.technical.airCapacityPct = 84;
    const asked = respond(emptySession(), interpret('what is the liquid cooling capacity'), results(inputs), new Date('2026-10-18T12:00:00Z'), inputs);
    expect(asked.say).toContain('70');
    expect(asked.say).not.toContain('56');
    const air = respond(emptySession(), interpret('what is the air cooling capacity'), results(inputs), new Date('2026-10-18T12:00:00Z'), inputs);
    expect(air.say).toContain('70');
    expect(air.say).not.toContain('84');

    let session = emptySession();
    const heard = respond(session, interpret('set the liquid cooling capacity to 80 percent'), results(inputs), new Date('2026-10-18T12:00:00Z'), inputs);
    session = heard.session;
    const done = respond(session, interpret('yes'), results(inputs), new Date('2026-10-18T12:00:00Z'), inputs);
    const by = Object.fromEntries((done.apply ?? []).map((c) => [c.key, c.value]));
    // 80% of the load on liquid at 80% capture is 64% of the heat; the air side keeps its
    // stated 70% plus the liquid racks' 16-point residual.
    expect(by.liquidCapacityPct).toBeCloseTo(64, 1);
    expect(by.airCapacityPct).toBeCloseTo(86, 1);
  });
});
