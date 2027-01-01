import { describe, expect, it } from 'vitest';
import { sentences } from '../phrasing.js';
import { lineToSpeech, speakable } from '../speechText.js';
import type { Line } from '../narrate.js';
import type { MetricDelta } from '../scenarioDiff.js';

const metric = (over: Partial<MetricDelta> = {}): MetricDelta => ({
  key: 'minDscr',
  label: 'Minimum DSCR',
  format: 'ratio',
  before: 1.45,
  after: 1.12,
  delta: -0.33,
  direction: 'down',
  lowerIsBetter: false,
  ...over,
});

const line = (over: Partial<Line> = {}): Line => ({ seq: 1, from: 'agent', text: '', ...over });

/**
 * Whether a figure the voice said is one the line held, or that figure said the way a
 * person says it: scaled to millions or billions, or dollars under one said as cents, and
 * then rounded to the three significant figures the speech layer keeps. "4.38" for 4,375,800
 * is the same number to the ear; "4.4" would not be, and nor would any figure that no scaling
 * of any written one produces.
 */
function rounds(heard: number, present: Set<number>): boolean {
  if (present.has(heard)) return true;
  for (const p of present) {
    for (const scale of [1e6, 1e9, 0.01]) {
      if (Number((p / scale).toPrecision(3)) === heard) return true;
    }
  }
  return false;
}

/** Every number in a string, by value, commas and currency marks ignored. */
function figures(text: string): number[] {
  return [...text.matchAll(/-?\d[\d,]*(?:\.\d+)?/g)]
    .map((m) => Number(m[0].replace(/,/g, '')))
    .filter((n) => Number.isFinite(n));
}

describe('speakable', () => {
  it('spells the acronyms a synthesiser mangles', () => {
    expect(speakable('Minimum DSCR')).toBe('Minimum D S C R');
    expect(speakable('Equity IRR and Project NPV')).toBe('Equity I R R and Project N P V');
    expect(speakable('Effective PUE')).toBe('Effective P U E');
  });

  it('says units as words, longest token first', () => {
    expect(speakable('50 MW')).toBe('50 megawatts');
    expect(speakable('85 MWh')).toBe('85 megawatt hours');
    expect(speakable('140 kW')).toBe('140 kilowatts');
    expect(speakable('0.0985 kWh')).toBe('0.0985 kilowatt hours');
  });

  it('moves the currency mark behind the figure', () => {
    expect(speakable('$85')).toBe('85 dollars');
    expect(speakable('$1,250,000')).toBe('1.25 million dollars');
    expect(speakable('-$400')).toBe('-400 dollars');
  });

  it('reads a unit price as a rate', () => {
    expect(speakable('$85/MWh')).toBe('85 dollars a megawatt hour');
    expect(speakable('140 kW/rack')).toBe('140 kilowatts a rack');
  });

  /*
   * Both of these were found by running the module in the browser against a real gate, after
   * the suite was green. The first said "nine million four hundred thousand point, dollars";
   * the second said "per megawatt hours", which the test above had been written to expect
   * because it was written against the code rather than against the answer.
   */
  it('does not read a sentence’s full stop as part of the figure', () => {
    expect(speakable('Project NPV falls to $9,400,000.')).toBe('Project N P V falls to 9.4 million dollars.');
    expect(speakable('$12,500,000. Next.')).toBe('12.5 million dollars. Next.');
  });

  it('says a rate’s denominator in the singular', () => {
    expect(speakable('$85/MWh')).toBe('85 dollars a megawatt hour');
    expect(speakable('$0.0985/kWh')).toBe('9.85 cents a kilowatt hour');
    expect(speakable('140 kW/rack')).toBe('140 kilowatts a rack');
    expect(speakable('50 MWh')).toBe('50 megawatt hours');
  });

  it('leaves a slash alone where it is not a rate', () => {
    expect(speakable('air/liquid split')).toBe('air/liquid split');
  });

  it('drops the zeroes a reader ignores and a speaker does not', () => {
    expect(speakable('50.0 MW')).toBe('50 megawatts');
    expect(speakable('1.80×')).toBe('1.8 times');
    expect(speakable('2.00×')).toBe('2 times');
    expect(speakable('1.45×')).toBe('1.45 times');
  });

  it('says the symbols', () => {
    expect(speakable('12.00%')).toBe('12 percent');
    expect(speakable('1.45 → 1.12')).toBe('1.45 to 1.12');
    expect(speakable('37 °C')).toBe('37 degrees Celsius');
  });
});

