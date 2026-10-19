import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { SCHEMA } from '../../db.js';
import {
  applyApproved,
  loadMessages,
  loadSession,
  pendingApproval,
  recordedFrom,
  saveMessages,
  saveScenario,
  type Session,
} from '../session.js';
import {
  appendEntries,
  createRun,
  decide,
  getRun,
  readEntries,
  step,
  type AgentRun,
  type StepOutcome,
  type Stepper,
} from '../runStore.js';
import { freshScenario } from '../tools.js';

/**
 * What survives between two steps that run in different containers.
 *
 * The case worth most attention is the approved gate. Approving sets the run back to
 * queued and deliberately applies nothing, so two things still have to happen before the
 * next model call: the tool has to run, and the transcript has to receive a result for
 * the tool_use it is still holding open. Miss the second and the run does not degrade —
 * the API rejects an assistant turn with an unanswered tool_use and the run stops dead.
 */

let pool: Pool;

const seed = (over: Record<string, unknown> = {}): Promise<AgentRun> =>
  createRun(pool, {
    ownerOid: 'oid',
    ownerEmail: 'a@example.com',
    goal: 'size it',
    mode: 'supervised',
    ...over,
  });

const parkedEntry = (toolUseId: string) => ({
  kind: 'approval_request' as const,
  payload: {
    tool: 'set_inputs',
    args: { section: 'technical', values: { itUtilisationPct: 61 }, why: 'tighter' },
    toolUseId,
  },
});

beforeEach(async () => {
  pool = new (newDb().adapters.createPg().Pool)() as unknown as Pool;
  await pool.query(SCHEMA);
});

describe('the transcript', () => {
  it('round-trips through the database', async () => {
    const run = await seed();
    const messages = [
      { role: 'user' as const, content: 'size it' },
      { role: 'assistant' as const, content: [{ type: 'text', text: 'looking' }] },
    ];
    await saveMessages(pool, run.runId, messages, 0);
    expect(await loadMessages(pool, run.runId)).toEqual(messages);
  });

  it('appends only what is new, rather than duplicating every earlier turn', async () => {
    const run = await seed();
    const messages = [{ role: 'user' as const, content: 'one' }];
    await saveMessages(pool, run.runId, messages, 0);
    messages.push({ role: 'user' as const, content: 'two' });
    const wrote = await saveMessages(pool, run.runId, messages, 1);
    expect(wrote).toBe(1);
    expect(await loadMessages(pool, run.runId)).toHaveLength(2);
  });
});

describe('the scenario', () => {
  it('survives a step boundary', async () => {
    const run = await seed();
    const scenario = freshScenario();
    scenario.technical.itUtilisationPct = 73;
    await saveScenario(pool, run.runId, scenario);
    const reloaded = await getRun(pool, run.runId, 'oid');
    expect((reloaded?.scenario as typeof scenario).technical.itUtilisationPct).toBe(73);
  });

  it('starts fresh when a run was created without one', async () => {
    const run = await seed();
    const session = await loadSession(pool, run);
    expect(session.scenario.technical).toBeDefined();
  });
});

describe('what a statement may cite', () => {
  it('is derived from the entry log, not from memory', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      { kind: 'tool_result', uuid: 'call_a:result', payload: { tool: 'run_model', result: { x: 1 } } },
      { kind: 'note', uuid: 'n1', payload: { said: 'hello' } },
    ]);
    const recorded = recordedFrom(await readEntries(pool, run.runId));
    expect(recorded).toHaveLength(1);
    // The ref cites the tool_use id, so the ":result" suffix must come off.
    expect(recorded[0].id).toBe('call_a');
    expect(recorded[0].result).toEqual({ x: 1 });
  });

  it('ignores entries that are not tool results', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      { kind: 'tool_call', uuid: 'c1', payload: { tool: 'run_model' } },
      { kind: 'error', uuid: 'e1', payload: { refused: 'x' } },
    ]);
    expect(recordedFrom(await readEntries(pool, run.runId))).toHaveLength(0);
  });
});

