/**
 * Audit evaluation — does the review stack catch what a model reviewer would?
 *
 *   npx tsx scripts/audit-eval/run.ts [--out <dir>] [--llm] [--regions dubai,riyadh]
 *   npx tsx scripts/audit-eval/run.ts --selftest
 *
 * Deterministic layers always run (free, seconds). `--llm` adds the Claude
 * review (api/_lib/audit.ts) as a fourth layer: it needs ANTHROPIC_API_KEY and
 * costs real money — one call per seeded case plus one per clean base, about 69
 * calls on the default set. Writes <out>/audit-eval.json and AUDIT-EVAL.md.
 *
 * `--selftest` proves the harness can fail. The deterministic stack scores 69 of 69,
 * which is exactly the suspiciously perfect reading this repository has been caught by
 * before — a measurement that cannot fail is not a measurement. So the selftest blinds
 * the layers and requires the recall to collapse: all three off must score zero, and at
 * least one layer must be load-bearing on its own. It takes seconds and costs nothing.
 */
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { runFinancing } from '../../src/engine/financing.js';
import { runChecks } from '../../src/engine/checks.js';
import type { RegionKey } from '../../src/engine/types.js';
import { runAudit } from '../../api/_lib/audit.js';
import { runIntegrity, type StoredResults } from '../../api/_lib/integrity.js';
import { runModel } from '../../src/engine/model.js';
import { hydrate } from '../../src/state.js';
import type { ModelInputs } from '../../src/engine/types.js';
import { BASE_REGIONS, deterministic, evaluate, summarise, type Finding, type Layer, type Reviewer } from './evaluate.js';
import type { RealCase } from './harvest.js';

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const out = arg('--out') ?? 'audit-eval-out';
const regions = (arg('--regions')?.split(',') as RegionKey[] | undefined) ?? BASE_REGIONS;
const useLlm = process.argv.includes('--llm');
const selftest = process.argv.includes('--selftest');
/** Directory written by harvest.ts: confirmed real findings to re-check deterministically. */
const realDir = arg('--real');

/**
 * One Claude review per case, made robust to a flaky connection: up to six
 * attempts with exponential backoff, and every successful answer cached under
 * <out>/llm-cache keyed by the exact request, so a rerun after a dropped
 * connection only pays for the cases still missing. A call that still fails
 * throws, and evaluate() excludes that case from Claude's score rather than
 * counting it as a miss.
 */
const ATTEMPTS = 6;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const claude: Reviewer = async (name, inputs, results) => {
  const args = {
    name,
    inputs: inputs as never,
    results: results as never,
    checks: runChecks(inputs, results),
    criteria: runFinancing(inputs, results).criteria,
    integrity: runIntegrity(inputs, results as unknown as StoredResults),
  };
  const cacheDir = join(out, 'llm-cache');
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, createHash('sha256').update(JSON.stringify(args)).digest('hex').slice(0, 24) + '.json');
  let report: Awaited<ReturnType<typeof runAudit>>['report'] | undefined;
  if (existsSync(file)) report = JSON.parse(readFileSync(file, 'utf8'));
  for (let attempt = 1; !report; attempt += 1) {
    try {
      report = (await runAudit(args)).report;
      writeFileSync(file, JSON.stringify(report));
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      // A rejected key or a bad request will not succeed on retry; only
      // connection failures, rate limits and server errors are worth another go.
      const status = (e as { status?: number }).status;
      const permanent = typeof status === 'number' && status >= 400 && status < 500 && status !== 429;
      if (permanent || attempt >= ATTEMPTS) throw new Error(`${name}: ${msg}`);
      const wait = Math.min(60_000, 2_000 * 2 ** (attempt - 1));
      console.error(`  ${name}: ${msg} — retry ${attempt}/${ATTEMPTS - 1} in ${wait / 1000}s`);
      await sleep(wait);
    }
  }
  console.error(`  reviewed ${name}`);
  return report.findings
    .filter((f) => f.severity !== 'info')
    .map((f): Finding => ({ layer: 'llm', key: f.tag, tag: f.tag, detail: `${f.location}: ${f.issue}` }));
};

