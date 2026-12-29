import { DATABASE_ENGINE, freshPool } from '../../__tests__/support/testPool.js';
import type { Pool } from 'pg';
import { beforeEach, describe, expect, it } from 'vitest';
import { appendActions, listActions } from '../conversationAudit.js';

/**
 * The audit table against a real engine, because the DDL is where this would have failed.
 *
 * Running this is what settled a question I would otherwise have shipped on a guess: the
 * dedup index keys on the conversation, turn, kind and path, and `path` is nullable, so the
 * first draft used `COALESCE(path, '')` in both the index and the `ON CONFLICT` target. That
 * is valid Postgres, probably - and "probably" about a construct that only runs in production
 * is not a basis for an audit log. `path` is `NOT NULL DEFAULT ''` instead and both sides are
 * plain columns, which needs no qualifier at all.
 */
const owner = { oid: 'oid-1', email: 'someone@example.com' };
const write = (turn: number, path: string, value: unknown) => ({
  convoId: 'c1', turn, kind: 'write' as const, path, value, owedBefore: 21, owedAfter: 14, region: 'dubai',
});

describe('the conversation audit table', () => {
  let pool: Pool;
  beforeEach(async () => {
    pool = await freshPool();
  });

  it('takes an append and reads it back', async () => {
    expect(await appendActions(pool, owner, [write(0, 'technical.dlcLoadKw', 9000)])).toBe(1);
    const [row] = await listActions(pool, owner.oid);
    expect(row.convoId).toBe('c1');
    expect(row.path).toBe('technical.dlcLoadKw');
    expect(row.value).toBe(9000);
    expect(row.owedBefore).toBe(21);
    expect(row.region).toBe('dubai');
    expect(typeof row.at).toBe('string');
  });

  /* A dropped response must not cost a double count, or the log cannot prove anything. */
  it('does not count a retried turn twice', async () => {
    await appendActions(pool, owner, [write(0, 'technical.dlcLoadKw', 9000)]);
    const again = await appendActions(pool, owner, [write(0, 'technical.dlcLoadKw', 9000)]);
    if (DATABASE_ENGINE === 'postgres') {
      /* Postgres returns no row for a conflict that wrote nothing. */
      expect(again).toBe(0);
    }
    /* Either way, and this is the assertion that matters: the table holds one row. */
    expect(await listActions(pool, owner.oid)).toHaveLength(1);
  });

  /* The same turn setting a different input is a different action, not a duplicate. */
  it('keeps two different paths on the same turn', async () => {
    await appendActions(pool, owner, [
      write(0, 'technical.dlcLoadKw', 9000),
      write(0, 'finance.gearingPct', 65),
    ]);
    expect(await listActions(pool, owner.oid)).toHaveLength(2);
  });

  /* A path is optional in the shape; the column must still key cleanly without one. */
  it('takes an action with no path at all', async () => {
    await appendActions(pool, owner, [{ convoId: 'c1', turn: 0, kind: 'close' }]);
    await appendActions(pool, owner, [{ convoId: 'c1', turn: 0, kind: 'close' }]);
    const rows = await listActions(pool, owner.oid);
    expect(rows).toHaveLength(1);
    expect(rows[0].path).toBe(null);
  });

  /* Somebody else's log is not readable here, whatever is in it. */
  it("reads only the owner's own actions", async () => {
    await appendActions(pool, owner, [write(0, 'technical.dlcLoadKw', 9000)]);
    await appendActions(pool, { oid: 'oid-2', email: 'other@example.com' }, [
      { ...write(0, 'finance.gearingPct', 65), convoId: 'c2' },
    ]);
    expect(await listActions(pool, owner.oid)).toHaveLength(1);
    expect(await listActions(pool, 'oid-2')).toHaveLength(1);
  });

  it('returns the newest first, and never more than asked for', async () => {
    await appendActions(pool, owner, [write(0, 'a.one', 1), write(1, 'a.two', 2), write(2, 'a.three', 3)]);
    const rows = await listActions(pool, owner.oid, 2);
    expect(rows).toHaveLength(2);
    expect(rows[0].turn).toBe(2);
  });
});
