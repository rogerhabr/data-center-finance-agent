import { DATABASE_ENGINE, freshPool } from '../../__tests__/support/testPool.js';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  appendEntries,
  cancel,
  claim,
  createRun,
  decide,
  getRun,
  isTerminal,
  listRuns,
  queueSteer,
  readEntries,
  step,
  type AgentRun,
  type StepOutcome,
  type Stepper,
} from '../runStore.js';

/**
 * These run against a real SQL engine, not a recording mock.
 *
 * The properties worth testing here are properties of the statements — that a
 * unique index actually rejects a duplicate, that a guarded UPDATE matches no
 * row when the guard fails — and a mock that returns whatever it was told
 * cannot test any of them. pg-mem executes the SQL.
 *
 * Its one divergence from Postgres was found while writing this and the store
 * was changed rather than the test: `ON CONFLICT DO NOTHING` reports rowCount 1
 * for a row it did not write, while correctly storing nothing. The store now
 * counts `RETURNING` rows, which both engines agree on, and the dedup test
 * below asserts against the table contents as well as the returned count so a
 * disagreement cannot hide.
 */


let pool: Pool;

/** A stepper that returns exactly what the test tells it to, recording calls. */
function scripted(...outcomes: StepOutcome[]): Stepper & { calls: string[][] } {
  let i = 0;
  const calls: string[][] = [];
  const fn = (async (ctx) => {
    calls.push(ctx.steers);
    return outcomes[Math.min(i++, outcomes.length - 1)];
  }) as Stepper & { calls: string[][] };
  fn.calls = calls;
  return fn;
}

const progress: StepOutcome = { kind: 'progress', entries: [{ kind: 'note', payload: { n: 1 } }] };

async function seed(overrides: Partial<Parameters<typeof createRun>[1]> = {}): Promise<AgentRun> {
  return createRun(pool, {
    ownerOid: 'oid-1',
    ownerEmail: 'a@example.com',
    goal: 'Size the Dubai case',
    mode: 'supervised',
    ...overrides,
  });
}

beforeEach(async () => {
  pool = await freshPool();
});

describe('creating and reading a run', () => {
  it('starts queued, unstepped, and owned', async () => {
    const run = await seed();
    expect(run.status).toBe('queued');
    expect(run.stepCount).toBe(0);
    expect(run.ownerOid).toBe('oid-1');
    expect(run.stepBudget).toBeGreaterThan(0);
  });

  it('is invisible to anyone else', async () => {
    const run = await seed();
    expect(await getRun(pool, run.runId, 'oid-1')).not.toBeNull();
    expect(await getRun(pool, run.runId, 'someone-else')).toBeNull();
    expect(await listRuns(pool, 'someone-else')).toHaveLength(0);
  });

  it('refuses a budget below one rather than accepting a run that cannot step', async () => {
    const run = await seed({ stepBudget: 0 });
    expect(run.stepBudget).toBe(1);
  });
});

