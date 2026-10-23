/**
 * On-demand audit, step 1: build the evidence for a reviewer.
 *
 *   npx tsx scripts/audit/packet.ts <case.json | name-to-find> [--out audits]
 *
 * Takes a case file saved from the app (Export stage → "Download case file"),
 * or a name: the newest *.case.json in ~/Downloads whose file name or project
 * name contains it. Re-runs the current engine on its inputs and every
 * deterministic review layer — design and plausibility checks, lender criteria,
 * integrity identities — then writes, under <out>/<slug>-<date>/:
 *
 *   packet.json       exactly what the API audit would show Claude (auditPacket)
 *   DETERMINISTIC.md  every finding at warning or worse, by layer and area
 *   RUBRIC.md         the reviewer's instructions (AUDIT_SYSTEM), verbatim
 *
 * The judgement step is then done in a Claude Code session against RUBRIC.md —
 * the same rubric and the same evidence as the API route, with no API bill.
 * Output holds deal inputs: audits/ is gitignored.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { basename, join, resolve } from 'node:path';
import { runChecks } from '../../src/engine/checks.js';
import { runFinancing } from '../../src/engine/financing.js';
import { runModel } from '../../src/engine/model.js';
import type { ModelInputs } from '../../src/engine/types.js';
import { hydrate } from '../../src/state.js';
import { AUDIT_SYSTEM, auditPacket } from '../../api/_lib/audit.js';
import { CHECK_TAGS, CRITERION_TAGS, INTEGRITY_TAGS } from '../../api/_lib/auditTags.js';
import { runIntegrity, type StoredResults } from '../../api/_lib/integrity.js';

const args = process.argv.slice(2);
const outFlag = args.indexOf('--out');
const outRoot = outFlag >= 0 ? args[outFlag + 1] : 'audits';
const target = args.find((a, i) => !a.startsWith('--') && (outFlag < 0 || i !== outFlag + 1));

interface CaseFile {
  format?: string;
  name?: string;
  appVersion?: string;
  exportedAt?: string;
  inputs: Partial<ModelInputs>;
}

/** A path, or the newest matching case file in Downloads. */
function locate(query: string): string {
  if (existsSync(query) && statSync(query).isFile()) return resolve(query);
  const dir = join(homedir(), 'Downloads');
  const q = query.toLowerCase().replace(/[^a-z0-9]+/g, '');
  const candidates = readdirSync(dir)
    .filter((f) => f.endsWith('.case.json'))
    .map((f) => join(dir, f))
    .filter((f) => {
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');
      if (norm(basename(f)).includes(q)) return true;
      try {
        return norm(String((JSON.parse(readFileSync(f, 'utf8')) as CaseFile).name ?? '')).includes(q);
      } catch {
        return false;
      }
    })
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  if (!candidates.length) {
    throw new Error(
      `No case file matching "${query}" in ${dir}. In the app, open the model, go to Excel model (Export) and click "Download case file".`,
    );
  }
  return candidates[0];
}

function main() {
  if (!target) throw new Error('usage: packet.ts <case.json | name-to-find> [--out audits]');
  const file = locate(target);
  const cf = JSON.parse(readFileSync(file, 'utf8')) as CaseFile;
  if (!cf.inputs || typeof cf.inputs !== 'object') throw new Error(`${file} is not a case file (no inputs).`);
  const inputs = hydrate(cf.inputs);
  const name = cf.name || inputs.technical.projectName || basename(file, '.case.json');
  const results = runModel(inputs);
  const checks = runChecks(inputs, results);
  const criteria = runFinancing(inputs, results).criteria;
  const integrity = runIntegrity(inputs, results as unknown as StoredResults);

  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 48) || 'case';
  const dir = join(outRoot, `${slug}-${new Date().toISOString().slice(0, 10)}`);
  mkdirSync(dir, { recursive: true });

  const packet = auditPacket({
    name,
    inputs: inputs as never,
    results: results as never,
    checks,
    criteria,
    integrity,
  });
  writeFileSync(join(dir, 'packet.json'), JSON.stringify(packet, null, 1));
  writeFileSync(join(dir, 'RUBRIC.md'), `# Reviewer instructions (AUDIT_SYSTEM, api/_lib/audit.ts)\n\n${AUDIT_SYSTEM}\n`);

  const rows = [
    ...checks.filter((c) => c.status !== 'pass').map((c) => ({ layer: 'design/plausibility check', sev: c.status === 'fail' ? 'FAIL' : 'REVIEW', tag: CHECK_TAGS[c.id] ?? '—', id: c.id, text: `${c.label} — ${c.value}. ${c.detail}` })),
    ...criteria.filter((c) => c.status === 'fail' || c.status === 'marginal').map((c) => ({ layer: 'lender criterion', sev: c.status === 'fail' ? 'FAIL' : 'MARGINAL', tag: CRITERION_TAGS[c.id] ?? '—', id: c.id, text: `${c.label}. ${c.detail}` })),
    ...integrity.filter((c) => c.status !== 'pass').map((c) => ({ layer: 'integrity identity', sev: c.status === 'fail' ? 'FAIL' : 'REVIEW', tag: INTEGRITY_TAGS[c.id] ?? '—', id: c.id, text: `${c.label}. ${c.detail}` })),
  ];
  const fmtPct = (v: number | null) => (v === null || !Number.isFinite(v) ? 'n/a' : `${v.toFixed(2)}%`);
  const md = [
    `# Deterministic review — ${name}`,
    '',
    `Case file: ${file}${cf.exportedAt ? ` (exported ${cf.exportedAt}, app ${cf.appVersion ?? '?'})` : ''}`,
    `Re-run on the current engine. Funded cost $${(results.capex.total / 1e6).toFixed(1)}M · equity IRR ${fmtPct(results.equityIrrWithTvPct)} · project IRR ${fmtPct(results.projectIrrWithTvPct)} · min stabilised DSCR ${results.minDscrStabilised?.toFixed(2) ?? 'n/a'}x`,
    '',
    `${rows.length} finding(s) at warning or worse; ${rows.filter((r) => r.sev === 'FAIL').length} fail.`,
    '',
    '| Severity | Layer | Area | Check | Detail |',
    '|---|---|---|---|---|',
    ...rows.map((r) => `| ${r.sev} | ${r.layer} | ${r.tag} | ${r.id} | ${r.text.replace(/\|/g, '/')} |`),
    '',
  ].join('\n');
  writeFileSync(join(dir, 'DETERMINISTIC.md'), md);
  console.log(md);
  console.log(`\nPacket written to ${resolve(dir)}`);
}

try {
  main();
} catch (e) {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
}
