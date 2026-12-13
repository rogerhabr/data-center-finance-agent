// Whether a figure the chat spoke is one it was entitled to speak.
//
// This replaces a ban on digits in prose with a check on them, and the pair of properties
// below is the whole reason that is allowed: a read-back passes, and an invented figure
// does not. A test file that only proved the first would have swapped a working safeguard
// for a comment.
import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import type { ModelInputs } from '../../engine/types.js';
import { checkSpoken, figuresIn, figuresSpokenIn, inPlay, toleranceFor, unfoundedNote } from '../figureGate.js';

const caseWith = (over: Partial<ModelInputs['technical']> = {}): ModelInputs => {
  const base = defaultInputs('dubai');
  return withDerivedInputs({
    ...base,
    technical: { ...base.technical, dlcLoadKw: 40_000, airLoadKw: 0, ...over },
    commercial: { ...base.commercial, priceUsdPerKwMonth: 141.12, targetOccupancyPct: 90 },
    finance: { ...base.finance, gearingPct: 65, interestRatePct: 7.25 },
  });
};

describe('reading a figure back', () => {
  it('lets the chat say a load the case holds, in the unit a person says it in', () => {
    // The sentence the old rule made impossible. 40000 kW in the case, "40 MW" on screen.
    expect(checkSpoken('Forty megawatts, all liquid. Got it.', caseWith(), '40MW liquid').ok).toBe(true);
    expect(checkSpoken('40 MW, all liquid.', caseWith(), '').ok).toBe(true);
  });

  it('lets the chat round to how a person would say it', () => {
    // The case holds 141.12. Nobody says a hundred and forty-one point one two.
    expect(checkSpoken('That solves at $141 a kilowatt-month.', caseWith(), '').ok).toBe(true);
  });

  it('does not let a round-off become a different number', () => {
    const check = checkSpoken('That solves at $150 a kilowatt-month.', caseWith(), '');
    expect(check.ok).toBe(false);
    expect(check.unfounded.map((u) => u.written)).toContain('150');
  });

  it('lets the chat repeat a figure they have just said, before it is written down', () => {
    // The read-back that makes a misheard number catchable at all: the chat has to be able to
    // say it back before it is in the case, or the check would forbid the confirmation.
    const fresh = caseWith();
    expect(checkSpoken('Fourteen megawatts — is that right?', fresh, 'about 14 megawatts').ok).toBe(true);
    // And only because they said it. The same sentence unprompted is an invention.
    expect(checkSpoken('Fourteen megawatts — is that right?', fresh, '').ok).toBe(false);
  });
});

describe('a figure nobody gave the chat', () => {
  it('refuses a total the chat worked out', () => {
    // The original safety concern, and the one case that must never pass: an annual
    // revenue nobody stated, arrived at by arithmetic, stated as though it were a fact
    // about the deal.
    const check = checkSpoken('That is about $67.7 million a year.', caseWith(), '');
    expect(check.ok).toBe(false);
    expect(check.unfounded.map((u) => u.written)).toContain('67.7');
  });

  it('refuses a load the chat rounded up on its own', () => {
    const check = checkSpoken('Call it 45 megawatts.', caseWith(), '40 MW');
    expect(check.ok).toBe(false);
  });

  it('tells the model what to do about it, in terms it can act on', () => {
    const note = unfoundedNote(checkSpoken('About $67.7 million a year.', caseWith(), ''));
    expect(note).toContain('67.7');
    expect(note).toMatch(/do not work one out|do not total/i);
  });
});

describe('what is deliberately not refused', () => {
  it('leaves an arrangement name alone, because N+1 is a name', () => {
    expect(checkSpoken('N+1 on the mechanical side, then.', caseWith(), '').ok).toBe(true);
    expect(checkSpoken('Two N on the electrical.', caseWith(), '').ok).toBe(true);
  });

  it('leaves an ordinary number word alone where no unit follows it', () => {
    // "One of the halls" is English. A rule that spent a round trip on it would stall the
    // conversation exactly the way the digit ban did.
    expect(checkSpoken('One of those two things has to give.', caseWith(), '').ok).toBe(true);
    expect(checkSpoken('Let us take the first one.', caseWith(), '').ok).toBe(true);
  });

  it('leaves an ordinal alone', () => {
    expect(checkSpoken('The 1st phase lands before the others.', caseWith(), '').ok).toBe(true);
  });

  it('catches a number word where a unit does follow it', () => {
    // The hole the leniency above would otherwise leave: spelling it out must not be a
    // way round the check.
    const check = checkSpoken('Fifty megawatts, then.', caseWith(), '');
    expect(check.ok).toBe(false);
    expect(check.unfounded.map((u) => u.written.toLowerCase())).toContain('fifty');
  });
});

describe('the reading of a figure', () => {
  it('takes a magnitude word as part of the number', () => {
    expect(figuresSpokenIn('about 9.2 million')).toContain(9_200_000);
    expect(figuresSpokenIn('12 thousand racks')).toContain(12_000);
  });

  it('takes a thousands separator', () => {
    expect(figuresSpokenIn('40,000 kW')).toContain(40_000);
  });

  it('narrows the tolerance as the figure gets more precise', () => {
    expect(toleranceFor('40')).toBe(0.5);
    expect(toleranceFor('12.5')).toBeCloseTo(0.05, 10);
    expect(toleranceFor('7.25')).toBeCloseTo(0.005, 10);
  });

  it('accepts a share however the case happens to store it', () => {
    // Gearing is held as 65. Whether a later refactor holds it as 0.65 must not turn a
    // correct read-back into a refusal.
    expect(checkSpoken('Sixty-five per cent geared.', caseWith(), '65% gearing').ok).toBe(true);
    expect(checkSpoken('65% debt, 7.25% on it.', caseWith(), '').ok).toBe(true);
  });
});

