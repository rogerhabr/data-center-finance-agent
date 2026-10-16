import type { Pool } from 'pg';
import { canDecide, normaliseClient, problemsWith, visibleTo, type KnowledgeAction } from '../../../src/knowledge/rules.js';
import type { KnowledgeDraft, KnowledgeEntry, KnowledgeStatus, KnowledgeViewer } from '../../../src/knowledge/types.js';
import type { RegionKey } from '../../../src/engine/types.js';

/**
 * The knowledge base's durable half. Every function takes the pool, so the tests run the
 * real DDL on pg-mem and the route stays a thin wrapper.
 *
 * Two things this module never takes on trust from a caller:
 *
 *  - the client a request may see. It is resolved by the route from a case the caller
 *    can open (`models.client`), never read from the request, so naming a client gets
 *    nobody that client's knowledge;
 *  - the right to decide. Only the approver approves, rejects or supersedes, checked here
 *    as well as at the route.
 */

export class KnowledgeError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly problems: string[] = [],
  ) {
    super(message);
  }
}

interface Row {
  id: string | number;
  kind: 'figure' | 'statement';
  title: string;
  scope_kind: 'shared' | 'client';
  client: string | null;
  origin_kind: 'direct' | 'case';
  origin_model_id: string | null;
  region: string | null;
  path: string | null;
  value: number | null;
  unit: string | null;
  statement: string | null;
  topics: unknown;
  basis: KnowledgeEntry['basis'];
  derivation: string | null;
  source: unknown;
  valid_until: Date | string;
  status: KnowledgeStatus;
  submitted_by: string;
  submitted_at: Date | string;
  decided_by: string | null;
  decided_at: Date | string | null;
  decision_note: string | null;
  superseded_by: string | number | null;
}

const iso = (v: Date | string): string => (v instanceof Date ? v.toISOString() : new Date(v).toISOString());

function toEntry(r: Row): KnowledgeEntry {
  const source = (typeof r.source === 'string' ? JSON.parse(r.source) : r.source) as KnowledgeEntry['source'];
  const topics = (typeof r.topics === 'string' ? JSON.parse(r.topics) : r.topics) as string[];
  return {
    id: Number(r.id),
    kind: r.kind,
    title: r.title,
    scope: r.scope_kind === 'client' ? { kind: 'client', client: r.client ?? '' } : { kind: 'shared' },
    origin: r.origin_kind === 'case' ? { kind: 'case', modelId: r.origin_model_id ?? '' } : { kind: 'direct' },
    region: (r.region as RegionKey | null) ?? null,
    ...(r.kind === 'figure' ? { path: r.path ?? '', value: r.value === null ? Number.NaN : Number(r.value), unit: r.unit ?? '' } : {}),
    ...(r.kind === 'statement' ? { statement: r.statement ?? '', topics: Array.isArray(topics) ? topics : [] } : {}),
    basis: r.basis,
    ...(r.derivation ? { derivation: r.derivation } : {}),
    source,
    validUntil: iso(r.valid_until),
    status: r.status,
    submittedBy: r.submitted_by,
    submittedAt: iso(r.submitted_at),
    decidedBy: r.decided_by,
    decidedAt: r.decided_at === null ? null : iso(r.decided_at),
    decisionNote: r.decision_note,
    supersededBy: r.superseded_by === null ? null : Number(r.superseded_by),
  };
}

async function event(pool: Pool, entryId: number, actor: string, action: string, note: string | null): Promise<void> {
  await pool.query(`INSERT INTO knowledge_events (entry_id, actor, action, note) VALUES ($1, $2, $3, $4)`, [entryId, actor, action, note]);
}

/**
 * File a submission. It is refused, with every reason, unless admissible; admissible is
 * not approved — it waits for the approver.
 *
 * A capture from a case arrives here with the case's client already put on it by the
 * route, which read it from the case; the draft's own scope is overwritten, not trusted.
 */
export async function submit(
  pool: Pool,
  actor: string,
  draft: KnowledgeDraft,
  now: Date,
  fromCase?: { modelId: string; client: string | null },
): Promise<KnowledgeEntry> {
  let filed = draft;
  if (fromCase) {
    if (!fromCase.client || !normaliseClient(fromCase.client)) {
      throw new KnowledgeError(409, 'Name the client on this case before capturing knowledge from it: an unassigned case is not a client.');
    }
    filed = { ...draft, origin: { kind: 'case', modelId: fromCase.modelId }, scope: { kind: 'client', client: normaliseClient(fromCase.client) } };
  } else if (draft.origin.kind === 'case') {
    throw new KnowledgeError(400, 'Knowledge from a case is captured from that case.');
  }
  if (filed.scope.kind === 'client') filed = { ...filed, scope: { kind: 'client', client: normaliseClient(filed.scope.client) } };

  const problems = problemsWith(filed, now);
  if (problems.length) throw new KnowledgeError(422, 'This entry cannot be filed as it stands.', problems);

  const { rows } = await pool.query(
    `INSERT INTO knowledge_entries
       (kind, title, scope_kind, client, origin_kind, origin_model_id, region, path, value, unit,
        statement, topics, basis, derivation, source, valid_until, submitted_by, submitted_at)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
     RETURNING *`,
    [
      filed.kind,
      filed.title.trim(),
      filed.scope.kind,
      filed.scope.kind === 'client' ? filed.scope.client : null,
      filed.origin.kind,
      filed.origin.kind === 'case' ? filed.origin.modelId : null,
      filed.region,
      filed.kind === 'figure' ? filed.path : null,
      filed.kind === 'figure' ? filed.value : null,
      filed.kind === 'figure' ? filed.unit : null,
      filed.kind === 'statement' ? filed.statement : null,
      JSON.stringify(filed.kind === 'statement' ? filed.topics ?? [] : []),
      filed.basis,
      filed.derivation ?? null,
      JSON.stringify(filed.source),
      filed.validUntil,
      actor,
      now.toISOString(),
    ],
  );
  const entry = toEntry(rows[0] as Row);
  await event(pool, entry.id, actor, 'submit', null);
  return entry;
}

