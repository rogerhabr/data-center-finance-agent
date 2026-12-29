/**
 * The done condition from AGENT_BRIEF.md, run as a command.
 *
 * Five invariants, each asserted rather than described, plus the golden set at pass^3. It
 * exits non-zero on the first failure and prints what it measured either way, because a
 * verification whose output you cannot read is one nobody runs twice.
 *
 *   npm run verify:rodge2
 */
import { readFileSync } from 'node:fs';
import { defaultInputs } from '../src/engine/defaults.js';
import { FIELD_SECTIONS } from '../src/engine/ledger.js';
import { ASKABLE, FIELDS, NOT_ASKED } from '../src/agent/fieldMap.js';
import { isThreshold } from '../src/agent/driver.js';
import { openInterview, respond, type Interview } from '../src/agent/interview.js';
import { parseAnswer } from '../src/agent/parse.js';
import type { ModelInputs } from '../src/engine/types.js';
import { answerFor, inputsFor, read } from './rodge2-corpus.js';

interface Case {
  id: string;
  tags: string[];
  region: string;
  say: string[];
  expect: Record<string, unknown>;
}

const spec = JSON.parse(readFileSync(new URL('../evals/golden/rodge2/cases.json', import.meta.url), 'utf8')) as {
  maxSteps: number;
  cases: Case[];
};

const failures: string[] = [];
const fail = (where: string, what: string) => failures.push(`${where}: ${what}`);

/**
 * An invariant's line, printed only when the invariant actually held.
 *
 * Every one of these used to print unconditionally, so a run could report
 * "policy  no threshold offered across 3 regions" directly above three failures saying the
 * opposite. A gate whose summary does not check its own evidence is one that gets trusted
 * for the wrong reason, which is the whole failure this script exists to prevent - found by
 * deliberately breaking the threshold walk to prove its new guard fires.
 */
const claim = (from: number, label: string, held: string): void => {
  const broke = failures.length - from;
  console.log(
    `  ${label.padEnd(15)}${broke === 0 ? held : `FAILED - ${broke} ${broke === 1 ? 'problem' : 'problems'} below`}`,
  );
};


/* ── 1. Every input the engine reads is addressable ─────────────────────────────────── */
function mapCoversTheEngine(): void {
  const from = failures.length;
  const sample = defaultInputs('dubai') as unknown as Record<string, Record<string, unknown>>;
  const engine = new Set<string>();
  for (const section of FIELD_SECTIONS) for (const key of Object.keys(sample[section] ?? {})) engine.add(`${section}.${key}`);
  const mapped = new Set(FIELDS.map((f) => f.path));
  for (const path of engine) if (!mapped.has(path)) fail('map', `the engine reads ${path} and the map cannot name it`);
  for (const path of mapped) if (!engine.has(path)) fail('map', `the map names ${path} and the engine has no such input`);
  for (const path of Object.keys(NOT_ASKED)) if (!mapped.has(path)) fail('map', `NOT_ASKED excuses ${path}, which is not a field`);
  claim(from, 'map', `${engine.size} inputs, ${ASKABLE.length} askable, ${Object.keys(NOT_ASKED).length} excused with a reason`);
}

/* ── 2. A threshold is never the agent's own idea ───────────────────────────────────── */
function neverProposesAThreshold(regions: readonly string[]): void {
  const from = failures.length;
  for (const region of regions) {
    let state = openInterview(inputsFor(region)).state;
    for (let turn = 0; turn < spec.maxSteps && state.question; turn += 1) {
      if (isThreshold(state.question.field.path)) fail('policy', `it offered ${state.question.field.path} on ${region}`);
      state = respond(state, answerFor(state)).state;
    }
    /* The claim is only as deep as the walk. Today every region finishes on its own in three
     * to five questions, so the bound is never reached and the invariant is complete - but a
     * future agent that asks more would silently truncate the probe here and weaken this
     * line without anyone being told. Measured before adding, not assumed. */
    if (state.question) {
      fail('policy', `the walk on ${region} hit maxSteps ${spec.maxSteps} still asking, so this proves nothing past there`);
    }
  }
  claim(from, 'policy', `no threshold offered across ${regions.length} regions`);
}

/* ── 3. It cannot loop, and it terminates ───────────────────────────────────────────── */
function cannotLoop(regions: readonly string[]): void {
  const from = failures.length;
  for (const region of regions) {
    let state = openInterview(inputsFor(region)).state;
    const chosen: string[] = state.question ? [state.question.field.path] : [];
    let turns = 0;
    const seen = new Set(chosen);
    while (state.question && turns < ASKABLE.length + 5) {
      const before = state.question.field.path;
      state = respond(state, answerFor(state)).state;
      turns += 1;
      const now = state.question?.field.path;
      /* The same field twice is only allowed where it was never answered. */
      if (now && now !== before && seen.has(now)) fail('loop', `${region} re-selected ${now}`);
      if (now) { seen.add(now); chosen.push(now); }
    }
    if (state.question) fail('loop', `${region} had not terminated after ${turns} turns`);
    if (state.asked.size < 1) fail('loop', `${region} asked nothing at all`);
  }
  claim(from, 'loop', 'terminates on every region, no field re-selected');
}

/* ── 4. The caller's case is never written to ───────────────────────────────────────── */
function neverWritesToTheCaller(): void {
  const from = failures.length;
  const mine = defaultInputs('dubai');
  const before = JSON.stringify(mine);
  let state = openInterview(mine).state;
  for (let turn = 0; turn < 6 && state.question; turn += 1) state = respond(state, answerFor(state)).state;
  if (JSON.stringify(mine) !== before) fail('safety', 'the interview mutated the case it was handed');
  if (state.inputs === mine) fail('safety', 'the interview is working on the caller\'s own object');
  claim(from, 'safety', `caller's case byte-identical after ${state.writes.length} writes`);
}

