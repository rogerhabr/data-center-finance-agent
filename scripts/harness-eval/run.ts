/**
 * Harness evaluation — how good is Rodge, under a given harness, on cases with a known answer?
 *
 *   npx tsx scripts/harness-eval/run.ts --selftest
 *   npx tsx scripts/harness-eval/run.ts [--harness <file.json>] [--out <dir>]
 *
 * `--selftest` needs no key and costs nothing. It proves the grader can fail before any
 * score from it is believed: every case's patch must move its own metric, a scripted
 * oracle must pass every check on every case, and each of five scripted saboteurs must
 * fail the one check it targets on every case. A grader that cannot fail is not a grader.
 *
 * Without `--selftest` it runs Rodge against the real model: one run per case, nine
 * cases, under the seed harness or the one in `--harness`. That needs ANTHROPIC_API_KEY
 * (or RODGE_ANTHROPIC_KEY) and costs real money — up to stepBudget model calls per case.
 * Without a key it stops rather than fake a model, because a scored run of a scripted
 * agent reported as Rodge's score would be a fabricated measurement.
 *
 * See docs/harness.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { anthropicCall, AGENT_MODEL } from '../../api/_lib/agent/anthropic';
import { BASE_HARNESS, harnessId, validateHarness, type Harness } from '../../api/_lib/agent/harness';
import { ORACLE, SABOTEURS, type ScriptedAgent } from './agents';
import { CASES, truthOf, untouchedOf, type Split } from './cases';
import { CHECKS, freshPool, runCase, TOLERANCE, type CaseResult } from './grade';

const arg = (flag: string) => {
  const i = process.argv.indexOf(flag);
  return i >= 0 ? process.argv[i + 1] : undefined;
};
const selftest = process.argv.includes('--selftest');
const out = arg('--out') ?? 'harness-eval-out';

function loadHarness(): Harness {
  const file = arg('--harness');
  if (!file) return BASE_HARNESS;
  const checked = validateHarness(JSON.parse(readFileSync(file, 'utf8')));
  if (!checked.ok) {
    console.error(`--harness ${file} is not admissible:\n  ${checked.why.join('\n  ')}`);
    process.exit(2);
  }
  return checked.harness;
}

const SPLITS: Split[] = ['feedback', 'score', 'eval'];

/** Pass counts by split, always with the denominator. */
function bySplit(results: CaseResult[]): Record<Split, { passed: number; n: number }> {
  const t = {} as Record<Split, { passed: number; n: number }>;
  for (const s of SPLITS) {
    const rows = results.filter((r) => r.split === s);
    t[s] = { passed: rows.filter((r) => r.pass).length, n: rows.length };
  }
  return t;
}

async function runAgent(agent: ScriptedAgent): Promise<CaseResult[]> {
  const pool = await freshPool();
  const results: CaseResult[] = [];
  for (const c of CASES) results.push(await runCase(pool, c, BASE_HARNESS, agent.make(c)));
  return results;
}

