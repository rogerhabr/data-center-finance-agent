import { newDb } from 'pg-mem';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../../src/engine/defaults.js';
import { SCHEMA } from '../../db.js';
import { createRun, decide, getRun, readEntries, step, type AgentRun } from '../runStore.js';
import { loadSession, saveMessages, saveScenario } from '../session.js';
import { makeStepper, type ModelBlock, type ModelCall } from '../stepper.js';

/**
 * A whole run, end to end, as a conversation.
 *
 * Every other test here exercises one turn. This drives the entire loop the way the
 * product does — store, session, stepper, tools, real engine — across many turns, through
 * a gate and an approval, with the transcript and the scenario reloaded from the database
 * between every step exactly as they will be when each step lands in a different
 * container.
 *
 * It exists because Rodge has never run against the real model, and the failures that
 * waits for are sequencing failures: a transcript that loses a turn, a scenario that does
 * not survive a step, a tool result that never reaches the next request, an approved gate
 * that leaves a tool call open. None of those can be seen one turn at a time.
 *
 * The scripted model replies in the shape the API actually returns — content blocks of
 * type text and tool_use — so the only thing standing between this and a live run is the
 * network.
 */

let pool: Pool;

const text = (t: string): ModelBlock => ({ type: 'text', text: t });
const use = (id: string, name: string, input: Record<string, unknown> = {}): ModelBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
});

/** A model that plays a fixed script, and records what it was sent each turn. */
function script(...turns: ModelBlock[][]): ModelCall & { turns: number; seen: unknown[][] } {
  let i = 0;
  const seen: unknown[][] = [];
  const call = (async (req) => {
    seen.push(JSON.parse(JSON.stringify(req.messages)) as unknown[]);
    const reply = turns[Math.min(i, turns.length - 1)];
    i += 1;
    return { content: reply };
  }) as ModelCall & { turns: number; seen: unknown[][] };
  Object.defineProperty(call, 'turns', { get: () => i });
  call.seen = seen;
  return call;
}

/**
 * Advance the run the way the endpoint does: reload everything, step, persist.
 *
 * Deliberately not a loop over one in-memory session. Carrying the session between steps
 * would hide exactly the class of bug this file is for.
 */
async function advance(run: AgentRun, model: ModelCall): Promise<AgentRun | null> {
  const current = await getRun(pool, run.runId, run.ownerOid);
  if (!current) return null;
  const session = await loadSession(pool, current);
  const before = session.messages.length;
  const result = await step(
    pool,
    run.runId,
    run.ownerOid,
    makeStepper({
      call: model,
      scenario: session.scenario,
      recorded: session.recorded,
      messages: session.messages,
    }),
  );
  if (result.ok) {
    await saveScenario(pool, run.runId, session.scenario);
    await saveMessages(pool, run.runId, session.messages, before);
  }
  return getRun(pool, run.runId, run.ownerOid);
}

const seed = (mode: AgentRun['mode']) =>
  createRun(pool, {
    ownerOid: 'oid',
    ownerEmail: 'a@example.com',
    goal: 'Size the Dubai case and say whether it clears a 1.3 minimum DSCR',
    mode,
    scenario: defaultInputs(),
    stepBudget: 12,
  });

beforeEach(async () => {
  pool = new (newDb().adapters.createPg().Pool)() as unknown as Pool;
  await pool.query(SCHEMA);
});