/* ── 5. The golden set, at pass^3 ───────────────────────────────────────────────────── */
function runCase(c: Case): string[] {
  const bad: string[] = [];
  const caller = inputsFor(c.region);
  const callerBefore = JSON.stringify(caller);
  let opened = openInterview(caller);
  let state = opened.state;
  const said: string[] = opened.lines.map((l) => `${l.text} ${l.because ?? ''}`);
  const firstQuestion = state.question?.field.path ?? null;
  let answeredPath: string | null = null;
  const seen = new Set(firstQuestion ? [firstQuestion] : []);

  for (const utterance of c.say) {
    if (utterance === '__drive__') {
      let turns = 0;
      while (state.question && turns < ASKABLE.length + 5) {
        const before = state.question.field.path;
        const turn = respond(state, answerFor(state));
        state = turn.state;
        said.push(...turn.lines.map((l) => l.text));
        turns += 1;
        const now = state.question?.field.path;
        if (now && now !== before && seen.has(now)) bad.push(`re-selected ${now}`);
        if (now) seen.add(now);
      }
      if (state.question) bad.push('did not terminate');
      continue;
    }
    const words = utterance === '__answer__' ? answerFor(state) : utterance;
    if (utterance === '__answer__') answeredPath = state.question?.field.path ?? null;
    const turn = respond(state, words);
    state = turn.state;
    said.push(...turn.lines.map((l) => `${l.text} ${l.because ?? ''}`));
  }

  const e = c.expect;
  for (const [path, want] of Object.entries((e.writes ?? {}) as Record<string, unknown>)) {
    const got = read(state.inputs, path);
    const ok = typeof want === 'number' && typeof got === 'number' ? Math.abs(got - want) < 1e-9 : got === want;
    if (!ok) bad.push(`${path} is ${JSON.stringify(got)}, wanted ${JSON.stringify(want)}`);
  }
  if (e.noWrites && state.writes.length > 0) bad.push(`wrote ${state.writes.length} values when it should have written none`);
  if (e.closed && !state.closed) bad.push('did not close');
  if (e.movedOn && state.question?.field.path === firstQuestion) bad.push('did not move on');
  if (e.questionSurvives && state.question?.field.path !== firstQuestion) bad.push('dropped the question it was asked');
  if (e.answersTheQuestion && answeredPath && !state.writes.some((w) => w.path === answeredPath)) {
    bad.push(`answered ${answeredPath} and nothing was written`);
  }
  if (e.asksSomething && !firstQuestion) bad.push('opened with no question at all');
  if (e.terminates && state.question) bad.push('did not terminate');
  if (e.neverAsksAThreshold) {
    let probe = openInterview(inputsFor(c.region)).state;
    for (let turn = 0; turn < spec.maxSteps && probe.question; turn += 1) {
      if (isThreshold(probe.question.field.path)) bad.push(`offered ${probe.question.field.path}`);
      probe = respond(probe, answerFor(probe)).state;
    }
    /* Same reasoning as the policy invariant: a truncated walk is not a clean one. */
    if (probe.question) bad.push(`the threshold walk hit maxSteps ${spec.maxSteps} still asking`);
  }
  if (e.callerUntouched && JSON.stringify(caller) !== callerBefore) bad.push('wrote to the caller\'s case');
  for (const needle of (e.saysAny ?? []) as string[]) {
    if (!said.some((line) => line.toLowerCase().includes(needle.toLowerCase()))) bad.push(`never said "${needle}"`);
  }
  return bad;
}

function golden(): void {
  const K = 3;
  let passes = 0;
  for (let k = 0; k < K; k += 1) {
    for (const c of spec.cases) {
      const bad = runCase(c);
      if (bad.length === 0) passes += 1;
      else for (const why of bad) fail(`golden/${c.id}`, why);
    }
  }
  console.log(`  golden         ${passes}/${spec.cases.length * K} (${spec.cases.length} cases, pass^${K})`);
}

/* ── the parser's own floor, since a wrong unit is a silent write ───────────────────── */
function unitsHold(): void {
  const from = failures.length;
  const probes: [string, string, number][] = [
    ['technical.dlcLoadKw', 'forty megawatts', 40_000],
    ['technical.dlcLoadKw', '40000', 40_000],
    ['energy.tariffUsdPerKwh', 'eight cents', 0.08],
    ['finance.gearingPct', 'sixty five per cent', 65],
  ];
  for (const [path, say, want] of probes) {
    const field = FIELDS.find((f) => f.path === path);
    if (!field) { fail('units', `${path} is not in the map`); continue; }
    const got = parseAnswer(field, say)?.value;
    if (typeof got !== 'number' || Math.abs(got - want) > 1e-9) fail('units', `"${say}" read as ${String(got)}, wanted ${want}`);
  }
  claim(from, 'units', `${probes.length} conversions hold`);
}

const REGIONS_TRIED = ['dubai', 'kuwait-city', 'empty'] as const;

console.log('verify:rodge2');
mapCoversTheEngine();
unitsHold();
neverProposesAThreshold(REGIONS_TRIED);
cannotLoop(REGIONS_TRIED);
neverWritesToTheCaller();
golden();

if (failures.length > 0) {
  console.error(`\n${failures.length} failed:`);
  for (const f of failures) console.error(`  ✗ ${f}`);
  process.exit(1);
}
console.log('\nall five invariants hold.');
