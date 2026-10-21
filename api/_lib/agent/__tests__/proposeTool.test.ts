import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import type { RecordedCall } from '../../../../src/agent/valueRef.js';
import type { KnowledgeDraft } from '../../../../src/knowledge/types.js';
import { authorise } from '../authorise.js';
import type { AgentRun, NewEntry, StepOutcome } from '../runStore.js';
import { makeStepper, type ModelBlock, type ModelCall, type ModelMessage, type ProposalFiled } from '../stepper.js';
import { TOOL_SCHEMAS } from '../tools.js';

/**
 * `propose_knowledge` as it is actually wired: the tool the agent can reach, with the run
 * supplying the case and a person supplying the approval.
 *
 * The rules of a proposal are tested in src/agent/__tests__/propose.test.ts. What is tested
 * here is the wiring, which is where this repository's mistakes have been: that the case
 * comes from the run and not from the arguments, that a filed proposal cannot then be cited
 * as a figure, and that a deployment with no knowledge base does not offer the tool at all.
 */

const GOAL = 'Price the Kuwait hall. MEW have quoted us 0.0165 USD per kWh for the large-load tariff, fixed to 2028.';

const run = (over: Partial<AgentRun> = {}): AgentRun => ({
  runId: 'r1',
  ownerOid: 'oid',
  ownerEmail: 'roger@example.com',
  modelId: 'case-7',
  goal: GOAL,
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

const use = (id: string, name: string, input: Record<string, unknown> = {}): ModelBlock => ({ type: 'tool_use', id, name, input });

function scriptedModel(...replies: ModelBlock[][]): ModelCall & { tools: string[][] } {
  let i = 0;
  const tools: string[][] = [];
  const call = (async (req) => {
    tools.push((req.tools ?? []).map((t) => t.name));
    return { content: replies[Math.min(i++, replies.length - 1)] };
  }) as ModelCall & { tools: string[][] };
  call.tools = tools;
  return call;
}

/** A knowledge base that files whatever it is given, and remembers what that was. */
function spyStore(outcome: (draft: KnowledgeDraft) => ProposalFiled = () => ({ ok: true, id: 31, status: 'submitted' })) {
  const filed: KnowledgeDraft[] = [];
  return {
    filed,
    propose: async (draft: KnowledgeDraft): Promise<ProposalFiled> => {
      filed.push(draft);
      return outcome(draft);
    },
  };
}

const args = (over: Record<string, unknown> = {}) => ({
  kind: 'figure',
  title: 'MEW large-load tariff',
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  validUntil: '2028-01-01',
  source: {
    from: 'MEW, via the owner',
    description: 'Quoted in the run goal',
    format: 'note',
    receivedAt: '2026-10-21',
    quote: 'MEW have quoted us 0.0165 USD per kWh for the large-load tariff',
  },
  ...over,
});

const results = (o: StepOutcome): Array<{ tool: string; ok: boolean; result: unknown }> =>
  o.entries.filter((e: NewEntry) => e.kind === 'tool_result').map((e) => e.payload as { tool: string; ok: boolean; result: unknown });

describe('the tool is offered only where it can work', () => {
  it('is withheld from a deployment with no knowledge base', async () => {
    const call = scriptedModel([use('t', 'run_model')]);
    await makeStepper({ call, scenario: defaultInputs(), recorded: [], messages: [] })({ run: run(), steers: [] });
    expect(call.tools[0]).not.toContain('propose_knowledge');
    // The control: the rest of the surface is unchanged, so this is a withheld tool and
    // not an empty list.
    expect(call.tools[0]).toContain('run_model');
    expect(call.tools[0]).toHaveLength(TOOL_SCHEMAS.length - 1);
  });

  it('is offered where there is somewhere to file', async () => {
    const call = scriptedModel([use('t', 'run_model')]);
    const store = spyStore();
    await makeStepper({ call, scenario: defaultInputs(), recorded: [], messages: [], propose: store.propose })({ run: run(), steers: [] });
    expect(call.tools[0]).toContain('propose_knowledge');
    expect(call.tools[0]).toHaveLength(TOOL_SCHEMAS.length);
  });
});

describe('filing a proposal', () => {
  const stepWith = async (input: Record<string, unknown>, over: Partial<AgentRun> = {}, outcome?: (d: KnowledgeDraft) => ProposalFiled) => {
    const store = spyStore(outcome);
    const call = scriptedModel([use('p', 'propose_knowledge', input)]);
    const deps = {
      call,
      scenario: defaultInputs(),
      recorded: [] as RecordedCall[],
      messages: [] as ModelMessage[],
      knowledge: { entries: [], client: 'ABC Holdings', at: new Date() },
      propose: store.propose,
    };
    const outcomeStep = await makeStepper(deps)({ run: run(over), steers: [] });
    return { store, outcome: outcomeStep, deps };
  };

  it('files the draft and tells the model it is waiting for a person', async () => {
    const { store, outcome } = await stepWith(args());
    expect(store.filed).toHaveLength(1);
    expect(store.filed[0].basis).toBe('estimated');
    expect(store.filed[0].scope).toEqual({ kind: 'client', client: 'ABC Holdings' });
    const [r] = results(outcome);
    expect(r.ok).toBe(true);
    expect(r.result).toMatchObject({ filed: 31, status: 'submitted' });
    expect(JSON.stringify(r.result)).toMatch(/until a person approves it/);
  });

  /*
   * The case is the run's, not the argument's. A model that passed a modelId is refused
   * outright by the deny set; a model that passed none still gets the run's case. Between
   * them there is no way to file against a case the run is not on.
   */
  it('takes the case from the run and refuses an argument that names one', async () => {
    const { store } = await stepWith(args());
    expect(store.filed[0].origin).toEqual({ kind: 'case', modelId: 'case-7' });

    for (const mode of ['supervised', 'autonomous'] as const) {
      const v = authorise({ tool: 'propose_knowledge', args: args({ modelId: 'someone-elses-case' }), mode });
      expect(v.decision).toBe('deny');
      expect(v.why).toMatch(/not an argument/);
    }
  });

  it('is allowed in both modes, because the approval queue is the gate', () => {
    for (const mode of ['supervised', 'autonomous'] as const) {
      expect(authorise({ tool: 'propose_knowledge', args: args(), mode }).decision).toBe('allow');
    }
  });

  it('refuses a basis in either mode, as it does on a write', () => {
    for (const mode of ['supervised', 'autonomous'] as const) {
      const v = authorise({ tool: 'propose_knowledge', args: args({ basis: 'published' }), mode });
      expect(v.decision).toBe('deny');
    }
  });

  it('hands back every problem and keeps the run going', async () => {
    const { store, outcome } = await stepWith(args({ value: 0.0999 }));
    expect(store.filed).toEqual([]);
    expect(outcome.kind).toBe('progress');
    const [r] = results(outcome);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.result)).toMatch(/does not appear in the passage/);
  });

  it('passes the knowledge base\'s own refusal back in the same shape', async () => {
    const { outcome } = await stepWith(args(), {}, () => ({ ok: false, problems: ['The valid-until date has already passed.'] }));
    const [r] = results(outcome);
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r.result)).toMatch(/valid-until date has already passed/);
  });

  /*
   * A proposal is not a measurement. Nothing it carries was computed by the engine, so
   * nothing in it may be cited — and the way that is enforced is simply that the call is
   * not recorded, which the finish gate then refuses to resolve against.
   */
  it('cannot be cited in a conclusion', async () => {
    const store = spyStore();
    const call = scriptedModel(
      [use('p', 'propose_knowledge', args())],
      [use('f', 'finish', { fragments: [{ text: 'The tariff is ' }, { ref: { call: 'p', path: 'filed', format: 'number' } }] })],
    );
    const deps = {
      call,
      scenario: defaultInputs(),
      recorded: [] as RecordedCall[],
      messages: [] as ModelMessage[],
      knowledge: { entries: [], client: 'ABC Holdings', at: new Date() },
      propose: store.propose,
    };
    const stepper = makeStepper(deps);
    expect((await stepper({ run: run(), steers: [] })).kind).toBe('progress');
    expect(deps.recorded).toEqual([]);
    const second = await stepper({ run: run({ stepCount: 1 }), steers: [] });
    expect(second.kind).toBe('progress');
    expect(JSON.stringify(second.entries)).toMatch(/rejected/);
  });

  /*
   * A steer is a person writing something down mid-run, so it is a source. This is the
   * capture the tool is actually for, and it is the one that would break silently if the
   * stepper stopped passing the transcript's steers through.
   */
  it('captures what the owner said in a steer', async () => {
    const store = spyStore();
    const call = scriptedModel(
      [use('t', 'run_model')],
      [
        use('p', 'propose_knowledge', {
          kind: 'statement',
          title: 'Gearing ceiling',
          region: 'kuwait-city',
          statement: 'Lenders cap gearing at seventy percent where there is a merchant tail.',
          validUntil: '2027-10-01',
          source: {
            from: 'The owner',
            description: 'Said in a steer',
            format: 'note',
            receivedAt: '2026-10-21',
            quote: 'will not go past 70% gearing on a merchant tail',
          },
        }),
      ],
    );
    const deps = {
      call,
      scenario: defaultInputs(),
      recorded: [] as RecordedCall[],
      messages: [] as ModelMessage[],
      knowledge: { entries: [], client: 'ABC Holdings', at: new Date() },
      propose: store.propose,
    };
    const stepper = makeStepper(deps);
    await stepper({ run: run(), steers: ['The lenders here will not go past 70% gearing on a merchant tail.'] });
    // Filed on the step AFTER the steer, so it is read back from the transcript rather
    // than from the arguments of the step that carried it.
    await stepper({ run: run({ stepCount: 1 }), steers: [] });
    expect(store.filed).toHaveLength(1);
    expect(store.filed[0].kind).toBe('statement');
  });
});
