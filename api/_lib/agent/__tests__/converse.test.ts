import { describe, expect, it } from 'vitest';
import { PUE_ANNUAL_LABEL } from '../../../../src/engine/reference.js';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { runModel } from '../../../../src/engine/model.js';
import type { RecordedCall } from '../../../../src/agent/valueRef.js';
import { converse, plausibleForUnit, type ConverseInput } from '../converse.js';
import type { ModelBlock, ModelCall } from '../stepper.js';

/**
 * The language layer, against a scripted model.
 *
 * What is being tested is not the model — it is everything between the model and the
 * person. This layer exists so Rodge can take the one turn the parser refused, and the
 * whole risk of it is that a language model now stands next to the figures. So every test
 * here is about a refusal: a figure written in prose, a reference that does not resolve, a
 * value for a field nobody asked about, a magnitude that is not possible, a reply that is
 * not the agreed shape.
 *
 * The model is scripted rather than called, which is how the rest of the agent is tested
 * here too. A live model would make these tests a sampling exercise.
 */

const text = (t: string): ModelBlock => ({ type: 'text', text: t });

/** A model that says one thing, and records what it was asked. */
function says(...blocks: ModelBlock[]): ModelCall & { seen: unknown[] } {
  const seen: unknown[] = [];
  const call = (async (req) => {
    seen.push(req);
    return { content: blocks };
  }) as ModelCall & { seen: unknown[] };
  call.seen = seen;
  return call;
}

const INPUTS = defaultInputs('dubai');
const RESULTS = runModel(INPUTS);
const RECORDED: RecordedCall[] = [{ id: 'model', tool: 'run_model', result: RESULTS }];

const CITABLE = [
  { path: 'minDscr', label: 'minimum debt service cover', format: 'ratio' },
  { path: 'returns.equityIrrPct', label: 'equity IRR', format: 'percent' },
];

const QUESTION = {
  id: 'tariffUsdPerKwh',
  ask: 'What is the power tariff?',
  unit: 'usd',
  name: 'the power tariff',
};

const input = (over: Partial<ConverseInput> = {}): ConverseInput => ({
  said: 'what do you make of the cover',
  question: QUESTION,
  citable: CITABLE,
  recorded: RECORDED,
  ...over,
});

describe('answering a question', () => {
  it('renders an answer whose figures are all references', () => {
    const reply = {
      kind: 'answer',
      fragments: [
        { text: 'The cover bottoms out at ' },
        { ref: { call: 'model', path: 'minDscr', format: 'ratio' } },
        { text: ', which is thin for a lender wanting headroom.' },
      ],
    };
    return converse({ call: says(text(JSON.stringify(reply))) }, input()).then((out) => {
      expect(out.kind).toBe('answer');
      if (out.kind !== 'answer') return;
      // The figure is the engine's, rendered by the engine's own formatter.
      expect(out.text).toContain('×');
      expect(out.text).toContain('thin for a lender');
    });
  });

  /*
   * The whole safety case for letting a model near the figures.
   *
   * It is not the prompt that stops a hallucinated number — it is that prose carrying a
   * digit fails `renderStatement` and the statement is thrown away whole. A nine-tenths
   * sourced sentence reads exactly like an entirely sourced one, so there is no partial
   * render on offer.
   */
  it('refuses an answer that writes a figure in prose', async () => {
    const reply = {
      kind: 'answer',
      fragments: [{ text: 'The cover is about 1.45 times, which is thin.' }],
    };
    const out = await converse({ call: says(text(JSON.stringify(reply))) }, input());
    expect(out.kind).toBe('unclear');
    if (out.kind !== 'unclear') return;
    expect(out.why).toMatch(/in prose/);
    expect(out.why).toContain('1.45');
  });

  it('refuses an answer citing a figure the engine never computed', async () => {
    const reply = {
      kind: 'answer',
      fragments: [
        { text: 'The internal hurdle sits at ' },
        { ref: { call: 'model', path: 'returns.inventedHurdlePct', format: 'percent' } },
      ],
    };
    const out = await converse({ call: says(text(JSON.stringify(reply))) }, input());
    expect(out.kind).toBe('unclear');
    if (out.kind !== 'unclear') return;
    expect(out.why).toMatch(/has not computed/);
  });

  it('refuses an answer that cites a call that is not the engine result', async () => {
    const reply = {
      kind: 'answer',
      fragments: [{ ref: { call: 'somewhere-else', path: 'minDscr', format: 'ratio' } }],
    };
    const out = await converse({ call: says(text(JSON.stringify(reply))) }, input());
    expect(out.kind).toBe('unclear');
  });

  it('refuses an answer with no fragments at all', async () => {
    const out = await converse(
      { call: says(text(JSON.stringify({ kind: 'answer' }))) },
      input(),
    );
    expect(out.kind).toBe('unclear');
    if (out.kind === 'unclear') expect(out.why).toMatch(/no fragments/);
  });
});

