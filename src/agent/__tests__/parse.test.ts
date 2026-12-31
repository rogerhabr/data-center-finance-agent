import { describe, expect, it } from 'vitest';
import { FIELD_BY_PATH, FIELDS, type Field } from '../fieldMap.js';
import { missLine, parseAnswer, parseNamedWrite, readBack, spokenNumber, wantsDerived, wantsSkipped, wantsStopped } from '../parse.js';

const field = (path: string): Field => {
  const f = FIELD_BY_PATH.get(path);
  if (!f) throw new Error(`no such field: ${path}`);
  return f;
};

const valueOf = (path: string, said: string) => parseAnswer(field(path), said)?.value;

describe('reading a figure however it was said', () => {
  it('reads numerals, words and the mixtures recognition returns', () => {
    for (const said of ['65', 'sixty five', '65%', 'sixty-five per cent', 'about 65 percent']) {
      expect(spokenNumber(said), said).toBe(65);
    }
    expect(spokenNumber('one point two five')).toBe(1.25);
    expect(spokenNumber('a hundred and twenty')).toBe(120);
    expect(spokenNumber('two hundred and fifty thousand')).toBe(250_000);
    expect(spokenNumber('1.2m')).toBe(1_200_000);
    expect(spokenNumber('250k')).toBe(250_000);
    expect(spokenNumber('$1,250.50')).toBe(1250.5);
    expect(spokenNumber('nothing at all')).toBeNull();
  });

  it('does not read a unit as a magnitude', () => {
    /* `k` is a thousand and `kw` is a unit. Confusing them is a thousandfold error. */
    expect(spokenNumber('40 kw')).toBe(40);
    expect(spokenNumber('40k')).toBe(40_000);
  });
});

describe('converting into the unit the engine stores', () => {
  it('reads a load said in megawatts into the kilowatts it is stored as', () => {
    expect(valueOf('technical.dlcLoadKw', 'forty megawatts')).toBe(40_000);
    expect(valueOf('technical.dlcLoadKw', '40 MW')).toBe(40_000);
    expect(valueOf('technical.dlcLoadKw', '40,000 kW')).toBe(40_000);
    expect(valueOf('technical.dlcLoadKw', '40000')).toBe(40_000);
  });

  it('reads a tariff said in cents as dollars per kWh', () => {
    /* Everybody who works with a tariff says it in cents. Eight and 0.08 are the same
     * number; reading the first as eight dollars a kWh is wrong by a hundredfold. */
    expect(valueOf('energy.tariffUsdPerKwh', 'eight cents')).toBeCloseTo(0.08, 10);
    expect(valueOf('energy.tariffUsdPerKwh', '0.08')).toBeCloseTo(0.08, 10);
    expect(valueOf('energy.tariffUsdPerKwh', '8.5 cents a kilowatt hour')).toBeCloseTo(0.085, 10);
  });

  it('reads a percentage said either way', () => {
    expect(valueOf('finance.gearingPct', 'sixty five per cent')).toBe(65);
    expect(valueOf('finance.gearingPct', '0.65')).toBeCloseTo(65, 10);
    expect(valueOf('finance.gearingPct', '65')).toBe(65);
  });

  it('reads a term in whichever unit it was said', () => {
    expect(valueOf('finance.debtTenorYears', 'twelve years')).toBe(12);
    expect(valueOf('finance.debtTenorYears', '18 months')).toBeCloseTo(1.5, 10);
  });

  it('refuses what it cannot read rather than writing a figure nobody said', () => {
    expect(parseAnswer(field('finance.gearingPct'), 'as high as the bank will go')).toBeNull();
    expect(parseAnswer(field('finance.gearingPct'), '')).toBeNull();
  });
});

