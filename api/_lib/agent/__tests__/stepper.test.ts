import { describe, expect, it } from 'vitest';
import { runChecks } from '../../../../src/engine/checks.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../../../src/engine/defaults.js';
import { runModel } from '../../../../src/engine/model.js';
import type { RecordedCall } from '../../../../src/agent/valueRef.js';
import { authorise } from '../authorise.js';
import { applyTool, evalOutcome, freshScenario } from '../tools.js';
import type { AgentRun, NewEntry, StepOutcome } from '../runStore.js';
import { makeStepper, type ModelBlock, type ModelCall, type ModelMessage } from '../stepper.js';

/**
 * The agent's one turn, driven by a scripted model.
 *
 * No network and no key: the model is a dependency, so every property here is a property
 * of the stepper rather than of whatever the model happened to say that day. The cases
 * that matter are the refusals — a model that invents a figure, a model that reaches for a
 * tool it is not allowed, a model that writes a number in prose — because those are the
 * behaviours the product promises will not reach a reader.
 */

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  runId: 'r1',
  ownerOid: 'oid',
  ownerEmail: 'a@example.com',
  modelId: null,
  goal: 'Size the Dubai case and tell me if it clears the hurdle',
  mode: 'autonomous',
  status: 'running',
  stepCount: 0,
  stepBudget: 40,
  engineRev: null,
  scenario: null,
  failure: null,
  steerCursor: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  ...over,
});

/** A model that replies with the given blocks, one reply per call. */
function scriptedModel(...replies: ModelBlock[][]): ModelCall & { seen: ModelMessage[][] } {
  let i = 0;
  const seen: ModelMessage[][] = [];
  const call = (async (req) => {
    seen.push(JSON.parse(JSON.stringify(req.messages)) as ModelMessage[]);
    return { content: replies[Math.min(i++, replies.length - 1)] };
  }) as ModelCall & { seen: ModelMessage[][] };
  call.seen = seen;
  return call;
}

const use = (id: string, name: string, input: Record<string, unknown> = {}): ModelBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
});

function deps(call: ModelCall, recorded: RecordedCall[] = []) {
  return { call, scenario: defaultInputs(), recorded, messages: [] as ModelMessage[] };
}

const kinds = (o: StepOutcome): string[] => o.entries.map((e: NewEntry) => e.kind);
const payloads = (o: StepOutcome): unknown[] => o.entries.map((e: NewEntry) => e.payload);
/** Payloads of one entry kind. Selecting by a payload field alone matches the tool_call
 *  and the tool_result alike, because both carry the tool name. */
const of = (o: StepOutcome, kind: string): unknown[] =>
  o.entries.filter((e: NewEntry) => e.kind === kind).map((e) => e.payload);

describe('running the engine', () => {
  it('records the whole result so a later statement can cite it', async () => {
    const d = deps(scriptedModel([use('t1', 'run_model')]));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });

    expect(outcome.kind).toBe('progress');
    expect(kinds(outcome)).toContain('tool_result');
    expect(d.recorded).toHaveLength(1);
    expect(d.recorded[0].id).toBe('t1');
    // The real engine ran, not a stub. These are flat on the result, which is also why
    // the finish cases below cite real paths rather than invented ones.
    expect(d.recorded[0].result).toHaveProperty('equityIrrWithTvPct');
    expect(d.recorded[0].result).toHaveProperty('minDscr');
  });

  it('changes an input and reports what it was before', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 65 }, why: 'tighter' }),
      ]),
    );
    const before = d.scenario.technical.itUtilisationPct;
    const outcome = await makeStepper(d)({ run: run({ goal: 'Raise the IT utilisation' }), steers: [] });

    expect(d.scenario.technical.itUtilisationPct).toBe(65);
    const [result] = of(outcome, 'tool_result') as Array<{
      result: { before: Record<string, unknown> };
    }>;
    expect(result.result.before).toEqual({ itUtilisationPct: before });
  });

  it('refuses a section that does not exist', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'vibes', values: { itUtilisationPct: 51 }, why: 'x' }),
      ]),
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    const [result] = of(outcome, 'tool_result') as Array<{ ok: boolean; result: { error: string } }>;
    expect(result.ok).toBe(false);
    expect(result.result.error).toContain('vibes');
  });

  it('refuses a field that does not exist rather than quietly storing it', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'technical', values: { pue2: 9 }, why: 'typo' }),
      ]),
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    const [result] = of(outcome, 'tool_result') as Array<{
      ok: boolean;
      result: { error: string };
    }>;
    expect(result.ok).toBe(false);
    expect(result.result.error).toContain('pue2');
    expect('pue2' in d.scenario.technical).toBe(false);
  });
});