describe('extracting a value the parser missed', () => {
  it('takes a number for the field actually being asked about', async () => {
    const out = await converse(
      { call: says(text('{"kind":"value","key":"tariffUsdPerKwh","value":0.085}')) },
      input({ said: 'about eight and a half cents' }),
    );
    expect(out).toEqual({ kind: 'value', key: 'tariffUsdPerKwh', value: 0.085 });
  });

  /*
   * A model naming a different field is answering a question nobody asked, and writing it
   * would be a change the person did not request — which is the same class of defect as a
   * number nobody chose, arriving through the one door this layer opens.
   */
  it('refuses a value for a field that was not the question', async () => {
    const out = await converse(
      { call: says(text('{"kind":"value","key":"gearingPct","value":65}')) },
      input(),
    );
    expect(out.kind).toBe('unclear');
    if (out.kind === 'unclear') expect(out.why).toMatch(/gearingPct.*tariffUsdPerKwh/);
  });

  it('refuses a value when nothing was being asked', async () => {
    const out = await converse(
      { call: says(text('{"kind":"value","key":"tariffUsdPerKwh","value":0.085}')) },
      input({ question: null }),
    );
    expect(out.kind).toBe('unclear');
    if (out.kind === 'unclear') expect(out.why).toMatch(/no question outstanding/);
  });

  it('refuses a magnitude that is not possible for the unit', async () => {
    const out = await converse(
      { call: says(text('{"kind":"value","key":"gearingPct","value":450}')) },
      input({
        question: { id: 'gearingPct', ask: 'How much debt?', unit: 'percent', name: 'the gearing' },
      }),
    );
    expect(out.kind).toBe('unclear');
    if (out.kind === 'unclear') expect(out.why).toMatch(/not possible/);
  });
});

describe('plausibleForUnit', () => {
  it('bounds each unit by what is impossible, not by what is unusual', () => {
    expect(plausibleForUnit('percent', 65)).toBe(true);
    expect(plausibleForUnit('percent', 101)).toBe(false);
    expect(plausibleForUnit('percent', -1)).toBe(false);
    expect(plausibleForUnit('years', 20)).toBe(true);
    expect(plausibleForUnit('years', 0)).toBe(false);
    expect(plausibleForUnit('mw-or-kw', 30_000)).toBe(true);
    expect(plausibleForUnit('mw-or-kw', 0)).toBe(false);
    expect(plausibleForUnit('usd', 0.085)).toBe(true);
    expect(plausibleForUnit('usd', 0)).toBe(false);
    // A high gearing is the person's business, not this function's.
    expect(plausibleForUnit('percent', 95)).toBe(true);
    expect(plausibleForUnit('percent', Number.NaN)).toBe(false);
  });
});

describe('when the model does not play along', () => {
  it('refuses a reply that is not the agreed shape', async () => {
    for (const said of ['I think the cover looks fine', '', 'null', '[1,2,3]']) {
      const out = await converse({ call: says(text(said)) }, input());
      expect(out.kind, said).toBe('unclear');
    }
  });

  it('reads a JSON object out of a fenced reply rather than giving up', async () => {
    const fenced = '```json\n{"kind":"value","key":"tariffUsdPerKwh","value":0.09}\n```';
    const out = await converse({ call: says(text(fenced)) }, input());
    expect(out).toEqual({ kind: 'value', key: 'tariffUsdPerKwh', value: 0.09 });
  });

  it('turns a thrown call into a refusal with its reason, not an exception', async () => {
    const throwing = (async () => {
      throw new Error('Anthropic API returned 529');
    }) as ModelCall;
    const out = await converse({ call: throwing }, input());
    expect(out.kind).toBe('unclear');
    if (out.kind === 'unclear') expect(out.why).toContain('529');
  });

  it('strips digits out of the model’s own stated reason', async () => {
    // The reason is shown to the person, so it is prose and the no-digits rule applies to
    // it as much as to an answer. A reason carrying a figure would be a figure said
    // without a reference, by the back door.
    const out = await converse(
      { call: says(text('{"kind":"unclear","why":"the cover of 1.4 is unclear to me"}')) },
      input(),
    );
    expect(out.kind).toBe('unclear');
    if (out.kind === 'unclear') expect(out.why).not.toMatch(/\d/);
  });
});