async function main() {
  if (useLlm && !process.env.ANTHROPIC_API_KEY) throw new Error('--llm needs ANTHROPIC_API_KEY.');
  const { scores, cleanNoise, falseAlarms, controlsRun, reviewerErrors } = await evaluate({ regions, reviewer: useLlm ? claude : undefined });
  const s = summarise(scores);
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, 'audit-eval.json'), JSON.stringify({ summary: s, scores, cleanNoise, falseAlarms, controlsRun, reviewerErrors }, null, 1));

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
    ...(reviewerErrors.length ? [`Claude calls that failed after retries (excluded from its score): **${reviewerErrors.length}** — rerun to fill them from cache.`, ''] : []),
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
  let realMd = '';
  if (realDir && existsSync(join(realDir, 'confirmed.json'))) {
    // Confirmed real findings: does the free, instant stack also flag the area?
    // One only Claude caught is a gap for the deterministic layers to close.
    const real: RealCase[] = JSON.parse(readFileSync(join(realDir, 'confirmed.json'), 'utf8'));
    const rows = real.map((c) => {
      const inputs = hydrate(c.inputs as Partial<ModelInputs>);
      const det = deterministic(inputs, runModel(inputs));
      const hit = det.some((f) => f.tag === c.tag);
      return { c, hit };
    });
    const covered = rows.filter((r) => r.hit).length;
    realMd = [
      '## Confirmed real findings',
      '',
      `${covered}/${rows.length} are also flagged by the deterministic stack.`,
      '',
      ...rows.filter((r) => !r.hit).map((r) => `- gap · ${r.c.tag} · ${r.c.location}: ${r.c.issue}`),
      '',
    ].join('\n');
  }
  writeFileSync(join(out, 'AUDIT-EVAL.md'), md + realMd);
  console.log(md + realMd);
}

/**
 * Blind the detectors and require the score to fall.
 *
 * Three questions, in order of how much they matter:
 *
 *  1. With every deterministic layer off, is the recall zero? If not, this harness is
 *     reporting catches it has not made, and the 69 of 69 above means nothing.
 *  2. With each layer off in turn, how far does it fall? That is the layer's contribution.
 *  3. Does any layer catch something no other one does? If none do, three layers are being
 *     credited for the work of one.
 *
 * Deliberately not "every layer must be load-bearing". The criteria layer's job is
 * reporting covenant status, and it does that whether or not it is the first to notice a
 * seeded defect — demanding a sole catch from it would be demanding a defect nobody has
 * written rather than a layer that works.
 */
async function runSelftest(): Promise<void> {
  const layers: Layer[] = ['checks', 'criteria', 'integrity'];
  const full = summarise((await evaluate({ regions })).scores);
  console.log(`\nfull stack            ${full.deterministic.caught}/${full.deterministic.of}`);

  const blindAll = summarise((await evaluate({ regions, blind: new Set(layers) })).scores);
  console.log(`every layer blinded   ${blindAll.deterministic.caught}/${blindAll.deterministic.of}`);

  const drops: Array<{ layer: Layer; caught: number; of: number }> = [];
  for (const layer of layers) {
    const one = summarise((await evaluate({ regions, blind: new Set([layer]) })).scores);
    drops.push({ layer, caught: one.deterministic.caught, of: one.deterministic.of });
    console.log(
      `without ${layer.padEnd(14)}${one.deterministic.caught}/${one.deterministic.of}` +
        `   (${full.deterministic.caught - one.deterministic.caught} fewer)`,
    );
  }

  console.log('\nsole catches — defects no other deterministic layer sees:');
  for (const layer of layers) {
    const names = full.soleDefects[layer] ?? [];
    console.log(`  ${layer.padEnd(10)} ${String(full.sole[layer]).padStart(3)}  ${names.join(', ') || '—'}`);
  }

  const findings: string[] = [];
  if (full.deterministic.of === 0) findings.push('the harness scored no cases at all, so nothing was measured');
  if (blindAll.deterministic.caught !== 0) {
    findings.push(
      `with every layer blinded the stack still claims ${blindAll.deterministic.caught} catches, so it is not measuring the detectors`,
    );
  }
  if (!drops.some((d) => d.caught < full.deterministic.caught)) {
    findings.push('blinding no single layer changed the score, so no layer is load-bearing');
  }
  if (!layers.some((l) => (full.sole[l] ?? 0) > 0)) {
    findings.push('no layer catches anything the others miss, so the stack is one detector wearing three coats');
  }

  console.log('');
  if (findings.length) {
    console.log(`SELFTEST FAILED — ${findings.length} finding(s):`);
    for (const f of findings) console.log(`  - ${f}`);
    process.exit(1);
  }
  console.log(
    `SELFTEST PASSED — blinding the stack takes ${full.deterministic.caught}/${full.deterministic.of} to ` +
      `${blindAll.deterministic.caught}/${blindAll.deterministic.of}, so the recall above is a measurement rather than a default.`,
  );
}

if (selftest) {
  runSelftest().catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
} else main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
