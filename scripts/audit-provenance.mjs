/**
 * What is this model standing on?
 *
 * Prints every reference value with its basis and whether anybody has verified
 * it, and exits non-zero when the registry is incomplete or dishonest. The two
 * failure states it enforces:
 *
 *   - an entry claiming `published` that nobody has verified, which is a citation
 *     to a source nobody opened, and
 *   - an entry with no url and no verifyAt, which is an estimate with no plan to
 *     ever stop being one.
 *
 * An honest `estimated` is not a failure. It is the correct way to carry a number
 * nobody publishes, and the count of them is the number to watch fall.
 *
 *   npm run audit:provenance
 *   npm run audit:provenance -- --list      every entry, not just the summary
 */
import { execFileSync } from 'node:child_process';
import { writeFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dir = mkdtempSync(join(tmpdir(), 'prov-'));
const entry = join(dir, 'run.ts');
writeFileSync(
  entry,
  `import { COOLING, ELECTRICAL_REDUNDANCY, REGIONS } from '${process.cwd()}/src/engine/reference';
   import { allProvenance, tally, COOLING_PROVENANCE_FIELDS, ELECTRICAL_REDUNDANCY_PROVENANCE_FIELDS, REGION_PROVENANCE_FIELDS } from '${process.cwd()}/src/engine/provenance';
   const entries = allProvenance(Object.keys(REGIONS));
   // Every id the tables say must exist. The audit used to tally only what it was
   // handed, so a table with no entries at all passed it — reference.COOLING did, for
   // nine fields on three profiles.
   const expected = [
     ...Object.keys(REGIONS).flatMap((k) => REGION_PROVENANCE_FIELDS.map((f) => 'regions.' + k + '.' + f)),
     ...Object.keys(COOLING).flatMap((k) => COOLING_PROVENANCE_FIELDS.map((f) => 'reference.COOLING.' + k + '.' + f)),
     ...Object.keys(ELECTRICAL_REDUNDANCY).flatMap((k) => ELECTRICAL_REDUNDANCY_PROVENANCE_FIELDS.map((f) => 'reference.ELECTRICAL_REDUNDANCY.' + k + '.' + f)),
   ];
   console.log(JSON.stringify({ entries, expected, tally: tally(entries) }));`,
);

const raw = execFileSync('npx', ['tsx', entry], { encoding: 'utf8', cwd: process.cwd() });
const parsed = JSON.parse(raw.trim().split('\n').pop());
const { expected, tally: t } = parsed;
let { entries } = parsed;
/*
 * SELFTEST=1 removes one table-mandated entry before the completeness check and expects
 * the audit to fail on it. A detector that has stopped matching passes like a clean
 * registry, so the detector is proven to fire before its silence is believed.
 */
const SELFTEST = process.env.SELFTEST === '1';
if (SELFTEST) {
  const victim = entries.find((e) => e.id.startsWith('reference.COOLING.'));
  entries = entries.filter((e) => e !== victim);
  console.log(`SELFTEST: removed ${victim.id}`);
}
const have = new Set(entries.map((e) => e.id));
const missing = expected.filter((id) => !have.has(id));

const pct = (n) => `${((n / t.total) * 100).toFixed(0)}%`;
const BASIS_ORDER = { published: 0, derived: 1, estimated: 2 };

console.log('\nREFERENCE VALUE PROVENANCE\n');
console.log(`  total entries        ${t.total}`);
console.log(`  published            ${t.published}  (${pct(t.published)})`);
console.log(`  derived              ${t.derived}  (${pct(t.derived)})`);
console.log(`  estimated            ${t.estimated}  (${pct(t.estimated)})`);
console.log(`  verified by a human  ${t.verified}  (${pct(t.verified)})`);

if (process.argv.includes('--list')) {
  console.log('\n  every entry, least settled first:\n');
  const sorted = [...entries].sort(
    (a, b) => BASIS_ORDER[b.basis] - BASIS_ORDER[a.basis] || a.id.localeCompare(b.id),
  );
  for (const e of sorted) {
    const mark = e.verified ? 'ok  ' : e.basis === 'estimated' ? 'est ' : 'CITE';
    console.log(`  ${mark} ${e.basis.padEnd(10)} ${e.id}`);
    if (!e.verified) console.log(`         -> ${e.verifyAt ?? e.url ?? 'NO ROUTE'}`);
  }
}

// Group the unsettled entries by where to go, so the work is a reading list
// rather than a scatter of one-off lookups.
const byRoute = new Map();
for (const e of entries) {
  if (e.verified) continue;
  const route = e.verifyAt ?? e.url ?? 'NO ROUTE';
  if (!byRoute.has(route)) byRoute.set(route, []);
  byRoute.get(route).push(e.id);
}
console.log(`\n  to settle, by source (${byRoute.size} sources):\n`);
for (const [route, ids] of [...byRoute].sort((a, b) => b[1].length - a[1].length)) {
  console.log(`  ${String(ids.length).padStart(3)} x  ${route}`);
}

let failed = false;
if (t.unverifiedClaims.length > 0) {
  failed = true;
  console.log(`\nFAIL: ${t.unverifiedClaims.length} entries claim "published" but are unverified.`);
  console.log('      A citation nobody has opened is worse than an admitted estimate.');
  for (const e of t.unverifiedClaims) console.log(`        ${e.id}`);
}
if (missing.length > 0) {
  failed = true;
  console.log(`\nFAIL: ${missing.length} values the reference tables carry have no provenance entry.`);
  console.log('      A value with no entry is an assumption the model has grown without saying so.');
  for (const id of missing) console.log(`        ${id}`);
}
if (t.noRoute.length > 0) {
  failed = true;
  console.log(`\nFAIL: ${t.noRoute.length} entries have no url and no verifyAt.`);
  console.log('      An estimate with no route to settling it never stops being one.');
  for (const e of t.noRoute) console.log(`        ${e.id}`);
}

console.log(
  failed
    ? '\nprovenance audit FAILED\n'
    : `\nprovenance audit passed — ${t.estimated} values are labelled estimates, which is the number to drive down\n`,
);
if (SELFTEST) {
  console.log(failed ? 'SELFTEST: completeness check fires' : 'SELFTEST: detector silent — the audit cannot see a missing entry');
  process.exit(failed ? 0 : 1);
}
process.exit(failed ? 1 : 0);
