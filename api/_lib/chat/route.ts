import type { VercelRequest, VercelResponse } from '@vercel/node';
import type { Pool } from 'pg';
import type { ModelInputs } from '../../../src/engine/types.js';
import { runModel } from '../../../src/engine/model.js';
import { AuthError, type Principal } from '../auth.js';
import { json, methodNotAllowed, readJsonBody } from '../http.js';
import { LEASE_MS, replayTurn, runTurn, type Sink, type StreamEvent } from './runner.js';
import { claimTurn, listTurns, ownConversation, requestStop, validId } from './store.js';
import type { ChatModel } from './turn.js';

/*
 * The case chat's four actions, riding on api/agent/[action].ts for the same reason the
 * knowledge base does: the plan allows twelve functions and the project uses eleven.
 *
 *   POST chat          start a turn (or, for a turn already started, replay it)
 *   GET  chat-events   the rest of a turn after a given sequence number
 *   POST chat-stop     ask a running turn to stop
 *   GET  chat-history  the saved conversation
 *
 * A turn's id is made by the browser before it sends, so sending the same question twice
 * (a retry after a dropped connection, a double tap) reaches the same turn and never asks
 * the model twice.
 */

export const MAX_SAID = 1_000;

export interface ChatDeps {
  pool: Pool;
  principal: Principal;
  /** The model for this deployment, or null when no key is configured. */
  model: () => ChatModel | null;
  log?: (line: string) => void;
}

function text(v: unknown): string {
  return typeof v === 'string' ? v : '';
}

/** Opens the event stream. After this nothing may answer as JSON. */
function openStream(res: VercelResponse): Sink {
  res.statusCode = 200;
  res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();
  let closed = false;
  res.on?.('close', () => {
    closed = true;
  });
  return {
    get closed() {
      return closed || res.writableEnded;
    },
    event(seq: number, event: StreamEvent) {
      if (closed || res.writableEnded) return;
      res.write(`id: ${seq}\ndata: ${JSON.stringify(event)}\n\n`);
    },
    heartbeat() {
      if (closed || res.writableEnded) return;
      res.write(`: alive\n\n`);
    },
  };
}

/** A failure after the stream has opened goes down the stream, never as a second response. */
function streamFailure(res: VercelResponse, sink: Sink, error: unknown): void {
  console.error('[chat]', error);
  const message = error instanceof AuthError ? error.message : "I couldn't finish that answer. Your question is kept: try it again.";
  // No sequence number: the browser treats it as final for this connection and reconnects.
  if (!sink.closed) res.write(`data: ${JSON.stringify({ type: 'failed', message, retryable: true })}\n\n`);
}

function readScenario(raw: unknown): ModelInputs {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new AuthError(400, 'The case is required.');
  try {
    runModel(raw as ModelInputs);
  } catch {
    throw new AuthError(400, 'That case could not be read.');
  }
  return raw as ModelInputs;
}

export async function chatRoute(req: VercelRequest, res: VercelResponse, action: string, deps: ChatDeps): Promise<void> {
  const { pool, principal } = deps;
  const who = { oid: principal.oid, email: principal.email };

  if (action === 'chat') {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
    const model = deps.model();
    if (!model) {
      json(res, 501, { error: 'No model is configured for this deployment.' });
      return;
    }
    const body = readJsonBody(req);
    const conversationId = body.conversationId;
    const turnId = body.turnId;
    if (!validId(conversationId) || !validId(turnId)) throw new AuthError(400, 'A conversation id and a turn id are required.');
    const said = text(body.said).trim();
    if (!said) throw new AuthError(400, 'Say something first.');
    if (said.length > MAX_SAID) throw new AuthError(400, 'That was too long.');
    const scenario = readScenario(body.scenario);
    const modelId = typeof body.modelId === 'string' && body.modelId ? body.modelId : null;
    if (modelId) {
      const { accessToModel } = await import('../access.js');
      await accessToModel(principal, modelId);
    }
    const conversation = await ownConversation(pool, who, conversationId, { modelId });
    const claim = await claimTurn(pool, conversationId, turnId, said, new Date(Date.now() + LEASE_MS));
    if (!claim.claimed && claim.turn.said !== said) {
      throw new AuthError(409, 'That turn was already asked with different words.');
    }
    const sink = openStream(res);
    try {
      if (claim.claimed) {
        await runTurn({ pool, model, log: deps.log }, { conversationId, turnId, said, scenario, told: conversation.told }, sink);
      } else {
        await replayTurn({ pool }, { conversationId, turnId, after: 0 }, sink);
      }
    } catch (error) {
      streamFailure(res, sink, error);
    }
    res.end();
    return;
  }

  if (action === 'chat-events') {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
    const conversationId = req.query.conversationId;
    const turnId = req.query.turnId;
    if (!validId(conversationId) || !validId(turnId)) throw new AuthError(400, 'A conversation id and a turn id are required.');
    const after = Math.max(0, Math.floor(Number(req.query.after ?? 0)) || 0);
    await ownConversation(pool, who, conversationId, null);
    const sink = openStream(res);
    try {
      await replayTurn({ pool }, { conversationId, turnId, after }, sink);
    } catch (error) {
      streamFailure(res, sink, error);
    }
    res.end();
    return;
  }

  if (action === 'chat-stop') {
    if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
    const body = readJsonBody(req);
    if (!validId(body.conversationId) || !validId(body.turnId)) {
      throw new AuthError(400, 'A conversation id and a turn id are required.');
    }
    await ownConversation(pool, who, body.conversationId, null);
    const stopping = await requestStop(pool, body.conversationId, body.turnId);
    // Accepted, not done: the runner sees it within one heartbeat and ends the stream itself.
    json(res, 202, { stopping });
    return;
  }

  if (action === 'chat-history') {
    if (req.method !== 'GET') return methodNotAllowed(res, ['GET']);
    const conversationId = req.query.conversationId;
    if (!validId(conversationId)) throw new AuthError(400, 'A conversation id is required.');
    await ownConversation(pool, who, conversationId, null);
    const turns = await listTurns(pool, conversationId);
    json(res, 200, {
      turns: turns.map((t) => ({ turnId: t.turnId, said: t.said, reply: t.reply, status: t.status, at: t.createdAt.toISOString() })),
    });
    return;
  }

  json(res, 404, { error: 'Not found.' });
}