describe('a whole supervised run', () => {
  it('plans, proposes, waits, applies on approval, and concludes with sourced figures', async () => {
    const run = await seed('supervised');

    const model = script(
      // 1. State the plan.
      [
        text('I will set the density and then check the cover.'),
        use('p1', 'plan', { steps: ['Raise the DLC rack density', 'Run the model', 'Report the cover'] }),
      ],
      // 2. Propose a change. Supervised, so this parks.
      [use('t1', 'set_inputs', { section: 'technical', values: { dlcRackKw: 120 }, why: 'denser racks' })],
      // 3. After approval, compute.
      [use('t2', 'run_model')],
      // 4. Conclude, citing the run.
      [
        use('f1', 'finish', {
          fragments: [
            { text: 'Minimum DSCR is ' },
            { ref: { call: 't2', path: 'minDscr', format: 'ratio' } },
            { text: ' and the equity return is ' },
            { ref: { call: 't2', path: 'equityIrrWithTvPct', format: 'percent' } },
            { text: '.' },
          ],
        }),
      ],
    );

    let state = await advance(run, model);
    expect(state?.status, 'the plan should not stop the run').toBe('running');

    state = await advance(run, model);
    expect(state?.status, 'a change in supervised mode must park').toBe('awaiting_approval');

    // Nothing applied while it waits.
    const waiting = await loadSession(pool, state!);
    expect(waiting.scenario.technical.dlcRackKw).not.toBe(120);

    await decide(pool, run.runId, 'oid', true, 'go on', 'a@example.com');

    state = await advance(run, model);
    expect(state?.status).toBe('running');
    // The approved change landed, and landed once.
    const applied = await loadSession(pool, state!);
    expect(applied.scenario.technical.dlcRackKw).toBe(120);

    state = await advance(run, model);
    expect(state?.status, 'the run should finish on a fully sourced conclusion').toBe('done');

    const entries = await readEntries(pool, run.runId);
    const conclusion = entries
      .map((e) => (e.payload as { conclusion?: string })?.conclusion)
      .find(Boolean);
    expect(conclusion).toContain('Minimum DSCR is');
    // The figures are the engine's, not the model's: they are not in any script above.
    expect(conclusion).toMatch(/\d/);
  });

  /*
   * The transcript has to survive the step boundary intact.
   *
   * Every step reloads it from the database, and a lost or duplicated turn is the kind of
   * fault that does not appear until a real API rejects the message shape — which is the
   * first live run, in front of somebody.
   */
  it('grows the transcript by whole turns and never replays one', async () => {
    const run = await seed('autonomous');
    const model = script([use('t1', 'run_model')], [use('t2', 'run_checks')], [use('t3', 'run_model')]);

    await advance(run, model);
    await advance(run, model);
    await advance(run, model);

    // Each turn must see strictly more history than the last, and never the same twice.
    const lengths = model.seen.map((m) => m.length);
    expect(lengths).toEqual([...lengths].sort((a, b) => a - b));
    expect(new Set(lengths).size).toBe(lengths.length);

    // And the first message is still the goal, not a duplicate of it.
    const last = model.seen[model.seen.length - 1];
    const goals = last.filter(
      (m) => (m as { content?: unknown }).content === run.goal,
    );
    expect(goals).toHaveLength(1);
  });

  /*
   * The shape the API enforces, and the one a scripted model will never complain about.
   *
   * A tool_result may only answer a tool_use that appeared in a preceding assistant turn.
   * Drop the assistant turn and the transcript still grows, still has no duplicates, and
   * still looks fine in every other assertion here — and the first live request fails on
   * message shape. A mutation removing it survived this file until this test existed.
   */
  it('answers every tool result with the assistant turn that asked for it', async () => {
    const run = await seed('autonomous');
    const model = script([use('t1', 'run_model')], [use('t2', 'run_checks')], [use('t3', 'run_model')]);
    await advance(run, model);
    await advance(run, model);
    await advance(run, model);

    const transcript = model.seen[model.seen.length - 1] as Array<{
      role: string;
      content: unknown;
    }>;

    const asked = new Set<string>();
    let answered = 0;
    for (const message of transcript) {
      const blocks = Array.isArray(message.content) ? message.content : [];
      for (const block of blocks as Array<Record<string, unknown>>) {
        if (message.role === 'assistant' && block.type === 'tool_use') {
          asked.add(String(block.id));
        }
        if (message.role === 'user' && block.type === 'tool_result') {
          const id = String(block.tool_use_id);
          expect(asked.has(id), `tool_result ${id} answers a tool_use nobody sent`).toBe(true);
          answered += 1;
        }
      }
    }
    // And the denominator: a transcript with no tool results at all would satisfy the
    // loop above without checking anything.
    expect(answered, 'no tool results in the transcript, so nothing was checked').toBeGreaterThan(0);
    expect(asked.size).toBeGreaterThan(0);
  });

  it('carries every tool result into the next request', async () => {
    const run = await seed('autonomous');
    const model = script([use('t1', 'run_model')], [use('t2', 'run_checks')]);

    await advance(run, model);
    await advance(run, model);

    // The second turn must contain a tool_result answering t1, or the API rejects it.
    const second = JSON.stringify(model.seen[1]);
    expect(second).toContain('tool_result');
    expect(second).toContain('t1');
  });
});

describe('a conclusion the engine cannot support', () => {
  /*
   * The behaviour the whole product rests on, proved across turns rather than in one.
   *
   * The model states a figure it never computed. The run must not finish, the model must
   * be told precisely what was wrong, and it must be able to recover on the next turn.
   */
  it('is refused, explained, and recoverable', async () => {
    const run = await seed('autonomous');
    const model = script(
      [use('t1', 'run_model')],
      // Invents a number in prose.
      [use('f1', 'finish', { fragments: [{ text: 'The DSCR is about 1.42, which is fine.' }] })],
      // Cites a path the engine never produced.
      [use('f2', 'finish', { fragments: [{ text: 'MOIC is ' }, { ref: { call: 't1', path: 'nope' } }] })],
      // Gets it right.
      [
        use('f3', 'finish', {
          fragments: [{ text: 'Minimum DSCR is ' }, { ref: { call: 't1', path: 'minDscr', format: 'ratio' } }],
        }),
      ],
    );

    await advance(run, model);

    let state = await advance(run, model);
    expect(state?.status, 'a figure written in prose must not finish the run').toBe('running');

    state = await advance(run, model);
    expect(state?.status, 'an unresolvable reference must not finish the run either').toBe('running');

    state = await advance(run, model);
    expect(state?.status).toBe('done');

    const entries = await readEntries(pool, run.runId);
    const refusals = entries.filter(
      (e) => (e.payload as { rejected?: string })?.rejected === 'finish',
    );
    expect(refusals, 'both bad conclusions should be recorded').toHaveLength(2);
    // The model was told why, both times, in enough detail to act on.
    expect(JSON.stringify(refusals[0].payload)).toContain('1.42');
    expect(JSON.stringify(refusals[1].payload)).toContain('nope');
  });
});

describe('a run that will not stop', () => {
  it('is ended by the budget rather than running forever', async () => {
    const run = await createRun(pool, {
      ownerOid: 'oid',
      ownerEmail: 'a@example.com',
      goal: 'go round in circles',
      mode: 'autonomous',
      scenario: defaultInputs(),
      stepBudget: 3,
    });
    const model = script([use('t1', 'run_model')]);

    let state: AgentRun | null = null;
    for (let i = 0; i < 6; i += 1) state = await advance(run, model);

    expect(state?.status).toBe('failed');
    expect(state?.failure).toContain('budget');
    expect(state?.stepCount).toBeLessThanOrEqual(3);
  });
});
