import type { Pool } from 'pg';
import type { VercelRequest, VercelResponse } from '@vercel/node';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { freshPool } from '../../_lib/__tests__/support/testPool.js';
import type { ModelBlock, ModelReply } from '../../_lib/agent/stepper.js';

/**
 * A knowledge proposal through the whole route, from an HTTP request to a row in the
 * review queue.
 *
 * The unit tests cover the proposal's rules and the stepper's handling of it. What only
 * this can show is the wiring between them: that the route hands the stepper somewhere to
 * file, that the case and its client come from the run and from an access check rather
 * than from the request, and that what lands is `submitted` — so the owner's next step
 * cannot use it. Those are four separate pieces of plumbing, each of which typechecks
 * perfectly while doing nothing.
 *
 * The model is the only thing stubbed. The database is real SQL on the real DDL, the
 * route is the deployed handler, and the engine is the engine.
 */

const state = vi.hoisted(() => ({
  pool: null as unknown as Pool,
  principal: null as unknown,
  replies: [] as ModelBlock[][],
}));

vi.mock('../../_lib/db.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/db.js')>('../../_lib/db.js');
  return { ...actual, db: () => state.pool, ensureSchema: async () => undefined };
});
vi.mock('../../_lib/auth.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/auth.js')>('../../_lib/auth.js');
  return { ...actual, authenticate: async () => state.principal };
});
/*
 * The model, and nothing else. It replies with the blocks the test scripted, in order,
 * which is what makes "the agent proposed an entry" a fact about the stepper and the route
 * rather than about what a model said that day.
 */
vi.mock('../../_lib/agent/anthropic.js', async () => {
  const actual = await vi.importActual<typeof import('../../_lib/agent/anthropic.js')>('../../_lib/agent/anthropic.js');
  let i = 0;
  return {
    ...actual,
    anthropicCall: () => async (): Promise<ModelReply> => ({ content: state.replies[Math.min(i++, state.replies.length - 1)] ?? [] }),
  };
});

const { default: route } = await import('../[action].js');
const { list, decide } = await import('../../_lib/knowledge/store.js');
const { runKnowledge } = await import('../../_lib/knowledge/run.js');

const OWNER = { oid: 'o-abc', email: 'abc@gdh', name: 'A', isAdmin: false };
const APPROVER = { email: 'roger@gdh', isApprover: true };

const GOAL = 'Price the Kuwait hall. MEW have quoted us 0.0165 USD per kWh for the large-load tariff, fixed to 2028.';

const PROPOSAL = {
  kind: 'figure',
  title: 'MEW large-load tariff',
  region: 'kuwait-city',
  path: 'energy.tariffUsdPerKwh',
  value: 0.0165,
  unit: 'USD per kWh',
  validUntil: '2030-01-01',
  source: {
    from: 'MEW, via the owner',
    description: 'Quoted in the run goal',
    format: 'note',
    receivedAt: '2026-10-21',
    quote: 'MEW have quoted us 0.0165 USD per kWh for the large-load tariff',
  },
};

/** One HTTP call into the real route, returning what it would have sent. */
async function call(method: string, action: string, body?: unknown, query: Record<string, string> = {}) {
  const out = { status: 0, body: {} as Record<string, unknown> };
  const res = {
    status(code: number) { out.status = code; return this; },
    setHeader() { return this; },
    send(payload: string) { out.body = JSON.parse(payload); return this; },
  } as unknown as VercelResponse;
  await route({ method, query: { action, ...query }, headers: {}, body } as unknown as VercelRequest, res);
  return out;
}

const startRun = async (modelId: string | null) =>
  (await call('POST', 'runs', { goal: GOAL, mode: 'autonomous', modelId })).body.run as { runId: string };

beforeEach(async () => {
  process.env.ANTHROPIC_API_KEY = 'test-key-not-used';
  state.pool = await freshPool();
  state.principal = OWNER;
  state.replies = [];
  await state.pool.query(
    `INSERT INTO models (id, owner_oid, owner_email, name, inputs, client) VALUES ('m-abc', 'o-abc', 'abc@gdh', 'A', '{}', 'ABC Holdings')`,
  );
});