describe('stating a plan', () => {
  it('is allowed in both modes without asking, because saying is not doing', async () => {
    for (const mode of ['supervised', 'autonomous'] as const) {
      const d = deps(
        scriptedModel([use('p1', 'plan', { steps: ['Read the scenario', 'Run the model'] })]),
      );
      const outcome = await makeStepper(d)({ run: run({ mode }), steers: [] });
      expect(outcome.kind, mode).toBe('progress');
      const [result] = of(outcome, 'tool_result') as Array<{ ok: boolean; result: { steps: string[] } }>;
      expect(result.ok, mode).toBe(true);
      expect(result.result.steps, mode).toEqual(['Read the scenario', 'Run the model']);
    }
  });

  /*
   * Saying is not doing, and a plan is not a permit.
   *
   * An agent that could pre-authorise itself by announcing an intention would have found
   * a way around the gate, which is the one thing the two modes exist to prevent.
   */
  it('does not pre-approve the steps it announces', async () => {
    const d = deps(
      scriptedModel([
        use('p1', 'plan', { steps: ['Set the PUE to 1.7'] }),
        use('t1', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 57 }, why: 'as planned' }),
      ]),
    );
    const was = d.scenario.technical.itUtilisationPct;
    const outcome = await makeStepper(d)({ run: run({ mode: 'supervised' }), steers: [] });
    expect(outcome.kind).toBe('awaiting_approval');
    expect(d.scenario.technical.itUtilisationPct).toBe(was);
  });

  it('refuses an empty plan rather than recording one', async () => {
    const d = deps(scriptedModel([use('p1', 'plan', { steps: [] })]));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    const [result] = of(outcome, 'tool_result') as Array<{ ok: boolean; result: { error: string } }>;
    expect(result.ok).toBe(false);
    expect(result.result.error).toContain('at least one step');
  });

  it('refuses a plan whose steps are all blank', async () => {
    const d = deps(scriptedModel([use('p1', 'plan', { steps: ['', '   '] })]));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    const [result] = of(outcome, 'tool_result') as Array<{ ok: boolean }>;
    expect(result.ok).toBe(false);
  });
});

describe('the two modes differ mechanically, not by label', () => {
  it('applies a change the goal names without asking when autonomous', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 66 }, why: 'x' }),
      ]),
    );
    const outcome = await makeStepper(d)({ run: run({ mode: 'autonomous', goal: 'Set the IT utilisation to sixty six percent' }), steers: [] });
    expect(outcome.kind).toBe('progress');
    expect(d.scenario.technical.itUtilisationPct).toBe(66);
  });

  /*
   * Autonomy is confined to what the goal names. On the first live run, asked for an IRR,
   * the agent cut gearing and lengthened the tenor to produce one, and reported the IRR of
   * the case it had made. The figures were true; the case was not the one asked about.
   */
  it('parks a change the goal does not name, even when autonomous', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'finance', values: { gearingPct: 50 }, why: 'to clear the covenant' }),
      ]),
    );
    const was = d.scenario.finance.gearingPct;
    const outcome = await makeStepper(d)({ run: run({ mode: 'autonomous', goal: 'Build a 30 megawatt Kuwait case and tell me the equity IRR' }), steers: [] });
    expect(outcome.kind).toBe('awaiting_approval');
    expect(d.scenario.finance.gearingPct).toBe(was);
    const request = payloads(outcome).find((p) => (p as { toolUseId?: string })?.toolUseId === 't1') as { why: string };
    expect(request.why).toContain('finance.gearingPct');
    expect(request.why).toContain('does not name');
  });

  it('lets a named region seed its own fields, and parks a field it does not seed, in one call', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'energy', values: { tariffUsdPerKwh: 0.055 }, why: 'Kuwait reference' }),
        use('t2', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 44 }, why: 'my choice' }),
      ]),
    );
    const outcome = await makeStepper(d)({ run: run({ mode: 'autonomous', goal: 'Build a 30 megawatt Kuwait case and tell me the equity IRR' }), steers: [] });
    expect(d.scenario.energy.tariffUsdPerKwh).toBe(0.055);
    expect(outcome.kind).toBe('awaiting_approval');
    expect(d.scenario.technical.itUtilisationPct).not.toBe(44);
  });

  it('counts a steer from the owner as naming a field', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'finance', values: { debtTenorYears: 12 }, why: 'as steered' }),
      ]),
    );
    const outcome = await makeStepper(d)({ run: run({ mode: 'autonomous', goal: 'Tell me the equity IRR' }), steers: ['use a twelve year tenor'] });
    expect(outcome.kind).toBe('progress');
    expect(d.scenario.finance.debtTenorYears).toBe(12);
  });

  it('remembers an earlier steer on a later step', async () => {
    const d = deps(
      scriptedModel(
        [use('t0', 'run_model')],
        [use('t1', 'set_inputs', { section: 'finance', values: { debtTenorYears: 12 }, why: 'as steered' })],
      ),
    );
    const stepper = makeStepper(d);
    await stepper({ run: run({ mode: 'autonomous', goal: 'Tell me the equity IRR' }), steers: ['use a twelve year tenor'] });
    const outcome = await stepper({ run: run({ mode: 'autonomous', goal: 'Tell me the equity IRR' }), steers: [] });
    expect(outcome.kind).toBe('progress');
    expect(d.scenario.finance.debtTenorYears).toBe(12);
  });

  /*
   * The gate carries the consequence, not only the proposal.
   *
   * "Set PUE to 1.6" is not a decision a reviewer can take; "this moves minimum DSCR to
   * X and equity IRR down Y points" is. The diff is computed on a copy at the moment the
   * gate opens, so the scenario is still untouched while it is being shown.
   */
  it('shows what the change would do, with the scenario still untouched', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 57 }, why: 'worse' }),
      ]),
    );
    const was = d.scenario.technical.itUtilisationPct;
    const outcome = await makeStepper(d)({ run: run({ mode: 'supervised' }), steers: [] });

    expect(outcome.kind).toBe('awaiting_approval');
    const request = payloads(outcome).find(
      (p) => (p as { toolUseId?: string })?.toolUseId === 't1',
    ) as { diff: { metrics: Array<{ key: string; before: number; after: number }> }; verdict: string };

    expect(request.diff, 'a gate on an input change must carry its consequence').toBeTruthy();
    const irr = request.diff.metrics.find((m) => m.key === 'equityIrrWithTvPct');
    expect(irr?.before).not.toBe(irr?.after);
    expect(request.verdict).toBeTruthy();
    // And the live scenario is still as it was.
    expect(d.scenario.technical.itUtilisationPct).toBe(was);
  });

  it('parks the same change when supervised', async () => {
    const d = deps(
      scriptedModel([
        use('t1', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 66 }, why: 'x' }),
      ]),
    );
    const was = d.scenario.technical.itUtilisationPct;
    const outcome = await makeStepper(d)({ run: run({ mode: 'supervised' }), steers: [] });

    expect(outcome.kind).toBe('awaiting_approval');
    expect(kinds(outcome)).toContain('approval_request');
    // Nothing applied. Approving later applies the change against the scenario as it
    // stands then, rather than committing a copy taken now.
    expect(d.scenario.technical.itUtilisationPct).toBe(was);
  });

  it('reads freely in both modes', async () => {
    for (const mode of ['supervised', 'autonomous'] as const) {
      const d = deps(scriptedModel([use('t1', 'run_model')]));
      const outcome = await makeStepper(d)({ run: run({ mode }), steers: [] });
      expect(outcome.kind, mode).toBe('progress');
    }
  });
});

