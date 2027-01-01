import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate } from '../auth.js';
import { handler, json, methodNotAllowed, readJsonBody } from '../http.js';
import { anthropicAsk, compose, type Ask } from './compose.js';
import { MAX_HISTORY, type ComposeInput, type SpokenRole } from './brief.js';
import { modelKeyFromEnv } from '../modelKey.js';
import { DEFAULT_VOICE, MAX_SPEAK_CHARS, VOICES, speak } from './speak.js';

/**
 * The voice's one server-side step: composing the spoken line. It rides on the agent's
 * function as `voice-say`, the way the knowledge base does, because the plan allows twelve
 * functions and this would have been the thirteenth (`api/__tests__/functionCount.test.ts`).
 * The speaking is `voice-speak`: Kokoro on this server through the native runtime
 * (`./speak.ts`), for nothing. It ran in the browser first (a worker, on the device) and could
 * not keep up with speech on a phone; a paid speech route lived here for one deployment and
 * was taken out when the owner ruled out any paid service.
 *
 *   POST /api/agent/voice-say    { role, text, detail?, history[] }  → { spoken|null, reason, ms }
 *   POST /api/agent/voice-speak  { text, voice? }                    → audio/wav (16-bit mono, 24 kHz)
 *
 * It needs a signed-in caller, because it spends money. The voice modules are imported at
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

/** What a request to speak must carry: a sentence, and optionally one of the voices this server has. */
function readSpeak(body: Record<string, unknown>): { text: string; voice: string } | string {
  const text = body.text;
  const voice = body.voice ?? DEFAULT_VOICE;
  if (typeof text !== 'string' || !text.trim()) return 'text is required';
  if (text.length > MAX_SPEAK_CHARS) return `text is longer than ${MAX_SPEAK_CHARS} characters`;
  if (typeof voice !== 'string' || !VOICES.has(voice)) return `voice must be one of ${[...VOICES].join(', ')}`;
  return { text: text.trim(), voice };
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
    const input = readSpeak(body);
    if (typeof input === 'string') return json(res, 400, { error: input });
    const out = await speak(input.text, input.voice);
    /* Chars, not text: the log is not a transcript of what the voice said. */
    console.log(JSON.stringify({
      voice: 'speak',
      chars: input.text.length,
      seconds: Number(out.seconds.toFixed(2)),
      ms: out.ms,
      pace: out.ms > 0 ? Number((out.seconds / (out.ms / 1000)).toFixed(2)) : null,
      loadMs: out.loadMs,
      name: input.voice,
    }));
    res.status(200);
    res.setHeader('Content-Type', 'audio/wav');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Voice-Seconds', out.seconds.toFixed(3));
    res.setHeader('X-Voice-Ms', String(out.ms));
    res.send(out.wav);
    return;
  }

  json(res, 404, { error: 'Unknown action.' });
});
