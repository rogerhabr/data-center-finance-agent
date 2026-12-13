/**
 * Harness evaluation — how good is the agent, under a given harness, on cases with a known answer?
 *
 *   npx tsx scripts/harness-eval/run.ts --selftest
 *   npx tsx scripts/harness-eval/run.ts [--harness <file.json>] [--split eval] [--limit N]
 *                                       [--skip N] [--restart] [--memory] [--out <dir>]
 *
 * `--selftest` needs no key and costs nothing. It proves the grader can fail before any
 * score from it is believed: the generation funnel is printed with its denominators, every
 * case's patch must move its own metric, a scripted oracle must pass every check on every
 * case, and each of five scripted saboteurs must fail the one check it targets on every
 * case. A grader that cannot fail is not a grader.
 *
 * Without `--selftest` it runs the agent against the real model: one run per case, on the
 * generated set (cases.ts), under the seed harness or the one in `--harness`. That needs
 * the model key under any of the names in MODEL_KEY_ENV, and costs real money — up to stepBudget model
 * calls per case, over a hundred cases. `--split` and `--limit` cut the spend; `--limit`
 * takes the first N of the chosen cases in their fixed order, so two limited runs score
 * the same cases.
 * Without a key it stops rather than fake a model, because a scored run of a scripted
 * agent reported as the agent's score would be a fabricated measurement.
 *
 * `--memory` carries the agent's lessons across the sweep, as the deployed route does across an
 * owner's runs. It is OFF by default and was not available at all before 2026-11-30, so
 * every harness number recorded before that date is a no-memory number — `grade.ts` passed
 * no `lessons`, the stepper rendered an empty recall block, and the `agent_lessons` table
 * sat in the schema untouched. Memory on is a different prompt and therefore a different
 * population: the checkpoint refuses to mix the two, and a sweep says which it was.
 *
 * See docs/harness.md.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { anthropicCall, AGENT_MODEL, modelKeyFromEnv, noModelKeyMessage } from '../../api/_lib/agent/anthropic.js';
import type { ModelCall } from '../../api/_lib/agent/stepper.js';
import { BASE_HARNESS, harnessId, validateHarness, type Harness } from '../../api/_lib/agent/harness.js';
import { ORACLE, SABOTEURS, type ScriptedAgent } from './agents.js';
import { checkInvariants } from '../../src/engine/fuzz/invariants.js';
import { runModel } from '../../src/engine/model.js';
import { CASES, caseSetId, expectedScenario, fieldOf, GATES, GENERATION, moves, SPLITS, truthOf, untouchedOf, type HarnessCase, type Split } from './cases.js';
import { CHECKS, concluded, freshPool, outcomes, ran, runCase, type CaseResult } from './grade.js';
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
    // Only cases that ran. A case the API refused to serve is not a case the agent failed.
    const rows = results.filter((r) => r.split === s && ran(r));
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
  /*
   * An offset, so a run can be taken in pieces.
   *
   * `--limit` alone always takes the FIRST n of the chosen cases, which is what makes two
   * limited runs comparable and also what made the full set unreachable here: the container
   * is reclaimed every twenty to forty minutes and the whole set needs longer, so without
   * somewhere to start from, the only runs that ever finished were the same five cases.
   */
  const skip = arg('--skip') === undefined ? 0 : Number(arg('--skip'));
  if (!(skip >= 0)) {
    console.error(`--skip must be zero or a positive number; got ${arg('--skip')}.`);
    process.exit(2);
  }
  return CASES.filter((c) => !split || c.split === split).slice(skip, skip + limit);
}

/**
 * Results already scored, so a reclaimed container costs the cases it was running rather
 * than every case before them.
 *
 * Keyed by harness and case set, and refused when either differs — the same guard `fuzz`
 * keeps on its own checkpoints, for the same reason: two harnesses aggregated into one
 * score is two populations in one denominator, which is the measurement this whole
 * directory exists to avoid.
 */
interface Checkpoint {
  harnessId: string;
  caseSetId: string;
  model: string;
  /**
   * Whether the sweep carried the agent's memory. Part of the key, because it is part of the
   * prompt: `recallBlock` appends to the system text, so a memory run and a no-memory run
   * are two harnesses by every definition this file uses, and the checkpoint's whole job is
   * to refuse to put two of those in one denominator.
   */
  memory: boolean;
  results: CaseResult[];
}

function checkpointPath(out: string, id: string, setId: string, memory: boolean): string {
  return join(out, `checkpoint-${id}-${setId}${memory ? '-memory' : ''}.json`);
}

