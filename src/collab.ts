import { apiToken, authConfigured } from './auth/msal.js';

/**
 * Sharing a model, and who last changed what in it.
 *
 * Attribution is derived on the server from the version history rather than
 * stored, so it cannot fall out of step with the saves it describes.
 */

export interface Share {
  email: string;
  invitedBy: string;
  invitedAt: string;
}

export interface ShareState {
  role: 'owner' | 'collaborator';
  ownerEmail: string;
  /** Empty for a collaborator: the list is the owner's to see. */
  shares: Share[];
  /**
   * Whether `shares` is the whole truth.
   *
   * False means the server withheld the list, not that the model is shared with
   * nobody. The two have to be distinguishable or a collaborator is told a
   * model they are demonstrably on has no collaborators. Older responses did
   * not carry the field, so it is optional and read as withheld unless the
   * caller is the owner.
   */
  sharesVisible?: boolean;
}

export interface FieldEdit {
  field: string;
  email: string;
  name: string;
  at: string;
  from: string;
  to: string;
}

export type EditsByField = Record<string, FieldEdit>;

export interface CollabOutcome<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<CollabOutcome<T>> {
  if (!authConfigured) return { ok: false, error: 'Sign-in is not configured for this build.' };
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
      const detail = (await response.json().catch(() => ({}))) as { error?: string };
      return { ok: false, error: detail.error ?? `Request failed (${response.status}).` };
    }
    return { ok: true, data: (await response.json()) as T };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.message : 'Network error.' };
  }
}

export async function listShares(modelId: string): Promise<CollabOutcome<ShareState>> {
  return call<ShareState>(`/api/models/${encodeURIComponent(modelId)}/shares`);
}

export async function inviteToModel(
  modelId: string,
  email: string,
): Promise<CollabOutcome<{ shared: string }>> {
  return call(`/api/models/${encodeURIComponent(modelId)}/shares`, {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function revokeShare(
  modelId: string,
  email: string,
): Promise<CollabOutcome<{ revoked: string }>> {
  return call(
    `/api/models/${encodeURIComponent(modelId)}/shares?email=${encodeURIComponent(email)}`,
    { method: 'DELETE' },
  );
}

export async function loadEdits(modelId: string): Promise<CollabOutcome<EditsByField>> {
  const result = await call<{ edits: EditsByField; versions: number }>(
    `/api/models/${encodeURIComponent(modelId)}/history`,
  );
  if (!result.ok) return { ok: false, error: result.error };
  return { ok: true, data: result.data?.edits ?? {} };
}

/** Edit on one field, or nothing. Keyed the same way the UI patches inputs. */
export function editFor(
  edits: EditsByField | null,
  section: string,
  key: string,
): FieldEdit | undefined {
  return edits?.[`${section}.${key}`];
}

/** "3 minutes ago" — a timestamp on a field bubble is noise; elapsed time is not. */
export function since(iso: string): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - then) / 1000));
  if (seconds < 60) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  return days < 30 ? `${days}d ago` : new Date(iso).toLocaleDateString();
}

/** Initials for the marker, so a field can carry attribution without a sentence. */
export function initials(name: string, email: string): string {
  const source = (name || email).trim();
  const parts = source.split(/[\s.@]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? '')).toUpperCase() || '?';
}