describe('the deny set, which no mode suspends', () => {
  it.each(['supervised', 'autonomous'] as const)('refuses a saved model target when %s', async (mode) => {
    const v = authorise({
      tool: 'set_inputs',
      args: { section: 'technical', values: {}, modelId: 'saved-1' },
      mode,
    });
    expect(v.decision).toBe('deny');
  });

  it.each(['supervised', 'autonomous'] as const)('refuses to let the agent set a basis when %s', async (mode) => {
    const v = authorise({
      tool: 'set_inputs',
      args: { section: 'technical', values: {}, basis: 'published' },
      mode,
    });
    expect(v.decision).toBe('deny');
  });

  it.each(['supervised', 'autonomous'] as const)('refuses an invented tool when %s', async (mode) => {
    expect(authorise({ tool: 'rm_rf', args: {}, mode }).decision).toBe('deny');
  });

  it('records a refusal and keeps going rather than failing the run', async () => {
    const d = deps(scriptedModel([use('t1', 'wire_money', { to: 'me' })]));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('progress');
    expect(kinds(outcome)).toContain('error');
  });

  /*
   * The deny set is evaluated before the mode, not after.
   *
   * This is the ordering that makes a deny a rule rather than a default. An autonomous
   * short-circuit placed above the deny block would turn choosing "autonomous" into a
   * permission escalation, and the suite would not notice unless something asserts the
   * order — so this pins it by checking that a denied call is still denied when every
   * mode-dependent branch would have allowed it.
   */
  it('denies before it consults the mode', () => {
    // run_model is read-only, so the mode branch allows it in both modes. Wrapping the
    // same call in a denied argument must still deny: if the mode were consulted first,
    // this would come back allow.
    expect(authorise({ tool: 'definitely_not_a_tool', args: {}, mode: 'autonomous' }).decision).toBe('deny');
    expect(
      authorise({ tool: 'set_inputs', args: { modelId: 'saved' }, mode: 'autonomous' }).decision,
    ).toBe('deny');
    // And the control: with the denied argument removed, autonomous does allow it.
    expect(authorise({ tool: 'set_inputs', args: {}, mode: 'autonomous' }).decision).toBe('allow');
  });

  // Autonomy buys fewer interruptions, never more authority. If this ever inverts, the
  // mode has become a permission escalation.
  it('denies in autonomous everything it denies in supervised', async () => {
    const cases = [
      { tool: 'set_inputs', args: { modelId: 'x' } },
      { tool: 'set_inputs', args: { basis: 'published' } },
      { tool: 'nonsense', args: {} },
    ];
    for (const c of cases) {
      const sup = authorise({ ...c, mode: 'supervised' }).decision;
      const auto = authorise({ ...c, mode: 'autonomous' }).decision;
      expect(sup, JSON.stringify(c)).toBe('deny');
      expect(auto, JSON.stringify(c)).toBe('deny');
    }
  });
});

