import { silentApiToken } from '../auth/msal.js';

/**
 * The browser's side of the composing route.
 *
 * Best-effort and bounded: a line that cannot be composed within its budget is spoken from
 * the screen's wording. It never throws into the conversation. No key is held here; the
 * server holds the key and this sends the signed-in person's own token. The speaking itself
 * is local (`localVoice.ts`), so nothing about audio passes through here.
 */

export type SpokenRole = 'engine' | 'gate' | 'agent';

export interface ComposeRequest {
  role: SpokenRole;
  text: string;
  detail?: string;
  history: readonly string[];
}

export interface ComposeReply {
  spoken: string | null;
  reason: string | null;
  ms: number;
}

export const COMPOSE_BUDGET_MS = 5_000;

type Fetch = typeof fetch;

async function bearer(): Promise<string | null> {
  try {
    return await silentApiToken();
  } catch {
    return null;
  }
}

function within(ms: number): { signal: AbortSignal; done: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  return { signal: controller.signal, done: () => clearTimeout(timer) };
}

/** The composed line, or null when the server had none to give within the budget. */
export async function composeLine(request: ComposeRequest, doFetch: Fetch = fetch, budgetMs = COMPOSE_BUDGET_MS): Promise<string | null> {
  const token = await bearer();
  if (!token) return null;
  const { signal, done } = within(budgetMs);
  try {
    const response = await doFetch('/api/agent/voice-say', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    });
    if (!response.ok) return null;
    const reply = (await response.json()) as ComposeReply;
    return typeof reply.spoken === 'string' && reply.spoken.trim() ? reply.spoken : null;
  } catch {
    return null;
  } finally {
    done();
  }
}
