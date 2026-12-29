/**
 * The conversation agent's audit log: what it DID, where it cannot reach it.
 *
 * The table comment in `db.ts` carries the design and the reason the ledger was NOT moved here
 * wholesale. The short version: this records actions, never utterances, and it only ever
 * appends.
 *
 * There is no update and no delete in this file, and that is the point rather than an
 * oversight - every other store in this codebase has both. If a turn needs correcting, the
 * correction is another row.
 */
import type { Pool } from 'pg';

/** One thing the agent did. Nothing here is prose, and nothing here is what somebody said. */
export interface ConversationAction {
  convoId: string;
  turn: number;
  kind: 'write' | 'skip' | 'close';
  path?: string | null;
  /** As the engine would hold it: a number, a string option, a boolean, or null. */
  value?: unknown;
  owedBefore?: number | null;
  owedAfter?: number | null;
  region?: string | null;
}

export interface AuditedTurn extends ConversationAction {
  seq: string;
  at: string;
  engineRev: string | null;
}

/** How many actions one request may append. A turn sets one input; a batch is a mistake. */
export const MAX_ACTIONS = 24;

/**
 * Turn whatever arrived in the request body into what this table is allowed to hold.
 *
 * IT LIVES HERE RATHER THAN IN THE ENDPOINT BECAUSE IT IS THE GUARANTEE. The table says it
 * holds no spoken sentence; the browser could put one in any field; so the promise is only
 * worth something if it is enforced where the writing happens - and only testable if it is a
 * function rather than a block inside a handler. It was written inline in the handler first,
 * which left the one claim this table makes about itself unprovable.
 *
 * Every field is rebuilt, never passed through. A value may only be what the engine could
 * hold: an object or an array here would be a way to smuggle prose into a column that says it
 * holds a value.
 *
 * Throws a plain Error naming the problem; the caller turns that into a 400.
 */
export function shapeActions(raw: readonly unknown[]): ConversationAction[] {
  if (raw.length > MAX_ACTIONS) throw new Error('Too many actions in one append.');
  return raw.map((item) => {
    const a = (item ?? {}) as Record<string, unknown>;
    const kind = a.kind;
    if (kind !== 'write' && kind !== 'skip' && kind !== 'close') {
      throw new Error('Each action needs a kind of write, skip or close.');
    }
    const convoId = typeof a.convoId === 'string' ? a.convoId.slice(0, 64) : '';
    if (!convoId) throw new Error('Each action needs a conversation id.');
    const turn = typeof a.turn === 'number' && Number.isFinite(a.turn) ? Math.trunc(a.turn) : null;
    if (turn === null || turn < 0) throw new Error('Each action needs a turn number.');
    const num = (v: unknown): number | null =>
      typeof v === 'number' && Number.isFinite(v) ? Math.trunc(v) : null;
    return {
      convoId,
      turn,
      kind,
      path: typeof a.path === 'string' ? a.path.slice(0, 120) : null,
      value:
        typeof a.value === 'number' || typeof a.value === 'boolean' ? a.value
        : typeof a.value === 'string' ? a.value.slice(0, 64)
        : null,
      owedBefore: num(a.owedBefore),
      owedAfter: num(a.owedAfter),
      region: typeof a.region === 'string' ? a.region.slice(0, 48) : null,
    };
  });
}

/**
 * Append what the agent did. Returns how many rows are new.
 *
 * Idempotent on (conversation, turn, kind, path), so a retried request after a dropped
 * response does not double-count a turn - the browser sends these fire-and-forget over a
 * connection that will sometimes fail, and a log that counts a turn twice because the network
 * blinked is a log that cannot be used to prove anything.
 */
export async function appendActions(
  pool: Pool,
  owner: { oid: string; email: string },
  actions: readonly ConversationAction[],
): Promise<number> {
  let written = 0;
  for (const a of actions) {
    const { rows } = await pool.query<{ seq: string }>(
      `INSERT INTO conversation_audit
         (owner_oid, owner_email, convo_id, turn, kind, path, value, owed_before, owed_after, region, engine_rev)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9, $10, $11)
       ON CONFLICT (convo_id, turn, kind, path) DO NOTHING
       RETURNING seq`,
      [
        owner.oid,
        owner.email,
        a.convoId,
        a.turn,
        a.kind,
        a.path ?? '',
        JSON.stringify(a.value ?? null),
        a.owedBefore ?? null,
        a.owedAfter ?? null,
        a.region ?? null,
        process.env.VERCEL_GIT_COMMIT_SHA ?? null,
      ],
    );
    written += rows.length;
  }
  return written;
}

/** Read an owner's log back, newest first. Reading is the only other thing this table does. */
export async function listActions(pool: Pool, ownerOid: string, limit = 200): Promise<AuditedTurn[]> {
  const { rows } = await pool.query(
    `SELECT seq, convo_id, turn, kind, path, value, owed_before, owed_after, region, engine_rev, at
       FROM conversation_audit
      WHERE owner_oid = $1
      ORDER BY seq DESC
      LIMIT $2`,
    [ownerOid, Math.min(Math.max(limit, 1), 500)],
  );
  return rows.map((r) => ({
    seq: String(r.seq),
    convoId: r.convo_id as string,
    turn: r.turn as number,
    kind: r.kind as ConversationAction['kind'],
    path: (r.path as string) === '' ? null : (r.path as string),
    value: r.value,
    owedBefore: r.owed_before as number | null,
    owedAfter: r.owed_after as number | null,
    region: r.region as string | null,
    engineRev: r.engine_rev as string | null,
    at: (r.at as Date).toISOString(),
  }));
}