describe('the append-only entry log', () => {
  it('drops a replayed entry instead of writing it twice', async () => {
    const run = await seed();
    const uuid = 'fixed-uuid';
    await appendEntries(pool, run.runId, 1, [{ kind: 'note', payload: { a: 1 }, uuid }]);
    await appendEntries(pool, run.runId, 1, [{ kind: 'note', payload: { a: 1 }, uuid }]);
    // The table is the claim that matters, and it is the one this engine gets
    // right: the unique index rejected the replay. A step that times out after
    // writing can therefore be retried without corrupting the log, which is the
    // whole reason the uuid is there.
    expect(await readEntries(pool, run.runId)).toHaveLength(1);
  });

  /*
   * The dedup count, and a real divergence between the two engines.
   *
   * Postgres returns no row from `INSERT ... ON CONFLICT DO NOTHING RETURNING`
   * when the row conflicts, so a replay reports nothing written — which is the
   * behaviour `appendEntries` means by its return value. pg-mem returns a row
   * and reports rowCount 1, while correctly storing nothing.
   *
   * This used to assert pg-mem's number and say that checking Postgres' needed
   * a real server CI has not got. It is now checked on both: `npm run test:pg`
   * with POSTGRES_TEST_URL set runs this file against a real PostgreSQL and
   * takes the first branch. So the count is verified where it is verifiable,
   * and the emulator's divergence is pinned rather than mistaken for Postgres.
   */
  it('reports what it actually wrote when an entry is replayed', async () => {
    const run = await seed();
    const uuid = 'divergence-probe';
    await appendEntries(pool, run.runId, 1, [{ kind: 'note', payload: {}, uuid }]);
    const reported = await appendEntries(pool, run.runId, 1, [{ kind: 'note', payload: {}, uuid }]);
    if (DATABASE_ENGINE === 'postgres') {
      expect(reported, 'a conflicting insert writes nothing and must report nothing').toBe(0);
    } else {
      expect(
        reported,
        'pg-mem appears to have been fixed — if so, drop this branch and assert 0 on both',
      ).toBe(1);
    }
    // True on both engines, and the claim that matters: the replay was not stored.
    expect(await readEntries(pool, run.runId)).toHaveLength(1);
  });

  it('keeps entries from different runs apart even on the same uuid', async () => {
    const a = await seed();
    const b = await seed();
    await appendEntries(pool, a.runId, 1, [{ kind: 'note', payload: {}, uuid: 'shared' }]);
    const wrote = await appendEntries(pool, b.runId, 1, [{ kind: 'note', payload: {}, uuid: 'shared' }]);
    expect(wrote).toBe(1);
  });

  it('reads incrementally from a cursor', async () => {
    const run = await seed();
    await appendEntries(pool, run.runId, 1, [
      { kind: 'note', payload: { i: 1 } },
      { kind: 'note', payload: { i: 2 } },
    ]);
    const all = await readEntries(pool, run.runId);
    expect(all).toHaveLength(2);
    expect(await readEntries(pool, run.runId, all[0].seq)).toHaveLength(1);
    expect(await readEntries(pool, run.runId, all[1].seq)).toHaveLength(0);
  });
});

describe('the lease', () => {
  it('lets one claimer in and turns the second away', async () => {
    const run = await seed();
    expect(await claim(pool, run.runId)).not.toBeNull();
    expect(await claim(pool, run.runId)).toBeNull();
  });

  it('becomes claimable again once it has expired', async () => {
    const run = await seed();
    expect(await claim(pool, run.runId, 1_000)).not.toBeNull();
    await pool.query(`UPDATE agent_runs SET lease_until = now() - interval '1 hour'`);
    expect(await claim(pool, run.runId)).not.toBeNull();
  });

  it('never claims a terminal run', async () => {
    const run = await seed();
    await cancel(pool, run.runId, 'oid-1', 'stopped');
    expect(await claim(pool, run.runId)).toBeNull();
  });
});

