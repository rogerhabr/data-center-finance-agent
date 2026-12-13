import type { Pool } from 'pg';
import { lessonsFrom, mergeLessons, type Lesson, type RunRecord } from '../../../src/agent/lessons.js';

/**
 * The durable half of the agent's memory of itself.
 *
 * `src/agent/lessons.ts` decides what a run teaches and what may be said about it; this only
 * stores and fetches. The split is the one `runStore.ts` already keeps: nothing here
 * reasons, so the rules can be tested without a database and the storage can be tested
 * without a model.
 *
 * Scoped to the owner. A lesson is about how one person's goals tend to be written and what
 * the agent tends to do with them, and pooling that across accounts would hand one owner's
 * habits to another — a weaker version of the reason knowledge entries are scoped to a
 * client.
 */

/** What previous runs showed this owner, most-repeated first. */
export async function recallLessons(pool: Pool, ownerOid: string): Promise<Lesson[]> {
  const { rows } = await pool.query<{ kind: string; field: string; seen: number }>(
    `SELECT kind, field, seen FROM agent_lessons WHERE owner_oid = $1 ORDER BY seen DESC, kind, field`,
    [ownerOid],
  );
  return rows.map((r) => ({
    kind: r.kind as Lesson['kind'],
    // Stored as '' rather than NULL so it can sit in the primary key; null is the shape the
    // rules use, and converting here keeps that detail out of them.
    field: r.field === '' ? null : r.field,
    seen: Number(r.seen),
  }));
}

/**
 * Record what a settled run showed, if anything.
 *
 * Counting is done by the database rather than read-modify-write, so two runs settling at
 * once cannot each read `seen` as the same number and both store it plus one. `runStore`
 * makes a step a transaction for the same reason; a memory that silently undercounts the
 * repeats is worse than one that is empty, because the count is the whole signal.
 */
export async function learnFromRun(pool: Pool, ownerOid: string, run: RunRecord, at: Date): Promise<Lesson[]> {
  const fresh = lessonsFrom(run);
  if (!fresh.length) return [];
  for (const lesson of fresh) {
    await pool.query(
      `INSERT INTO agent_lessons (owner_oid, kind, field, seen, first_at, last_at)
       VALUES ($1, $2, $3, $4, $5, $5)
       ON CONFLICT (owner_oid, kind, field)
       DO UPDATE SET seen = agent_lessons.seen + EXCLUDED.seen, last_at = EXCLUDED.last_at`,
      [ownerOid, lesson.kind, lesson.field ?? '', lesson.seen, at],
    );
  }
  return fresh;
}

/** The two folded together, for a caller that wants the new state without a second read. */
export async function learnAndRecall(
  pool: Pool,
  ownerOid: string,
  run: RunRecord,
  at: Date,
): Promise<Lesson[]> {
  const fresh = await learnFromRun(pool, ownerOid, run, at);
  const known = await recallLessons(pool, ownerOid);
  return fresh.length ? mergeLessons(known, []) : known;
}
