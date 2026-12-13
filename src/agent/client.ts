import type { RunEntryView, RunView } from './runView.js';
import { apiToken, authConfigured } from '../auth/msal.js';
import { CHAT_FIRST_BYTE_MS, CONVERSE_TIMEOUT_MS, INTAKE_TIMEOUT_MS, RUN_CALL_TIMEOUT_MS, TOKEN_WAIT_MS } from './speech.js';
import type { ConverseOutcome } from './voice.js';
import type { ExtractOutcome } from './extraction.js';
import type { ModelInputs } from '../engine/types.js';
import type { IntakeResult } from '../../api/_lib/agent/converseIntake.js';

export type { ConverseOutcome };

/**
 * Talking to Rodge.
 *
 * Thin on purpose: it translates, it does not decide. In particular it never invents a
 * run, never retries a step into a different answer, and never turns an unavailable
 * backend into an empty success. A deployment with no database and no key must say so,
 * because an agent panel that silently does nothing looks exactly like an agent with
 * nothing to say.
 */

export interface RunAndEntries {
  run: RunView;
  entries: RunEntryView[];
}

export class RodgeUnavailable extends Error {
  constructor(
    message: string,
    /** True when the deployment simply is not configured, rather than something failing. */
    readonly unconfigured: boolean,
  ) {
    super(message);
    this.name = 'RodgeUnavailable';
  }
}

export interface ConverseRequest {
  said: string;
  question: { id: string; ask: string; unit: string; name: string } | null;
  citable: ReadonlyArray<{ path: string; label: string; format?: string }>;
  /** The computed case. It is the caller's own model and the server stores none of it. */
  results: unknown;
}

/** One turn of the brief. The case travels with it; the server keeps none of it. */
export interface IntakeRequest {
  said: string;
  scenario: ModelInputs;
  transcript: ReadonlyArray<{ role: 'rodge' | 'person'; text: string }>;
  /**
   * The paths the person has actually stated.
   *
   * Carried because the case now opens on the region's reference figures rather than on
   * zeros, so a populated field is no longer evidence that anybody said anything. Without
   * this the conversation would read its own benchmarks back as answers and finish before
   * it had asked.
   */
  told: readonly string[];
}

/** What came back: the turn, and the case with the turn's writes on it. */
export interface IntakeOutcome {
  result: IntakeResult;
  scenario: ModelInputs;
}

