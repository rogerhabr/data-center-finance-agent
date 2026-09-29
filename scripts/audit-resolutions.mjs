/**
 * Which failing values can the model actually walk a reader out of?
 *
 * Guided resolution existed on the financing criteria table and nowhere else, which put
 * the guidance where it was least needed — a covenant row already prints its value and its
 * threshold, while "PUE achievable for cooling topology" fails with a sentence and no route
 * out. This counts the coverage so the remaining gap is a number that falls rather than
 * something a reader finds.
 *
 *   npm run audit:resolutions
 *   npm run audit:resolutions -- --list      every id, covered or not
 *
 * It enumerates the checks and the panel findings over a corpus — the reference cases plus
 * generated ones — and reports which ids that *ever fail* have guidance. Ids that never
 * fail are reported separately and are not the priority: an unreachable failure needs no
 * remedy.
 *
 * It fails when coverage of the ever-failing ids drops below what has already been
 * achieved, so the ratchet only turns one way. A regression that removed an entry would
 * otherwise be invisible.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * The floor, raised deliberately when coverage improves.
 *
 * Basis: `derived` — it is the coverage measured when this audit was written, not a target
 * anybody set. It exists so that removing a resolution fails the build instead of quietly
 * widening the gap.
 */
const COVERAGE_FLOOR = 23;

const CASES = Number(process.argv[process.argv.indexOf('--cases') + 1]) || 250;

const dir = mkdtempSync(join(tmpdir(), 'resolutions-'));
const entry = join(dir, 'run.ts');
writeFileSync(
  entry,
  `import { defaultInputs } from '${process.cwd()}/src/engine/defaults';
   import { runModel } from '${process.cwd()}/src/engine/model';
   import { runChecks } from '${process.cwd()}/src/engine/checks';
   import { runPanel } from '${process.cwd()}/src/agents/panel';
   import { generateCase } from '${process.cwd()}/src/engine/fuzz/generate';
   import { adviseInputs } from '${process.cwd()}/src/engine/advice';
   import { resolveIssue } from '${process.cwd()}/src/help/resolutions';
   import { REGIONS } from '${process.cwd()}/src/engine/reference';

   type Row = { id: string; label: string; where: string; everFails: boolean; steps: number; applies: number };
   const rows = new Map<string, Row>();
   const note = (id: string, label: string, where: string, status: string, inputs: any, results: any) => {
     const held = rows.get(id);
     const everFails = (held?.everFails ?? false) || status === 'fail';
     if (held) { held.everFails = everFails; return; }
     const r = resolveIssue({ id, label }, inputs, results);
     rows.set(id, { id, label, where, everFails, steps: r.steps.length, applies: r.steps.filter((s) => s.apply !== null).length });
   };

   const cases = Object.keys(REGIONS).map((k) => defaultInputs(k as any));
   for (let s = 1n; s <= ${CASES}n; s += 1n) {
     const c = generateCase(s);
     if (!adviseInputs(c.inputs).some((a) => a.level === 'stop')) cases.push(c.inputs);
   }
   for (const inputs of cases) {
     const results = runModel(inputs);
     for (const c of runChecks(inputs, results)) note(c.id, c.label, 'check', c.status, inputs, results);
     for (const a of runPanel(inputs, results).agents) {
       for (const f of a.findings) note(f.id, f.label, 'panel', f.status, inputs, results);
     }
   }
   console.log(JSON.stringify({ rows: [...rows.values()], cases: cases.length }));`,
);

const raw = execFileSync('npx', ['tsx', entry], { encoding: 'utf8', cwd: process.cwd(), maxBuffer: 64 * 1024 * 1024 });
const { rows, cases } = JSON.parse(raw.trim().split('\n').pop());

const failing = rows.filter((r) => r.everFails);
const covered = failing.filter((r) => r.steps > 0);
const uncovered = failing.filter((r) => r.steps === 0);
const quietUncovered = rows.filter((r) => !r.everFails && r.steps === 0);
const withFigures = covered.filter((r) => r.applies > 0);

const pct = (n, of) => (of === 0 ? '—' : `${((n / of) * 100).toFixed(0)}%`);

console.log('\nGUIDED RESOLUTION COVERAGE\n');
console.log(`  corpus                     ${cases} cases`);
console.log(`  distinct values reported   ${rows.length}`);
console.log(`  of those, ever failing     ${failing.length}`);
console.log(`  with guided resolution     ${covered.length}  (${pct(covered.length, failing.length)} of failing)`);
console.log(`  carrying a solved figure   ${withFigures.length}`);
console.log(`  failing with no guidance   ${uncovered.length}`);
console.log(`  never failing, no guidance ${quietUncovered.length}  (not the priority)`);

if (process.argv.includes('--list')) {
  console.log('\n  every value that can fail:\n');
  for (const r of [...failing].sort((a, b) => a.steps - b.steps || a.id.localeCompare(b.id))) {
    console.log(
      `  [${r.steps === 0 ? 'NONE' : String(r.steps).padStart(2) + 'st'}${r.applies > 0 ? ` ${r.applies}×apply` : '       '}] ${r.id.padEnd(36)} ${r.label.slice(0, 40)}`,
    );
  }
}

if (uncovered.length > 0) {
  console.log('\n  failing values still without a route out:\n');
  for (const r of uncovered) console.log(`    ${r.id.padEnd(36)} ${r.label.slice(0, 44)}`);
}

if (covered.length < COVERAGE_FLOOR) {
  console.log(
    `\nresolutions audit failed — ${covered.length} failing values have guidance, against a floor of ${COVERAGE_FLOOR}.` +
      '\nThe floor is the coverage already achieved; it only moves up. Restore the entry, or lower the floor deliberately and say why.\n',
  );
  process.exit(1);
}

console.log(
  `\nresolutions audit passed — ${covered.length} of ${failing.length} failing values carry a guided resolution` +
    (uncovered.length > 0 ? `, and ${uncovered.length} do not, which is the number to drive down.` : '.') +
    '\n',
);
