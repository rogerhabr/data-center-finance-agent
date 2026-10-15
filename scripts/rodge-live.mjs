/*
 * Rodge, against the real model, from the command line.
 *
 * Rodge has never run against Claude. Everything about him is tested against a scripted
 * model, which proves the loop and proves nothing about what a real one does with these
 * tools and this system prompt. This is the command that finds out, and it needs no
 * Postgres and no deployment — the store runs in memory, so the only thing it adds to a
 * unit test is the one thing that matters: a model that was not told what to say.
 *
 *   ANTHROPIC_API_KEY=... npm run rodge:live -- "Size the Dubai case at 120 kW racks"
 *
 * It prints every step as it happens, and at the end prints the things worth knowing
 * before anybody films this: how many turns it took, how many conclusions were refused
 * for an unsourced figure, and whether it finished at all.
 *
 * It is NOT a test and must never become one. There is no assertion here, because nobody
 * knows what the right answer is; it is an instrument for looking.
 */
import { newDb } from 'pg-mem';
import { readFileSync } from 'node:fs';
import { anthropicCall } from '../api/_lib/agent/anthropic.ts';
import { createRun, decide, readEntries, step } from '../api/_lib/agent/runStore.ts';
import { loadSession, saveMessages, saveScenario } from '../api/_lib/agent/session.ts';
import { makeStepper } from '../api/_lib/agent/stepper.ts';
import { defaultInputs } from '../src/engine/defaults.ts';

// RODGE_ANTHROPIC_KEY is the same key under a name the cloud host has no reason to withhold;
// see the note in scripts/extract-live.ts.
const key = process.env.ANTHROPIC_API_KEY || process.env.RODGE_ANTHROPIC_KEY || process.env.RODGE_API_KEY;
if (!key) {
  console.error(
    'rodge:live needs ANTHROPIC_API_KEY (or RODGE_ANTHROPIC_KEY, or RODGE_API_KEY).\n\n' +
      'Without it this would have to fake a model, and a faked live run is worth less than\n' +
      'no live run at all — it would report success for something that never happened.',
  );
  process.exit(2);
}

const goal =
  process.argv.slice(2).join(' ').trim() ||
  'Size the Dubai case at 120 kW direct-to-chip racks and tell me whether it clears a 1.3 minimum DSCR.';
const mode = process.env.MODE === 'supervised' ? 'supervised' : 'autonomous';
const budget = Number(process.env.STEP_BUDGET ?? 20);
const approveAll = process.env.APPROVE === 'all';

// The schema, read from the source so this exercises the real DDL.
const db = readFileSync(new URL('../api/_lib/db.ts', import.meta.url), 'utf8');
const SCHEMA = db.match(/export const SCHEMA = `([\s\S]*?)\n`;/)[1];

const pool = new (newDb().adapters.createPg().Pool)();
await pool.query(SCHEMA);

const run = await createRun(pool, {
  ownerOid: 'live',
  ownerEmail: 'live@local',
  goal,
  mode,
  scenario: defaultInputs(),
  stepBudget: budget,
});

console.log(`\ngoal        ${goal}`);
console.log(`mode        ${mode}`);
console.log(`budget      ${budget} steps\n`);

const call = anthropicCall(key);
let seen = 0;
let turns = 0;
const started = Date.now();

for (;;) {
  const current = await pool
    .query('SELECT * FROM agent_runs WHERE run_id = $1', [run.runId])
    .then((r) => r.rows[0]);
  const status = current.status;

  if (['done', 'failed', 'cancelled'].includes(status)) break;

  if (status === 'awaiting_approval') {
    if (!approveAll) {
      console.log('\nparked on an approval. Re-run with APPROVE=all to let it through.\n');
      break;
    }
    await decide(pool, run.runId, 'live', true, 'approved by rodge:live', 'live@local');
    console.log('  → approved');
    continue;
  }

  const session = await loadSession(pool, { ...current, runId: run.runId, ownerOid: 'live' });
  const before = session.messages.length;
  turns += 1;

  const result = await step(
    pool,
    run.runId,
    'live',
    makeStepper({
      call,
      scenario: session.scenario,
      recorded: session.recorded,
      messages: session.messages,
    }),
  );

  if (result.ok) {
    await saveScenario(pool, run.runId, session.scenario);
    await saveMessages(pool, run.runId, session.messages, before);
  } else {
    console.log(`\nstopped: ${result.reason}\n`);
    break;
  }

  // Print what the step did, as it happens. A live run that prints nothing until the end
  // tells you nothing about where it got stuck.
  const entries = await readEntries(pool, run.runId, seen);
  for (const e of entries) {
    seen = Math.max(seen, e.seq);
    const p = e.payload ?? {};
    // A set_inputs is printed with what it set, so a transcript can be audited for the
    // case it actually built rather than the one the conclusion describes.
    const detail =
      p.conclusion ??
      p.said ??
      (p.tool === 'set_inputs' && p.args ? `set_inputs ${p.args.section} ${JSON.stringify(p.args.values)}` : undefined) ??
      p.why ??
      p.tool ??
      (p.rejected ? `rejected: ${p.rejected}` : '');
    const line = typeof detail === 'string' ? detail : JSON.stringify(detail);
    console.log(`  ${String(e.step).padStart(2)}  ${e.kind.padEnd(18)} ${line.slice(0, 140)}`);
  }
}

const final = await pool
  .query('SELECT * FROM agent_runs WHERE run_id = $1', [run.runId])
  .then((r) => r.rows[0]);
const all = await readEntries(pool, run.runId, 0, 2000);

const refusedConclusions = all.filter((e) => e.payload?.rejected === 'finish').length;
const deniedTools = all.filter((e) => e.payload?.refused).length;
const engineCalls = all.filter((e) => e.kind === 'tool_result').length;
const conclusion = all.map((e) => e.payload?.conclusion).find(Boolean);

console.log('\n--- what happened ---');
console.log(`status                  ${final.status}${final.failure ? ` — ${final.failure}` : ''}`);
console.log(`model turns             ${turns}`);
console.log(`steps used              ${final.step_count}/${final.step_budget}`);
console.log(`engine calls            ${engineCalls}`);
console.log(`tools refused           ${deniedTools}`);
// The number worth watching. A model that keeps trying to state a figure it did not
// compute is the thing the whole design exists to stop, and this counts how often it tried.
console.log(`conclusions refused     ${refusedConclusions}  (figures it could not source)`);
console.log(`elapsed                 ${Math.round((Date.now() - started) / 1000)}s`);
if (conclusion) console.log(`\nconclusion\n  ${conclusion}`);
console.log('');