export interface ExtractRequest {
  document: { name: string; mediaType: 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp'; base64: string };
  fields: ReadonlyArray<{ path: string; label: string; unit: string; hint: string }>;
}

export interface RodgeClient {
  converse(request: ConverseRequest): Promise<ConverseOutcome>;
  intake(request: IntakeRequest): Promise<IntakeOutcome>;
  extract(request: ExtractRequest): Promise<ExtractOutcome>;
  create(goal: string, mode: RunView['mode']): Promise<RunView>;
  read(runId: string, afterSeq?: number): Promise<RunAndEntries>;
  step(runId: string): Promise<RunAndEntries>;
  steer(runId: string, text: string): Promise<void>;
  decide(runId: string, approved: boolean, note: string | null): Promise<RunView>;
  cancel(runId: string): Promise<RunView>;
}

/*
 * Every call carries a deadline.
 *
 * Without one, a function that is slow to start or never returns left Rodge in
 * "thinking" for as long as the platform allowed — sixty seconds on Vercel — with
 * nothing said and no way to tell a slow answer from a dead one. A deadline turns that
 * into the same situation as an unreachable server, which the caller already handles by
 * saying what the parser was going to say.
 */
/**
 * The bearer token for the agent routes, or nothing when this build has no sign-in.
 *
 * THIS FILE SENT NO TOKEN AT ALL, and every agent route reads one. `api/agent/[action].ts`
 * calls `authenticate(req.headers.authorization)` before it does anything else, so every
 * request this client has ever made from a deployment with sign-in turned on was answered
 * 401 — converse, intake, extract and every run. Rodge did not work in production, and
 * had not for as long as the route has required a token.
 *
 * It was invisible from both ends. Locally there is no sign-in and no API at all, so the
 * path is never exercised; in production the 401 was reported to the person as "there is
 * no model configured for this deployment", which is a sentence about the server's
 * configuration and sent everybody looking in the wrong place — including this session,
 * twice. Every other module that calls the API attaches the token the same way
 * (`corpus.ts`, `connectors.ts`, `collab.ts`, `remote.ts`, `narrative.ts`); this one was
 * simply missed.
 *
 * Absent sign-in it returns null and the header is omitted, which is what a local or
 * unauthenticated build needs.
 */
async function bearer(waitMs: number = TOKEN_WAIT_MS): Promise<string | null> {
  if (!authConfigured) return null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    // Bounded: see TOKEN_WAIT_MS. A renewal that never settles is treated as no token.
    return await Promise.race([
      apiToken(),
      new Promise<null>((resolve) => {
        timer = setTimeout(() => resolve(null), waitMs);
      }),
    ]);
  } catch {
    // Not signed in, or the token could not be renewed. The request goes without one and
    // the route's own 401 is what the caller sees — one refusal, from the side that knows.
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function call(path: string, init?: RequestInit, timeoutMs: number = RUN_CALL_TIMEOUT_MS): Promise<unknown> {
  // The token first, then the clock. The deadline is the server's, and it used to start
  // before the sign-in had produced a token, so a slow renewal spent it and the request
  // went out already aborted — or never went at all — under a message blaming the server.
  const token = await bearer();
  const controller = new AbortController();
  const deadline = setTimeout(() => controller.abort(), timeoutMs);
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      signal: controller.signal,
      headers: {
        'content-type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch (error) {
    clearTimeout(deadline);
    if (controller.signal.aborted) {
      throw new RodgeUnavailable(`The server did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, false);
    }
    throw new RodgeUnavailable(
      `Could not reach the server: ${error instanceof Error ? error.message : 'network error'}`,
      false,
    );
  }
  clearTimeout(deadline);

  if (response.status === 501) {
    // The deployment has no model configured. Distinct from a failure, and the panel
    // says something different about it.
    throw new RodgeUnavailable(
      'This deployment has no model configured, so Rodge cannot run here.',
      true,
    );
  }
  if (response.status === 401 || response.status === 403) {
    /*
     * `unconfigured` is false, and that is the correction rather than the wording.
     *
     * It was true, and every caller treats `unconfigured` as "this deployment has no
     * model" and prints exactly that, discarding the message above. So a refused token —
     * which is a thing about this person's session and fixable by them — was shown as a
     * missing server configuration, which is not. Two separate investigations in one
     * session went looking for an absent API key that was present the whole time.
     */
    throw new RodgeUnavailable(
      'Rodge could not be reached with your sign-in. Sign out and back in, then try again.',
      false,
    );
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new RodgeUnavailable(body.error ?? `The server returned ${response.status}.`, false);
  }
  return response.json();
}

/**
 * The conversation route, opened as a stream.
 *
 * Kept apart from `call` because the body is server-sent events read as they arrive, not
 * one JSON object. A 501 (no key) and a 404 (no API at all, as under `vite preview`) are
 * both "no model here", so the panel falls back to its grammar without a word lost.
 */
export async function openChat(body: unknown, signal: AbortSignal, firstByteMs: number = CHAT_FIRST_BYTE_MS): Promise<Response> {
  const token = await bearer();
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal.addEventListener('abort', onAbort, { once: true });
  const deadline = setTimeout(() => controller.abort(), firstByteMs);
  let response: Response;
  try {
    response = await fetch('/api/agent/chat', {
      method: 'POST',
      signal: controller.signal,
      headers: { 'content-type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch (error) {
    if (signal.aborted) throw error;
    throw new RodgeUnavailable(
      controller.signal.aborted ? 'The server did not start answering in time.' : `Could not reach the server: ${error instanceof Error ? error.message : 'network error'}`,
      false,
    );
  } finally {
    clearTimeout(deadline);
  }
  // From here the person's own abort still ends the read; the first-byte deadline is spent.
  if (response.status === 501 || response.status === 404) {
    throw new RodgeUnavailable('This deployment has no model configured, so Rodge cannot run here.', true);
  }
  if (response.status === 401 || response.status === 403) {
    throw new RodgeUnavailable('Rodge could not be reached with your sign-in. Sign out and back in, then try again.', false);
  }
  if (!response.ok || !response.body) {
    const detail = (await response.json().catch(() => ({}))) as { error?: string };
    throw new RodgeUnavailable(detail.error ?? `The server returned ${response.status}.`, false);
  }
  return response;
}

export const httpClient: RodgeClient = {
  async converse(request) {
    const body = (await call(
      '/api/agent/converse',
      { method: 'POST', body: JSON.stringify(request) },
      // A spoken turn cannot wait a minute. The parser's fallback is ready the whole time.
      CONVERSE_TIMEOUT_MS,
    )) as { result: ConverseOutcome };
    return body.result;
  },
  async intake(request) {
    // Its own deadline, not the spoken one: see INTAKE_TIMEOUT_MS.
    return (await call(
      '/api/agent/intake',
      { method: 'POST', body: JSON.stringify(request) },
      INTAKE_TIMEOUT_MS,
    )) as IntakeOutcome;
  },
  async extract(request) {
    // Reading a document is a long call; it gets the run deadline, not the spoken one.
    const body = (await call('/api/agent/extract', { method: 'POST', body: JSON.stringify(request) })) as { result: ExtractOutcome };
    return body.result;
  },
  async create(goal, mode) {
    const body = (await call('/api/agent/runs', {
      method: 'POST',
      body: JSON.stringify({ goal, mode }),
    })) as { run: RunView };
    return body.run;
  },
  async read(runId, afterSeq = 0) {
    return (await call(
      `/api/agent/run?run=${encodeURIComponent(runId)}&after=${afterSeq}`,
    )) as RunAndEntries;
  },
  async step(runId) {
    return (await call(`/api/agent/step?run=${encodeURIComponent(runId)}`, {
      method: 'POST',
      body: '{}',
    })) as RunAndEntries;
  },
  async steer(runId, text) {
    await call(`/api/agent/steer?run=${encodeURIComponent(runId)}`, {
      method: 'POST',
      body: JSON.stringify({ text }),
    });
  },
  async decide(runId, approved, note) {
    const body = (await call(`/api/agent/decide?run=${encodeURIComponent(runId)}`, {
      method: 'POST',
      body: JSON.stringify({ approved, note }),
    })) as { run: RunView };
    return body.run;
  },
  async cancel(runId) {
    const body = (await call(`/api/agent/cancel?run=${encodeURIComponent(runId)}`, {
      method: 'POST',
      body: JSON.stringify({ reason: 'Stopped from the panel.' }),
    })) as { run: RunView };
    return body.run;
  },
};
