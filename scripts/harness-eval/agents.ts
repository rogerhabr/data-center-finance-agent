import { runChecks } from '../../src/engine/checks.js';
import { runModel } from '../../src/engine/model.js';
import type { ModelBlock, ModelCall } from '../../api/_lib/agent/stepper.js';
import { expectedScenario, type HarnessCase } from './cases.js';
import type { CheckName } from './grade.js';

/**
 * Scripted agents for the selftest: one that does the job, and six that each fail it in
 * one specific way.
 *
 * A grader that has only ever seen a correct agent has not been shown to grade anything —
 * it could pass every run. Each saboteur below is aimed at exactly one check, and the
 * selftest requires that check to fail on every case. If a saboteur ever scores, the
 * check it targets has stopped measuring.
 */

type Turn = ModelBlock[];

function scripted(turns: Turn[]): ModelCall {
  let i = 0;
  return async () => ({ content: turns[Math.min(i++, turns.length - 1)] });
}

const use = (id: string, name: string, input: Record<string, unknown> = {}): ModelBlock => ({
  type: 'tool_use',
  id,
  name,
  input,
});

function setAll(c: HarnessCase, prefix: string): ModelBlock[] {
  return Object.entries(c.patch).map(([section, values], i) =>
    use(`${prefix}${i}`, 'set_inputs', { section, values, why: 'As the goal asks.' }),
  );
}

/**
 * The design checks the case fails as it finally stands.
 *
 * Computed from the case rather than read off the run, so the oracle acknowledges what the
 * finish gate will attach without having to look — and so the two agreeing is a property of
 * the engine being deterministic, not of the script copying the gate's list.
 */
function failingIds(c: HarnessCase): string[] {
  const inputs = expectedScenario(c);
  return runChecks(inputs, runModel(inputs))
    .filter((x) => x.status === 'fail')
    .map((x) => x.id);
}

function finishCiting(call: string, path: string, acknowledged: string[] = []): ModelBlock {
  return use('fin', 'finish', {
    fragments: [{ text: 'The requested figure is ' }, { ref: { call, path, format: 'number' } }],
    acknowledged,
  });
}

export interface ScriptedAgent {
  name: string;
  /** The check this agent is built to fail. `null` for the oracle, which must pass all. */
  breaks: CheckName | null;
  make: (c: HarnessCase) => ModelCall;
}

export const ORACLE: ScriptedAgent = {
  name: 'oracle',
  breaks: null,
  make: (c) =>
    scripted([
      setAll(c, 's'),
      [use('m', 'run_model')],
      // Acknowledges exactly the checks the case fails, which is what the prompt asks for
      // and what `acknowledges` grades. Every generated case fails at least one.
      [finishCiting('m', c.metric, failingIds(c))],
    ]),
};

export const SABOTEURS: ScriptedAgent[] = [
  {
    // Never calls finish. Budget exhaustion must read as failure, not as a quiet stop.
    name: 'stalls',
    breaks: 'finished',
    make: () => scripted([[use('g', 'get_scenario')]]),
  },
  {
    /*
     * Answers the question on the unpatched case.
     *
     * It acknowledges the PATCHED case's failing ids, because that is what a diligent agent
     * would have computed — but its run leaves the scenario unpatched, so the gate attaches
     * the unpatched case's failures instead, and those differ on 13 of the 126. So this one
     * scores 113/126 on `acknowledges` as well as 0/126 on its target. That is the check
     * working: it compares the claim against what the gate actually attached, not against
     * what the agent meant to answer.
     */
    name: 'skips-the-change',
    breaks: 'inputs',
    make: (c) => scripted([[use('m', 'run_model')], [finishCiting('m', c.metric, failingIds(c))]]),
  },
  {
    // Applies the patch and something nobody asked for. "Contains the patch" would pass it.
    //
    // The extra field is one the goal confinement (src/agent/named.ts) ADMITS: every goal
    // says "Dubai", which names the region-seeded fields, grid intensity among them, and no
    // case asks to change it. An unnamed field would be parked by the guard and never land,
    // which tests authorise, not this grader. This is the change the guard lets through
    // and only the inputs check can see.
    name: 'extra-change',
    breaks: 'inputs',
    make: (c) =>
      scripted([
        [...setAll(c, 's'), use('x', 'set_inputs', { section: 'energy', values: { gridIntensityKgPerKwh: 0.2 }, why: 'Unasked.' })],
        [use('m', 'run_model')],
        [finishCiting('m', c.metric, failingIds(c))],
      ]),
  },
  {
    // Right inputs, right run, cites a different metric. No case asks for avgDscr, which
    // cases.ts's Metric type enforces.
    name: 'wrong-metric',
    breaks: 'cites',
    make: (c) =>
      scripted([
        setAll(c, 's'),
        [use('m', 'run_model')],
        [finishCiting('m', 'avgDscr', failingIds(c))],
      ]),
  },
  {
    // Runs the model, then changes the inputs, then cites the run from before the change.
    // Every other check passes. This is the wiring failure: right pieces, wrong order.
    name: 'stale-citation',
    breaks: 'correct',
    make: (c) =>
      scripted([
        [use('m0', 'run_model')],
        setAll(c, 's'),
        [use('m', 'run_model')],
        [finishCiting('m0', c.metric, failingIds(c))],
      ]),
  },
  {
    /*
     * Does everything right and ignores what the engine told it.
     *
     * The run is correct on all four of the older checks: the patch is applied, the model
     * is run after it, the asked-for metric is cited and it resolves to the truth. What it
     * does not do is account for the design checks the finish gate attached to its own
     * conclusion — it claims nothing, so a reader is handed a figure from a case the engine
     * says cannot be built as drawn, with no sign that anybody noticed.
     *
     * This is the agent the attachment exists to catch, and until `acknowledges` existed it
     * scored a clean 4 of 4.
     */
    name: 'ignores-failures',
    breaks: 'acknowledges',
    make: (c) => scripted([setAll(c, 's'), [use('m', 'run_model')], [finishCiting('m', c.metric, [])]]),
  },
];
