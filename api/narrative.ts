import type { VercelRequest, VercelResponse } from '@vercel/node';
import { authenticate } from './_lib/auth.js';
import { handler, json, methodNotAllowed, readJsonBody } from './_lib/http.js';
import { modelKeyFromEnv } from './_lib/modelKey.js';

/**
 * Written commentary from each specialist on the panel.
 *
 * The engine computes every number; this writes the argument around them. The
 * model is handed only what the dashboard already displays — each discipline's
 * findings, headline figures and hand-offs — and asked to take a position on
 * them. It is never asked to produce a figure, and nothing it returns is fed
 * back into the model.
 *
 * Absent a key this is a 501 and the client says so plainly. A finance tool that
 * silently degrades is worse than one that admits a missing dependency. GET
 * answers whether a key is configured, so the page can leave the button out
 * rather than offer one that can only fail.
 */

const MODEL = 'claude-sonnet-5';
const MAX_TOKENS = 700;

const SYSTEM = `You are one specialist on a three-person panel reviewing a data centre project finance case. The other two are the disciplines you are not.

You are given findings and figures that have already been computed by a deterministic engine. They are correct. Your job is the judgement around them:

- State the position you would take on this case, in your discipline only.
- Name the single change you would push for, and what it is worth.
- Name what you need from the other two disciplines, or what you would refuse to sign without.

Rules:
- Never state a figure that is not in the material you were given. Do not estimate, round differently, or extrapolate. If a number would help your argument and you were not given it, say what you would want measured instead.
- Write as the practitioner, not about them. No preamble, no restating the brief.
- Two short paragraphs at most. Plain prose, no headings, no bullet lists.
- Disagreeing with another discipline is expected and useful. Say so directly when the case warrants it.`;

interface AgentPayload {
  discipline: string;
  role: string;
  brief: string;
  verdict: string;
  summary: string;
  headline: Array<{ label: string; value: string; note?: string }>;
  findings: Array<{ label: string; status: string; value: string; detail: string }>;
  consumes: Array<{ label: string; value: string }>;
  produces: Array<{ label: string; value: string }>;
}

export default handler(async (req: VercelRequest, res: VercelResponse) => {
  if (req.method === 'GET') {
    await authenticate(req.headers.authorization);
    json(res, 200, { configured: Boolean(modelKeyFromEnv()) });
    return;
  }
  if (req.method !== 'POST') {
    methodNotAllowed(res, ['GET', 'POST']);
    return;
  }
  // Signed in first: this spends money on the deployment's key, so it is not an
  // anonymous surface.
  await authenticate(req.headers.authorization);

  const key = modelKeyFromEnv();
  if (!key) {
    json(res, 501, {
      error: 'No model key is configured on this deployment.',
    });
    return;
  }

  const body = readJsonBody(req);
  const agents = Array.isArray(body.agents) ? (body.agents as AgentPayload[]) : [];
  if (agents.length === 0) {
    json(res, 400, { error: 'No panel to comment on.' });
    return;
  }

  const project = typeof body.project === 'string' ? body.project : 'this case';
  const narratives: Record<string, string> = {};

  // Sequential rather than parallel: three calls, and a burst of concurrent
  // requests is the first thing a rate limit notices.
  for (const agent of agents.slice(0, 3)) {
    const text = await askOne(key, project, agent).catch((error: unknown) => {
      // One specialist failing is not the whole panel failing. The dashboard
      // renders whatever came back and the rest keep their computed summary.
      console.error('[narrative]', agent.discipline, error);
      return '';
    });
    if (text) narratives[agent.discipline] = text;
  }

  if (Object.keys(narratives).length === 0) {
    json(res, 502, { error: 'The panel could not be reached.' });
    return;
  }
  json(res, 200, { narratives });
});

async function askOne(key: string, project: string, agent: AgentPayload): Promise<string> {
  const prompt = [
    `Project: ${project}`,
    `You are the ${agent.discipline} specialist. ${agent.role}`,
    `You own: ${agent.brief}`,
    '',
    `Your computed verdict: ${agent.verdict}`,
    `Your computed summary: ${agent.summary}`,
    '',
    'Your headline figures:',
    ...agent.headline.map((h) => `- ${h.label}: ${h.value}${h.note ? ` (${h.note})` : ''}`),
    '',
    'Checks you own:',
    ...agent.findings.map((f) => `- [${f.status}] ${f.label} — ${f.value}. ${f.detail}`),
    '',
    'What you receive from the other disciplines:',
    ...agent.consumes.map((h) => `- ${h.label}: ${h.value}`),
    '',
    'What you hand on:',
    ...agent.produces.map((h) => `- ${h.label}: ${h.value}`),
  ].join('\n');

  const response = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: MODEL,
      max_tokens: MAX_TOKENS,
      system: SYSTEM,
      messages: [{ role: 'user', content: prompt }],
    }),
  });

  if (!response.ok) {
    throw new Error(`Anthropic API returned ${response.status}`);
  }
  const payload = (await response.json()) as {
    content?: Array<{ type: string; text?: string }>;
  };
  return (payload.content ?? [])
    .filter((block) => block.type === 'text')
    .map((block) => block.text ?? '')
    .join('')
    .trim();
}