describe('answers that are not figures', () => {
  it('reads an option by any of the ways it is said, longest first', () => {
    expect(valueOf('technical.coolingType', 'direct to chip')).toBe('liquid-dlc');
    expect(valueOf('technical.coolingType', 'all air')).toBe('none');
    expect(valueOf('technical.coolingType', 'hybrid, dlc and air')).toBe('hybrid');
    expect(valueOf('technical.region', 'dubai')).toBe('dubai');
  });

  it('reads a yes or a no on a switch', () => {
    const switches = FIELD_BY_PATH.get('finance.distributionLockup');
    expect(switches?.kind).toBe('boolean');
    expect(parseAnswer(switches as Field, 'yes')?.value).toBe(true);
    expect(parseAnswer(switches as Field, 'leave it out')?.value).toBe(false);
    expect(parseAnswer(switches as Field, 'eight cents')).toBeNull();
  });

  it('honours "you decide" only where the engine will actually derive it', () => {
    expect(wantsDerived('you decide')).toBe(true);
    expect(parseAnswer(field('energy.tariffUsdPerKwh'), 'you decide')?.value).toBeNull();
    /* Not nullable: the words are not an answer, so the question stands. */
    expect(parseAnswer(field('finance.gearingPct'), 'you decide')).toBeNull();
  });

  it('tells a skip and a halt apart from an answer', () => {
    expect(wantsSkipped('skip')).toBe(true);
    expect(wantsSkipped('next')).toBe(true);
    expect(wantsStopped("that's enough")).toBe(true);
    expect(wantsSkipped('sixty five per cent')).toBe(false);
    expect(wantsStopped('sixty five per cent')).toBe(false);
  });
});

describe('a field named in the utterance itself', () => {
  it('sets the field somebody named, longest phrase winning', () => {
    const hit = parseNamedWrite('set the gearing to sixty per cent');
    expect(hit?.field.path).toBe('finance.gearingPct');
    expect(hit?.parsed.value).toBe(60);
  });

  it('understands a threshold when somebody says one, since only the idea is forbidden', () => {
    /* Said as the field is named. A bare "a 1.25 covenant" is not understood, and the
     * caller re-states the question rather than writing a bar nobody set. */
    const hit = parseNamedWrite('hold it to a 1.25 DSCR covenant');
    expect(hit?.field.path).toBe('finance.dscrCovenant');
    expect(hit?.parsed.value).toBe(1.25);
  });

  it('reads the figure after the name, not one carried by the name', () => {
    const hit = parseNamedWrite('the tenor is twelve years');
    expect(hit?.field.path).toBe('finance.debtTenorYears');
    expect(hit?.parsed.value).toBe(12);
  });

  it('finds nothing where no field was named', () => {
    expect(parseNamedWrite('what do you think of this case')).toBeNull();
  });
});

describe('the read-back', () => {
  it('states the stored figure in its stored unit, so a mishearing is audible', () => {
    expect(readBack(field('technical.dlcLoadKw'), 40_000)).toContain('40,000 kW');
    expect(readBack(field('finance.gearingPct'), 65)).toContain('65%');
    expect(readBack(field('energy.tariffUsdPerKwh'), 0.08)).toContain('0.08 dollars per kWh');
    expect(readBack(field('energy.tariffUsdPerKwh'), null)).toContain('derive');
    expect(readBack(field('technical.coolingType'), 'liquid-dlc')).toMatch(/direct to chip|liquid/i);
  });
});

describe('what to say when a reply could not be read', () => {
  const byPath = (path: string): Field => {
    const f = FIELD_BY_PATH.get(path);
    if (!f) throw new Error(`no field at ${path}`);
    return f;
  };

  /*
   * The ledger's first real find, as a test. "as high as the bank will go" is a sensible
   * answer to a gearing question and unreadable here, and the old line - "I did not catch a
   * figure in that" - left a reader with the right answer in the wrong shape no way to find
   * the right shape.
   */
  it('names the shape and an example in the field\'s own unit', () => {
    const said = missLine(byPath('finance.gearingPct'));
    expect(said).toContain('percentage');
    expect(said).toMatch(/65/);
  });

  it('gives a load in either unit, which is where a hundredfold slip comes from', () => {
    const said = missLine(byPath('technical.dlcLoadKw'));
    expect(said).toMatch(/kilowatt/i);
  });

  it('offers derivation only where the engine actually accepts null', () => {
    const nullable = FIELDS.find((f) => f.nullable);
    const fixed = FIELDS.find((f) => !f.nullable && f.kind === 'number');
    expect(nullable && missLine(nullable)).toMatch(/work it out/);
    expect(fixed && missLine(fixed)).not.toMatch(/work it out/);
  });

  it('names the ways out, because a reader who does not know the figure is otherwise stuck', () => {
    const said = missLine(byPath('finance.debtTenorYears'));
    expect(said).toContain('skip');
    expect(said).toContain('name another input');
  });

  it('lists the options for an option field rather than asking for a number', () => {
    const option = FIELDS.find((f) => f.kind === 'option' && f.options);
    const said = option ? missLine(option) : '';
    expect(said).toMatch(/one of/);
    expect(said).not.toMatch(/a number$/);
  });

  /* Every field must produce a line a reader can act on - no field may fall through to
   * something that tells them nothing, which is what the whole row was marked F for. */
  it('says something useful for every askable field', () => {
    for (const field of FIELDS) {
      const said = missLine(field);
      expect(said.length).toBeGreaterThan(40);
      expect(said).toContain(field.name);
    }
  });
});

