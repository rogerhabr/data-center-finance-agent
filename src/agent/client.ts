import { apiToken, authConfigured } from '../auth/msal.js';
import type { ExtractOutcome } from './extraction.js';
import type { KnownFact, PositionOutcome, Requirement, RequirementsOutcome } from './requirements.js';

/**
 * Reading a provided document, through the agent route's `extract` action.
 *
 * This file used to be the whole of the client for Rodge, the conversational assistant.
 * Rodge was removed; what is left is the one call the documents checklist and the
 * knowledge base still make. Thin on purpose: it translates, it does not decide, and it
 * never turns an unavailable backend into an empty success.
 */

/** How long a document read may take. Vercel's own ceiling is 60 s; this sits just past it (estimated). */
export const EXTRACT_TIMEOUT_MS = 65_000;

export class ExtractUnavailable extends Error {
  constructor(
    message: string,
    /** True when the deployment simply is not configured, rather than something failing. */
    readonly unconfigured: boolean,
  ) {
    super(message);
    this.name = 'ExtractUnavailable';
  }
}

export interface ExtractRequest {
  document: { name: string; mediaType: 'application/pdf' | 'text/plain' | 'image/png' | 'image/jpeg' | 'image/webp'; base64: string };
  fields: ReadonlyArray<{ path: string; label: string; unit: string; hint: string }>;
}

export interface ExtractClient {
  extract(request: ExtractRequest): Promise<ExtractOutcome>;
}

/**
 * Reading an employer's requirements, and answering them.
 *
 * Two calls because they are re-run for different reasons: the document is read once and
 * the answer is re-taken every time the team learns another fact.
 */
export interface RequirementsClient {
  requirements(document: ExtractRequest['document']): Promise<RequirementsOutcome>;
  assess(input: { requirements: readonly Requirement[]; facts: readonly KnownFact[] }): Promise<PositionOutcome>;
}

/** Reading a whole requirements document takes longer than reading a figure out of one. */
export const REQUIREMENTS_TIMEOUT_MS = 120_000;

/**
 * Driving a run: the durable agent's surface, as a conversation uses it.
 *
 * Five calls rather than one, because a run is not a request. It is created, then advanced a
 * turn at a time — the platform kills a function at sixty seconds and a run is longer than
 * that, so there is no call that takes a goal and returns an answer. The caller loops `step`
 * until the run settles or stops to ask something, which is also what makes the work legible
 * while it happens rather than only once it is over.
 */
export interface RunClient {
  /**
   * Supervised by default, and that is the whole shape of the conversation: a change the
   * goal did not name is parked and asked about rather than made, so the gate the agent
   * already had becomes the turn where it asks and the person answers.
   */
  createRun(input: { goal: string; mode?: 'supervised' | 'autonomous'; scenario?: unknown }): Promise<{ run: AgentRunView }>;
  readRun(runId: string, after?: number): Promise<RunReply>;
  stepRun(runId: string, after?: number): Promise<StepReply>;
  steerRun(runId: string, text: string): Promise<void>;
  decideRun(runId: string, approve: boolean, note?: string | null): Promise<void>;
}

/** A run and whatever of its timeline the caller asked for. */
export interface RunReply {
  run: AgentRunView;
  entries: readonly RunEntryView[];
}

/**
 * A step, which may not have happened.
 *
 * `ok: false` is ordinary: `busy` means another caller holds the lease, `terminal` that the
 * run settled, `budget_exhausted` that it ran out of turns. None is an error to show as one,
 * and all of them are answered 409 by the route, so the client must not treat the status as
 * a failure.
 */
export interface StepReply extends RunReply {
  ok: boolean;
  reason?: 'not_found' | 'terminal' | 'busy' | 'budget_exhausted' | string;
}

/** The run as a reader needs it. The store's own shape, narrowed to what crosses the wire. */
export interface AgentRunView {
  runId: string;
  goal: string;
  status: 'queued' | 'running' | 'awaiting_approval' | 'done' | 'failed' | 'cancelled';
  stepCount: number;
  stepBudget: number;
  failure: string | null;
  /**
   * The run's own case, as it stands.
   *
   * Unknown rather than `ModelInputs` because it crossed the wire: it is whatever the run
   * last saved, and a caller adopting it has to put it through `hydrate` like any other
   * stored case. Typing it as the engine's own input here would be asserting a shape nobody
   * checked, on the one value a reader might take into their real model.
   */
  scenario?: unknown;
}

/** One thing that happened, in the order it happened. */
export interface RunEntryView {
  seq: number;
  uuid: string;
  kind: 'plan' | 'tool_call' | 'tool_result' | 'approval_request' | 'approval' | 'steer' | 'note' | 'error';
  step: number;
  payload: unknown;
  createdAt: string;
}

