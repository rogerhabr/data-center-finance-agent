import { describe, expect, it } from 'vitest';
import { SETTABLE } from '../../../../src/agent/voice.js';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { classifyUnit, impossibleFor, intake, refuseWrite, registryBlock, REGISTRY_PATHS, UNLABELLED, INTAKE_SYSTEM } from '../intake.js';
import { fieldLabel } from '../../../../src/grid/labels.js';
import type { ModelCall } from '../stepper.js';

/**
 * Rodge taking a brief by talking, with no question list behind it.
 *
 * The model is scripted, as everywhere else in this repository: what is tested is the
 * turn's machinery, not what a model happened to say today. The cases that matter are the
 * ones the old grammar could not do — a sentence that answers four things at once, an
 * answer in a unit nobody anticipated — and the ones a generative intake must never be
 * allowed to do, which is write a number nobody said.
 */

const says = (obj: unknown): ModelCall => async () => ({ content: [{ type: 'text', text: JSON.stringify(obj) }] });

const turn = (over: Record<string, unknown> = {}) => ({
  say: [{ text: 'Noted.' }],
  writes: [],
  want: null,
  done: false,
  ...over,
});

const run = (reply: unknown, said = 'hello') =>
  intake({ call: says(reply) }, { said, scenario: defaultInputs('dubai'), transcript: [] });

describe('one sentence, as many fields as it holds', () => {
  /*
   * The thing the grammar could not do, and the reason this exists. The old interview
   * asked for the region, then the load, then the liquid share, each as its own question
   * with its own retry; a person who said all three in one breath was asked all three
   * again.
   */
  it('takes four things from one sentence', async () => {
    const r = await run(
      turn({
        say: [{ text: 'Dubai, then, and most of the heat into water.' }],
        writes: [
          { section: 'technical', key: 'region', value: 'dubai' },
          // The load is told as megawatts and stored as two rack loads in kW, because
          // `technical.itLoadMw` is derived from them and nobody may set it. The model
          // does the conversion; the registry tells it the unit.
          { section: 'technical', key: 'dlcLoadKw', value: 36_000 },
          { section: 'technical', key: 'airLoadKw', value: 4_000 },
          { section: 'technical', key: 'electricalRedundancy', value: 'N+1' },
        ],
        want: 'commercial.priceUsdPerKwMonth',
      }),
      'Dubai, forty megawatts, ninety per cent to liquid, N plus one on the electrical side',
    );
    expect(r.kind).toBe('turn');
    if (r.kind !== 'turn') return;
    expect(r.writes.map((w) => `${w.section}.${w.key}`)).toEqual([
      'technical.region',
      'technical.dlcLoadKw',
      'technical.airLoadKw',
      'technical.electricalRedundancy',
    ]);
    expect(r.want).toBe('commercial.priceUsdPerKwMonth');
  });

  it('applies the writes to the case before it speaks', async () => {
    const scenario = defaultInputs('dubai');
    const before = scenario.technical.dlcLoadKw;
    const r = await intake(
      { call: says(turn({ writes: [{ section: 'technical', key: 'dlcLoadKw', value: 36_000 }] })) },
      { said: 'thirty six megawatts of direct-to-chip', scenario, transcript: [] },
    );
    expect(r.kind).toBe('turn');
    expect(scenario.technical.dlcLoadKw).toBe(36_000);
    expect(before).not.toBe(36_000);
  });

  /*
   * A derived field is not settable, by anybody. `technical.itLoadMw` is the sum of the
   * two rack loads and `technical.pue` is computed from the loops; a conversational write
   * into either would be a figure the engine disagrees with the moment it next runs.
   */
  it('refuses a field the engine derives, however plainly it was said', async () => {
    for (const key of ['itLoadMw', 'pue']) {
      const r = await run(turn({ writes: [{ section: 'technical', key, value: 40 }] }));
      expect(r.kind, key).toBe('refused');
    }
  });

  /*
   * The read-back, and why the ordering above matters: the only figure Rodge can speak is
   * the one now in the case, so "recorded X" and "wrote Y" cannot come apart.
   */
  it('reads back the figure it recorded, by pointing at it', async () => {
    const r = await run(
      turn({
        say: [{ text: 'Forty is a hall, not a room. ' }, { ref: { call: 'case', path: 'technical.dlcLoadKw', format: 'number' } }],
        writes: [{ section: 'technical', key: 'dlcLoadKw', value: 36_000 }],
      }),
    );
    expect(r.kind).toBe('refused'); // "Forty" is a number word in prose.
    const clean = await run(
      turn({
        say: [{ text: 'That is a hall, not a room: ' }, { ref: { call: 'case', path: 'technical.dlcLoadKw', format: 'number' } }],
        writes: [{ section: 'technical', key: 'dlcLoadKw', value: 36_000 }],
      }),
    );
    expect(clean.kind).toBe('turn');
    if (clean.kind === 'turn') expect(clean.say).toMatch(/36[,.]?000/);
  });
});

