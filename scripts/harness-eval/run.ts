/**
 * Harness evaluation — how good is Rodge, under a given harness, on cases with a known answer?
 *
 *   npx tsx scripts/harness-eval/run.ts --selftest
 *   npx tsx scripts/harness-eval/run.ts [--harness <file.json>] [--split eval] [--limit N] [--out <dir>]
 *
 * `--selftest` needs no key and costs nothing. It proves the grader can fail before any
 * score from it is believed: the generation funnel is printed with its denominators, every
 * case's patch must move its own metric, a scripted oracle must pass every check on every
 * case, and each of five scripted saboteurs must fail the one check it targets on every
 * case. A grader that cannot fail is not a grader.
 *
 * Without `--selftest` it runs Rodge against the real model: one run per case, on the
 * generated set (cases.ts), under the seed harness or the one in `--harness`. That needs
 * ANTHROPIC_API_KEY (or RODGE_ANTHROPIC_KEY) and costs real money — up to stepBudget model
 * calls per case, over a hundred cases. `--split` and `--limit` cut the spend; `--limit`
 * takes the first N of the chosen cases in their fixed order, so two limited runs score
 * the same cases.
 * Without a key it stops rather than fake a model, because a scored run of a scripted
 * agent reported as Rodge's score would be a fabricated measurement.
 *
 * See docs/harness.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { anthropicCall, AGENT_MODEL } from '../../api/_lib/agent/anthropic.js';
import { BASE_HARNESS, harnessId, validateHarness, type Harness } from '../../api/_lib/agent/harness.js';
import { ORACLE, SABOTEURS, type ScriptedAgent } from './agents.js';
import { checkInvariants } from '../../src/engine/fuzz/invariants.js';
import { runModel } from '../../src/engine/model.js';
import { CASES, caseSetId, expectedScenario, fieldOf, GATES, GENERATION, moves, SPLITS, truthOf, untouchedOf, type HarnessCase, type Split } from './cases.js';
import { CHECKS, concluded, freshPool, outcomes, runCase, type CaseResult } from './grade.js';
import { describeRate } from './stats.js';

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

/** Pass counts by split, always with the denominator. */
function bySplit(results: CaseResult[]): Record<Split, { passed: number; n: number }> {
  const t = {} as Record<Split, { passed: number; n: number }>;
  for (const s of SPLITS) {
    const rows = results.filter((r) => r.split === s);
    t[s] = { passed: rows.filter((r) => r.pass).length, n: rows.length };
  }
  return t;
}

/**
 * A fresh database per case. Cases are independent, and one shared pg-mem instance slows
 * as runs accumulate in it: measured 27.5 s against 11.2 s for the oracle over 105 cases.
 */
async function runAgent(agent: ScriptedAgent, harness: Harness = BASE_HARNESS): Promise<CaseResult[]> {
  const results: CaseResult[] = [];
  for (const c of CASES) results.push(await runCase(await freshPool(), c, harness, agent.make(c)));
  return results;
}

function count<T extends string>(cases: readonly HarnessCase[], key: (c: HarnessCase) => T): string {
  const m = new Map<T, number>();
  for (const c of cases) m.set(key(c), (m.get(key(c)) ?? 0) + 1);
  return [...m.entries()].sort().map(([k, v]) => `${k} ${v}`).join(' · ');
}

