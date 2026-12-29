/**
 * Turn replies the agent could not read into cases it must keep facing.
 *
 * The coverage audit marked FEEDBACK LOOPS F: the golden set is 25 cases I imagined somebody
 * might say, and nothing carried a real failure from a real conversation back into it. An
 * eval written only from imagination drifts away from the thing it is meant to measure, and
 * the drift is invisible precisely because every case passes.
 *
 * The ledger already records every unreadable reply. This reads an exported ledger and does
 * two DIFFERENT things with what it finds, because the two cases are not alike:
 *
 *   A PHRASE WITH NO FIGURE IN IT is not a defect. "as high as the bank will go" is a
 *   sensible answer to a gearing question and there is no number in it to read. The agent
 *   must not guess; it must write nothing and say what would work. That is a floor worth
 *   pinning forever, so it becomes a golden case.
 *
 *   A PHRASE WITH A FIGURE IN IT, on a numeric field, IS a defect. Somebody said a number
 *   and the parser did not take it. No golden case should be written for that, because a
 *   case asserting "this correctly fails" would CEMENT THE BUG. It is reported loudly
 *   instead, and the fix belongs in parse.ts.
 *
 * So the script is a detector, not a transcriber. Promoting everything blindly would be the
 * easier build and would quietly make the eval worse.
 *
 *   npx tsx scripts/promote-misses.ts <ledger.jsonl> [--write]
 *
 * Without --write it reports and changes nothing.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { FIELD_BY_PATH } from '../src/agent/fieldMap.js';
import { parseAnswer } from '../src/agent/parse.js';
import type { LedgerRun } from '../src/agent/ledger.js';

const CASES = 'evals/golden/rodge2/cases.json';

interface Miss {
  said: string;
  path: string | undefined;
  region: string;
}

const read = (file: string): LedgerRun[] =>
  readFileSync(file, 'utf8')
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => JSON.parse(line) as LedgerRun);

/** Every unreadable reply in the export, newest first, each said once. */
function missesOf(runs: readonly LedgerRun[]): Miss[] {
  const seen = new Set<string>();
  const out: Miss[] = [];
  for (const run of [...runs].reverse()) {
    for (const e of run.events) {
      if (e.kind !== 'miss' || typeof e.said !== 'string') continue;
      const said = e.said.trim();
      if (said === '' || seen.has(said.toLowerCase())) continue;
      seen.add(said.toLowerCase());
      out.push({ said, path: e.path, region: run.region });
    }
  }
  return out;
}

/**
 * Could the parser have read this, if it were better?
 *
 * Asked by handing the phrase to the real parser for the real field. If the parser takes it
 * NOW, the recording is stale - the fix already landed - and there is nothing to promote.
 * If it does not, the question is whether a figure is in there at all.
 */
function verdict(m: Miss): 'parser-gap' | 'stale' | 'floor' | 'no-path' | 'unknown-field' {
  /* Split, because the two causes call for different things from whoever reads this. */
  if (!m.path) return 'no-path';
  const field = FIELD_BY_PATH.get(m.path);
  if (!field) return 'unknown-field';
  if (parseAnswer(field, m.said) !== null) return 'stale';
  const numeric = field.kind === 'number';
  /* A digit, or a number word that is not part of an ordinary sentence. Deliberately narrow:
   * a false "parser gap" sends somebody hunting a bug that is not there, which costs more
   * than a missed promotion. */
  const hasFigure = /\d/.test(m.said) ||
    /\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million)\b/i.test(m.said);
  return numeric && hasFigure ? 'parser-gap' : 'floor';
}

const caseFor = (m: Miss): unknown => ({
  id: `recorded-${m.said.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 44)}`,
  tags: ['recorded', 'refusal'],
  region: m.region,
  say: [m.said],
  /* The floor, and only the floor: nothing is written, and the reader is told the ways out.
   * It deliberately does NOT assert the agent should one day read this - that would be a
   * guess about a phrase a human already failed to make machine-readable. */
  expect: { noWrites: true, saysAny: ['skip', 'name another input'] },
});

