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

async function call(path: string, init: RequestInit, timeoutMs: number = EXTRACT_TIMEOUT_MS): Promise<unknown> {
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
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { error?: string };
    throw new ExtractUnavailable(body.error ?? `The server returned ${response.status}.`, false);
  }
  return response.json();
}

export const httpClient: ExtractClient & RequirementsClient = {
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
};