describe('stepping', () => {
  it('advances one step and records what the step produced', async () => {
    const run = await seed();
    const result = await step(pool, run.runId, 'oid-1', scripted(progress));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.run.stepCount).toBe(1);
    expect(result.run.status).toBe('running');
    expect(await readEntries(pool, run.runId)).toHaveLength(1);
  });

  it('releases the lease, so the next step can proceed', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted(progress));
    const second = await step(pool, run.runId, 'oid-1', scripted(progress));
    expect(second.ok).toBe(true);
    if (second.ok) expect(second.run.stepCount).toBe(2);
  });

  it('refuses to step a run owned by someone else', async () => {
    const run = await seed();
    const result = await step(pool, run.runId, 'intruder', scripted(progress));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('not_found');
  });

  it('refuses to step a finished run', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted({ kind: 'done', entries: [] }));
    const again = await step(pool, run.runId, 'oid-1', scripted(progress));
    expect(again.ok).toBe(false);
    if (!again.ok) expect(again.reason).toBe('terminal');
  });

  it('reports busy rather than running twice when the lease is held', async () => {
    const run = await seed();
    await claim(pool, run.runId);
    const result = await step(pool, run.runId, 'oid-1', scripted(progress));
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.reason).toBe('busy');
  });

  /*
   * The stale commit: a step whose lease expires while it is still thinking.
   *
   * The platform pauses a function, the lease runs out, a cron tick claims the
   * run and starts its own step — and then the first one wakes up and tries to
   * write. Without the lease_token guard on the commit it would overwrite work
   * it never saw, and the run would silently lose a step. Nothing else in this
   * file reaches that path: a mutation removing the guard survived the whole
   * suite until this test existed.
   */
  it('refuses to commit a step whose lease was taken while it ran', async () => {
    const run = await seed();
    const thief: Stepper = async () => {
      // Expire this step's lease and let someone else claim the run, exactly as
      // a paused function and a cron tick would between them.
      await pool.query(`UPDATE agent_runs SET lease_until = now() - interval '1 hour'`);
      const stolen = await claim(pool, run.runId);
      expect(stolen, 'the test needs the lease to actually change hands').not.toBeNull();
      return progress;
    };

    const result = await step(pool, run.runId, 'oid-1', thief);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.reason).toBe('busy');

    // The decisive assertion: the stale step did not advance the counter.
    const after = await getRun(pool, run.runId, 'oid-1');
    expect(after?.stepCount).toBe(0);
  });

  // A thrown stepper must not leave the run claimed forever. This is the case
  // that wedges a queue in production if it is wrong.
  it('turns a thrown step into a recorded failure and frees the run', async () => {
    const run = await seed();
    const boom: Stepper = async () => {
      throw new Error('the model fell over');
    };
    const result = await step(pool, run.runId, 'oid-1', boom);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.run.status).toBe('failed');
    expect(result.run.failure).toContain('the model fell over');
    const after = await getRun(pool, run.runId, 'oid-1');
    expect(after?.status).toBe('failed');
  });

  /*
   * The reason must also reach somebody who can act on it.
   *
   * It went to the database and the reader's ledger and nowhere else, so seven days of this
   * project's production runtime errors held one pg SSL warning and no trace of a failed run
   * at all - which is why a live report of "the run stopped on an error" could not be
   * investigated after the fact. The sibling model-reply paths have logged their unusable
   * replies all along.
   */
  it('says on the server why a step threw, so a live failure can be investigated later', async () => {
    const run = await seed();
    const said: string[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...parts: unknown[]) => {
      said.push(parts.map(String).join(' '));
    });
    try {
      const boom: Stepper = async () => {
        throw new Error('the model fell over');
      };
      await step(pool, run.runId, 'oid-1', boom);
    } finally {
      spy.mockRestore();
    }
    /* The message, so the cause is readable, and the run id, so it can be correlated. */
    expect(said.some((line) => line.includes('the model fell over'))).toBe(true);
    expect(said.some((line) => line.includes(run.runId))).toBe(true);
  });
});

describe('the step budget', () => {
  it('is enforced, and exhaustion is a failure rather than a quiet stop', async () => {
    const run = await seed({ stepBudget: 2 });
    await step(pool, run.runId, 'oid-1', scripted(progress));
    await step(pool, run.runId, 'oid-1', scripted(progress));
    const third = await step(pool, run.runId, 'oid-1', scripted(progress));

    expect(third.ok).toBe(false);
    if (third.ok) return;
    expect(third.reason).toBe('budget_exhausted');
    // Not 'done'. A run that was told to do something and stopped early has not
    // succeeded, and recording it as success would hide every runaway.
    expect(third.run?.status).toBe('failed');
    expect(third.run?.failure).toContain('budget');
  });

  it('does not run the stepper once the budget is gone', async () => {
    const run = await seed({ stepBudget: 1 });
    await step(pool, run.runId, 'oid-1', scripted(progress));
    const stepper = scripted(progress);
    await step(pool, run.runId, 'oid-1', stepper);
    expect(stepper.calls).toHaveLength(0);
  });
});