describe('what a generative intake is not allowed to do', () => {
  it('cannot write a field the engine does not have', async () => {
    const r = await run(turn({ writes: [{ section: 'technical', key: 'vibes', value: 10 }] }));
    expect(r.kind).toBe('refused');
    if (r.kind === 'refused') expect(r.why).toMatch(/no field "technical\.vibes"/);
  });

  it('cannot write a figure that is impossible for the field\'s unit', async () => {
    const r = await run(turn({ writes: [{ section: 'technical', key: 'liquidCapacityPct', value: 300 }] }));
    expect(r.kind).toBe('refused');
    if (r.kind === 'refused') expect(r.why).toMatch(/not possible/);
  });

  /*
   * The bound has to still be matching. The first draft passed the grid's prose units —
   * "% of capex per year" — to a switch over the voice grammar's closed enum, which fell
   * through to its default and allowed everything: a share of three hundred per cent was
   * accepted. So every unit in the registry must classify, and a unit nobody anticipated
   * fails here rather than quietly turning the check off for its field.
   */
  it('bounds every unit the registry uses', () => {
    const unclassified = REGISTRY_PATHS.filter((p) => {
      const unit = fieldLabel(p)!.unit;
      // 'opaque' is a decision, not a fallthrough — but a numeric field that lands there
      // is unbounded, so it has to be a unit that genuinely carries no bound.
      return classifyUnit(unit) === 'opaque' && /^[-\d.]+$/.test(String(unit));
    });
    expect(unclassified).toEqual([]);
    // Non-vacuous: the classes do different things.
    expect(impossibleFor('%', 300)).toMatch(/share/);
    expect(impossibleFor('% of capex per year', 300)).toMatch(/share/);
    expect(impossibleFor('%', 90)).toBeNull();
    expect(impossibleFor('°C', 46)).toBeNull();
    expect(impossibleFor('°C', 900)).toMatch(/no site on earth/);
    expect(impossibleFor('years', -4)).toMatch(/term/);
    expect(impossibleFor('USD per kWh', -1)).toMatch(/negative/);
    expect(impossibleFor('one of N, N+1', 3)).toBeNull();
  });

  it('cannot invent an arrangement a table does not hold', async () => {
    const r = await run(turn({ writes: [{ section: 'technical', key: 'electricalRedundancy', value: 'N+7' }] }));
    expect(r.kind).toBe('refused');
    if (r.kind === 'refused') expect(r.why).toMatch(/not one of the arrangements/);
    // The control: the arrangements the table does hold are accepted.
    expect(refuseWrite({ section: 'technical', key: 'electricalRedundancy', value: 'N+1' })).toBeNull();
  });

  it('cannot put a number in its prose, however it is spelt', async () => {
    for (const said of ['We will size it at 40 MW.', 'We will size it at forty megawatts.', 'That doubles the plant.']) {
      const r = await run(turn({ say: [{ text: said }] }));
      expect(r.kind, said).toBe('refused');
    }
  });

  it('cannot cite a figure the case does not hold', async () => {
    const r = await run(turn({ say: [{ ref: { call: 'case', path: 'technical.unicorns', format: 'number' } }] }));
    expect(r.kind).toBe('refused');
    if (r.kind === 'refused') expect(r.why).toMatch(/did not resolve/);
  });

  it('refuses a reply that is not one object', async () => {
    const r = await intake(
      { call: async () => ({ content: [{ type: 'text', text: 'Sure! Let me ask you about the region.' }] }) },
      { said: 'hi', scenario: defaultInputs('dubai'), transcript: [] },
    );
    expect(r.kind).toBe('refused');
  });

  // A refusal must leave the case as it was: a turn is all of its writes or none.
  it('writes nothing when any write in the turn is refused', async () => {
    const scenario = defaultInputs('dubai');
    const before = scenario.technical.dlcLoadKw;
    const r = await intake(
      {
        call: says(
          turn({
            writes: [
              { section: 'technical', key: 'dlcLoadKw', value: 36_000 },
              { section: 'technical', key: 'vibes', value: 1 },
            ],
          }),
        ),
      },
      { said: 'forty megawatts and some vibes', scenario, transcript: [] },
    );
    expect(r.kind).toBe('refused');
    expect(scenario.technical.dlcLoadKw).toBe(before);
  });
});

describe('grounded in the engine, not in the prompt', () => {
  /*
   * The property that makes this grounding rather than a second copy of the schema: the
   * prompt contains no field names, and every field the engine says is settable is shown
   * to the model with its unit and what it currently holds. Add a field to SETTABLE and
   * Rodge can be told about it without a word of prompt being edited.
   */
  it('names no field in the prompt itself', () => {
    expect(INTAKE_SYSTEM).toContain('{{REGISTRY}}');
    for (const s of SETTABLE) expect(INTAKE_SYSTEM).not.toContain(`${s.section}.${s.key}`);
  });

  it('shows the model every settable field, its unit and its current value', () => {
    const block = registryBlock(defaultInputs('dubai'));
    for (const s of SETTABLE) {
      expect(block, `${s.section}.${s.key}`).toContain(`${s.section}.${s.key}`);
    }
    expect(block).toMatch(/technical\.dlcLoadKw — .*; a number in kW; now: /);
    // The engine's whole input surface, not the voice grammar's change list.
    expect(REGISTRY_PATHS.length).toBeGreaterThan(100);
    // Scalars the grid has not named are excluded, counted, and pinned so adding one is
    // noticed rather than silently putting a field out of Rodge's reach.
    expect(UNLABELLED).toEqual(['procurement.bufferWeeks', 'procurement.contingencyTolerancePct']);
  });

  it('shows an option field its arrangements rather than a unit', () => {
    const block = registryBlock(defaultInputs('dubai'));
    expect(block).toMatch(/technical\.electricalRedundancy — .*; one of: .*N\+1/);
  });
});