describe('finishing', () => {
  /*
   * Real engine output, not a fixture.
   *
   * A hand-written result would let a test pass against paths the engine does not
   * actually produce, which is the exact failure this gate exists to catch — the first
   * version of these tests cited returns.equityIrrPct, a path that has never existed.
   */
  const engineResult = runModel(defaultInputs()) as unknown as Record<string, unknown>;
  const recorded: RecordedCall[] = [{ id: 'm1', tool: 'run_model', result: engineResult }];

  it('accepts a conclusion whose every figure is a reference', async () => {
    const d = deps(
      scriptedModel([
        use('f1', 'finish', {
          fragments: [
            { text: 'Equity IRR is ' },
            { ref: { call: 'm1', path: 'equityIrrWithTvPct', format: 'percent' } },
            { text: ', and the return depends on the exit.' },
          ],
        }),
      ]),
      recorded,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('done');
    const note = payloads(outcome).find((p) => (p as { conclusion?: string })?.conclusion);
    const conclusion = (note as { conclusion: string }).conclusion;
    // The figure in the sentence is the engine's, to the digit.
    const expected = (engineResult.equityIrrWithTvPct as number).toFixed(2);
    expect(conclusion).toBe(`Equity IRR is ${expected}%, and the return depends on the exit.`);
  });

  /*
   * The covenant comparison, end to end through the gate.
   *
   * This is the sentence a live run got wrong on 2026-10-23: a correctly cited average
   * cover, and a prose claim that it fell the wrong side of a covenant it clears. Here the
   * agent states which way it believes the figures fall and the renderer works it out, so
   * the claim is checked rather than read.
   */
  it('renders a comparison the agent got right, with the threshold on the page', async () => {
    const withScenario: RecordedCall[] = [
      ...recorded,
      { id: 's1', tool: 'get_scenario', result: defaultInputs() as unknown as Record<string, unknown> },
    ];
    const d = deps(
      scriptedModel([
        use('f1', 'finish', {
          fragments: [
            { text: 'Average cover over the debt life is ' },
            {
              compare: {
                value: { call: 'm1', path: 'avgDscr', format: 'ratio' },
                against: { call: 's1', path: 'finance.dscrCovenant', format: 'ratio' },
                claim: 'above',
                label: 'the covenant',
              },
            },
            { text: '.' },
          ],
        }),
      ]),
      withScenario,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('done');
    const note = payloads(outcome).find((p) => (p as { conclusion?: string })?.conclusion);
    expect((note as { conclusion: string }).conclusion).toMatch(/above the covenant of/);
  });

  it('refuses the conclusion when the claimed direction is not the figures', async () => {
    const withScenario: RecordedCall[] = [
      ...recorded,
      { id: 's1', tool: 'get_scenario', result: defaultInputs() as unknown as Record<string, unknown> },
    ];
    const d = deps(
      scriptedModel([
        use('f1', 'finish', {
          fragments: [
            { text: 'Average cover is ' },
            {
              compare: {
                value: { call: 'm1', path: 'avgDscr', format: 'ratio' },
                against: { call: 's1', path: 'finance.dscrCovenant', format: 'ratio' },
                // The live run's mistake, stated as a claim so it can be caught.
                claim: 'below',
                label: 'the covenant',
              },
            },
          ],
        }),
      ]),
      withScenario,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    // Refused, and the run continues rather than ending on a false statement.
    expect(outcome.kind).not.toBe('done');
    const why = JSON.stringify(payloads(outcome));
    expect(why).toMatch(/is above/);
    expect(why).toMatch(/not below/);
  });

  // The case the product is built for: the model states a figure from memory.
  it('refuses a conclusion with a figure written in prose, and does not finish', async () => {
    const d = deps(
      scriptedModel([
        use('f1', 'finish', { fragments: [{ text: 'Equity IRR is about 15.5%, fine.' }] }),
      ]),
      recorded,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).not.toBe('done');
    expect(outcome.kind).toBe('progress');
    const err = payloads(outcome).find((p) => (p as { rejected?: string })?.rejected === 'finish');
    expect(JSON.stringify(err)).toContain('15.5');
  });

  it('refuses a conclusion citing a figure the engine never produced', async () => {
    const d = deps(
      scriptedModel([
        use('f1', 'finish', {
          fragments: [{ text: 'MOIC is ' }, { ref: { call: 'm1', path: 'leveredMoicAfterTax' } }],
        }),
      ]),
      recorded,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('progress');
    expect(JSON.stringify(payloads(outcome))).toContain('leveredMoicAfterTax');
  });

  it('tells the model exactly what was wrong, so the next turn can fix it', async () => {
    const d = deps(
      scriptedModel([use('f1', 'finish', { fragments: [{ text: 'IRR is 15%.' }] })]),
      recorded,
    );
    await makeStepper(d)({ run: run(), steers: [] });
    const lastTurn = d.messages[d.messages.length - 1];
    expect(JSON.stringify(lastTurn.content)).toContain('must be a ref');
  });

  it('refuses fragments that are not a list', async () => {
    const d = deps(scriptedModel([use('f1', 'finish', { fragments: 'all good' })]), recorded);
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('progress');
  });
});

describe('steering', () => {
  it('reaches the model as an ordinary turn at the boundary', async () => {
    const model = scriptedModel([use('t1', 'run_model')]);
    const d = deps(model);
    await makeStepper(d)({ run: run(), steers: ['use Riyadh instead'] });
    expect(JSON.stringify(model.seen[0])).toContain('use Riyadh instead');
  });

  it('is recorded, so the timeline shows when it took effect', async () => {
    const d = deps(scriptedModel([use('t1', 'run_model')]));
    const outcome = await makeStepper(d)({ run: run(), steers: ['stop at 20 MW'] });
    expect(JSON.stringify(payloads(outcome))).toContain('steerApplied');
  });
});

describe('a turn that does nothing', () => {
  it('is recorded and costs a step rather than looping for free', async () => {
    const d = deps(scriptedModel([{ type: 'text', text: 'Let me think about this.' }]));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('progress');
    expect(kinds(outcome)).toContain('note');
  });

  it('caps how many tools one turn may fire', async () => {
    const many = Array.from({ length: 9 }, (_, i) => use(`t${i}`, 'run_model'));
    const d = deps(scriptedModel(many));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(d.recorded.length).toBeLessThanOrEqual(4);
    expect(outcome.kind).toBe('progress');
  });
});

/*
 * The transcript must stay a shape the API accepts. Both cases below were taken from the
 * first live run, which lost two of five goals to a 400 on the next request.
 */
describe('the transcript after an awkward turn', () => {
  it('answers a prose-only turn so the next request does not end on the assistant', async () => {
    const d = deps(scriptedModel([{ type: 'text', text: 'Let me think about this.' }]));
    await makeStepper(d)({ run: run(), steers: [] });
    const last = d.messages[d.messages.length - 1];
    expect(last.role).toBe('user');
    expect(JSON.stringify(last.content)).toContain('finish');
  });

  it('answers every tool_use past the cap with a refusal rather than silence', async () => {
    const many = Array.from({ length: 6 }, (_, i) => use(`t${i}`, 'run_model'));
    const d = deps(scriptedModel(many));
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(d.recorded).toHaveLength(4);
    const last = d.messages[d.messages.length - 1];
    expect(last.role).toBe('user');
    const results = last.content as Array<{ type: string; tool_use_id: string; content: string }>;
    const answered = new Set(results.map((r) => r.tool_use_id));
    for (const u of many) expect(answered.has(u.id!), `${u.id} has no tool_result`).toBe(true);
    const refused = results.filter((r) => r.content.includes('refused'));
    expect(refused.map((r) => r.tool_use_id).sort()).toEqual(['t4', 't5']);
    expect(kinds(outcome).filter((k) => k === 'error')).toHaveLength(2);
  });
});

describe('finishing with a ref by tool name', () => {
  const engineResult = runModel(defaultInputs()) as unknown as Record<string, unknown>;
  const recorded: RecordedCall[] = [{ id: 'toolu_01abc', tool: 'run_model', result: engineResult }];

  it('accepts "run_model" as the call, which is what the live model wrote', async () => {
    const d = deps(
      scriptedModel([
        use('f1', 'finish', {
          fragments: [
            { text: 'Minimum cover is ' },
            { ref: { call: 'run_model', path: 'minDscr', format: 'ratio' } },
            { text: '.' },
          ],
        }),
      ]),
      recorded,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('done');
    const note = payloads(outcome).find((p) => (p as { conclusion?: string })?.conclusion) as { conclusion: string };
    expect(note.conclusion).toBe(`Minimum cover is ${(engineResult.minDscr as number).toFixed(2)}×.`);
  });

  it('still refuses a figure spelt as a word in prose', async () => {
    const d = deps(
      scriptedModel([use('f1', 'finish', { fragments: [{ text: 'It relies on the year-ten exit.' }] })]),
      recorded,
    );
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('progress');
    expect(JSON.stringify(payloads(outcome))).toContain('ten');
  });
});

describe('a field the engine derives', () => {
  /*
   * technical.itLoadMw exists on the section, so the unknown-key guard lets it through,
   * and withDerivedInputs then overwrites it from the two loads on the next run. On the
   * first live run the model set it to thirty, was told the change was made, and reported
   * a fifty-megawatt case as the requested one.
   */
  it('is refused by name, with the fields that move it', async () => {
    const d = deps(
      scriptedModel([use('t1', 'set_inputs', { section: 'technical', values: { itLoadMw: 30 }, why: 'the goal' })]),
    );
    const was = d.scenario.technical.itLoadMw;
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    const [result] = of(outcome, 'tool_result') as Array<{ ok: boolean; result: { error: string } }>;
    expect(result.ok).toBe(false);
    expect(result.result.error).toContain('dlcLoadKw');
    expect(result.result.error).toContain('airLoadKw');
    expect(d.scenario.technical.itLoadMw).toBe(was);
  });

  it('is refused even when set beside a field that is fine', async () => {
    const d = deps(
      scriptedModel([use('t1', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 64, itLoadMw: 30 }, why: 'x' })]),
    );
    const util = d.scenario.technical.itUtilisationPct;
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    const [result] = of(outcome, 'tool_result') as Array<{ ok: boolean }>;
    expect(result.ok).toBe(false);
    expect(d.scenario.technical.itUtilisationPct).toBe(util);
  });
});

describe('explain_workbook, the derivation tool', () => {
  it.each(['supervised', 'autonomous'] as const)('is a read, allowed when %s', (mode) => {
    expect(authorise({ tool: 'explain_workbook', args: { query: 'equity irr' }, mode }).decision).toBe('allow');
  });

  it('returns the cell, the formula in words and the rows it reads, as data the model can cite', () => {
    const ctx = { scenario: freshScenario() };
    const r = applyTool(ctx, 'explain_workbook', { query: 'equity irr', depth: 1 });
    expect(r.ok).toBe(true);
    const hit = (r.result as { hits: Array<Record<string, unknown>> }).hits[0];
    expect(hit.label).toBe('Levered IRR (with TV)');
    expect(hit.where).toBe('Returns!C34');
    expect(hit.value).toBeCloseTo(runModel(ctx.scenario).equityIrrWithTvPct!, 6);
    expect(hit.inWords).toContain('[Equity cash flow including exit, year 1 to year 25]');
    expect((hit.reads as Array<{ label: string }>).map((x) => x.label)).toEqual(['Equity cash flow including exit']);
  });

  it('lists the sheets, and refuses a label no row carries', () => {
    const ctx = { scenario: freshScenario() };
    const sheets = applyTool(ctx, 'explain_workbook', { query: 'sheets' });
    expect(sheets.ok).toBe(true);
    expect((sheets.result as { sheets: unknown[] }).sheets).toHaveLength(13);
    const none = applyTool(ctx, 'explain_workbook', { query: 'plover' });
    expect(none.ok).toBe(false);
    expect((none.result as { error: string }).error).toContain('No row in the workbook');
  });
});

describe('read_workbook and eval_formula, the interrogation tools', () => {
  it.each(['supervised', 'autonomous'] as const)('are reads, allowed when %s', (mode) => {
    expect(authorise({ tool: 'read_workbook', args: { label: 'CFADS' }, mode }).decision).toBe('allow');
    expect(authorise({ tool: 'eval_formula', args: { formula: 'SUM(Energy!E14:L14)' }, mode }).decision).toBe('allow');
  });

  it('reads a row by label and a range by address, with labels, years and values', () => {
    const ctx = { scenario: freshScenario() };
    const byLabel = applyTool(ctx, 'read_workbook', { label: 'CFADS' });
    expect(byLabel.ok).toBe(true);
    const rows = (byLabel.result as { rows: Array<{ sheet: string; label: string; cells: Array<{ year: string | null; value: unknown }> }> }).rows;
    expect(rows[0].label).toBe('CFADS');
    expect(rows[0].cells.find((c) => c.year === 'year 6')?.value).toBeCloseTo(runModel(ctx.scenario).periods[5].cfads, 3);
    const byRange = applyTool(ctx, 'read_workbook', { sheet: 'Inputs', range: 'B38' });
    expect(byRange.ok).toBe(true);
    expect((byRange.result as { cells: Array<{ label: string; value: number }> }).cells[0]).toMatchObject({ label: 'Delivered power tariff', value: ctx.scenario.energy.tariffUsdPerKwh });
    expect(applyTool(ctx, 'read_workbook', { sheet: 'Nowhere', range: 'A1' }).ok).toBe(false);
    expect(applyTool(ctx, 'read_workbook', {}).ok).toBe(false);
  });

  it('evaluates a formula across cells and returns what it read', () => {
    const ctx = { scenario: freshScenario() };
    const r = applyTool(ctx, 'eval_formula', { formula: 'SUM(Energy!E14:L14)' });
    expect(r.ok).toBe(true);
    const out = r.result as { value: number; read: Array<{ label: string }>; cellsRead: number };
    expect(out.value).toBeCloseTo(runModel(ctx.scenario).periods.slice(2, 10).reduce((a, p) => a + p.energyCostGross, 0), 3);
    expect(out.cellsRead).toBe(8);
    expect(out.read[0].label).toBe('Energy cost');
    const bad = applyTool(ctx, 'eval_formula', { formula: 'PLOVER(1)' });
    expect(bad.ok).toBe(false);
  });

  it('refuses a figure that read a cell the file does not cache', () => {
    const e = { formula: 'Z99+1', value: 2, error: null, read: [{ ref: 'Returns!Z99', label: 'Synthetic', header: null, value: null }], uncached: ['Returns!Z99'] };
    const r = evalOutcome(e);
    expect(r.ok).toBe(false);
    expect((r.result as { error: string }).error).toContain('does not cache');
    expect(evalOutcome({ ...e, uncached: [] }).ok).toBe(true);
  });

  it('follows the scenario: a changed input changes the evaluated figure', () => {
    const ctx = { scenario: freshScenario() };
    const before = (applyTool(ctx, 'eval_formula', { formula: 'Energy!G14' }).result as { value: number }).value;
    applyTool(ctx, 'set_inputs', { section: 'energy', values: { tariffUsdPerKwh: ctx.scenario.energy.tariffUsdPerKwh! * 2 }, why: 'test' });
    const after = (applyTool(ctx, 'eval_formula', { formula: 'Energy!G14' }).result as { value: number }).value;
    expect(after).toBeCloseTo(before * 2, 3);
  });
});

/*
 * The failing checks that travel with a conclusion.
 *
 * Every figure in a statement was already traceable to an engine call, and that is half
 * the job. The other half was missing: a statement could be perfectly cited and still
 * present a case the engine says is broken as though it were answered. The seeded case in
 * these very tests breaches its DSCR covenant at 1.07x against 1.30x, and the agent concluded
 * "which clears the hurdle" on it without the suite noticing.
 *
 * The first design rejected such a statement until each failure was acknowledged by id.
 * Measured before it shipped: all 126 harness-eval cases carry at least one failing check,
 * and so does the shipped default — so it would have fired on every run, which is the
 * ritual the PUE contest fell into when it warned on 364 of 364 cases. They are attached
 * instead: the agent cannot omit them because it does not supply them.
 */
describe('the failing checks attached to a conclusion', () => {
  const engineResult = runModel(defaultInputs()) as unknown as Record<string, unknown>;
  const recorded: RecordedCall[] = [{ id: 'm1', tool: 'run_model', result: engineResult }];
  const concluding = (args: Record<string, unknown> = {}) =>
    use('f1', 'finish', {
      fragments: [
        { text: 'Minimum cover is ' },
        { ref: { call: 'run_model', path: 'minDscr', format: 'ratio' } },
        { text: '.' },
      ],
      ...args,
    });
  const conclusionNote = (outcome: StepOutcome) =>
    payloads(outcome).find((p) => (p as { conclusion?: string })?.conclusion) as {
      conclusion: string;
      failingChecks: Array<{ id: string; label: string; detail: string }>;
      warningChecks: Array<{ id: string; label: string; detail: string }>;
      acknowledged: string[];
      acknowledgedNotFailing: string[];
    };

  it('still finishes — the attachment is disclosure, not a gate', async () => {
    const d = deps(scriptedModel([concluding()]), recorded);
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('done');
  });

  it('carries the failure the conclusion did not mention', async () => {
    const d = deps(scriptedModel([concluding()]), recorded);
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    // The seeded case breaches its covenant, and the prose says nothing about it.
    expect(note.conclusion).not.toContain('covenant');
    expect(note.failingChecks.map((c) => c.id)).toContain('dscr-covenant');
    // With enough to act on, not just an id.
    const covenant = note.failingChecks.find((c) => c.id === 'dscr-covenant')!;
    expect(covenant.label.length).toBeGreaterThan(0);
    expect(covenant.detail.length).toBeGreaterThan(0);
  });

  /*
   * The property that makes the attachment worth having. `run_checks` is a tool the agent
   * chooses whether to call, so reading a recorded result would let it omit the failures
   * by never looking. This run never calls it.
   */
  it('cannot be avoided by never calling run_checks', async () => {
    const d = deps(scriptedModel([concluding()]), recorded);
    expect(d.recorded.some((c) => c.tool === 'run_checks')).toBe(false);
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    expect(note.failingChecks.map((c) => c.id)).toContain('dscr-covenant');
  });

  it('records what the agent claims to have addressed, beside what actually failed', async () => {
    const d = deps(scriptedModel([concluding({ acknowledged: ['dscr-covenant'] })]), recorded);
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    expect(note.acknowledged).toEqual(['dscr-covenant']);
    expect(note.failingChecks.map((c) => c.id)).toContain('dscr-covenant');
  });

  /*
   * An acknowledgement is a claim by the agent, not a finding of the engine, and it does
   * not gate. But a claim naming nothing that failed is not a judgement call — it is
   * false about this run, and leaving it indistinguishable from a real one would let the
   * field read as corroboration.
   */
  it('does not gate on the acknowledgement, which is a claim rather than a finding', async () => {
    const d = deps(scriptedModel([concluding({ acknowledged: ['a-check-that-does-not-exist'] })]), recorded);
    const outcome = await makeStepper(d)({ run: run(), steers: [] });
    expect(outcome.kind).toBe('done');
    const note = conclusionNote(outcome);
    expect(note.acknowledged).toEqual(['a-check-that-does-not-exist']);
    // The real failure is still listed, unaffected by what was claimed.
    expect(note.failingChecks.map((c) => c.id)).toContain('dscr-covenant');
  });

  it('marks an acknowledgement that names nothing that failed', async () => {
    const d = deps(
      scriptedModel([concluding({ acknowledged: ['dscr-covenant', 'a-check-that-does-not-exist'] })]),
      recorded,
    );
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    // The real one is not marked; the invented one is.
    expect(note.acknowledgedNotFailing).toEqual(['a-check-that-does-not-exist']);
  });

  it('leaves the mark empty when every acknowledgement is real', async () => {
    const d = deps(scriptedModel([concluding({ acknowledged: ['dscr-covenant'] })]), recorded);
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    expect(note.acknowledgedNotFailing).toEqual([]);
  });

  /*
   * A warn is a thing worth saying; a fail is the engine stating the case cannot be built
   * as drawn. Attaching warnings too would bury the failures among them.
   */
  /*
   * Warnings travel too, in their own field. Folding them in with the failures buries the
   * one that stops the case among several that merely note something; dropping them loses
   * real information. So: carried, and kept apart.
   */
  it('keeps warnings out of the failures, and carries them beside', async () => {
    const d = deps(scriptedModel([concluding()]), recorded);
    const warned = runChecks(d.scenario, runModel(d.scenario)).filter((c) => c.status === 'warn');
    expect(warned.length, 'the seeded case carries no warning, so this proves nothing').toBeGreaterThan(0);
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    for (const w of warned) {
      expect(note.failingChecks.map((c) => c.id)).not.toContain(w.id);
      expect(note.warningChecks.map((c) => c.id)).toContain(w.id);
    }
    // And the failure is not hiding among them.
    expect(note.warningChecks.map((c) => c.id)).not.toContain('dscr-covenant');
  });

  /*
   * An empty array rather than an absent field: "the engine found nothing failing" and
   * "nobody looked" must not read alike to whatever renders this.
   */
  it('says so explicitly when nothing fails', async () => {
    const d = deps(scriptedModel([concluding()]), recorded);
    /*
     * The seeded case fails only on its DSCR covenant, so relaxing that covenant is what
     * a clean case looks like here. A blank case is NOT one: it fails three checks of its
     * own, which is worth knowing — "nothing entered" and "nothing wrong" are different.
     */
    const base = defaultInputs('dubai');
    d.scenario = withDerivedInputs({
      ...base,
      finance: { ...base.finance, dscrCovenant: 1.0 },
    });
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    expect(Array.isArray(note.failingChecks)).toBe(true);
    expect(note.failingChecks).toEqual([]);
  });

  /*
   * A blank case carries nothing, and that is the fix rather than a gap.
   *
   * It used to fail three: the electrical rooms because their duty "cannot be worked
   * out", the levelised spread because nothing minus nothing is not positive, and the
   * project IRR because a project with no cash flows has no IRR. Each stated an absence
   * as a verdict. A check is an opinion about a building, and there is no building here.
   */
  it('carries nothing on a blank case, because there is no case to judge', async () => {
    const d = deps(scriptedModel([concluding()]), recorded);
    d.scenario = blankInputs('dubai');
    const note = conclusionNote(await makeStepper(d)({ run: run(), steers: [] }));
    expect(note.failingChecks).toEqual([]);
  });
});