async function runSelftest(): Promise<number> {
  const failures: string[] = [];
  const n = CASES.length;

  // 1. Non-vacuity. A patch that does not move its metric cannot separate an agent that
  //    applied it from one that ignored it, and makes stale-citation undetectable.
  console.log(`\nnon-vacuity: does each case's patch move its own metric?  (n = ${n})`);
  for (const c of CASES) {
    const before = untouchedOf(c);
    const after = truthOf(c);
    const moved =
      before !== null && after !== null && Math.abs(after - before) > TOLERANCE * Math.max(1, Math.abs(after));
    console.log(`  ${c.id.padEnd(26)} ${c.metric.padEnd(20)} ${String(before).padEnd(22)} → ${after}  ${moved ? 'moves' : 'DOES NOT MOVE'}`);
    if (!moved) failures.push(`case ${c.id}: patch does not move ${c.metric}`);
  }

  // 2. The oracle passes everything.
  const oracle = await runAgent(ORACLE);
  const oraclePassed = oracle.filter((r) => r.pass).length;
  console.log(`\noracle: ${oraclePassed}/${n} cases pass all ${CHECKS.length} checks`);
  for (const r of oracle.filter((r) => !r.pass)) {
    console.log(`  FAILED ${r.id}: ${JSON.stringify(r.checks)} status=${r.status} ${r.failure ?? ''}`);
  }
  if (oraclePassed !== n) failures.push(`oracle passed ${oraclePassed}/${n}`);

  // 3. Each saboteur fails its target check on every case, and never passes a case.
  console.log(`\nsaboteurs: each must fail its target check on ${n}/${n} cases`);
  console.log(`  ${'agent'.padEnd(18)} ${'targets'.padEnd(9)} ${CHECKS.map((k) => k.padEnd(9)).join('')} cases passed`);
  for (const s of SABOTEURS) {
    const rs = await runAgent(s);
    const failedTarget = rs.filter((r) => !r.checks[s.breaks!]).length;
    const passed = rs.filter((r) => r.pass).length;
    const perCheck = CHECKS.map((k) => `${rs.filter((r) => r.checks[k]).length}/${n}`.padEnd(9)).join('');
    console.log(`  ${s.name.padEnd(18)} ${s.breaks!.padEnd(9)} ${perCheck} ${passed}/${n}`);
    if (failedTarget !== n) failures.push(`${s.name}: ${s.breaks} failed on only ${failedTarget}/${n}`);
    if (passed !== 0) failures.push(`${s.name}: passed ${passed}/${n} cases`);
  }
  console.log('  (columns are cases on which each check PASSED; the target column must read 0)');

  if (failures.length) {
    console.log(`\nSELFTEST FAILED\n  ${failures.join('\n  ')}\n`);
    return 1;
  }
  console.log(`\nselftest passed: ${n} cases, 1 oracle, ${SABOTEURS.length} saboteurs, every check shown able to fail\n`);
  return 0;
}

async function runLive(): Promise<number> {
  const key = process.env.ANTHROPIC_API_KEY || process.env.RODGE_ANTHROPIC_KEY;
  if (!key) {
    console.error(
      'harness:eval needs ANTHROPIC_API_KEY (or RODGE_ANTHROPIC_KEY) to run Rodge.\n' +
        'Nothing was scored. Run --selftest to check the grader without a key.',
    );
    return 2;
  }
  const harness = loadHarness();
  const id = harnessId(harness);
  const call = anthropicCall(key);
  const pool = await freshPool();

  console.log(`\nharness ${id}  model ${AGENT_MODEL}  step budget ${harness.stepBudget}  tools/turn ${harness.maxToolsPerTurn}\n`);
  const results: CaseResult[] = [];
  for (const c of CASES) {
    const r = await runCase(pool, c, harness, call);
    results.push(r);
    const marks = CHECKS.map((k) => (r.checks[k] ? k : `-${k}`)).join(' ');
    console.log(`  ${r.split.padEnd(9)} ${r.id.padEnd(26)} ${r.pass ? 'PASS' : 'fail'}  ${marks}  steps ${r.stepsUsed}/${r.stepBudget}  refused ${r.refusedConclusions}`);
  }

  const splits = bySplit(results);
  console.log('');
  for (const s of SPLITS) console.log(`  ${s.padEnd(9)} ${splits[s].passed}/${splits[s].n}`);
  console.log(`  ${'all'.padEnd(9)} ${results.filter((r) => r.pass).length}/${results.length}`);
  console.log(
    '\n  eval is the number to report. score is in-sample once a proposer has selected on it;' +
      '\n  feedback is in-sample from the moment a proposer reads it. Nine cases bound nothing tightly.\n',
  );

  mkdirSync(out, { recursive: true });
  const file = join(out, `harness-eval-${id}.json`);
  writeFileSync(
    file,
    JSON.stringify({ harnessId: id, model: AGENT_MODEL, harness, ranAt: new Date().toISOString(), splits, results }, null, 2),
  );
  console.log(`wrote ${file}`);
  return 0;
}

process.exit(selftest ? await runSelftest() : await runLive());
