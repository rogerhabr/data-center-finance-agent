import { apiToken, authConfigured } from './auth/msal.js';
import { hydrate } from './state.js';
import type { ModelInputs } from './engine/types.js';

/**
 * The corpus, as a screen rather than an endpoint.
 *
 * Every save any user makes lands in `model_versions`, and until now the only
 * way to read it was to call an API with a bearer token and parse JSONL. The
 * data was there; the ability to look at it was not.
 *
 * Nothing here widens who may read it. The server answers **404** to anyone not
 * on `ADMIN_EMAILS` — including a perfectly valid signed-in colleague — so the
 * client asking is not the client deciding. Every function below treats that
 * 404 as "there is nothing here for you" rather than as an error, which is what
 * keeps a non-admin's experience identical to the one they had before this
 * existed.
 */

export interface CorpusModel {
  modelId: string;
  name: string;
  ownerEmail: string;
  ownerName: string;
  lastSaved: string;
  versions: number;
}

export interface CorpusVersion {
  modelId: string;
  name: string;
  ownerEmail: string;
  ownerName: string;
  savedAt: string;
  appVersion: string;
  inputs: ModelInputs;
}

export interface Identity {
  email: string;
  name: string;
  /**
   * Server's answer about this caller, never the client's own claim.
   *
   * It decides whether the corpus screen renders. It does not decide whether
   * the corpus opens: every admin route re-checks the token for itself, so a
   * client that set this to true would get a 404 from all of them.
   */
  admin: boolean;
}

async function call<T>(path: string): Promise<{ ok: true; data: T } | { ok: false; status: number; error: string }> {
  if (!authConfigured) return { ok: false, status: 0, error: 'Sign-in is not configured for this build.' };
  try {
    const token = await apiToken();
    const response = await fetch(path, { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string };
      return {
        ok: false,
        status: response.status,
        error: detail.error ?? `Request failed (${response.status}).`,
      };
    }
    return { ok: true, data: (await response.json()) as T };
  } catch (error) {
    return { ok: false, status: 0, error: error instanceof Error ? error.message : 'Network error.' };
  }
}

/** Who the server says the caller is. Null when it cannot say. */
export async function whoAmI(): Promise<Identity | null> {
  const result = await call<Identity>('/api/me');
  return result.ok ? result.data : null;
}

/**
 * Every model in the tenant, newest first.
 *
 * An empty list and no access are deliberately the same shape here: a 404 means
 * the reader is not an admin, and the screen that calls this simply does not
 * render. There is no state in which a colleague is told they were refused.
 */
export async function listCorpus(): Promise<{ models: CorpusModel[]; error: string | null }> {
  // A build with no sign-in configured — every local dev run — has no corpus and
  // no admin to tell about it. Without this the screen rendered an error box
  // reading "Sign-in is not configured for this build" to everyone who opened
  // the app locally, which is both noise and an announcement.
  if (!authConfigured) return { models: [], error: null };

  const result = await call<{ models: CorpusModel[] }>('/api/admin/corpus?format=models');
  if (!result.ok) {
    return { models: [], error: result.status === 404 ? null : result.error };
  }
  return { models: result.data.models ?? [], error: null };
}

/**
 * One model's latest saved version.
 *
 * The inputs go through the same `hydrate` every other load does. A version
 * saved by an older build predates fields the engine now reads, and handing
 * those straight to the model is what put a black screen in front of someone
 * once already.
 */
export async function openCorpusModel(
  modelId: string,
): Promise<{ ok: true; version: CorpusVersion } | { ok: false; error: string }> {
  const result = await call<CorpusVersion>(`/api/admin/corpus?model=${encodeURIComponent(modelId)}`);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, version: { ...result.data, inputs: hydrate(result.data.inputs) } };
}