/** Everything the viewer may see, newest first. */
export async function list(
  pool: Pool,
  viewer: KnowledgeViewer,
  filter: { status?: KnowledgeStatus } = {},
): Promise<KnowledgeEntry[]> {
  const { rows } = await pool.query(
    `SELECT * FROM knowledge_entries
      WHERE ($1::text IS NULL OR status = $1)
      ORDER BY submitted_at DESC, id DESC`,
    [filter.status ?? null],
  );
  // Visibility is decided by the same pure rule the tests pin, after the query, so the
  // SQL cannot drift from it. The table is small; this is a deliberate trade of a WHERE
  // clause for one rule in one place.
  return (rows as Row[]).map(toEntry).filter((e) => visibleTo(e, viewer));
}

/** One entry, or 404 when it does not exist OR the viewer may not see it — indistinguishable. */
export async function get(pool: Pool, viewer: KnowledgeViewer, id: number): Promise<KnowledgeEntry> {
  const { rows } = await pool.query(`SELECT * FROM knowledge_entries WHERE id = $1`, [id]);
  const entry = rows[0] ? toEntry(rows[0] as Row) : null;
  if (!entry || !visibleTo(entry, viewer)) throw new KnowledgeError(404, 'Not found.');
  return entry;
}

/** Every approved entry a case may draw on: its client's and the shared ones. */
export async function approvedFor(pool: Pool, client: string | null): Promise<KnowledgeEntry[]> {
  const { rows } = await pool.query(
    `SELECT * FROM knowledge_entries
      WHERE status = 'approved'
        AND (scope_kind = 'shared' OR ($1::text IS NOT NULL AND client = $1))
      ORDER BY id`,
    [client === null ? null : normaliseClient(client)],
  );
  return (rows as Row[]).map(toEntry);
}

/** The approved figures a case may draw on. */
export async function figuresFor(pool: Pool, client: string | null): Promise<KnowledgeEntry[]> {
  return (await approvedFor(pool, client)).filter((e) => e.kind === 'figure');
}

/**
 * Approve, reject or supersede. The approver only.
 *
 * The status changes in one guarded UPDATE, so two decisions on one entry cannot both
 * land. Superseding names the approved entry that replaces it, which must be the same
 * field or topic, visible where the old one was.
 */
export async function decide(
  pool: Pool,
  actor: { email: string; isApprover: boolean },
  id: number,
  action: KnowledgeAction,
  now: Date,
  options: { note?: string; supersededBy?: number } = {},
): Promise<KnowledgeEntry> {
  if (!actor.isApprover) throw new KnowledgeError(403, 'Only the approver decides on knowledge.');
  const current = await get(pool, { client: null, isApprover: true }, id);
  if (!canDecide(current.status, action)) {
    throw new KnowledgeError(409, `An entry that is ${current.status} cannot be ${action === 'supersede' ? 'superseded' : `${action}d`}.`);
  }
  if (action === 'reject' && !options.note?.trim()) throw new KnowledgeError(422, 'Say why it is rejected, so the submitter can act on it.');

  let replacement: KnowledgeEntry | null = null;
  if (action === 'supersede') {
    if (options.supersededBy === undefined) throw new KnowledgeError(422, 'Name the entry that supersedes it.');
    replacement = await get(pool, { client: null, isApprover: true }, options.supersededBy);
    if (replacement.status !== 'approved') throw new KnowledgeError(409, 'The replacement must itself be approved first.');
    if (replacement.kind !== current.kind || (current.kind === 'figure' && replacement.path !== current.path)) {
      throw new KnowledgeError(422, 'The replacement must be the same kind of entry for the same field.');
    }
    if (JSON.stringify(replacement.scope) !== JSON.stringify(current.scope)) {
      throw new KnowledgeError(422, 'The replacement must have the same scope, or one client would lose a figure another gains.');
    }
  }

  const status: KnowledgeStatus = action === 'approve' ? 'approved' : action === 'reject' ? 'rejected' : 'superseded';
  const { rows } = await pool.query(
    `UPDATE knowledge_entries
        SET status = $2,
            decided_by = CASE WHEN $2 = 'superseded' THEN decided_by ELSE $3 END,
            decided_at = CASE WHEN $2 = 'superseded' THEN decided_at ELSE $4 END,
            decision_note = COALESCE($5, decision_note),
            superseded_by = $6
      WHERE id = $1 AND status = $7
      RETURNING *`,
    [id, status, actor.email, now.toISOString(), options.note?.trim() || null, replacement?.id ?? null, current.status],
  );
  if (!rows[0]) throw new KnowledgeError(409, 'It was decided by someone else first.');
  await event(pool, id, actor.email, action, options.note?.trim() || null);
  return toEntry(rows[0] as Row);
}

/** The history of one entry, for the approver. */
export async function events(pool: Pool, id: number): Promise<Array<{ at: string; actor: string; action: string; note: string | null }>> {
  const { rows } = await pool.query(`SELECT at, actor, action, note FROM knowledge_events WHERE entry_id = $1 ORDER BY seq`, [id]);
  return rows.map((r) => ({ at: iso(r.at as Date), actor: r.actor as string, action: r.action as string, note: (r.note as string | null) ?? null }));
}
