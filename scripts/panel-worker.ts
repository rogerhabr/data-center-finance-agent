import { generateCase } from '../src/engine/fuzz/generate.js';
import { checkInvariants, type Violation } from '../src/engine/fuzz/invariants.js';
import { checkPanelInvariants } from '../src/agents/fuzz/agentInvariants.js';
import { runModel } from '../src/engine/model.js';
import { runChecks } from '../src/engine/checks.js';
import { adviseInputs } from '../src/engine/advice.js';
import { runPanel } from '../src/agents/panel.js';

/**
 * T2 — the panel, its agents, and the work passing between them.
 *
 * Separate from the engine tier because a panel run costs about 136 ms against a
 * model run's 4 ms: the contest layer re-runs the whole model once per disputed
 * quantity, so 10^6 panels would take about nine hours where 10^6 models takes
 * twenty-five minutes. This tier therefore samples, and its rate is reported as
 * its own bound rather than folded into the headline.
 *
 * It also reports **coverage**: which findings and contests ever appear, and at
 * which status. A rule that never fires across thousands of varied cases is
 * either unreachable or guarding something the generator cannot produce, and
 * either way it is not doing the job it claims to. That is a different question
 * from whether anything failed, and the more interesting one once nothing does.
 *
 * Determinism is checked too: every hundredth case runs the panel twice and
 * compares. An agent layer that is not a pure function of its inputs cannot be
 * reasoned about at all.
 */

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
};

const from = Number(arg('from', '1'));
const to = Number(arg('to', '101'));

const found: Array<Violation & { seed: string }> = [];
/** finding id -> status -> how many cases reached it. */
const coverage: Record<string, Record<string, number>> = {};
const contestSeen: Record<string, number> = {};
let ran = 0;
let skipped = 0;

const note = (id: string, status: string) => {
  coverage[id] ??= {};
  coverage[id][status] = (coverage[id][status] ?? 0) + 1;
};

for (let s = from; s < to; s += 1) {
  try {
    const c = generateCase(BigInt(s));
    if (adviseInputs(c.inputs).some((a) => a.level === 'stop')) {
      skipped += 1;
      ran += 1;
      continue;
    }

    const results = runModel(c.inputs);
    runChecks(c.inputs, results);
    const panel = runPanel(c.inputs, results);

    // The engine invariants hold here too — the panel must not corrupt what it
    // was given, and a violation appearing only under the panel would say it does.
    for (const v of checkInvariants(c.inputs, results)) found.push({ seed: c.seed, ...v });
    for (const v of checkPanelInvariants(c.inputs, results, panel)) found.push({ seed: c.seed, ...v });

    for (const a of panel.agents) {
      note(`verdict.${a.discipline}`, a.verdict);
      for (const f of a.findings) note(`${a.discipline}/${f.id}`, f.status);
    }
    for (const ct of panel.contests) {
      contestSeen[`${ct.id}/${ct.severity}`] = (contestSeen[`${ct.id}/${ct.severity}`] ?? 0) + 1;
    }

    /**
     * Determinism, on a sample. Two runs of the same inputs must be the same
     * report — not merely equivalent, identical — or nothing downstream of the
     * panel can be reasoned about, and a fuzz finding might not reproduce.
     */
    if (s % 100 === 0) {
      const again = runPanel(c.inputs, results);
      if (JSON.stringify(again) !== JSON.stringify(panel)) {
        found.push({ seed: c.seed, id: 'D1', detail: 'two runs of runPanel on identical inputs differ' });
      }
    }

    ran += 1;
  } catch (error) {
    const e = error as Error;
    found.push({
      seed: `v?/${s}`,
      id: 'THROW',
      detail: `${e?.name ?? 'Error'}: ${String(e?.message ?? error).slice(0, 220)}`,
    });
    ran += 1;
  }
}

process.stdout.write(JSON.stringify({ ran, skipped, found, coverage, contestSeen }));