describe('a figure only half read is refused, not written', () => {
  const at = (path: string): Field => {
    const f = FIELD_BY_PATH.get(path);
    if (!f) throw new Error(`no field at ${path}`);
    return f;
  };
  const value = (path: string, said: string): number | null => {
    const r = parseAnswer(at(path), said);
    return r === null ? null : (r as { value: number }).value;
  };

  /*
   * Each of these WROTE A WRONG NUMBER before, silently. They were found by handing the
   * ledger's recorded misses back to the parser, which is the whole argument for doing that:
   * a refusal is visible and says what would work, a wrong figure in a finance case is not
   * visible at all.
   */
  it('refuses a range joined by "and" instead of adding its ends', () => {
    // Read 18,000 for a load somebody put at about nine: it summed 8 and 10, then scaled.
    expect(value('technical.dlcLoadKw', 'between eight and ten thousand')).toBeNull();
  });

  it('refuses a range joined by "to" or "or" instead of taking one end', () => {
    expect(value('finance.gearingPct', 'sixty five to seventy')).toBeNull();
    expect(value('technical.dlcLoadKw', 'eight or ten thousand')).toBeNull();
  });

  /*
   * This one stopped being a refusal, and that is the improvement. It read 9 kW for "nine and a
   * half thousand" once - stopped at "a", never saw "thousand" - and was then refused, which was
   * honest until the kilowatt hint itself invited the phrase. Now it is read as what it says.
   */
  it('carries the fraction the agent itself invites, instead of refusing it', () => {
    expect(value('technical.dlcLoadKw', 'nine and a half thousand')).toBe(9500);
  });

  it('refuses when a multiplier was left behind, rather than dropping three orders of magnitude', () => {
    // "ish" stops the read at nine; the thousand behind it says nine is not the figure.
    expect(value('technical.dlcLoadKw', 'nine ish thousand')).toBeNull();
    // A count fraction it cannot carry, with the thousand still behind it.
    expect(value('technical.dlcLoadKw', 'nine and two thirds thousand')).toBeNull();
  });

  it('refuses a fraction it cannot carry', () => {
    expect(value('finance.gearingPct', 'two thirds')).toBeNull();
  });

  /* The other half of the bargain: the check must cost nothing on ordinary speech. */
  it('still reads the ways people actually answer', () => {
    expect(value('finance.gearingPct', 'sixty five')).toBe(65);
    expect(value('finance.gearingPct', 'sixty five percent')).toBe(65);
    expect(value('technical.dlcLoadKw', 'nine thousand')).toBe(9000);
    expect(value('technical.dlcLoadKw', '9k')).toBe(9000);
    expect(value('technical.dlcLoadKw', 'ten megawatts')).toBe(10000);
    expect(value('technical.dlcLoadKw', 'one point two five megawatts')).toBe(1250);
  });

  it('keeps "and" where it really is one figure', () => {
    expect(value('finance.gearingPct', 'a hundred and fifty')).toBe(150);
    expect(value('finance.debtTenorYears', 'two thousand and fifty')).toBe(2050);
  });

  it('treats a smaller leftover as the hedge it is', () => {
    // "give or take a few hundred" does not change that the answer is nine thousand.
    expect(value('technical.dlcLoadKw', 'nine thousand give or take a few hundred')).toBe(9000);
    expect(value('technical.dlcLoadKw', 'nine thousand or so')).toBe(9000);
    expect(value('technical.dlcLoadKw', 'ten megawatts for phase one')).toBe(10000);
  });
});
