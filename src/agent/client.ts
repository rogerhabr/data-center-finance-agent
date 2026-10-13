import type { RunEntryView, RunView } from './runView';
import type { ConverseOutcome } from './voice';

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

export interface RodgeClient {
  converse(request: ConverseRequest): Promise<ConverseOutcome>;
  create(goal: string, mode: RunView['mode']): Promise<RunView>;
  read(runId: string, afterSeq?: number): Promise<RunAndEntries>;
  step(runId: string): Promise<RunAndEntries>;
  steer(runId: string, text: string): Promise<void>;
  decide(runId: string, approved: boolean, note: string | null): Promise<RunView>;
  cancel(runId: string): Promise<RunView>;
}

async function call(path: string, init?: RequestInit): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(path, {
      ...init,
      headers: { 'content-type': 'application/json', ...(init?.headers ?? {}) },
    });
  } catch (error) {
    throw new RodgeUnavailable(
      `Could not reach the server: ${error instanceof Error ? error.message : 'network error'}`,
      false,
    );
  }

  if (response.status === 501) {
    // The deployment has no model configured. Distinct from a failure, and the panel
    // says something different about it.
    throw new RodgeUnavailable(
      'This deployment has no model configured, so Rodge cannot run here.',
      true,
    );
  }
  if (response.status === 401 || response.status === 403) {
    throw new RodgeUnavailable('Sign in to run Rodge — runs are stored against your account.', true);
  }
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new RodgeUnavailable(body.error ?? `The server returned ${response.status}.`, false);
  }
  return response.json();
}

export const httpClient: RodgeClient = {
  async converse(request) {
    const body = (await call('/api/agent/converse', {
      method: 'POST',
      body: JSON.stringify(request),
    })) as { result: ConverseOutcome };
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
