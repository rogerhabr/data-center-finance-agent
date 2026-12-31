import { silentApiToken } from '../auth/msal.js';

/**
 * The browser's side of the two voice routes.
 *
 * Both calls are best-effort and bounded: a line that cannot be composed within its budget
 * is spoken from the screen's wording, and a line that cannot be synthesised is spoken by
 * the browser. Neither ever throws into the conversation. No key is held here; the server
 * holds the keys and this sends the signed-in person's own token.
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
export const SPEECH_BUDGET_MS = 9_000;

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

/** Audio for the line, or null when no neural voice answered within the budget. */
export async function fetchSpeech(text: string, doFetch: Fetch = fetch, budgetMs = SPEECH_BUDGET_MS): Promise<Blob | null> {
  const token = await bearer();
  if (!token) return null;
  const { signal, done } = within(budgetMs);
  try {
    const response = await doFetch('/api/agent/voice-speak', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
      signal,
    });
    if (!response.ok) return null;
    const blob = await response.blob();
    return blob.size > 0 ? blob : null;
  } catch {
    return null;
  } finally {
    done();
  }
}