describe('steering', () => {
  it('reaches the next step, not the one in flight', async () => {
    const run = await seed();
    await queueSteer(pool, run.runId, 'use Riyadh instead');
    const stepper = scripted(progress);
    await step(pool, run.runId, 'oid-1', stepper);
    expect(stepper.calls[0]).toEqual(['use Riyadh instead']);
  });

  it('is delivered once and not again', async () => {
    const run = await seed();
    await queueSteer(pool, run.runId, 'first');
    const a = scripted(progress);
    await step(pool, run.runId, 'oid-1', a);
    const b = scripted(progress);
    await step(pool, run.runId, 'oid-1', b);
    expect(a.calls[0]).toEqual(['first']);
    expect(b.calls[0]).toEqual([]);
  });

  it('delivers several in the order they were queued', async () => {
    const run = await seed();
    await queueSteer(pool, run.runId, 'one');
    await queueSteer(pool, run.runId, 'two');
    const stepper = scripted(progress);
    await step(pool, run.runId, 'oid-1', stepper);
    expect(stepper.calls[0]).toEqual(['one', 'two']);
  });

  // The cursor must not advance past a steer that no step consumed, or a
  // message queued while the run was parked would be silently swallowed.
  it('keeps a steer queued across a failed step', async () => {
    const run = await seed();
    await queueSteer(pool, run.runId, 'please stop');
    const boom: Stepper = async () => {
      throw new Error('nope');
    };
    await step(pool, run.runId, 'oid-1', boom);
    const entries = await readEntries(pool, run.runId);
    expect(entries.filter((e) => e.kind === 'steer')).toHaveLength(1);
  });
});

describe('approval gates', () => {
  it('parks the run and waits', async () => {
    const run = await seed();
    const result = await step(
      pool,
      run.runId,
      'oid-1',
      scripted({ kind: 'awaiting_approval', entries: [{ kind: 'approval_request', payload: { what: 'write 42 cases' } }] }),
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.run.status).toBe('awaiting_approval');
  });

  it('resumes on approval', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted({ kind: 'awaiting_approval', entries: [] }));
    const decided = await decide(pool, run.runId, 'oid-1', true, 'go on', 'a@example.com');
    expect(decided?.status).toBe('queued');
    const next = await step(pool, run.runId, 'oid-1', scripted(progress));
    expect(next.ok).toBe(true);
  });

  // Rejection is cancellation, not failure. Conflating them would make the
  // failure count useless as a measure of how often the agent is wrong.
  it('cancels on rejection rather than recording a failure', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted({ kind: 'awaiting_approval', entries: [] }));
    const decided = await decide(pool, run.runId, 'oid-1', false, 'no', 'a@example.com');
    expect(decided?.status).toBe('cancelled');
    expect(isTerminal(decided!.status)).toBe(true);
  });

  it('records who decided and what they said', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted({ kind: 'awaiting_approval', entries: [] }));
    await decide(pool, run.runId, 'oid-1', true, 'looks right', 'a@example.com');
    const approval = (await readEntries(pool, run.runId)).find((e) => e.kind === 'approval');
    expect(approval?.payload).toMatchObject({
      approved: true,
      note: 'looks right',
      decidedBy: 'a@example.com',
    });
  });

  it('refuses a decision on a run that is not waiting for one', async () => {
    const run = await seed();
    expect(await decide(pool, run.runId, 'oid-1', true, null, 'a@example.com')).toBeNull();
  });

  it('refuses a decision from someone else', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted({ kind: 'awaiting_approval', entries: [] }));
    expect(await decide(pool, run.runId, 'intruder', true, null, 'b@example.com')).toBeNull();
  });
});

describe('cancelling', () => {
  it('stops a live run and is final', async () => {
    const run = await seed();
    const stopped = await cancel(pool, run.runId, 'oid-1', 'changed my mind');
    expect(stopped?.status).toBe('cancelled');
    expect(stopped?.failure).toBe('changed my mind');
    expect(await cancel(pool, run.runId, 'oid-1', 'again')).toBeNull();
  });

  it('cannot be done by someone else', async () => {
    const run = await seed();
    expect(await cancel(pool, run.runId, 'intruder', 'nope')).toBeNull();
  });

  it('does not resurrect a finished run', async () => {
    const run = await seed();
    await step(pool, run.runId, 'oid-1', scripted({ kind: 'done', entries: [] }));
    expect(await cancel(pool, run.runId, 'oid-1', 'too late')).toBeNull();
  });
});