/*
 * Narrowing to the figures in play.
 *
 * The kinds above cut invented megawatt figures to under a per cent, and left 21% of all
 * whole percentages speakable: a populated case holds thirty-six share-valued fields
 * between one and ninety-nine, so an invented share of the right magnitude was almost
 * always founded by an unrelated one. These pin the narrowing that fixed it, and — the
 * half that matters — the two read-backs it could have taken away with it.
 */
describe('only the figures in play', () => {
  const told = ['technical.region', 'technical.dlcLoadKw', 'commercial.targetYieldOnCostPct'];

  it('refuses a share founded only by a field nobody has been near', () => {
    // `opex.sustainingCapexPctOfCapex` and its neighbours are nowhere in this
    // conversation. Before the narrowing, any of them founded any percentage.
    const c = caseWith();
    const loose = checkSpoken('Call it 35 per cent.', c, '', []);
    const tight = checkSpoken('Call it 35 per cent.', c, '', told);
    // Stated plainly: the sentence is the same and the case is the same. What changed is
    // whether the conversation has any business quoting that figure.
    expect(loose.ok || !tight.ok).toBe(true);
    expect(tight.ok).toBe(false);
  });

  it('still lets the chat quote a field the person asked about by name', () => {
    // The read-back the narrowing would otherwise have cost. Nothing in the brief goes
    // near the tax rate, and "what tax rate are you assuming?" must be answerable.
    const r = checkSpoken('Nine per cent, the Dubai rate.', caseWith(), 'what tax rate are you assuming?', told);
    expect(r.ok).toBe(true);
  });

  it('still lets the chat quote a field it names itself', () => {
    expect(checkSpoken('The tax rate is nine per cent.', caseWith(), '', told).ok).toBe(true);
  });

  it('keeps everything the person has stated speakable', () => {
    expect(checkSpoken('Twelve per cent on cost, noted.', caseWith(), '', told).ok).toBe(true);
  });

  it('keeps the spine speakable without anybody having stated it', () => {
    // The dozen things the conversation is for are in play by definition — the chat is about
    // to ask about them, and reading the assumed figure back is how it does that.
    expect(checkSpoken('Forty megawatts, all liquid.', caseWith(), '', []).ok).toBe(true);
  });

  it('does not let the narrowing be worked around by a magnitude word', () => {
    expect(checkSpoken('About $67.7 million a year.', caseWith(), '', told).ok).toBe(false);
  });
});

describe('which figures count as in play', () => {
  it('takes the spine, what was stated, and what the sentence names — and nothing else', () => {
    const all = figuresIn(caseWith());
    expect(all.length).toBeGreaterThan(50);
    const narrowed = inPlay(all, [], '');
    expect(narrowed.length).toBeLessThan(all.length);
    // Non-vacuous: something was actually excluded, and the spine survived.
    expect(narrowed.some((c) => c.path === 'technical.dlcLoadKw')).toBe(true);
    expect(narrowed.some((c) => c.path === 'opex.sustainingCapexPctOfCapex')).toBe(false);
  });

  it('admits a field the sentence names', () => {
    const all = figuresIn(caseWith());
    const named = inPlay(all, [], 'the sustaining capex assumption');
    expect(named.some((c) => c.path === 'opex.sustainingCapexPctOfCapex')).toBe(true);
  });

  it('admits a field the person has stated, however obscure', () => {
    const all = figuresIn(caseWith());
    const stated = inPlay(all, ['opex.sustainingCapexPctOfCapex'], '');
    expect(stated.some((c) => c.path === 'opex.sustainingCapexPctOfCapex')).toBe(true);
  });

  it('never drops a figure that came from what was just said', () => {
    // Those carry no path: they are the person's own words and are always speakable.
    const spoken = [{ value: 14, quantity: 'unknown' as const, path: null }];
    expect(inPlay(spoken, [], '')).toHaveLength(1);
  });
});

describe('figures a tool produced this turn', () => {
  const inputs = defaultInputs('dubai');

  it('founds a result that is not an input, and only when it was handed in', () => {
    const say = 'The equity return is 23.15%.';
    expect(checkSpoken(say, inputs, '').ok).toBe(false);
    expect(checkSpoken(say, inputs, '', [], [{ value: 23.153, quantity: 'share', path: null }]).ok).toBe(true);
  });

  it('keeps the kind of a result, so a share cannot found the same digits as power', () => {
    const extra = [{ value: 23.15, quantity: 'share' as const, path: null }];
    expect(checkSpoken('The load is 23.15 kW.', inputs, '', [], extra).ok).toBe(false);
    expect(checkSpoken('The return is 23.15%.', inputs, '', [], extra).ok).toBe(true);
  });

  it('accepts a result said in millions within the last written digit', () => {
    const extra = [{ value: 601_806_364, quantity: 'money' as const, path: null }];
    expect(checkSpoken('Capex is $601.8 million.', inputs, '', [], extra).ok).toBe(true);
    expect(checkSpoken('Capex is $605 million.', inputs, '', [], extra).ok).toBe(false);
  });
});
