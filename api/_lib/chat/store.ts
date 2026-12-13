import { randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { AuthError } from '../auth.js';
import type { Exchange } from './turn.js';

/*
 * The case chat's record: conversations, turns and every event a turn produced.
 *
 * The transcript lives here rather than in the browser so a reload, a second tab or a
 * dropped connection never loses a question or an answer. Events are saved with a
 * sequence number as they are produced, so a client that lost the stream asks for
 * everything after the last number it saw and gets the same answer, not a new one.
 *
 * A turn is claimed by its turn id, which the browser makes. Sending the same turn twice
 * (a retry after a 401, a reconnect before the first byte) never runs the model twice:
 * the second request finds the turn already claimed and replays it.
 *
 * Every function takes a conversation the route has already checked belongs to the
 * caller (`ownConversation`), so none of them can read another person's chat.
 */

export type TurnStatus = 'running' | 'stop_requested' | 'done' | 'stopped' | 'failed';
export const FINAL_STATUSES: ReadonlySet<TurnStatus> = new Set(['done', 'stopped', 'failed']);

/** How many earlier exchanges are sent to the model. Older ones stay saved, unsent. */
export const HISTORY_LIMIT = 40;

export interface Conversation {
  conversationId: string;
  ownerOid: string;
  modelId: string | null;
  told: string[];
}

export interface TurnRow {
  turnId: string;
  said: string;
  reply: string;
  status: TurnStatus;
  failure: string | null;
  leaseUntil: Date;
  createdAt: Date;
}

const ID = /^[A-Za-z0-9_-]{8,64}$/;

/** Ids are made by the browser; this is the only shape accepted. */
export function validId(v: unknown): v is string {
  return typeof v === 'string' && ID.test(v);
}

function json<T>(v: unknown, fallback: T): T {
  if (v == null) return fallback;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return fallback;
    }
  }
  return v as T;
}

function toConversation(r: Record<string, unknown>): Conversation {
  return {
    conversationId: String(r.conversation_id),
    ownerOid: String(r.owner_oid),
    modelId: (r.model_id as string | null) ?? null,
    told: json<string[]>(r.told, []),
  };
}

function toTurn(r: Record<string, unknown>): TurnRow {
  return {
    turnId: String(r.turn_id),
    said: String(r.said),
    reply: String(r.reply ?? ''),
    status: r.status as TurnStatus,
    failure: (r.failure as string | null) ?? null,
    leaseUntil: new Date(r.lease_until as string),
    createdAt: new Date(r.created_at as string),
  };
}

/**
 * The caller's conversation, created on first use. Another person's id answers as not
 * found, the same as an id nobody has used, so the reply says nothing about who owns it.
 */
export async function ownConversation(
  pool: Pool,
  who: { oid: string; email: string },
  conversationId: string,
  create: { modelId: string | null } | null,
): Promise<Conversation> {
  if (create) {
    await pool.query(
      `INSERT INTO chat_conversations (conversation_id, owner_oid, owner_email, model_id, told)
       VALUES ($1, $2, $3, $4, $5) ON CONFLICT (conversation_id) DO NOTHING`,
      [conversationId, who.oid, who.email, create.modelId, JSON.stringify([])],
    );
  }
  const { rows } = await pool.query(`SELECT * FROM chat_conversations WHERE conversation_id = $1 AND owner_oid = $2`, [
    conversationId,
    who.oid,
  ]);
  if (!rows[0]) throw new AuthError(404, 'No such conversation.');
  return toConversation(rows[0]);
}

export type Claim = { claimed: true } | { claimed: false; turn: TurnRow };

/**
 * Claims a turn for this request. Decided by a token written with the row, not by what the
 * insert reports, because one test engine reports a row it did not write.
 */
export async function claimTurn(pool: Pool, conversationId: string, turnId: string, said: string, leaseUntil: Date): Promise<Claim> {
  const token = randomUUID();
  await pool.query(
    `INSERT INTO chat_turns (conversation_id, turn_id, said, reply, status, claim_token, lease_until)
     VALUES ($1, $2, $3, '', 'running', $4, $5) ON CONFLICT (conversation_id, turn_id) DO NOTHING`,
    [conversationId, turnId, said, token, leaseUntil],
  );
  const { rows } = await pool.query(`SELECT * FROM chat_turns WHERE conversation_id = $1 AND turn_id = $2`, [conversationId, turnId]);
  const row = rows[0];
  if (!row) throw new Error('A turn that was just written could not be read back.');
  if (row.claim_token === token) return { claimed: true };
  return { claimed: false, turn: toTurn(row) };
}

