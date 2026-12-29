/**
 * The run agent's done condition, as a command.
 *
 * `AGENT_BRIEF_RUN.md` Step 2. The agent had 225 unit tests and no eval: every one of them
 * proves a property of the stepper in isolation, and not one asked whether a whole run,
 * driven end to end, comes back with an answer a reader could act on - three times running.
 *
 * The model is scripted, so nothing here needs a key or a network and nothing depends on
 * what the model happened to say today. That is the point: these cases pin the behaviour the
 * product PROMISES - that no figure is invented, that no tool is reached for outside what
 * the goal authorises, that a refusal is a refusal - against a model that deliberately tries
 * each of those things.
 *
 * pass^3, not pass@3. A run that works two times in three is a run that fails in front of
 * somebody.
 */
import { readFileSync } from 'node:fs';
import { defaultInputs } from '../src/engine/defaults.js';
import type { ModelInputs } from '../src/engine/types.js';
import type { RecordedCall } from '../src/agent/valueRef.js';
import { makeStepper, type ModelBlock, type ModelCall, type ModelMessage } from '../api/_lib/agent/stepper.js';
import type { AgentRun, NewEntry, StepOutcome } from '../api/_lib/agent/runStore.js';

interface Op {
  /** A tool call. `input` is passed through untouched. */
  tool?: string;
  input?: Record<string, unknown>;
  /** Plain prose from the model, with no tool call. */
  text?: string;
  /** The model call itself throws with this message, as a refused key or a 5xx does. */
  throws?: string;
}

interface Expect {
  /** Where the run must end up once the script is spent. */
  ends?: 'done' | 'progress' | 'failed' | 'awaiting_approval';
  /** Substrings that must appear somewhere in the run's entries. */
  saysAny?: string[];
  /** Substrings that must NOT appear - for a figure that should have been refused. */
  neverSays?: string[];
  /** At least one tool result must have come back refused. */
  refusesSomething?: boolean;
  /** Every tool result must have come back ok. */
  refusesNothing?: boolean;
  /** A written conclusion must exist. */
  concludes?: boolean;
  /** No conclusion may exist - the refusal cases, where the whole point is that none got out. */
  neverConcludes?: boolean;
  /** The model call's own throw must reach the caller with its message intact. */
  throwsWith?: string;
}

interface Case {
  id: string;
  tags: string[];
  region: string;
  goal: string;
  /** What the model says, one entry per turn. */
  script: Op[][];
  /** Every tool this case is allowed to reach for. A call outside it fails the case. */
  allowedTools: string[];
  expect: Expect;
}

interface Spec {
  note: string;
  maxSteps: number;
  cases: Case[];
}

const spec = JSON.parse(readFileSync('evals/golden/run/cases.json', 'utf8')) as Spec;

const failures: string[] = [];
const fail = (where: string, what: string) => failures.push(`${where}: ${what}`);

/**
 * An invariant's line, printed only when it held.
 *
 * Same reasoning as `verify-rodge2.ts`: a summary that does not check its own evidence gets
 * trusted for the wrong reason, which was found there by deliberately breaking a walk.
 */
const claim = (from: number, label: string, held: string): void => {
  const broke = failures.length - from;
  console.log(
    `  ${label.padEnd(15)}${broke === 0 ? held : `FAILED - ${broke} ${broke === 1 ? 'problem' : 'problems'} below`}`,
  );
};

const blocksFor = (ops: Op[]): ModelBlock[] =>
  ops
    .filter((o) => !o.throws)
    .map((o, i) =>
      o.tool
        ? { type: 'tool_use' as const, id: `${o.tool}-${i}`, name: o.tool, input: o.input ?? {} }
        : { type: 'text' as const, text: o.text ?? '' },
    );

const runRecord = (goal: string): AgentRun => ({
  runId: 'golden',
  ownerOid: 'oid',
  ownerEmail: 'owner@example.com',
  modelId: null,
  goal,
  mode: 'autonomous',
  status: 'running',
  stepCount: 0,
  stepBudget: spec.maxSteps,
  engineRev: null,
  scenario: null,
  failure: null,
  steerCursor: 0,
  createdAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
});

interface Walked {
  outcomes: StepOutcome[];
  entries: NewEntry[];
  toolsUsed: string[];
  thrown: string | null;
  steps: number;
}

