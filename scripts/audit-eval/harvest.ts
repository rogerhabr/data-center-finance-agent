/**
 * Turn triaged audit findings into evaluation data.
 *
 *   POSTGRES_URL=... npx tsx scripts/audit-eval/harvest.ts [--out audit-eval-real]
 *
 * Reads every finding someone confirmed or dismissed (model_audits.triage) with
 * the inputs of the version it was about, and writes:
 *
 *   confirmed.json — real defects. `run.ts --real <dir>` re-runs each case and
 *                    checks whether the deterministic layers now flag that area
 *                    too; a confirmed finding only Claude caught is a gap the
 *                    free, instant layers should learn to close.
 *   dismissed.json — the reviewer's false alarms on real cases.
 *   PRECISION.md   — confirmed / (confirmed + dismissed), per source.
 *
 * The output holds deal inputs, so it is written outside version control
 * (audit-eval-real/ is gitignored) and never committed: deal data does not
 * enter the repository.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const out = arg('--out') ?? 'audit-eval-real';

export interface RealCase {
  modelId: string;
  versionId: string;
  source: string;
  tag: string;
  severity: string;
  location: string;
  issue: string;
  verdict: 'confirmed' | 'dismissed';
  note: string | null;
  inputs: unknown;
}

async function main() {
  const url = process.env.POSTGRES_URL;
  if (!url) throw new Error('POSTGRES_URL is not set.');
  const client = new pg.Client({ connectionString: url, ssl: url.includes('localhost') ? undefined : { rejectUnauthorized: true } });
  await client.connect();
  try {
    const { rows } = await client.query(
      `SELECT a.model_id, a.version_id, a.source, a.report, a.triage, v.inputs
         FROM model_audits a JOIN model_versions v ON v.version_id = a.version_id
        WHERE a.triage <> '{}'::jsonb`,
    );
    const cases: RealCase[] = [];
    for (const r of rows) {
      const findings = (r.report as { findings?: Array<Record<string, string>> }).findings ?? [];
      for (const [idx, t] of Object.entries(r.triage as Record<string, { verdict: 'confirmed' | 'dismissed'; note: string | null }>)) {
        const f = findings[Number(idx)];
        if (!f) continue;
        cases.push({
          modelId: r.model_id, versionId: String(r.version_id), source: r.source,
          tag: f.tag ?? 'untagged', severity: f.severity, location: f.location, issue: f.issue,
          verdict: t.verdict, note: t.note, inputs: r.inputs,
        });
      }
    }
    mkdirSync(out, { recursive: true });
    const confirmed = cases.filter((c) => c.verdict === 'confirmed');
    const dismissed = cases.filter((c) => c.verdict === 'dismissed');
    writeFileSync(join(out, 'confirmed.json'), JSON.stringify(confirmed, null, 1));
    writeFileSync(join(out, 'dismissed.json'), JSON.stringify(dismissed, null, 1));

    const sources = [...new Set(cases.map((c) => c.source))];
    const md = [
      '# Audit precision on real cases',
      '',
      `${cases.length} triaged findings · ${confirmed.length} confirmed · ${dismissed.length} dismissed`,
      '',
      '| Source | Confirmed | Dismissed | Precision |',
      '|---|---:|---:|---:|',
      ...sources.map((s) => {
        const c = confirmed.filter((x) => x.source === s).length;
        const d = dismissed.filter((x) => x.source === s).length;
        return `| ${s} | ${c} | ${d} | ${c + d ? `${Math.round((100 * c) / (c + d))}%` : '—'} |`;
      }),
      '',
      '## Dismissed, by area (what the reviewer over-flags)',
      '',
      ...Object.entries(
        dismissed.reduce<Record<string, number>>((m, c) => ((m[c.tag] = (m[c.tag] ?? 0) + 1), m), {}),
      ).sort((a, b) => b[1] - a[1]).map(([tag, n]) => `- ${tag}: ${n}`),
      '',
    ].join('\n');
    writeFileSync(join(out, 'PRECISION.md'), md);
    console.log(md);
  } finally {
    await client.end();
  }
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
