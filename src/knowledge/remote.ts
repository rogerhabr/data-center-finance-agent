import { call, type RemoteOutcome } from '../remote.js';
import type { KnowledgeAction } from './rules.js';
import type { KnowledgeDraft, KnowledgeEntry, KnowledgeStatus } from './types.js';

/**
 * The browser's half of the knowledge API. The case id is sent, never a client name: the
 * server reads the client from the case after checking the caller may open it.
 */

const q = (params: Record<string, string | number | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== null && v !== undefined && v !== '') s.set(k, String(v));
  const text = s.toString();
  return text ? `?${text}` : '';
};

export function listKnowledge(
  modelId: string | null,
  status?: KnowledgeStatus,
): Promise<RemoteOutcome<{ entries: KnowledgeEntry[]; approver: boolean; client: string | null }>> {
  return call(`/api/agent/knowledge-entries${q({ modelId, status })}`);
}

export function knowledgeEntry(
  id: number,
  modelId: string | null,
): Promise<RemoteOutcome<{ entry: KnowledgeEntry; events: Array<{ at: string; actor: string; action: string; note: string | null }> | null }>> {
  return call(`/api/agent/knowledge-entry${q({ id, modelId })}`);
}

/** Every approved entry a case may draw on, figures and statements, and the case's client. */
export async function approvedKnowledge(modelId: string | null): Promise<RemoteOutcome<{ entries: KnowledgeEntry[]; client: string | null }>> {
  const r = await listKnowledge(modelId, 'approved');
  return r.ok ? { ok: true, data: { entries: r.data?.entries ?? [], client: r.data?.client ?? null } } : { ok: false, error: r.error };
}

export function submitKnowledge(draft: KnowledgeDraft, fromCase: string | null): Promise<RemoteOutcome<{ entry: KnowledgeEntry }>> {
  return call('/api/agent/knowledge-submit', { method: 'POST', body: JSON.stringify({ draft, ...(fromCase ? { modelId: fromCase } : {}) }) });
}

export function decideKnowledge(
  id: number,
  action: KnowledgeAction,
  options: { note?: string; supersededBy?: number } = {},
): Promise<RemoteOutcome<{ entry: KnowledgeEntry }>> {
  return call('/api/agent/knowledge-decide', { method: 'POST', body: JSON.stringify({ id, action, ...options }) });
}

/** Say which client a case belongs to. The owner only; empty unassigns it. */
export function setCaseClient(modelId: string, client: string): Promise<RemoteOutcome<{ id: string; client: string | null }>> {
  return call(`/api/models/${encodeURIComponent(modelId)}`, { method: 'PATCH', body: JSON.stringify({ client }) });
}