describe('the agent proposes, through the route', () => {
  it('files what the owner said, scoped to the case, waiting for a person', async () => {
    state.replies = [[{ type: 'tool_use', id: 'p1', name: 'propose_knowledge', input: PROPOSAL }]];
    const run = await startRun('m-abc');

    const stepped = await call('POST', 'step', {}, { run: run.runId });
    expect(stepped.status).toBe(200);

    const queue = await list(state.pool, { client: null, isApprover: true });
    expect(queue).toHaveLength(1);
    const [entry] = queue;
    expect(entry.status).toBe('submitted');
    expect(entry.value).toBe(0.0165);
    // Forced by the route from the case, not read from the tool arguments.
    expect(entry.scope).toEqual({ kind: 'client', client: 'abc holdings' });
    expect(entry.origin).toEqual({ kind: 'case', modelId: 'm-abc' });
    expect(entry.basis).toBe('estimated');
    // Says a model wrote it, and which run, so the approver is not misled.
    expect(entry.submittedBy).toMatch(/agent/);
    expect(entry.submittedBy).toContain(run.runId);

    // The step's own log says so too, which is what the owner watching the run sees.
    const read = await call('GET', 'run', undefined, { run: run.runId });
    expect(JSON.stringify(read.body)).toMatch(/until a person approves it/);
  });

  /*
   * The whole promise of the design, end to end: proposing is not using. The run that
   * filed it does not get it back on its next step, and nothing does until an approver
   * approves — at which point the case picks it up through the ordinary path.
   */
  it('is used by nothing until it is approved, and then by the case', async () => {
    state.replies = [[{ type: 'tool_use', id: 'p1', name: 'propose_knowledge', input: PROPOSAL }]];
    const run = await startRun('m-abc');
    await call('POST', 'step', {}, { run: run.runId });

    const at = new Date('2026-10-21T12:00:00Z');
    const before = await runKnowledge(state.pool, OWNER as never, 'm-abc', at);
    expect(before.entries).toEqual([]);

    const [entry] = await list(state.pool, { client: null, isApprover: true });
    await decide(state.pool, APPROVER, entry.id, 'approve', at);

    const after = await runKnowledge(state.pool, OWNER as never, 'm-abc', at);
    expect(after.entries.map((e) => e.value)).toEqual([0.0165]);
    expect(after.client).toBe('ABC Holdings');
  });

  it('refuses a figure the model made up, and the run carries on', async () => {
    state.replies = [
      [
        {
          type: 'tool_use',
          id: 'p1',
          name: 'propose_knowledge',
          // A citation that looks like a citation, for a passage nobody in this run wrote.
          input: {
            ...PROPOSAL,
            value: 0.029,
            source: { ...PROPOSAL.source, from: 'Kahramaa schedule', quote: 'Industrial consumers are charged 0.029 USD per kWh under the 2026 schedule' },
          },
        },
      ],
    ];
    const run = await startRun('m-abc');

    const stepped = await call('POST', 'step', {}, { run: run.runId });
    expect(stepped.status).toBe(200);
    expect((stepped.body.run as { status: string }).status).toBe('running');
    expect(await list(state.pool, { client: null, isApprover: true })).toEqual([]);
    expect(JSON.stringify(stepped.body)).toMatch(/not in anything a person wrote/);
  });

  it('has nowhere to file from a case with no client, and says so instead of sharing it', async () => {
    await state.pool.query(`UPDATE models SET client = NULL WHERE id = 'm-abc'`);
    state.replies = [[{ type: 'tool_use', id: 'p1', name: 'propose_knowledge', input: PROPOSAL }]];
    const run = await startRun('m-abc');

    await call('POST', 'step', {}, { run: run.runId });
    expect(await list(state.pool, { client: null, isApprover: true })).toEqual([]);
  });

  it('has nowhere to file from a run on no case at all', async () => {
    state.replies = [[{ type: 'tool_use', id: 'p1', name: 'propose_knowledge', input: PROPOSAL }]];
    const run = await startRun(null);

    await call('POST', 'step', {}, { run: run.runId });
    expect(await list(state.pool, { client: null, isApprover: true })).toEqual([]);
  });

  /*
   * The control on every assertion above: the same route, the same step path, a tool that
   * is not this one. Without it a route that had stopped running tools at all would pass
   * the four refusal cases.
   */
  it('still runs the engine on the same path', async () => {
    state.replies = [[{ type: 'tool_use', id: 'r1', name: 'run_model', input: {} }]];
    const run = await startRun('m-abc');

    const stepped = await call('POST', 'step', {}, { run: run.runId });
    expect(stepped.status).toBe(200);
    const entries = stepped.body.entries as Array<{ kind: string; payload: Record<string, unknown> }>;
    const result = entries.find((e) => e.kind === 'tool_result');
    expect(result?.payload.tool).toBe('run_model');
    expect(result?.payload.ok).toBe(true);
    /*
     * And it is the engine's own result, not merely a successful call. Asserting ok alone
     * let a mutant that replaced every tool result with an empty object pass this control,
     * which would have left the four refusals above resting on nothing.
     */
    const model = result?.payload.result as { architecture?: { deployment?: { totalItKw?: number } }; periods?: unknown[] };
    expect(model.architecture?.deployment?.totalItKw).toBeGreaterThan(0);
    expect(model.periods?.length).toBeGreaterThan(0);
  });
});