describe('an approved gate', () => {
  it('is pending once approved and not before', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [parkedEntry('t9')]);
    expect(pendingApproval(await readEntries(pool, run.runId))).toBeNull();

    await appendEntries(pool, run.runId, 1, [
      { kind: 'approval', uuid: 'a1', payload: { approved: true } },
    ]);
    expect(pendingApproval(await readEntries(pool, run.runId))?.toolUseId).toBe('t9');
  });

  it('is not pending when it was rejected', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      parkedEntry('t9'),
      { kind: 'approval', uuid: 'a1', payload: { approved: false } },
    ]);
    expect(pendingApproval(await readEntries(pool, run.runId))).toBeNull();
  });

  it('stops being pending once it has been applied', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      parkedEntry('t9'),
      { kind: 'approval', uuid: 'a1', payload: { approved: true } },
      { kind: 'tool_result', uuid: 't9:result', payload: { tool: 'set_inputs', result: {} } },
    ]);
    expect(pendingApproval(await readEntries(pool, run.runId))).toBeNull();
  });

  it('tracks the latest gate, not the first', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      parkedEntry('t1'),
      { kind: 'approval', uuid: 'a1', payload: { approved: true } },
      { kind: 'tool_result', uuid: 't1:result', payload: { tool: 'set_inputs', result: {} } },
      parkedEntry('t2'),
      { kind: 'approval', uuid: 'a2', payload: { approved: true } },
    ]);
    expect(pendingApproval(await readEntries(pool, run.runId))?.toolUseId).toBe('t2');
  });

  /*
   * Two gates where the first was never settled.
   *
   * The existing "latest gate" case lets the first one be applied before the second
   * opens, so a scan that stopped at the first gate would still reach the second and the
   * test would not notice. This is the shape that separates them: an abandoned gate
   * followed by a live one. A mutation keeping only the first survived until this existed.
   */
  it('tracks the newest gate even when an earlier one was never settled', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      parkedEntry('t_abandoned'),
      parkedEntry('t_live'),
      { kind: 'approval', uuid: 'a1', payload: { approved: true } },
    ]);
    expect(pendingApproval(await readEntries(pool, run.runId))?.toolUseId).toBe('t_live');
  });

  it('applies the change and closes the open tool call', async () => {
    const run = await seed();
    const session: Session = { scenario: freshScenario(), messages: [], recorded: [] };
    const before = session.scenario.technical.itUtilisationPct;

    await applyApproved(pool, run, session, {
      toolUseId: 't9',
      tool: 'set_inputs',
      args: { section: 'technical', values: { itUtilisationPct: 61 }, why: 'tighter' },
    });

    expect(session.scenario.technical.itUtilisationPct).toBe(61);
    expect(session.scenario.technical.itUtilisationPct).not.toBe(before);
    // The transcript must carry a result for the tool_use the model still holds open.
    expect(JSON.stringify(session.messages)).toContain('tool_result');
    expect(JSON.stringify(session.messages)).toContain('t9');
    expect(session.recorded.map((c) => c.id)).toContain('t9');
  });

  it('is settled exactly once, however many times a step is replayed', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      parkedEntry('t9'),
      { kind: 'approval', uuid: 'a1', payload: { approved: true } },
    ]);

    const first = await loadSession(pool, run);
    expect(first.scenario.technical.itUtilisationPct).toBe(61);

    // A second load must not apply it again, which the entry log settles rather than a
    // flag: the result it wrote is itself the record that it is done.
    const reloaded = await getRun(pool, run.runId, 'oid');
    const second = await loadSession(pool, reloaded ?? run);
    expect(pendingApproval(await readEntries(pool, run.runId))).toBeNull();
    expect(second.recorded.filter((c) => c.id === 't9')).toHaveLength(1);
  });
});

describe('end to end across a gate', () => {
  const asking: Stepper = async () => ({
    kind: 'awaiting_approval',
    entries: [parkedEntry('gate_1')],
  });
  const finishing: Stepper = async (): Promise<StepOutcome> => ({ kind: 'done', entries: [] });

  it('parks, waits for a person, then applies on the next step', async () => {
    const run = await seed({ mode: 'supervised' });

    const parkedStep = await step(pool, run.runId, 'oid', asking);
    expect(parkedStep.ok && parkedStep.run.status).toBe('awaiting_approval');

    // Nothing applied while it waits.
    const waiting = await getRun(pool, run.runId, 'oid');
    const session = await loadSession(pool, waiting!);
    expect(session.scenario.technical.itUtilisationPct).not.toBe(61);

    await decide(pool, run.runId, 'oid', true, 'fine', 'a@example.com');

    const resumed = await getRun(pool, run.runId, 'oid');
    const after = await loadSession(pool, resumed!);
    expect(after.scenario.technical.itUtilisationPct).toBe(61);

    const done = await step(pool, run.runId, 'oid', finishing);
    expect(done.ok && done.run.status).toBe('done');
  });

  it('applies nothing when the gate is rejected', async () => {
    const run = await seed({ mode: 'supervised' });
    await step(pool, run.runId, 'oid', asking);
    await decide(pool, run.runId, 'oid', false, 'no', 'a@example.com');

    const rejected = await getRun(pool, run.runId, 'oid');
    expect(rejected?.status).toBe('cancelled');
    const session = await loadSession(pool, rejected!);
    expect(session.scenario.technical.itUtilisationPct).not.toBe(61);
  });
});
