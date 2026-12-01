// Whether a figure Rodge spoke is one he was entitled to speak.
//
// This replaces a ban on digits in prose with a check on them, and the pair of properties
// below is the whole reason that is allowed: a read-back passes, and an invented figure
// does not. A test file that only proved the first would have swapped a working safeguard
// for a comment.
import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import type { ModelInputs } from '../../engine/types.js';
import { checkSpoken, figuresSpokenIn, toleranceFor, unfoundedNote } from '../spoken.js';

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
  it('lets him say a load the case holds, in the unit a person says it in', () => {
    // The sentence the old rule made impossible. 40000 kW in the case, "40 MW" on screen.
    expect(checkSpoken('Forty megawatts, all liquid. Got it.', caseWith(), '40MW liquid').ok).toBe(true);
    expect(checkSpoken('40 MW, all liquid.', caseWith(), '').ok).toBe(true);
  });

  it('lets him round to how a person would say it', () => {
    // The case holds 141.12. Nobody says a hundred and forty-one point one two.
    expect(checkSpoken('That solves at $141 a kilowatt-month.', caseWith(), '').ok).toBe(true);
  });

  it('does not let a round-off become a different number', () => {
    const check = checkSpoken('That solves at $150 a kilowatt-month.', caseWith(), '');
    expect(check.ok).toBe(false);
    expect(check.unfounded.map((u) => u.written)).toContain('150');
  });

  it('lets him repeat a figure they have just said, before it is written down', () => {
    // The read-back that makes a misheard number catchable at all: he has to be able to
    // say it back before it is in the case, or the check would forbid the confirmation.
    const fresh = caseWith();
    expect(checkSpoken('Fourteen megawatts — is that right?', fresh, 'about 14 megawatts').ok).toBe(true);
    // And only because they said it. The same sentence unprompted is an invention.
    expect(checkSpoken('Fourteen megawatts — is that right?', fresh, '').ok).toBe(false);
  });
});

describe('a figure nobody gave him', () => {
  it('refuses a total he worked out', () => {
    // The original safety concern, and the one case that must never pass: an annual
    // revenue nobody stated, arrived at by arithmetic, stated as though it were a fact
    // about the deal.
    const check = checkSpoken('That is about $67.7 million a year.', caseWith(), '');
    expect(check.ok).toBe(false);
    expect(check.unfounded.map((u) => u.written)).toContain('67.7');
  });

  it('refuses a load he rounded up on his own', () => {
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
