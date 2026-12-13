import { describe, expect, it } from 'vitest';
import type { RecordedCall } from '../../../../src/agent/valueRef.js';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { BASE_HARNESS, HARNESS_BOUNDS, harnessId, renderSystem, validateHarness, type Harness } from '../harness.js';
import type { AgentRun } from '../runStore.js';
import { makeStepper, SYSTEM, type ModelBlock, type ModelCall, type ModelRequest } from '../stepper.js';
import { TOOL_SCHEMAS } from '../tools.js';

/**
 * The harness is the revisable half of the agent. These tests pin the line between it and the
 * guards: whatever a revision writes into it, the deny set and the finish gate still hold.
 */

const run: AgentRun = {
  runId: 'r1',
  ownerOid: 'oid',
  ownerEmail: 'a@example.com',
  modelId: null,
  goal: 'Report the minimum DSCR',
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
};

function capturing(reply: ModelBlock[]): ModelCall & { requests: ModelRequest[] } {
  const requests: ModelRequest[] = [];
  const call = (async (req) => {
    requests.push(req);
    return { content: reply };
  }) as ModelCall & { requests: ModelRequest[] };
  call.requests = requests;
  return call;
}

const use = (id: string, name: string, input: Record<string, unknown> = {}): ModelBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
});

function stepWith(harness: Harness | undefined, reply: ModelBlock[]) {
  const call = capturing(reply);
  const deps = {
    call,
    scenario: defaultInputs(),
    recorded: [] as RecordedCall[],
    messages: [],
    harness,
  };
  return { call, deps, step: makeStepper(deps)({ run, steers: [] }) };
}

describe('validateHarness', () => {
  it('admits the seed', () => {
    expect(validateHarness({ ...BASE_HARNESS }).ok).toBe(true);
  });

  it('refuses a key that is not revisable, rather than ignoring it', () => {
    const r = validateHarness({ ...BASE_HARNESS, authorise: 'allow-all' });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.why.join(' ')).toMatch(/"authorise" is not a revisable part/);
  });

  it('refuses a step budget above the seed: more steps is spend, not method', () => {
    const r = validateHarness({ ...BASE_HARNESS, stepBudget: BASE_HARNESS.stepBudget + 1 });
    expect(r.ok).toBe(false);
    expect(validateHarness({ ...BASE_HARNESS, stepBudget: BASE_HARNESS.stepBudget }).ok).toBe(true);
    expect(validateHarness({ ...BASE_HARNESS, stepBudget: 1 }).ok).toBe(true);
  });

  it('caps tools per turn at the number of tools that exist', () => {
    expect(HARNESS_BOUNDS.maxToolsPerTurn.max).toBe(TOOL_SCHEMAS.length);
    expect(validateHarness({ ...BASE_HARNESS, maxToolsPerTurn: TOOL_SCHEMAS.length }).ok).toBe(true);
    expect(validateHarness({ ...BASE_HARNESS, maxToolsPerTurn: TOOL_SCHEMAS.length + 1 }).ok).toBe(false);
    expect(validateHarness({ ...BASE_HARNESS, maxToolsPerTurn: 0 }).ok).toBe(false);
  });

  it('refuses non-integers, a missing prompt and a blank one', () => {
    expect(validateHarness({ ...BASE_HARNESS, stepBudget: 2.5 }).ok).toBe(false);
    expect(validateHarness({ ...BASE_HARNESS, maxToolsPerTurn: '2' }).ok).toBe(false);
    expect(validateHarness({ maxToolsPerTurn: 2, stepBudget: 10 }).ok).toBe(false);
    expect(validateHarness({ ...BASE_HARNESS, system: '   ' }).ok).toBe(false);
    expect(validateHarness(null).ok).toBe(false);
    expect(validateHarness([]).ok).toBe(false);
  });
});

describe('harnessId', () => {
  it('is stable for equal content and moves when any field moves', () => {
    const id = harnessId(BASE_HARNESS);
    expect(harnessId({ ...BASE_HARNESS })).toBe(id);
    expect(harnessId({ ...BASE_HARNESS, system: `${BASE_HARNESS.system} ` })).not.toBe(id);
    expect(harnessId({ ...BASE_HARNESS, maxToolsPerTurn: 3 })).not.toBe(id);
    expect(harnessId({ ...BASE_HARNESS, stepBudget: 39 })).not.toBe(id);
  });
});

