/**
 * Audit evaluation — does the review stack catch what a model reviewer would?
 *
 *   npx tsx scripts/audit-eval/run.ts [--out <dir>] [--llm] [--regions dubai,riyadh]
 *
 * Deterministic layers always run (free, seconds). `--llm` adds the Claude
 * review (api/_lib/audit.ts) as a fourth layer: it needs ANTHROPIC_API_KEY and
 * costs real money — one call per seeded case plus one per clean base, about 69
 * calls on the default set. Writes <out>/audit-eval.json and AUDIT-EVAL.md.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runFinancing } from '../../src/engine/financing';
import { runChecks } from '../../src/engine/checks';
import type { RegionKey } from '../../src/engine/types';
import { runAudit } from '../../api/_lib/audit';
import { runIntegrity, type StoredResults } from '../../api/_lib/integrity';
import { BASE_REGIONS, evaluate, summarise, type Finding, type Reviewer } from './evaluate';

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const out = arg('--out') ?? 'audit-eval-out';
const regions = (arg('--regions')?.split(',') as RegionKey[] | undefined) ?? BASE_REGIONS;
const useLlm = process.argv.includes('--llm');

const claude: Reviewer = async (name, inputs, results) => {
  const { report } = await runAudit({
    name,
    inputs: inputs as never,
    results: results as never,
    checks: runChecks(inputs, results),
    criteria: runFinancing(inputs, results).criteria,
    integrity: runIntegrity(inputs, results as unknown as StoredResults),
  });
  return report.findings
    .filter((f) => f.severity !== 'info')
    .map((f): Finding => ({ layer: 'llm', key: f.tag, tag: f.tag, detail: `${f.location}: ${f.issue}` }));
};

async function main() {
  if (useLlm && !process.env.ANTHROPIC_API_KEY) throw new Error('--llm needs ANTHROPIC_API_KEY.');
  const { scores, cleanNoise, falseAlarms, controlsRun } = await evaluate({ regions, reviewer: useLlm ? claude : undefined });
  const s = summarise(scores);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'audit-eval.json'), JSON.stringify({ summary: s, scores, cleanNoise, falseAlarms, controlsRun }, null, 1));

  const pct = (x: { caught: number; of: number } | null) => (x ? `${x.caught}/${x.of} (${Math.round((100 * x.caught) / x.of)}%)` : 'not run');
  const defects = [...new Set(scores.map((c) => c.defect))];
  const md = [
    '# Audit evaluation',
    '',
    `Bases: ${regions.join(', ')} (clean, debt sized to covenant) · ${defects.length} seeded defects · ${scores.length} cases`,
    '',
    '| Layer | Caught |',
    '|---|---:|',
    `| Design checks | ${pct(s.per.checks)} |`,
    `| Lender criteria | ${pct(s.per.criteria)} |`,
    `| Integrity identities | ${pct(s.per.integrity)} |`,
    `| **Deterministic stack** | **${pct(s.deterministic)}** |`,
    `| Claude review | ${pct(s.per.llm)} |`,
    `| **Any layer** | **${pct(s.any)}** |`,
    '',
    `False alarms on ${controlsRun} near-miss controls: **${falseAlarms.length}**`,
    ...falseAlarms.map((f) => `- ${f.control} @ ${f.base}: ${f.finding}`),
    '',
    '## By defect',
    '',
    '| Defect | ' + regions.join(' | ') + ' |',
    '|---|' + regions.map(() => '---').join('|') + '|',
    ...defects.map((d) => {
      const row = regions.map((r) => {
        const c = scores.find((x) => x.defect === d && x.base === r)!;
        const by = (['checks', 'criteria', 'integrity', 'llm'] as const).filter((l) => c.layers[l]?.caught);
        return by.length ? by.join('+') : '**miss**';
      });
      return `| ${d} | ${row.join(' | ')} |`;
    }),
    '',
    '## Raised on the clean bases (warning or worse)',
    '',
    ...Object.entries(cleanNoise).map(([r, f]) => `- ${r}: ${f.map((x) => `${x.layer}:${x.key}`).join(', ') || 'none'}`),
    '',
  ].join('\n');
  writeFileSync(join(out, 'AUDIT-EVAL.md'), md);
  console.log(md);
}

main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
