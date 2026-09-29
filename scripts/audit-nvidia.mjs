/**
 * What does the NVIDIA MEP requirement register actually know?
 *
 * Prints every requirement with its state and, where it has been read, the figure and
 * the document it came from. Exits non-zero on anything that would let the register look
 * more settled than it is.
 *
 *   npm run audit:nvidia
 *   npm run audit:nvidia -- --list      every requirement, not just the unread ones
 *
 * The unread count is the work list. It should fall as the documents are read, and the
 * audit prints it every time so it is watched rather than remembered.
 *
 * The four failures it enforces:
 *
 *   - a requirement claiming `published` with `verified: false`, which is a citation to
 *     a document nobody opened;
 *   - a `published` or `estimated` requirement whose `source` does not name a document
 *     revision, because "NVIDIA documentation" cannot be checked by a reviewer;
 *   - two requirements sharing an id, which would make one of them invisible to the
 *     provenance register and to the analysis;
 *   - a `binds` path that does not resolve on a real ModelInputs, which is the quiet
 *     one: the requirement looks wired to the design and can never be checked against
 *     it, so it would sit at `unassessable` for a reason nobody could see.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'nvidia-'));
const entry = join(dir, 'run.ts');
writeFileSync(
  entry,
  `import { NVIDIA_REQUIREMENTS, requirementTally } from '${process.cwd()}/src/engine/nvidia/requirements';
   import { analyseNvidiaRequirements } from '${process.cwd()}/src/engine/nvidia/analyse';
   import { defaultInputs } from '${process.cwd()}/src/engine/defaults';

   const inputs = defaultInputs('dubai');
   /** Does every \`binds\` path actually resolve to a number on a real case? */
   const resolves = (path: string): boolean => {
     let node: unknown = inputs;
     for (const key of path.split('.')) {
       if (node === null || typeof node !== 'object') return false;
       node = (node as Record<string, unknown>)[key];
     }
     return typeof node === 'number' || typeof node === 'string';
   };
   console.log(JSON.stringify({
     requirements: NVIDIA_REQUIREMENTS.map((r) => ({
       id: r.id, label: r.label, discipline: r.discipline, sense: r.sense, unit: r.unit,
       binds: r.binds, bindsResolves: r.binds === null ? null : resolves(r.binds),
       state: r.value.state,
       basis: 'basis' in r.value ? r.value.basis : null,
       source: 'source' in r.value ? r.value.source : null,
       verified: 'verified' in r.value ? r.value.verified : false,
       verifyAt: 'verifyAt' in r.value ? r.value.verifyAt : null,
       value: r.value.value ?? null,
     })),
     tally: requirementTally(),
     analysis: (() => {
       const a = analyseNvidiaRequirements(inputs);
       return { compliant: a.compliant, meets: a.meets, breaches: a.breaches, unassessable: a.unassessable, why: a.why };
     })(),
   }));`,
);

const raw = execFileSync('npx', ['tsx', entry], { encoding: 'utf8', cwd: process.cwd() });
const { requirements, tally, analysis } = JSON.parse(raw.trim().split('\n').pop());

const pct = (n) => (tally.total === 0 ? '0%' : `${((n / tally.total) * 100).toFixed(0)}%`);

console.log('\nNVIDIA MEP REQUIREMENT REGISTER\n');
console.log(`  requirements         ${tally.total}`);
console.log(`  read from a document ${tally.sourced}  (${pct(tally.sourced)})`);
console.log(`  carried as estimates ${tally.estimated}  (${pct(tally.estimated)})`);
console.log(`  not yet read         ${tally.unread}  (${pct(tally.unread)})`);
console.log(`  no model input yet   ${tally.unbound}  (${pct(tally.unbound)})`);

console.log('\n  against the reference case:');
console.log(`    meets        ${analysis.meets}`);
console.log(`    breaches     ${analysis.breaches}`);
console.log(`    unassessable ${analysis.unassessable}`);
console.log(
  `    compliant    ${analysis.compliant === null ? 'UNKNOWN — not a pass and not a failure' : analysis.compliant ? 'yes' : 'NO'}`,
);
console.log(`    ${analysis.why}`);

const byDiscipline = new Map();
for (const r of requirements) {
  if (!byDiscipline.has(r.discipline)) byDiscipline.set(r.discipline, []);
  byDiscipline.get(r.discipline).push(r);
}

if (process.argv.includes('--list')) {
  console.log('\n  every requirement, least settled first:\n');
  const order = { unread: 0, estimated: 1, sourced: 2 };
  for (const r of [...requirements].sort(
    (a, b) => order[a.state] - order[b.state] || a.id.localeCompare(b.id),
  )) {
    const shown = Array.isArray(r.value) ? r.value.join('–') : r.value;
    console.log(`  [${r.state.toUpperCase().padEnd(9)}] ${r.id}`);
    console.log(`              ${r.label}${shown === null ? '' : ` — ${r.sense} ${shown}${r.unit}`}`);
    console.log(`              binds ${r.binds ?? 'nothing in the model yet'}`);
    if (r.source) console.log(`              source ${r.source}`);
    if (r.verifyAt) console.log(`              settle at ${r.verifyAt}`);
  }
}

console.log('\n  still to read, by discipline:\n');
for (const [discipline, list] of byDiscipline) {
  const unread = list.filter((r) => r.state === 'unread');
  if (unread.length === 0) continue;
  console.log(`  ${discipline} (${unread.length} of ${list.length})`);
  for (const r of unread) console.log(`    ${r.label}\n      ${r.verifyAt}`);
}

const failures = [];
const seen = new Set();
for (const r of requirements) {
  if (seen.has(r.id)) failures.push(`${r.id}: two requirements share this id`);
  seen.add(r.id);

  if (r.state === 'sourced' && r.basis === 'published' && !r.verified) {
    failures.push(`${r.id}: claims a published figure that nobody has verified`);
  }
  if (r.state !== 'unread') {
    // A document without a revision cannot be checked, and vendor documents are revised
    // far more often than the figures in them change.
    const named = typeof r.source === 'string' && /rev|v\d|\d{4}|issue/i.test(r.source);
    if (!named) {
      failures.push(
        `${r.id}: source "${r.source}" does not name a document revision or date, so a reviewer cannot find the figure`,
      );
    }
  }
  if (r.state === 'unread' && !r.verifyAt) {
    failures.push(`${r.id}: unread with nowhere recorded to settle it`);
  }
  if (r.bindsResolves === false) {
    failures.push(
      `${r.id}: binds to "${r.binds}", which does not resolve on a real case — it would sit unassessable forever`,
    );
  }
}

if (failures.length > 0) {
  console.log('\nFAILURES\n');
  for (const f of failures) console.log(`  ${f}`);
  console.log(
    `\nnvidia audit failed — ${failures.length} problem(s). A register that looks more settled than it is will be believed.\n`,
  );
  process.exit(1);
}

console.log(
  `\nnvidia audit passed — ${tally.unread} of ${tally.total} requirements are still unread, which is the number to drive down.` +
    (tally.unread === tally.total
      ? '\nNothing has been read yet, so the analysis cannot report compliance and does not pretend to.'
      : '') +
    '\n',
);