describe('lineToSpeech', () => {
  it('never reads the reader their own words back', () => {
    expect(lineToSpeech(line({ from: 'you', text: 'size a 50 MW hall' }))).toBeNull();
  });

  it('stays silent on a line with nothing in it', () => {
    expect(lineToSpeech(line({ text: '' }))).toBeNull();
  });

  it('says the agent’s reason after what it did', () => {
    const said = lineToSpeech(line({ text: 'Setting the IT load to 50 MW', because: 'Energy cost across year 1' }));
    expect(said).toBe('Setting the IT load to 50 megawatts. Energy cost across year 1.');
  });

  it('runs a plan together as sentences, not a list', () => {
    const said = lineToSpeech(line({ text: 'Here is the plan', steps: ['Size the hall.', 'Run the checks.'] }));
    expect(said).toBe('Here is the plan. Size the hall. Then Run the checks.');
  });

  it('speaks a gate’s figures', () => {
    const said = lineToSpeech(
      line({ from: 'gate', text: 'May I change the power price?', diff: { changes: [], metrics: [metric()], error: null } }),
    );
    expect(said).toBe('May I change the power price? Minimum D S C R falls from 1.45 times to 1.12 times.');
  });

  it('says a broken change is broken rather than reading its numbers', () => {
    const said = lineToSpeech(
      line({ from: 'gate', text: 'May I?', diff: { changes: [], metrics: [metric()], error: 'debt exceeds capex' } }),
    );
    expect(said).toBe('May I? That change cannot be run: debt exceeds capex.');
    expect(said).not.toContain('1.45');
  });

  it('abridges a long table and says that it did', () => {
    const many = Array.from({ length: 7 }, (_, i) => metric({ key: `k${i}`, label: `Metric ${i}` }));
    const said = lineToSpeech(line({ from: 'gate', text: 'May I?', diff: { changes: [], metrics: many, error: null } }));
    expect(said).toContain('three more figures are on screen');
    expect(said).toContain('Metric 0');
    expect(said).not.toContain('Metric 4');
  });

  it('counts one leftover in the singular', () => {
    const many = Array.from({ length: 5 }, (_, i) => metric({ key: `k${i}`, label: `Metric ${i}` }));
    const said = lineToSpeech(line({ from: 'gate', text: 'May I?', diff: { changes: [], metrics: many, error: null } }));
    expect(said).toContain('one more figure is on screen');
  });

  it('names the checks that did not pass', () => {
    const said = lineToSpeech(
      line({ text: 'Here is the answer', failingChecks: [{ id: 'dscr-covenant', label: 'Minimum DSCR above covenant' }] }),
    );
    /* By the name a person uses, not the title the panel prints. */
    expect(said).toBe('Here is the answer. A check did not pass: the debt cover against the covenant.');
  });

  /*
   * The guarantee, carried from the eye to the ear.
   *
   * `narrate` composes a line's figures from the run's record and nothing else. This module
   * respells them, so the thing worth asserting is not that the digits survive — the whole
   * point is that they change shape — but that no figure is heard which was not there to
   * begin with. Compared by value for that reason.
   */
  it('speaks no figure that was not in the line', () => {
    const cases: Line[] = [
      line({ text: 'Setting the IT load to 50.0 MW', because: 'Energy cost across year 1' }),
      line({ from: 'gate', text: 'May I set the price to $85/MWh?', diff: { changes: [], metrics: [metric(), metric({ key: 'irr', label: 'Equity IRR', format: 'percent', before: 14.2, after: 11.83 })], error: null } }),
      line({ text: 'Capex is $1,250,000 at 140 kW/rack and 1.80× cover' }),
      line({ from: 'gate', text: 'May I?', diff: { changes: [], metrics: Array.from({ length: 9 }, (_, i) => metric({ key: `k${i}`, before: i + 1.5, after: i + 2.25 })), error: null } }),
      line({ text: 'Answer', failingChecks: [{ id: 'c', label: 'Cover', detail: 'below 1.20×' }] }),
    ];

    for (const source of cases) {
      const said = lineToSpeech(source);
      if (said === null) continue;
      const present = new Set(
        figures(
          [
            source.text,
            source.because ?? '',
            ...(source.steps ?? []),
            ...(source.diff?.metrics ?? []).flatMap((m) => [String(m.before ?? ''), String(m.after ?? ''), m.label]),
            ...(source.failingChecks ?? []).flatMap((c) => [c.label ?? '', c.detail ?? '']),
          ].join(' '),
        ),
      );
      for (const heard of figures(said)) {
        expect(rounds(heard, present), `heard ${heard} in "${said}"`).toBe(true);
      }
    }
  });
});

