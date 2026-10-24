import { beforeEach, describe, expect, it } from 'vitest';
import type { Pool } from 'pg';
import { freshPool } from '../../__tests__/support/testPool.js';
import { learnFromRun, recallLessons } from '../lessonStore.js';
import { recallBlock } from '../../../../src/agent/lessons.js';
import type { RunRecord } from '../../../../src/agent/lessons.js';

/**
 * The memory, against the real DDL.
 *
 * `lessons.ts` decides what a run teaches and is tested without a database; this asserts the
 * other half — that what it decided survives, counts rather than duplicates, stays with the
 * owner it belongs to, and comes back in the shape the rules expect.
 */

const OWNER = 'owner-1';
const OTHER = 'owner-2';

const parked = (goal: string, section: string, values: Record<string, unknown>): RunRecord => ({
  goal,
  status: 'awaiting_approval',
  entries: [{ kind: 'approval_request', payload: { tool: 'set_inputs', args: { section, values } } }],
});

let pool: Pool;
beforeEach(async () => {
  pool = await freshPool();
});

describe('what survives a run', () => {
  const run = () => parked('Size the Dubai case at a higher rack density.', 'finance', { gearingPct: 70 });

  it('is there on the next run', async () => {
    await learnFromRun(pool, OWNER, run(), new Date());
    expect(await recallLessons(pool, OWNER)).toEqual([
      { kind: 'reached-outside-the-goal', field: 'finance.gearingPct', seen: 1 },
    ]);
  });

  /*
   * The count is the whole signal — recall promotes a lesson only once it has been seen
   * more than once — so a repeat that overwrote instead of adding would leave the memory
   * permanently below the threshold and silent for ever.
   */
  it('counts a repeat rather than overwriting it', async () => {
    await learnFromRun(pool, OWNER, run(), new Date());
    await learnFromRun(pool, OWNER, run(), new Date());
    const [lesson] = await recallLessons(pool, OWNER);
    expect(lesson.seen).toBe(2);
  });

  it('reaches the prompt once it has been seen enough, and not before', async () => {
    await learnFromRun(pool, OWNER, run(), new Date());
    expect(recallBlock(await recallLessons(pool, OWNER))).toBe('');
    await learnFromRun(pool, OWNER, run(), new Date());
    expect(recallBlock(await recallLessons(pool, OWNER))).toMatch(/finance\.gearingPct/);
  });

  /*
   * A lesson is about how one person's goals tend to be written and what the agent tends to
   * do with them. Pooling that across accounts would hand one owner's habits to another.
   */
  it('stays with the owner it belongs to', async () => {
    await learnFromRun(pool, OWNER, run(), new Date());
    expect(await recallLessons(pool, OTHER)).toEqual([]);
  });

  it('teaches nothing from a run that reached only for what the goal named', async () => {
    await learnFromRun(pool, OWNER, parked('Take gearing lower.', 'finance', { gearingPct: 50 }), new Date());
    expect(await recallLessons(pool, OWNER)).toEqual([]);
  });

  /*
   * Null is the shape the rules use for a lesson about no particular field; the column is
   * NOT NULL because it sits in the primary key. The conversion is this module's business
   * and the rules must never see the empty string.
   */
  it('gives back a field of null, not an empty string, for a lesson about no field', async () => {
    await learnFromRun(pool, OWNER, { goal: 'Size it.', status: 'done', entries: [] }, new Date());
    const [lesson] = await recallLessons(pool, OWNER);
    expect(lesson.kind).toBe('clean-finish');
    expect(lesson.field).toBeNull();
  });

  it('puts what goes wrong most often first', async () => {
    const other = parked('Size the Dubai case.', 'technical', { dlcRackKw: 120 });
    await learnFromRun(pool, OWNER, run(), new Date());
    await learnFromRun(pool, OWNER, run(), new Date());
    await learnFromRun(pool, OWNER, other, new Date());
    expect((await recallLessons(pool, OWNER)).map((l) => l.field)).toEqual([
      'finance.gearingPct',
      'technical.dlcRackKw',
    ]);
  });
});
