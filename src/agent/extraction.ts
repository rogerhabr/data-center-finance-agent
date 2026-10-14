import type { Change } from './voice';

/** One finding as the server returns it. Mirrors `api/_lib/agent/extract.ts`. */
export interface Finding {
  path: string;
  found: boolean;
  value: number | null;
  unit: string | null;
  quote: string | null;
  page: number | null;
  refused?: string;
}

export type ExtractOutcome = { kind: 'findings'; findings: Finding[] } | { kind: 'unclear'; why: string };

/**
 * The changes a set of findings proposes — never applies. Each is a pending change the
 * person confirms, read back with its document and page so what is being accepted is the
 * evidence, not the number. A finding without a finite value proposes nothing.
 */
export function changesFromFindings(findings: readonly Finding[], documentName: string): Change[] {
  const out: Change[] = [];
  for (const f of findings) {
    if (!f.found || f.value === null || !Number.isFinite(f.value)) continue;
    const [section, key] = f.path.split('.');
    if (!section || !key) continue;
    const where = f.page !== null ? `page ${f.page} of ${documentName}` : documentName;
    out.push({
      section: section as Change['section'],
      key,
      value: f.value,
      spoken: `${key} to ${f.value}${f.unit ? ` ${f.unit}` : ''}, from ${where}`,
    });
  }
  return out;
}