export async function readTurn(pool: Pool, conversationId: string, turnId: string): Promise<TurnRow | null> {
  const { rows } = await pool.query(`SELECT * FROM chat_turns WHERE conversation_id = $1 AND turn_id = $2`, [conversationId, turnId]);
  return rows[0] ? toTurn(rows[0]) : null;
}

/**
 * The exchanges to send the model: finished and stopped turns, oldest first, without the
 * turn being asked. A failed turn has no answer; the person asks again and the retry is a
 * turn of its own, so the failed question is not sent twice.
 */
export async function loadHistory(pool: Pool, conversationId: string, excludeTurnId: string): Promise<Exchange[]> {
  const { rows } = await pool.query(
    `SELECT said, reply FROM chat_turns
     WHERE conversation_id = $1 AND turn_id <> $2 AND status IN ('done', 'stopped')
     ORDER BY ord DESC LIMIT ${HISTORY_LIMIT}`,
    [conversationId, excludeTurnId],
  );
  return rows.reverse().map((r) => ({ said: String(r.said), reply: String(r.reply ?? '') }));
}

/** Every turn of a conversation, for redrawing it after a reload. */
export async function listTurns(pool: Pool, conversationId: string): Promise<TurnRow[]> {
  const { rows } = await pool.query(`SELECT * FROM chat_turns WHERE conversation_id = $1 ORDER BY ord`, [conversationId]);
  return rows.map(toTurn);
}

/** Saves one event. Idempotent on its sequence number, so a retried write cannot double it. */
export async function appendEvent(pool: Pool, conversationId: string, turnId: string, seq: number, event: unknown): Promise<void> {
  await pool.query(
    `INSERT INTO chat_events (conversation_id, turn_id, seq, event) VALUES ($1, $2, $3, $4)
     ON CONFLICT (conversation_id, turn_id, seq) DO NOTHING`,
    [conversationId, turnId, seq, JSON.stringify(event)],
  );
}

export interface SavedEvent {
  seq: number;
  event: Record<string, unknown>;
}

export async function readEvents(pool: Pool, conversationId: string, turnId: string, after: number): Promise<SavedEvent[]> {
  const { rows } = await pool.query(
    `SELECT seq, event FROM chat_events WHERE conversation_id = $1 AND turn_id = $2 AND seq > $3 ORDER BY seq`,
    [conversationId, turnId, after],
  );
  return rows.map((r) => ({ seq: Number(r.seq), event: json<Record<string, unknown>>(r.event, {}) }));
}

export async function finishTurn(
  pool: Pool,
  conversationId: string,
  turnId: string,
  outcome: { status: 'done' | 'stopped' | 'failed'; reply: string; failure: string | null; metrics: unknown; told: string[] | null },
): Promise<void> {
  await pool.query(
    `UPDATE chat_turns SET status = $3, reply = $4, failure = $5, metrics = $6, finished_at = now()
     WHERE conversation_id = $1 AND turn_id = $2`,
    [conversationId, turnId, outcome.status, outcome.reply, outcome.failure, JSON.stringify(outcome.metrics ?? null)],
  );
  if (outcome.told) {
    await pool.query(`UPDATE chat_conversations SET told = $2, updated_at = now() WHERE conversation_id = $1`, [
      conversationId,
      JSON.stringify(outcome.told),
    ]);
  } else {
    await pool.query(`UPDATE chat_conversations SET updated_at = now() WHERE conversation_id = $1`, [conversationId]);
  }
}

/** Asks a running turn to stop. The runner sees it within one heartbeat. */
export async function requestStop(pool: Pool, conversationId: string, turnId: string): Promise<boolean> {
  const result = await pool.query(
    `UPDATE chat_turns SET status = 'stop_requested' WHERE conversation_id = $1 AND turn_id = $2 AND status = 'running'`,
    [conversationId, turnId],
  );
  return (result.rowCount ?? 0) > 0;
}

/**
 * Marks a turn whose runner is gone as failed. A function that was killed cannot record its
 * own end, and a turn left running for ever would leave its reader waiting for ever.
 */
export async function expireTurn(pool: Pool, conversationId: string, turnId: string, now: Date): Promise<boolean> {
  const result = await pool.query(
    `UPDATE chat_turns SET status = 'failed', failure = 'The answer stopped before it finished.', finished_at = now()
     WHERE conversation_id = $1 AND turn_id = $2 AND status IN ('running', 'stop_requested') AND lease_until < $3`,
    [conversationId, turnId, now],
  );
  return (result.rowCount ?? 0) > 0;
}