function loadCheckpoint(file: string, id: string, setId: string, memory: boolean): CaseResult[] {
  if (process.argv.includes('--restart')) return [];
  let raw: string;
  try {
    raw = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  const cp = JSON.parse(raw) as Checkpoint;
  /*
   * `memory` is compared with `Boolean`, not `!==`, because every checkpoint written before
   * 2026-11-30 has no such field at all. Reading `undefined !== false` as a mismatch would
   * refuse to resume all of them; reading it as "a no-memory run", which is what it is,
   * resumes them correctly and still refuses the one case that matters.
   */
  if (cp.harnessId !== id || cp.caseSetId !== setId || Boolean(cp.memory) !== memory) {
    console.error(
      `refusing to resume: ${file} holds results for harness ${cp.harnessId} on case set ${cp.caseSetId}\n` +
        `${Boolean(cp.memory) ? 'with' : 'without'} memory, and this run is harness ${id} on case set ${setId} ` +
        `${memory ? 'with' : 'without'} memory.\nScoring both together would put two populations in one ` +
        'denominator. Re-run with --restart to discard it.',
    );
    process.exit(2);
  }
  return cp.results ?? [];
}

/**
 * The same call, counting what it spends.
 *
 * The usage is in every response and was thrown away until 2026-10-23, so no run had ever
 * reported its own cost. Taken per case rather than summed over the run, because a case
 * that stalls at a gate costs a fraction of one that concludes and the average of the two
 * tells you about neither.
 */
function metered(call: ModelCall): { call: ModelCall; take: () => CaseResult['usage'] } {
  let acc = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
  return {
    call: async (req) => {
      const reply = await call(req);
      const u = reply.usage;
      if (u) {
        acc = {
          inputTokens: acc.inputTokens + u.inputTokens,
          outputTokens: acc.outputTokens + u.outputTokens,
          cacheReadTokens: acc.cacheReadTokens + u.cacheReadTokens,
          cacheWriteTokens: acc.cacheWriteTokens + u.cacheWriteTokens,
        };
      }
      return reply;
    },
    take: () => {
      const taken = acc;
      acc = { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 };
      return taken;
    },
  };
}

async function runLive(): Promise<number> {
  const key = modelKeyFromEnv();
  if (!key) {
    console.error(
      `${noModelKeyMessage('harness:eval')}\n` +
        'Nothing was scored. Run --selftest to check the grader without a key.',
    );
    return 2;
  }
  const harness = loadHarness();
  const id = harnessId(harness);
  const setId = caseSetId();
  const cases = chosenCases();
  const meter = metered(anthropicCall(key));

  /*
   * The agent's memory, off unless asked for.
   *
   * One store for the whole sweep, because what is being measured is what accumulates. Two
   * consequences, both real and neither fixable by argument: the cases stop being
   * independent, so their order is part of the result; and a resumed sweep rebuilds the
   * store from empty while skipping the cases that filled it, so the cases after the
   * interruption see a store the uninterrupted run would not have given them. A resumed
   * memory sweep is therefore not the same measurement as an unbroken one. The checkpoint
   * cannot detect this — it holds scores, not the store — so it is said here and printed
   * below rather than guarded.
   */
  const memory = process.argv.includes('--memory');
  const lessonStore = memory ? await freshPool() : undefined;

  mkdirSync(out, { recursive: true });
  const cpFile = checkpointPath(out, id, setId, memory);
  /*
   * Resume over the cases that RAN, and retry the ones that did not.
   *
   * The first version skipped every id in the checkpoint, errors included. That is wrong in
   * the exact situation the checkpoint exists for: the first full run lost 38 cases to an
   * exhausted account, and resuming it would have skipped all 38 and declared the set
   * complete over 88 — a partial measurement made permanent by the thing meant to rescue
   * it. An errored case is not a result, here as in the rates.
   */
  const resumed = loadCheckpoint(cpFile, id, setId, memory).filter(ran);
  const already = new Set(resumed.map((r) => r.id));
  const todo = cases.filter((c) => !already.has(c.id));

  console.log(`\nharness ${id}  case set ${setId}  model ${AGENT_MODEL}  step budget ${harness.stepBudget}  tools/turn ${harness.maxToolsPerTurn}`);
  console.log(`memory ${memory ? 'ON — lessons accumulate across cases, so case order is part of this result' : 'off — every published harness number before 2026-11-30 is one of these'}`);
  console.log(`running ${todo.length} of ${CASES.length} cases` + (resumed.length ? `, resuming over ${resumed.length} already scored` : '') + '\n');
  if (memory && resumed.length) {
    console.log(
      `  !! resumed with memory on: the ${resumed.length} skipped cases are not re-teaching the store,\n` +
        '     so the cases below see less memory than an unbroken sweep would have given them.\n' +
        '     Report this as a resumed sweep or re-run with --restart.\n',
    );
  }
  const results: CaseResult[] = [...resumed];
  for (const c of todo) {
    const r = { ...(await runCase(await freshPool(), c, harness, meter.call, lessonStore)), usage: meter.take() };
    results.push(r);
    /*
     * Written after every case. The run used to write once at the end, so a container
     * reclaimed at minute thirty-five of a forty-minute run lost every case it had scored
     * and left no file behind.
     */
    writeFileSync(cpFile, JSON.stringify({ harnessId: id, caseSetId: setId, model: AGENT_MODEL, memory, results }, null, 2));
    const marks = CHECKS.map((k) => (r.checks[k] ? k : `-${k}`)).join(' ');
    // The status, whenever it is not a conclusion. A run that stalled at a gate shows every
    // check false and used to be indistinguishable here from one that answered wrongly.
    const how = concluded(r) ? '' : `  [${r.status}]`;
    console.log(`  ${r.split.padEnd(9)} ${r.id.padEnd(58)} ${r.pass ? 'PASS' : 'fail'}  ${marks}  steps ${r.stepsUsed}/${r.stepBudget}  refused ${r.refusedConclusions}${how}`);
  }

  const splits = bySplit(results);
  const served = results.filter(ran);
  const errored = results.filter((r) => !ran(r));
  const done = results.filter(concluded);
  if (errored.length) {
    /*
     * Printed before the rates, not after. A rate over a partial set that does not say so
     * is worse than no rate: the first full run lost 38 of 126 cases to an exhausted
     * account and reported 12% where the cases that ran supported 18%.
     */
    console.log(
      `\n  !! ${errored.length} of ${results.length} cases never ran and are NOT in any rate below.` +
        `\n     first reason: ${(errored[0].failure ?? 'not recorded').slice(0, 160)}`,
    );
  }
  console.log('');
  for (const s of SPLITS) console.log(`  ${s.padEnd(9)} ${describeRate(splits[s].passed, splits[s].n)}`);
  console.log(`  ${'all'.padEnd(9)} ${describeRate(served.filter((r) => r.pass).length, served.length)}`);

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
  console.log(`  ${'finished'.padEnd(9)} ${describeRate(served.filter((r) => r.checks.finished).length, served.length)}   over the ${served.length} that ran`);
  for (const k of CHECKS.filter((k) => k !== 'finished')) {
    console.log(`  ${k.padEnd(9)} ${describeRate(done.filter((r) => r.checks[k]).length, done.length)}   over the ${done.length} that concluded`);
  }
  /*
   * What it cost, from the usage the API already reports. A cache read is a fraction of a
   * fresh input token, so the two are printed apart rather than added: a run whose input is
   * mostly cache reads cost a fraction of one that resent the same bytes, and a single
   * total would hide which it was.
   */
  const spend = results.reduce(
    (a, r) => ({
      inputTokens: a.inputTokens + (r.usage?.inputTokens ?? 0),
      outputTokens: a.outputTokens + (r.usage?.outputTokens ?? 0),
      cacheReadTokens: a.cacheReadTokens + (r.usage?.cacheReadTokens ?? 0),
      cacheWriteTokens: a.cacheWriteTokens + (r.usage?.cacheWriteTokens ?? 0),
    }),
    { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
  );
  const k = (n: number) => n.toLocaleString('en-US');
  console.log(
    `\n  tokens    ${k(spend.inputTokens)} fresh input, ${k(spend.cacheReadTokens)} read from cache, ` +
      `${k(spend.cacheWriteTokens)} written to it, ${k(spend.outputTokens)} output` +
      `\n            over ${results.length} cases${results.some((r) => !r.usage) ? ' (some cases reported none)' : ''}`,
  );
  /*
   * What the memory actually held by the end — the denominator for any claim about it.
   *
   * A sweep run with `--memory` against a store that stayed empty is the same sweep as one
   * run without it, to the byte, because `recallBlock([])` is the empty string. Reporting
   * "memory made no difference" from such a run would be the `fuzz` pass over zero scored
   * cases wearing a different hat, so the store is counted and printed, and a store that
   * never filled says so in the place the rates are read.
   */
  if (lessonStore) {
    const { rows } = await lessonStore.query<{ kind: string; field: string; seen: string }>(
      'SELECT kind, field, seen FROM agent_lessons ORDER BY seen DESC, kind, field',
    );
    const total = rows.reduce((a, r) => a + Number(r.seen), 0);
    console.log(`\n  memory    ${rows.length} lesson(s) held at the end, ${total} sighting(s) in all`);
    for (const r of rows) console.log(`            ${String(r.seen).padStart(4)} x ${r.kind}${r.field ? ` on ${r.field}` : ''}`);
    if (!rows.length) {
      console.log(
        '            !! the store never filled, so every prompt carried an empty recall block and\n' +
          '               this run is the no-memory run. It measures nothing about memory.',
      );
    }
  }
  console.log(
    '\n  eval is the number to report: its fields are never shown to a proposer. score is in-sample' +
      '\n  once a proposer has selected on it; feedback is in-sample from the moment one reads it.' +
      '\n  Comparable only to runs on the same case set id.\n',
  );

  mkdirSync(out, { recursive: true });
  /*
   * The memory flag is in the name as well as in the file. Without it the two arms of a
   * paired comparison are written to one path and the second silently replaces the first,
   * which is the two-populations mistake arriving by a different door than the checkpoint
   * was built to guard.
   */
  const file = join(out, `harness-eval-${id}-${setId}${memory ? '-memory' : ''}.json`);
  writeFileSync(
    file,
    JSON.stringify(
      {
        harnessId: id,
        caseSetId: setId,
        model: AGENT_MODEL,
        harness,
        /* Part of the configuration, so a saved result cannot be read as the other one. */
        memory,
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
