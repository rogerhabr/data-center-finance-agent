import { apiToken, authConfigured } from './auth/msal.js';
import type { ModelInputs } from './engine/types.js';
import type { SavedModel } from './state.js';

/**
 * Server-side models. The same shape the local store uses, so a model can move
 * between the two without translation and the UI can list them side by side.
 */

export interface RemoteOutcome<T> {
  ok: boolean;
  data?: T;
  error?: string;
  /** Every reason a submission was refused, when the server gave them. */
  problems?: string[];
}

export const remoteEnabled = authConfigured;

export async function call<T>(path: string, init: RequestInit = {}): Promise<RemoteOutcome<T>> {
  if (!remoteEnabled) return { ok: false, error: 'Sign-in is not configured for this build.' };
  try {
    const token = await apiToken();
    const response = await fetch(path, {
      ...init,
      headers: {
        ...(init.headers ?? {}),
        Authorization: `Bearer ${token}`,
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      },
    });
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as { error?: string; problems?: unknown };
      const problems = Array.isArray(detail.problems) ? detail.problems.filter((p): p is string => typeof p === 'string') : undefined;
      return { ok: false, error: detail.error ?? `Request failed (${response.status}).`, ...(problems?.length ? { problems } : {}) };
    }
    return { ok: true, data: (await response.json()) as T };
  } catch (error) {
    // Offline, blocked by a corporate proxy, or a redirect in flight. The local
    // store still works, so this is reported rather than thrown.
    return { ok: false, error: error instanceof Error ? error.message : 'Network error.' };
  }
}

export async function listRemoteModels(): Promise<RemoteOutcome<SavedModel[]>> {
  const result = await call<{ models: SavedModel[] }>('/api/models');
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data?.models ?? [] };
}

export async function saveRemoteModel(payload: {
  id?: string;
  name: string;
  inputs: ModelInputs;
  results?: unknown;
  checks?: unknown;
  appVersion?: string;
}): Promise<RemoteOutcome<{ id: string; name: string; savedAt: string; integrity: SaveIntegrity | null }>> {
  const result = await call<{ model: { id: string; name: string; savedAt: string }; integrity?: SaveIntegrity | null }>(
    '/api/models',
    { method: 'POST', body: JSON.stringify(payload) },
  );
  if (!result.ok || !result.data) return { ok: false, error: result.error };
  return { ok: true, data: { ...result.data.model, integrity: result.data.integrity ?? null } };
}

/** What the server's integrity identities made of the version just saved. */
export interface SaveIntegrity {
  fail: Array<{ id: string; label: string; detail: string }>;
  warn: Array<{ id: string; label: string; detail: string }>;
}

export interface AuditFinding {
  severity: 'critical' | 'warning' | 'info';
  category: string;
  location: string;
  issue: string;
  suggestedFix: string;
}

export interface IntegrityCheck {
  id: string;
  label: string;
  status: 'pass' | 'warn' | 'fail';
  detail: string;
}

export type TriageVerdict = 'confirmed' | 'dismissed';
export interface TriageEntry {
  verdict: TriageVerdict;
  by: string;
  at: string;
  note: string | null;
}

export interface ModelAudit {
  auditId: string;
  versionId: string;
  createdAt: string;
  model: string;
  /** 'manual' when someone clicked Run audit, 'nightly' from the scheduled batch. */
  source?: string;
  report: { overall: string; summary: string; findings: AuditFinding[] };
  integrity: IntegrityCheck[];
  /** Keyed by finding index. */
  triage?: Record<string, TriageEntry>;
}

/**
 * Audits of a model, newest first — clicked and nightly — and whether this
 * deployment can run a new one (false when it has no Anthropic key).
 */
export async function listAudits(id: string): Promise<RemoteOutcome<{ audits: ModelAudit[]; configured: boolean }>> {
  const result = await call<{ audits: ModelAudit[]; configured?: boolean }>(`/api/models/${encodeURIComponent(id)}/audit`);
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: { audits: result.data?.audits ?? [], configured: result.data?.configured !== false } };
}

/** Confirm or dismiss one finding; null clears the verdict. */
export async function triageFinding(
  id: string,
  auditId: string,
  finding: number,
  verdict: TriageVerdict | null,
): Promise<RemoteOutcome<Record<string, TriageEntry>>> {
  const result = await call<{ triage: Record<string, TriageEntry> }>(`/api/models/${encodeURIComponent(id)}/audit`, {
    method: 'PATCH',
    body: JSON.stringify({ auditId, finding, verdict }),
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data?.triage ?? {} };
}

/** Audits the latest *saved* version of a model — save first, then audit. */
export async function auditRemoteModel(id: string): Promise<RemoteOutcome<ModelAudit>> {
  const result = await call<{ audit: ModelAudit }>(`/api/models/${encodeURIComponent(id)}/audit`, {
    method: 'POST',
  });
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data?.audit };
}

export async function deleteRemoteModel(id: string): Promise<RemoteOutcome<unknown>> {
  return call(`/api/models/${encodeURIComponent(id)}`, { method: 'DELETE' });
}