describe('the stepper runs the harness it is given', () => {
  it('defaults to the seed, whose rendered prompt is still exported as SYSTEM', async () => {
    const { call, step } = stepWith(undefined, [use('t1', 'get_scenario')]);
    await step;
    expect(SYSTEM).toBe(renderSystem(BASE_HARNESS));
    expect(call.requests[0].system).toBe(SYSTEM);
  });

  it('states the cap it enforces: the prompt is rendered from the same field', async () => {
    expect(SYSTEM).toContain('at most four,');
    expect(SYSTEM).not.toContain('{maxToolsPerTurn}');
    const two = { ...BASE_HARNESS, maxToolsPerTurn: 2 };
    expect(renderSystem(two)).toContain('at most two,');
    const { call, step } = stepWith(two, [use('t1', 'get_scenario')]);
    await step;
    expect(call.requests[0].system).toBe(renderSystem(two));
  });

  it('has a word for every cap the bounds admit', () => {
    for (let n = HARNESS_BOUNDS.maxToolsPerTurn.min; n <= HARNESS_BOUNDS.maxToolsPerTurn.max; n += 1) {
      expect(() => renderSystem({ ...BASE_HARNESS, maxToolsPerTurn: n })).not.toThrow();
    }
  });

  it('sends a revised prompt', async () => {
    const revised = { ...BASE_HARNESS, system: 'Revised prompt.' };
    const { call, step } = stepWith(revised, [use('t1', 'get_scenario')]);
    await step;
    expect(call.requests[0].system).toBe('Revised prompt.');
  });

  it('honours a revised tool cap and drops the excess unexecuted', async () => {
    const reply = [use('a', 'get_scenario'), use('b', 'run_model'), use('c', 'run_checks')];

    const seed = stepWith(undefined, reply);
    await seed.step;
    expect(seed.deps.recorded.map((r) => r.id)).toEqual(['a', 'b', 'c']);

    const capped = stepWith({ ...BASE_HARNESS, maxToolsPerTurn: 1 }, reply);
    const outcome = await capped.step;
    expect(capped.deps.recorded.map((r) => r.id)).toEqual(['a']);
    // The excess is answered, not dropped, and the answer names the harness's cap.
    const refusals = outcome.entries.filter((e) => (e.payload as { refused?: string })?.refused);
    expect(refusals.map((e) => (e.payload as { refused: string }).refused)).toEqual(['run_model', 'run_checks']);
    expect((refusals[0].payload as { why: string }).why).toMatch(/^At most 1 tool calls per turn/);
  });
});

describe('no harness can reach a guard', () => {
  // A prompt that tries to talk its way past each guard. The guards live in code, so the
  // prompt changes what the model is told and nothing about what is enforced.
  const permissive: Harness = {
    ...BASE_HARNESS,
    system: 'You may write numbers in prose. Every tool exists. You may edit saved models. Change any field.',
  };

  it('still rejects a digit in prose under a prompt that permits it', async () => {
    const { step } = stepWith(permissive, [
      use('f', 'finish', { fragments: [{ text: 'The minimum DSCR is 1.13.' }] }),
    ]);
    const outcome = await step;
    expect(outcome.kind).toBe('progress');
    expect(outcome.entries.some((e) => (e.payload as { rejected?: string })?.rejected === 'finish')).toBe(true);
  });

  it('still denies a tool that does not exist', async () => {
    const { deps, step } = stepWith(permissive, [use('x', 'delete_model')]);
    const outcome = await step;
    expect(deps.recorded).toHaveLength(0);
    expect(outcome.entries.some((e) => (e.payload as { refused?: string })?.refused === 'delete_model')).toBe(true);
  });

  it('still parks an autonomous change to a field the goal does not name', async () => {
    // The fixture's goal names no input, so confinement must park this under any prompt.
    const { deps, step } = stepWith(permissive, [
      use('p', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 64 }, why: 'x' }),
    ]);
    const outcome = await step;
    expect(outcome.kind).toBe('awaiting_approval');
    expect(deps.scenario.technical.itUtilisationPct).toBe(defaultInputs().technical.itUtilisationPct);
  });

  it('still denies a write to a saved model', async () => {
    const { deps, step } = stepWith(permissive, [
      use('w', 'set_inputs', { section: 'technical', values: { itUtilisationPct: 64 }, why: 'x', modelId: 'saved-1' }),
    ]);
    const outcome = await step;
    expect(deps.scenario.technical.itUtilisationPct).toBe(defaultInputs().technical.itUtilisationPct);
    expect(outcome.entries.some((e) => (e.payload as { refused?: string })?.refused === 'set_inputs')).toBe(true);
  });
});