/**
 * A single step may spend the whole function budget on one model turn, so it is given the
 * platform's own ceiling and a little more: a step that returns at fifty-nine seconds is a
 * step that worked, and timing it out at thirty would abandon a turn the run has paid for
 * and already committed.
 */
export const STEP_TIMEOUT_MS = 70_000;

/**
 * The bearer token for the agent route, or nothing when this build has no sign-in.
 *
 * The route calls `authenticate(req.headers.authorization)` before anything else, so a
 * request without a token from a deployment with sign-in is answered 401. Absent sign-in
 * the header is omitted, which is what a local build needs.
 */
async function bearer(): Promise<string | null> {
  if (!authConfigured) return null;
  try {
    return await apiToken();
  } catch {
    // Not signed in, or the token could not be renewed. The route's own 401 is what the
    // caller then sees: one refusal, from the side that knows.
    return null;
  }
}

/**
 * `alsoOk` names statuses this caller wants the body of rather than an exception.
 *
 * A step that did not happen is answered 409 with a reason, and that is an ordinary outcome
 * of asking a durable run to advance — busy, settled, out of turns. Passing it through here,
 * rather than refetching in the one method that needs it, keeps the sign-in, the timeout and
 * the abort handling in the single place that has always had them.
 */
async function call(
  path: string,
  init: RequestInit,
  timeoutMs: number = EXTRACT_TIMEOUT_MS,
  alsoOk: readonly number[] = [],
): Promise<unknown> {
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
        ...(init.headers ?? {}),
      },
    });
  } catch (error) {
    clearTimeout(deadline);
    if (controller.signal.aborted) {
      throw new ExtractUnavailable(`The server did not answer within ${Math.round(timeoutMs / 1000)} seconds.`, false);
    }
    throw new ExtractUnavailable(`Could not reach the server: ${error instanceof Error ? error.message : 'network error'}`, false);
  }
  clearTimeout(deadline);

  if (response.status === 501) {
    throw new ExtractUnavailable('This deployment has no model configured, so documents cannot be read here.', true);
  }
  if (response.status === 401 || response.status === 403) {
    // Not `unconfigured`: a refused token is about this person's session and fixable by them.
    throw new ExtractUnavailable('The document reader could not be reached with your sign-in. Sign out and back in, then try again.', false);
  }
  if (!response.ok && !alsoOk.includes(response.status)) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ExtractUnavailable(body.error ?? `The server returned ${response.status}.`, false);
  }
  return response.json();
}

export const httpClient: ExtractClient & RequirementsClient & RunClient = {
  async extract(request) {
    const body = (await call('/api/agent/extract', { method: 'POST', body: JSON.stringify(request) })) as { result: ExtractOutcome };
    return body.result;
  },
  async requirements(document) {
    const body = (await call(
      '/api/agent/requirements',
      { method: 'POST', body: JSON.stringify({ document }) },
      REQUIREMENTS_TIMEOUT_MS,
    )) as { result: RequirementsOutcome };
    return body.result;
  },
  async assess(input) {
    const body = (await call(
      '/api/agent/assess',
      { method: 'POST', body: JSON.stringify(input) },
      REQUIREMENTS_TIMEOUT_MS,
    )) as { result: PositionOutcome };
    return body.result;
  },

  async createRun(input) {
    return (await call('/api/agent/runs', {
      method: 'POST',
      body: JSON.stringify({ mode: 'supervised', ...input }),
    })) as { run: AgentRunView };
  },

  async readRun(runId, after = 0) {
    return (await call(`/api/agent/run?run=${encodeURIComponent(runId)}&after=${after}`, { method: 'GET' })) as RunReply;
  },

  async stepRun(runId, after = 0) {
    // 409 is a step that did not happen, not a failure; see `call`.
    const body = (await call(
      `/api/agent/step?run=${encodeURIComponent(runId)}&after=${after}`,
      { method: 'POST' },
      STEP_TIMEOUT_MS,
      [409],
    )) as Partial<StepReply>;
    return { ok: Boolean(body.ok), reason: body.reason, run: body.run as AgentRunView, entries: body.entries ?? [] };
  },

  async steerRun(runId, text) {
    await call(`/api/agent/steer?run=${encodeURIComponent(runId)}`, { method: 'POST', body: JSON.stringify({ text }) });
  },

  async decideRun(runId, approve, note = null) {
    await call(`/api/agent/decide?run=${encodeURIComponent(runId)}`, {
      method: 'POST',
      body: JSON.stringify({ approve, note }),
    });
  },
};