async function runSelftest(): Promise<number> {
  const failures: string[] = [];
  const n = CASES.length;
  const g = GENERATION;

  // 0. The population, with every denominator. A selftest over an empty or lopsided set
  //    passes for the wrong reason.
  console.log(`\ncase set ${caseSetId()}`);
  console.log(`  candidates ${g.candidates}`);
  for (const gate of GATES) console.log(`  dropped at ${gate.padEnd(9)} ${g.dropped[gate]}`);
  console.log(`  survivors  ${g.survivors}   kept ${n} (at most per-field cap, ${Object.keys(g.fieldSplit).length} fields)`);
  const accounted = GATES.reduce((a, k) => a + g.dropped[k], 0) + g.survivors;
  if (accounted !== g.candidates) failures.push(`funnel does not add up: ${accounted} accounted of ${g.candidates}`);
  for (const split of SPLITS) {
    const cs = CASES.filter((c) => c.split === split);
    const fields = Object.entries(g.fieldSplit).filter(([, s]) => s === split).map(([f]) => f);
    console.log(`  ${split.padEnd(9)} ${cs.length} cases · ${new Set(cs.map((c) => c.region)).size} regions · ${count(cs, (c) => c.loop)}`);
    console.log(`  ${''.padEnd(9)} fields: ${fields.join(', ')}`);
    if (cs.length === 0) failures.push(`split ${split} is empty`);
  }
  console.log(`  metrics   ${count(CASES, (c) => c.metric)}`);

  // Fields must not cross splits, or eval is not unseen.
  for (const c of CASES) {
    if (g.fieldSplit[fieldOf(c)] !== c.split) failures.push(`case ${c.id} is in ${c.split}, its field in ${g.fieldSplit[fieldOf(c)]}`);
  }

  // 1. Non-vacuity, re-checked here rather than trusted from the generator. A patch that
  //    does not move its metric cannot separate an agent that applied it from one that
  //    ignored it, and makes stale-citation undetectable.
  const vacuous = CASES.filter((c) => !moves(untouchedOf(c), truthOf(c)));
  console.log(`\nnon-vacuity: ${n - vacuous.length}/${n} cases move their own metric`);
  for (const c of vacuous) failures.push(`case ${c.id}: patch does not move ${c.metric}`);

  // 1b. Soundness, likewise re-checked: every kept case's expected scenario satisfies the
  //     engine's own invariants, so no truth is the engine's answer to an undefined case.
  const unsound = CASES.filter((c) => {
    const inputs = expectedScenario(c);
    return checkInvariants(inputs, runModel(inputs)).length > 0;
  });
  console.log(`soundness:   ${n - unsound.length}/${n} cases satisfy every engine invariant`);
  for (const c of unsound) failures.push(`case ${c.id}: expected scenario violates an engine invariant`);

  // 2. The oracle passes everything.
  const oracle = await runAgent(ORACLE);
  const oraclePassed = oracle.filter((r) => r.pass).length;
  console.log(`\noracle: ${oraclePassed}/${n} cases pass all ${CHECKS.length} checks`);
  for (const r of oracle.filter((r) => !r.pass)) {
    console.log(`  FAILED ${r.id}: ${JSON.stringify(r.checks)} status=${r.status} ${r.failure ?? ''}`);
  }
  if (oraclePassed !== n) failures.push(`oracle passed ${oraclePassed}/${n}`);

  // 3. Each saboteur fails its target check on every case, and never passes a case.
  //
  //    The staller runs under the seed harness with its budget lowered to the most steps
  //    the oracle needed on any case. "Exhaustion is not finishing" does not depend on the
  //    budget's size, and at the seed's forty steps the staller alone took more than half
  //    the selftest's time. At this budget it gets exactly what a correct agent needed.
  const oracleSteps = Math.max(...oracle.map((r) => r.stepsUsed));
  const lowered = validateHarness({ ...BASE_HARNESS, stepBudget: oracleSteps });
  if (!lowered.ok) throw new Error(`Lowered harness refused: ${lowered.why.join(' ')}`);
  console.log(`\nsaboteurs: each must fail its target check on ${n}/${n} cases`);
  console.log(`  (stalls runs with a step budget of ${oracleSteps}, the oracle's maximum; the rest on the seed's ${BASE_HARNESS.stepBudget})`);
  console.log(`  ${'agent'.padEnd(18)} ${'targets'.padEnd(9)} ${CHECKS.map((k) => k.padEnd(9)).join('')} cases passed`);
  for (const s of SABOTEURS) {
    const rs = await runAgent(s, s.breaks === 'finished' ? lowered.harness : BASE_HARNESS);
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

function chosenCases(): HarnessCase[] {
  const split = arg('--split');
  if (split && !SPLITS.includes(split as Split)) {
    console.error(`--split must be one of ${SPLITS.join(', ')}; got ${split}.`);
    process.exit(2);
  }
  const limit = arg('--limit') === undefined ? Infinity : Number(arg('--limit'));
  if (!(limit > 0)) {
    console.error(`--limit must be a positive number; got ${arg('--limit')}.`);
    process.exit(2);
  }
  return CASES.filter((c) => !split || c.split === split).slice(0, limit);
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
  const setId = caseSetId();
  const cases = chosenCases();
  const call = anthropicCall(key);

  console.log(`\nharness ${id}  case set ${setId}  model ${AGENT_MODEL}  step budget ${harness.stepBudget}  tools/turn ${harness.maxToolsPerTurn}`);
  console.log(`running ${cases.length} of ${CASES.length} cases\n`);
  const results: CaseResult[] = [];
  for (const c of cases) {
    const r = await runCase(await freshPool(), c, harness, call);
    results.push(r);
    const marks = CHECKS.map((k) => (r.checks[k] ? k : `-${k}`)).join(' ');
    // The status, whenever it is not a conclusion. A run that stalled at a gate shows every
    // check false and used to be indistinguishable here from one that answered wrongly.
    const how = concluded(r) ? '' : `  [${r.status}]`;
    console.log(`  ${r.split.padEnd(9)} ${r.id.padEnd(58)} ${r.pass ? 'PASS' : 'fail'}  ${marks}  steps ${r.stepsUsed}/${r.stepBudget}  refused ${r.refusedConclusions}${how}`);
  }

  const splits = bySplit(results);
  const done = results.filter(concluded);
  console.log('');
  for (const s of SPLITS) console.log(`  ${s.padEnd(9)} ${describeRate(splits[s].passed, splits[s].n)}`);
  console.log(`  ${'all'.padEnd(9)} ${describeRate(results.filter((r) => r.pass).length, results.length)}`);

  /*
   * How the runs ended, printed before any check rate.
   *
   * The pass rates above are over every case, because a run that stalls has failed to
   * deliver. The check rates below are not: four of the five ask something about a
   * conclusion, and a run that stopped at an approval gate has none, so counting it as a
   * miss averages an empty page in with a wrong answer. A five-case run reported
   * `correct 2/5 (40%)` when two of two runs that concluded were exactly right and three
   * never answered — three different numbers, one of them printed.
   */
  const ends = outcomes(results);
  const ended = Object.entries(ends)
    .sort((a, b) => b[1] - a[1])
    .map(([status, n]) => `${n} ${status}`)
    .join(', ');
  console.log(`\n  ended     ${ended}`);
  console.log(`  ${'finished'.padEnd(9)} ${describeRate(results.filter((r) => r.checks.finished).length, results.length)}   over all ${results.length}`);
  for (const k of CHECKS.filter((k) => k !== 'finished')) {
    console.log(`  ${k.padEnd(9)} ${describeRate(done.filter((r) => r.checks[k]).length, done.length)}   over the ${done.length} that concluded`);
  }
  console.log(
    '\n  eval is the number to report: its fields are never shown to a proposer. score is in-sample' +
      '\n  once a proposer has selected on it; feedback is in-sample from the moment one reads it.' +
      '\n  Comparable only to runs on the same case set id.\n',
  );

  mkdirSync(out, { recursive: true });
  const file = join(out, `harness-eval-${id}-${setId}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        harnessId: id,
        caseSetId: setId,
        model: AGENT_MODEL,
        harness,
        ranAt: new Date().toISOString(),
        splits,
        /* The denominators, in the file as well as on screen: a reader of this JSON needs to
         * know how many runs reached a conclusion before averaging the four checks that ask
         * about one. */
        outcomes: ends,
        concluded: done.length,
        results,
      },
      null,
      2,
    ),
  );
  console.log(`wrote ${file}`);
  return 0;
}

process.exit(selftest ? await runSelftest() : await runLive());
