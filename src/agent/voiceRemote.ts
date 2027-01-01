import { silentApiToken } from '../auth/msal.js';

/**
 * The browser's side of the composing route.
 *
 * Best-effort and bounded: a line that cannot be composed within its budget is spoken from
 * the screen's wording. It never throws into the conversation. No key is held here; the
 * server holds the key and this sends the signed-in person's own token. The speaking itself
 * is the server's too (`voice-speak`, see `serverVoice.ts`); nothing about audio passes through here.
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

/** How the composer has fared this page: counts, and the last failure in a few words. */
export interface ComposeStatus {
  composed: number;
  failed: number;
  lastFailure: string | null;
}
const status: ComposeStatus = { composed: 0, failed: 0, lastFailure: null };
export const composeStatus = (): ComposeStatus => ({ ...status });
/** For tests only: back to a fresh page. */
export const resetComposeStatus = (): void => {
  status.composed = 0;
  status.failed = 0;
  status.lastFailure = null;
};

/** A server reason in a few words a person can read off a phone. */
export function shortReason(reason: string | null | undefined, httpStatus?: number): string {
  const r = reason ?? '';
  if (/credit balance/i.test(r)) return 'no API credit';
  if (/no model key/i.test(r)) return 'no key on server';
  if (/rate|429/i.test(r)) return 'rate limited';
  if (/abort|timeout|timed out/i.test(r)) return 'timed out';
  if (httpStatus && httpStatus >= 400) return `http ${httpStatus}`;
  const m = r.match(/"message":"([^"]{1,60})/);
  return (m ? m[1] : r).slice(0, 48) || 'unknown';
}
const failed = (why: string) => {
  status.failed += 1;
  status.lastFailure = why;
  return null;
};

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
  if (!token) return failed('not signed in');
  const { signal, done } = within(budgetMs);
  try {
    const response = await doFetch('/api/agent/voice-say', {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(request),
      signal,
    });
    let reply: ComposeReply | null = null;
    try {
      reply = (await response.json()) as ComposeReply;
    } catch {
      reply = null;
    }
    if (!response.ok) return failed(shortReason(reply?.reason, response.status));
    if (reply && typeof reply.spoken === 'string' && reply.spoken.trim()) {
      status.composed += 1;
      return reply.spoken;
    }
    return failed(shortReason(reply?.reason));
  } catch (error) {
    return failed(signal.aborted ? 'timed out' : shortReason(error instanceof Error ? error.message : String(error)));
  } finally {
    done();
  }
}
