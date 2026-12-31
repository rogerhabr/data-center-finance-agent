import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate } from '../auth.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../http.js';
import { anthropicAsk, compose, type Ask } from './compose.js';
import { MAX_HISTORY, type ComposeInput, type SpokenRole } from './brief.js';
import { MAX_SPEECH_CHARS, synthesise } from './speech.js';
import { modelKeyFromEnv } from '../modelKey.js';

/**
 * The voice's two server-side steps. They ride on the agent's function as `voice-say` and
 * `voice-speak`, the way the knowledge base does, because the plan allows twelve functions
 * and this would have been the thirteenth (`api/__tests__/functionCount.test.ts`).
 *
 *   POST /api/agent/voice-say    { role, text, detail?, history[] }  → { spoken|null, reason, ms }
 *   POST /api/agent/voice-speak  { text }                             → audio/mpeg bytes
 *
 * Both need a signed-in caller, because both spend money. The voice modules are imported at
 * the top, on purpose: a module that cannot load fails for every caller as a 500, instead of
 * hiding behind the 401 an unauthenticated probe would see (the lesson in `api/agent`).
 */

const ROLES: ReadonlySet<string> = new Set<SpokenRole>(['engine', 'gate', 'agent']);
const MAX_TEXT = 1_200;

let ask: Ask | null = null;
function composer(): Ask | null {
  if (ask) return ask;
  if (!modelKeyFromEnv()) return null;
  ask = anthropicAsk();
  return ask;
}

function readCompose(body: Record<string, unknown>): ComposeInput | string {
  const role = body.role;
  const text = body.text;
  const detail = body.detail;
  const history = body.history;
  if (typeof role !== 'string' || !ROLES.has(role)) return 'role must be engine, gate or agent';
  if (typeof text !== 'string' || !text.trim()) return 'text is required';
  if (text.length > MAX_TEXT) return `text is longer than ${MAX_TEXT} characters`;
  if (detail !== undefined && typeof detail !== 'string') return 'detail must be a string';
  if (!Array.isArray(history) || history.some((h) => typeof h !== 'string')) return 'history must be an array of strings';
  return {
    role: role as SpokenRole,
    text,
    ...(typeof detail === 'string' && detail.trim() ? { detail: detail.slice(0, MAX_TEXT) } : {}),
    history: (history as string[]).slice(-MAX_HISTORY).map((h) => h.slice(0, MAX_TEXT)),
  };
}

export const voiceRoute = handler(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method !== 'POST') return methodNotAllowed(res, ['POST']);
  await authenticate(req.headers.authorization);
  const action = typeof req.query.action === 'string' ? req.query.action : '';
  const body = readJsonBody(req);

  if (action === 'say') {
    const input = readCompose(body);
    if (typeof input === 'string') return json(res, 400, { error: input });
    const model = composer();
    if (!model) return json(res, 503, { spoken: null, reason: 'no model key on the server', ms: 0 });
    const out = await compose(input, model);
    console.log(JSON.stringify({ voice: 'say', role: input.role, ok: out.spoken !== null, ms: out.ms, reason: out.reason, spoken: out.spoken }));
    return json(res, 200, out);
  }

  if (action === 'speak') {
    const text = body.text;
    if (typeof text !== 'string' || !text.trim()) return json(res, 400, { error: 'text is required' });
    if (text.length > MAX_SPEECH_CHARS) return json(res, 400, { error: `text is longer than ${MAX_SPEECH_CHARS} characters` });
    try {
      const out = await synthesise(text);
      console.log(JSON.stringify({ voice: 'speak', model: out.model, ms: out.ms, chars: text.length, bytes: out.audio.byteLength }));
      res.status(200).setHeader('Content-Type', out.mediaType).setHeader('X-Voice-Model', out.model);
      res.send(Buffer.from(out.audio));
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'speech failed';
      console.log(JSON.stringify({ voice: 'speak', ok: false, reason }));
      return json(res, 503, { error: reason });
    }
    return;
  }

  json(res, 404, { error: 'Unknown action.' });
});