describe('what the model is told', () => {
  it('is shown each citable figure with what the engine currently holds', async () => {
    const call = says(text('{"kind":"unclear","why":"nothing to add"}'));
    await converse({ call }, input());
    const system = (call.seen[0] as { system: string }).system;
    expect(system).toContain('minDscr');
    expect(system).toContain('minimum debt service cover');
    // The rendered figure, so the menu and a citation of it cannot disagree on rounding.
    expect(system).toMatch(/minDscr.*currently.*×/);
  });

  it('is told which field is outstanding and in what unit', async () => {
    const call = says(text('{"kind":"unclear","why":"nothing to add"}'));
    await converse({ call }, input());
    const system = (call.seen[0] as { system: string }).system;
    expect(system).toContain('tariffUsdPerKwh');
    expect(system).toContain('"usd"');
  });

  it('is told plainly that it may not write a number in prose', async () => {
    const call = says(text('{"kind":"unclear","why":"nothing to add"}'));
    await converse({ call }, input());
    const system = (call.seen[0] as { system: string }).system;
    expect(system).toMatch(/MAY NOT WRITE A NUMBER/);
  });

  it('is sent no tools, because it is not being asked to call any', async () => {
    const call = says(text('{"kind":"unclear","why":"nothing to add"}'));
    await converse({ call }, input());
    expect((call.seen[0] as { tools?: unknown }).tools).toBeUndefined();
  });
});


describe('explaining a term', () => {
  it('passes a digit-free explanation through, and grounds the prompt in the glossary', async () => {
    const model = says(text('{"kind":"explain","text":"PUE is the facility power divided by the IT power, so it says how much of what you buy from the grid reaches the racks."}'));
    const out = await converse({ call: model }, input({ said: 'what is PUE' }));
    expect(out.kind).toBe('explain');
    if (out.kind === 'explain') expect(out.text).toMatch(/^PUE is the facility power/);
    const system = (model.seen[0] as { system: string }).system;
    expect(system).toContain('Glossary');
    // The label from its constant, not retyped: this assertion is the fourth place that
    // held a copy of the old name, and the only reason the rename was noticed here is that
    // the glossary is built from the lexicon.
    expect(system).toContain(`${PUE_ANNUAL_LABEL} —`);
    expect(system).toContain('"kind":"explain"');
  });

  it('throws an explanation away when it states a figure', async () => {
    const out = await converse({ call: says(text('{"kind":"explain","text":"A typical PUE is 1.3 in the Gulf."}')) }, input({ said: 'what is PUE' }));
    expect(out).toEqual({ kind: 'unclear', why: 'the explanation stated a figure, which it may not' });
  });

  it('throws an empty or over-long explanation away', async () => {
    expect((await converse({ call: says(text('{"kind":"explain","text":"  "}')) }, input())).kind).toBe('unclear');
    const long = 'a'.repeat(800);
    expect((await converse({ call: says(text(`{"kind":"explain","text":"${long}"}`)) }, input())).kind).toBe('unclear');
  });
});

describe('a spoken turn is quick', () => {
  it('asks for no reasoning pass, because the parser is waiting on an eight-second deadline', async () => {
    let quick: boolean | undefined;
    const call: ModelCall = async (req) => {
      quick = req.quick;
      return { content: [{ type: 'text', text: JSON.stringify({ kind: 'unclear', why: 'test' }) }] };
    };
    await converse({ call }, input());
    expect(quick).toBe(true);
  });
});
