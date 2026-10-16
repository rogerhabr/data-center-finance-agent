import type { VercelRequest, VercelResponse } from '@vercel/node';
import { accessToModel } from '../access.js';
import { AuthError, authenticate, type Principal } from '../auth.js';
import { db, ensureSchema } from '../db.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../http.js';
import { decide, events, figuresFor, get, KnowledgeError, list, submit } from './store.js';
import type { KnowledgeAction } from '../../../src/knowledge/rules.js';
import type { KnowledgeDraft, KnowledgeStatus, KnowledgeViewer } from '../../../src/knowledge/types.js';

/**
 * The knowledge base over HTTP, served from `api/agent/[action].ts`.
 *
 *   GET  /api/agent/knowledge-entries?modelId=&status=    what the caller may see
 *   GET  /api/agent/knowledge-entry?id=&modelId=          one entry, and its history for the approver
 *   GET  /api/agent/knowledge-figures?modelId=            approved figures a case may draw on
 *   POST /api/agent/knowledge-submit  { draft, modelId? } file a submission; with modelId, a capture from that case
 *   POST /api/agent/knowledge-decide  { id, action, note?, supersededBy? }   the approver only
 *
 * Not a function of its own. Vercel's Hobby plan deploys at most twelve, the project
 * sits on that ceiling, and a thirteenth (`api/knowledge/[action].ts`) failed the
 * preview deployment of the commit that added it. The agent route hands every
 * `knowledge-*` action here, with the prefix stripped, before it does anything else;
 * `api/__tests__/functionCount.test.ts` keeps the count from creeping back.
 *
 * The client a request sees is read from the case named by modelId, after checking the
 * caller can open that case — never from the request. With no case, only shared
 * knowledge is visible (the approver sees everything, to decide on it).
 */

const STATUSES: readonly KnowledgeStatus[] = ['submitted', 'approved', 'rejected', 'superseded'];
const ACTIONS: readonly KnowledgeAction[] = ['approve', 'reject', 'supersede'];

async function viewerFor(principal: Principal, modelId: unknown): Promise<{ viewer: KnowledgeViewer; client: string | null }> {
  if (typeof modelId === 'string' && modelId) {
    // Throws 404 unless the caller owns the case or it is shared with them.
    const access = await accessToModel(principal, modelId);
    return { viewer: { client: access.client, isApprover: principal.isAdmin }, client: access.client };
  }
  return { viewer: { client: null, isApprover: principal.isAdmin }, client: null };
}

const id = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number.parseInt(v, 10) : Number.NaN;
  if (!Number.isInteger(n) || n <= 0) throw new AuthError(400, 'An entry id is required.');
  return n;
};

export const knowledgeRoute = handler(async (req: VercelRequest, res: VercelResponse) => {
  const principal = await authenticate(req.headers.authorization);
  await ensureSchema();
  const pool = db();
  const action = typeof req.query.action === 'string' ? req.query.action : '';
  const now = new Date();

  try {
    if (action === 'entries' && req.method === 'GET') {
      const { viewer, client } = await viewerFor(principal, req.query.modelId);
      const status = STATUSES.find((s) => s === req.query.status);
      // The client is the one read from the caller's own case, returned so the browser can
      // rank that client's figures first; it reveals nothing the caller could not open.
      json(res, 200, { entries: await list(pool, viewer, { status }), approver: principal.isAdmin, client });
      return;
    }
    if (action === 'entry' && req.method === 'GET') {
      const { viewer } = await viewerFor(principal, req.query.modelId);
      const entry = await get(pool, viewer, id(req.query.id));
      json(res, 200, { entry, events: principal.isAdmin ? await events(pool, entry.id) : null });
      return;
    }
    if (action === 'figures' && req.method === 'GET') {
      const { client } = await viewerFor(principal, req.query.modelId);
      json(res, 200, { figures: await figuresFor(pool, client) });
      return;
    }
    if (action === 'submit' && req.method === 'POST') {
      const body = readJsonBody(req);
      const draft = body.draft as KnowledgeDraft | undefined;
      if (!draft || typeof draft !== 'object') throw new AuthError(400, 'A draft is required.');
      let fromCase: { modelId: string; client: string | null } | undefined;
      if (typeof body.modelId === 'string' && body.modelId) {
        const access = await accessToModel(principal, body.modelId);
        fromCase = { modelId: body.modelId, client: access.client };
      }
      json(res, 201, { entry: await submit(pool, principal.email, draft, now, fromCase) });
      return;
    }
    if (action === 'decide' && req.method === 'POST') {
      const body = readJsonBody(req);
      const what = ACTIONS.find((a) => a === body.action);
      if (!what) throw new AuthError(400, `action must be one of ${ACTIONS.join(', ')}.`);
      const entry = await decide(pool, { email: principal.email, isApprover: principal.isAdmin }, id(body.id), what, now, {
        note: typeof body.note === 'string' ? body.note.slice(0, 2_000) : undefined,
        supersededBy: body.supersededBy === undefined ? undefined : id(body.supersededBy),
      });
      json(res, 200, { entry });
      return;
    }
  } catch (error) {
    if (error instanceof KnowledgeError) {
      json(res, error.status, { error: error.message, problems: error.problems });
      return;
    }
    throw error;
  }

  if (['entries', 'entry', 'figures', 'submit', 'decide'].includes(action)) {
    methodNotAllowed(res, ['entries', 'entry', 'figures'].includes(action) ? ['GET'] : ['POST']);
    return;
  }
  throw new AuthError(404, 'Not found.');
});