describe('a figure the way a person says it', () => {
  /*
   * Measured 2026-12-31 by reading every unit's acknowledgement through `speakable`: the
   * written forms below are what the panel printed and the voice was handed verbatim.
   */
  it('agrees the noun with a count of one', () => {
    expect(speakable('1 megawatts it is.')).toBe('1 megawatt it is.');
    expect(speakable('Right, 1 kilowatts.')).toBe('Right, 1 kilowatt.');
    expect(speakable('Right, 1 years.')).toBe('Right, 1 year.');
    expect(speakable('1 months it is.')).toBe('1 month it is.');
    expect(speakable('Got it — 1 dollars.')).toBe('Got it, 1 dollar.');
    expect(speakable('1 thing is still outstanding')).toBe('1 thing is still outstanding');
    /* Only one: "11 years" and "21 years" keep their plural. */
    expect(speakable('11 years')).toBe('11 years');
  });

  it('says millions and billions as a person does, to three figures', () => {
    expect(speakable('4375800 dollars per megawatt it is.')).toBe('4.38 million dollars a megawatt it is.');
    expect(speakable('Right, 12500000 dollars per megawatt.')).toBe('Right, 12.5 million dollars a megawatt.');
    expect(speakable('Got it — 1250000000 dollars.')).toBe('Got it, 1.25 billion dollars.');
    expect(speakable('2500000 dollars a year it is.')).toBe('2.5 million dollars a year it is.');
    /* Under a million the voice already says it well, and the figure stays exact. */
    expect(speakable('Right, 85000 dollars.')).toBe('Right, 85000 dollars.');
    /* A decimal is not a count of millions. */
    expect(speakable('4375800.5 dollars')).toBe('4375800.5 dollars');
  });

  it('prices under a dollar in cents', () => {
    expect(speakable('Got it — 0.0935 dollars per kilowatt hour.')).toBe('Got it, 9.35 cents a kilowatt hour.');
    expect(speakable('Got it — 0.12 dollars per kilowatt hour.')).toBe('Got it, 12 cents a kilowatt hour.');
    expect(speakable('0.01 dollars')).toBe('1 cent');
    expect(speakable('Right, 1 dollars per kilowatt hour.')).toBe('Right, 1 dollar a kilowatt hour.');
  });

  it('says a rate the way it is said', () => {
    expect(speakable('206.25 dollars per kilowatt-month it is.')).toBe('206.25 dollars a kilowatt a month it is.');
    expect(speakable('85000 dollars per megawatt-year')).toBe('85000 dollars a megawatt a year');
    expect(speakable('Right, 12.5 kg per kilowatt hour.')).toBe('Right, 12.5 kilograms a kilowatt hour.');
    expect(speakable('Got it — 250 kPa.')).toBe('Got it, 250 kilopascals.');
  });

  it('gives a dash a pause without a stumble before it', () => {
    expect(speakable("Right — here's where the case stands.")).toBe("Right, here's where the case stands.");
    expect(speakable('That cleared 3 things — the debt cover')).toBe('That cleared 3 things, the debt cover');
  });
});

describe('breaking a line into what it should be spoken as', () => {
  /*
   * The regression this exists for. The first cut split on every full stop, and the figures
   * this app says have decimal points in them, so "1.47" was read as "one", a pause, then
   * "forty-seven" - a different number, with a sentence break inside it.
   */
  it('never breaks a decimal figure', () => {
    expect(sentences("It's sitting at 1.47; down is what helps.")).toEqual([
      "It's sitting at 1.47; down is what helps.",
    ]);
    expect(sentences('Got it — 1.3.')).toEqual(['Got it — 1.3.']);
    expect(sentences('What are you designing the ambient to? 43.6 now.')).toEqual([
      'What are you designing the ambient to?',
      '43.6 now.',
    ]);
  });

  it('breaks where a sentence really ends, so the voice can breathe', () => {
    expect(sentences(
      "How much direct liquid cooled load are we building? Nothing about the cooling can be judged until that's in. It's sitting at 40; up is what helps.",
    )).toHaveLength(3);
  });

  it('keeps a thousands separator whole', () => {
    expect(sentences("It's sitting at 4,500,000; down is what helps.")).toHaveLength(1);
  });

  it('says a line with no sentence end at all, rather than nothing', () => {
    expect(sentences('Starting with Float against the committed COD')).toEqual([
      'Starting with Float against the committed COD',
    ]);
    expect(sentences('')).toEqual(['']);
  });

  /* Whatever it does to the line, every word has to still be said. */
  it('loses no words', () => {
    for (const line of [
      "What's the region — Abu Dhabi or Dubai? That's the one standing between you and the cost side.",
      "I didn't catch a number in that. For the design PUE I need a number. Say \"skip\" if you'd rather leave it.",
      'Got it — 65%.',
    ]) {
      expect(sentences(line).join(' ').replace(/\s+/g, ' ')).toBe(line.replace(/\s+/g, ' '));
    }
  });
});

describe('a line with its own short form', () => {
  it('is said in that form, respelled, and not in its text', () => {
    const line = { seq: 1, from: 'engine', text: 'A long line about 20 things that owes and owes.', said: 'Right. 3 things don\'t pass.' } as unknown as Line;
    expect(lineToSpeech(line)).toBe(speakable("Right. 3 things don't pass."));
    expect(lineToSpeech(line)).not.toMatch(/owes/);
  });
  it('is not said at all when the short form is empty', () => {
    const line = { seq: 1, from: 'engine', text: 'Measured against 50 inputs, 201 engine runs, 30 ms.', said: '' } as unknown as Line;
    expect(lineToSpeech(line)).toBeNull();
  });
  it('is said from its text when it has no short form', () => {
    const line = { seq: 1, from: 'engine', text: 'Three things remain.' } as unknown as Line;
    expect(lineToSpeech(line)).toBe('Three things remain.');
  });
});
