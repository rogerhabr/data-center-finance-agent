import { apiToken, authConfigured } from '../auth/msal.js';
import type { ModelInputs } from '../engine/types.js';
import type { Discipline, PanelReport } from './types.js';

/**
 * The one part of the panel a language model writes.
 *
 * Every number on the dashboard is computed by the engine and stays computed.
 * What this adds is the argument a specialist would make about those numbers —
 * which lever they would pull, what they would want from the other two, what
 * they would refuse to sign. That is a judgement, and judgement is the only
 * thing worth asking a model for in a document whose whole value is that its
 * arithmetic can be traced.
 *
 * It is asked for rather than automatic, because it costs money and several
 * seconds, and because a page that silently calls a model every time an input
 * changes is a page nobody can predict the bill for. The dashboard is complete
 * without it.
 */

/**
 * Whether this deployment can write commentary at all: signed in, and the
 * server holds a model key. Anything short of a clear yes counts as no, so the
 * page never offers a button that can only fail.
 */
export async function narrativeConfigured(): Promise<boolean> {
  if (!authConfigured) return false;
  try {
    const token = await apiToken();
    const response = await fetch('/api/narrative', { headers: { Authorization: `Bearer ${token}` } });
    if (!response.ok) return false;
    return ((await response.json()) as { configured?: boolean }).configured === true;
  } catch {
    return false;
  }
}

/** What to tell the reader, given whether commentary is available. */
export function narrativeAvailability(configured: boolean): string {
  return configured
    ? 'Ask the panel to comment and each specialist writes up its own position — the numbers stay computed either way.'
    : 'Written commentary is off on this deployment (no model key); the findings above do not depend on it.';
}

export async function requestNarrative(
  report: PanelReport,
  inputs: ModelInputs,
): Promise<Partial<Record<Discipline, string>>> {
  if (!authConfigured) {
    throw new Error(
      'Written commentary is only available on a deployment with sign-in and a model key configured.',
    );
  }
  const token = await apiToken();
  const response = await fetch('/api/narrative', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      project: inputs.technical.projectName,
      region: inputs.technical.region,
      verdict: report.verdict,
      // Only what the panel already computed and displays. The model is being
      // asked to argue about figures the reader can see, not handed the case to
      // work out for itself.
      agents: report.agents.map((a) => ({
        discipline: a.discipline,
        role: a.role,
        brief: a.brief,
        verdict: a.verdict,
        summary: a.summary,
        headline: a.headline,
        findings: a.findings.map((f) => ({
          label: f.label,
          status: f.status,
          value: f.value,
          detail: f.detail,
        })),
        consumes: a.consumes.map((h) => ({ label: h.label, value: h.value })),
        produces: a.produces.map((h) => ({ label: h.label, value: h.value })),
      })),
    }),
  });

  if (response.status === 501) {
    throw new Error(
      'This deployment has no model key configured, so the panel cannot write commentary. Every number on the page is computed and unaffected.',
    );
  }
  if (!response.ok) {
    const detail = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(detail.error ?? `The panel could not be reached (${response.status}).`);
  }
  const body = (await response.json()) as { narratives?: Partial<Record<Discipline, string>> };
  return body.narratives ?? {};
}