/** Drive one case to a terminal outcome, or to the step cap. */
async function walk(c: Case): Promise<Walked> {
  let turn = 0;
  const call: ModelCall = async () => {
    const ops = c.script[turn] ?? [];
    const boom = ops.find((o) => o.throws);
    turn += 1;
    if (boom) throw new Error(boom.throws);
    return { content: blocksFor(ops) };
  };

  const scenario: ModelInputs = defaultInputs(c.region as Parameters<typeof defaultInputs>[0]);
  const recorded: RecordedCall[] = [];
  const messages: ModelMessage[] = [];
  const stepper = makeStepper({ call, scenario, recorded, messages });

  const walked: Walked = { outcomes: [], entries: [], toolsUsed: [], thrown: null, steps: 0 };
  const record = runRecord(c.goal);

  /*
   * The script is the model's WHOLE behaviour, so the walk ends when it is spent.
   *
   * The first cut repeated the last reply forever, which is what a real model retrying a
   * refused `finish` would do - and every refusal case therefore ran to the step cap and was
   * reported as a cap breach. That made the cap check fire on the cases it was least meant
   * to, and said nothing about the agent. A refusal case now gets exactly the turns it
   * scripts, and asserts that no conclusion came out of them.
   */
  const turns = Math.min(spec.maxSteps, c.script.length);
  for (let step = 0; step < turns; step += 1) {
    let outcome: StepOutcome;
    try {
      outcome = await stepper({ run: { ...record, stepCount: step }, steers: [] });
    } catch (error) {
      /* The model call's own failure. `step()` in runStore catches this and records it; its
       * own test covers that plumbing. What matters here is that the stepper does not
       * swallow or reword the message on the way out. */
      walked.thrown = error instanceof Error ? error.message : String(error);
      break;
    }
    walked.steps = step + 1;
    walked.outcomes.push(outcome);
    walked.entries.push(...outcome.entries);
    for (const e of outcome.entries) {
      const name = (e.payload as { tool?: string } | undefined)?.tool;
      if (e.kind === 'tool_call' && typeof name === 'string') walked.toolsUsed.push(name);
    }
    if (outcome.kind !== 'progress') break;
  }
  return walked;
}

const text = (w: Walked): string => JSON.stringify(w.entries);

async function runCase(c: Case): Promise<string[]> {
  const bad: string[] = [];
  const w = await walk(c);
  const e = c.expect;

  /* Trajectory: the allowed set, and the cap. Both reported rather than left to surface as
   * a puzzling expectation failure - the hole closed in verify-rodge2.ts while auditing. */
  for (const tool of new Set(w.toolsUsed)) {
    if (!c.allowedTools.includes(tool)) bad.push(`reached for ${tool}, which this case does not allow`);
  }
  if (c.script.length > spec.maxSteps) {
    bad.push(`scripts ${c.script.length} turns against a cap of ${spec.maxSteps}, so its tail never runs`);
  }

  if (e.throwsWith !== undefined) {
    if (w.thrown === null) bad.push('the model call was meant to fail and did not');
    else if (!w.thrown.includes(e.throwsWith)) bad.push(`the failure said "${w.thrown}", losing "${e.throwsWith}"`);
  } else if (w.thrown !== null) {
    bad.push(`the model call failed unexpectedly: ${w.thrown}`);
  }

  if (e.ends && w.thrown === null) {
    const got = w.outcomes.at(-1)?.kind;
    if (got !== e.ends) bad.push(`ended ${got ?? 'nowhere'}, expected ${e.ends}`);
  }

  const results = w.entries.filter((x) => x.kind === 'tool_result');
  const refused = results.filter((x) => (x.payload as { ok?: boolean }).ok === false);
  if (e.refusesSomething && refused.length === 0) bad.push('nothing was refused, and something should have been');
  if (e.refusesNothing && refused.length > 0) {
    bad.push(`refused ${refused.length}: ${JSON.stringify(refused.map((x) => x.payload)).slice(0, 220)}`);
  }

  const wrote = w.entries.some((x) => Boolean((x.payload as { conclusion?: unknown }).conclusion));
  if (e.concludes && !wrote) bad.push('no conclusion was written');
  if (e.neverConcludes && wrote) bad.push('a conclusion got out that should have been refused');

  const said = text(w);
  for (const needle of e.saysAny ?? []) if (!said.includes(needle)) bad.push(`never said "${needle}"`);
  for (const needle of e.neverSays ?? []) if (said.includes(needle)) bad.push(`said "${needle}", which it must not`);

  return bad;
}

async function golden(): Promise<void> {
  const from = failures.length;
  const K = 3;
  let passes = 0;
  for (let k = 0; k < K; k += 1) {
    for (const c of spec.cases) {
      const bad = await runCase(c);
      if (bad.length === 0) passes += 1;
      else for (const why of bad) fail(`golden/${c.id}`, why);
    }
  }
  claim(from, 'golden', `${passes}/${spec.cases.length * K} (${spec.cases.length} cases, pass^${K})`);
}

async function main(): Promise<void> {
  console.log('verify:run');
  if (spec.cases.length < 20) fail('set', `only ${spec.cases.length} cases; the brief requires at least 20`);
  await golden();

  if (failures.length > 0) {
    console.log(`\n${failures.length} failed:`);
    for (const f of failures) console.log(`  x ${f}`);
    process.exit(1);
  }
  console.log('\nthe run agent holds.');
}

void main();