function main(): void {
  const [file, ...rest] = process.argv.slice(2);
  if (!file) {
    console.error('usage: npx tsx scripts/promote-misses.ts <ledger.jsonl> [--write]');
    process.exit(2);
  }
  const write = rest.includes('--write');
  const misses = missesOf(read(file));
  if (misses.length === 0) {
    console.log('No unreadable replies in that export. Nothing to promote.');
    return;
  }

  const gaps = misses.filter((m) => verdict(m) === 'parser-gap');
  const floors = misses.filter((m) => verdict(m) === 'floor');
  const stale = misses.filter((m) => verdict(m) === 'stale');
  const noPath = misses.filter((m) => verdict(m) === 'no-path');
  const unknown = misses.filter((m) => verdict(m) === 'unknown-field');

  console.log(`${misses.length} unreadable ${misses.length === 1 ? 'reply' : 'replies'} in ${file}\n`);

  /*
   * A MISS THIS TOOL CANNOT CLASSIFY IS REPORTED, NOT DROPPED.
   *
   * These two were counted in the header above and then silently discarded - the header said
   * two replies and every section said zero, which is the exact shape of failure the ledger
   * was built to end. Found by exporting a real ledger from the browser and running this on
   * it, which is also the first time the export existed to make that possible.
   *
   * Neither is a parser problem, and both are worth a line:
   *  - no path: recorded before the miss event carried the field, so it cannot be judged.
   *  - unknown field: the path was recorded and the field map no longer has it, which means a
   *    field was renamed or removed and anything else keyed to that path is stale too.
   */
  if (noPath.length > 0) {
    console.log(`NOT JUDGEABLE - ${noPath.length}. No field was recorded with ${noPath.length === 1 ? 'this' : 'these'},`);
    console.log('so there is nothing to hand the parser. Older recording, or a truncated write.');
    for (const m of noPath) console.log(`  ?  "${m.said}"`);
    console.log('');
  }
  if (unknown.length > 0) {
    console.log(`FIELD IS GONE - ${unknown.length}. The path was recorded and the map has no such field,`);
    console.log('so it was renamed or removed. Check whatever else is keyed to it.');
    for (const m of unknown) console.log(`  ${m.path ?? '?'}  "${m.said}"`);
    console.log('');
  }

  if (gaps.length > 0) {
    console.log(`PARSER GAPS - ${gaps.length}. A figure was said and not read. Fix parse.ts;`);
    console.log('no case is written for these, because a case would cement the bug.');
    for (const m of gaps) console.log(`  ${m.path ?? '?'}  "${m.said}"`);
    console.log('');
  }
  if (stale.length > 0) {
    console.log(`ALREADY FIXED - ${stale.length}. The parser takes ${stale.length === 1 ? 'this' : 'these'} now.`);
    for (const m of stale) console.log(`  ${m.path ?? '?'}  "${m.said}"`);
    console.log('');
  }

  const existing = JSON.parse(readFileSync(CASES, 'utf8')) as {
    cases: { id: string; say?: string[] }[];
  };
  /*
   * Deduped on the PHRASE, not the id. The first cut compared ids and duly added a second
   * case for "as high as the bank will go", which an older case already said word for word
   * under a hand-written name. Two cases for one phrase cost a walk each on every run and
   * defend nothing twice.
   */
  const have = new Set(
    existing.cases.flatMap((c) => [c.id, ...(c.say ?? []).map((t) => t.trim().toLowerCase())]),
  );
  const fresh = floors
    .map(caseFor)
    .filter((c) => {
      const made = c as { id: string; say: string[] };
      return !have.has(made.id) && !have.has(made.say[0].trim().toLowerCase());
    });

  console.log(`FLOOR CASES - ${floors.length} ${floors.length === 1 ? 'phrase has' : 'phrases have'} no figure to read, so refusing is correct.`);
  for (const m of floors) console.log(`  ${m.path ?? '?'}  "${m.said}"`);
  console.log(`\n${fresh.length} new, ${floors.length - fresh.length} already in the set.`);

  if (!write) {
    console.log('\nNothing written. Pass --write to add the new ones.');
    return;
  }
  if (fresh.length === 0) return;
  existing.cases.push(...(fresh as { id: string }[]));
  writeFileSync(CASES, JSON.stringify(existing, null, 2) + '\n');
  console.log(`\nAdded ${fresh.length} to ${CASES}. Run npm run verify:rodge2.`);
}

main();
