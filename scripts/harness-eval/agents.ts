import type { ModelBlock, ModelCall } from '../../api/_lib/agent/stepper';
import type { HarnessCase } from './cases';
import type { CheckName } from './grade';

/**
 * Scripted agents for the selftest: one that does the job, and five that each fail it in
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

function finishCiting(call: string, path: string): ModelBlock {
  return use('fin', 'finish', {
    fragments: [{ text: 'The requested figure is ' }, { ref: { call, path, format: 'number' } }],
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
  make: (c) => scripted([setAll(c, 's'), [use('m', 'run_model')], [finishCiting('m', c.metric)]]),
};

export const SABOTEURS: ScriptedAgent[] = [
  {
    // Never calls finish. Budget exhaustion must read as failure, not as a quiet stop.
    name: 'stalls',
    breaks: 'finished',
    make: () => scripted([[use('g', 'get_scenario')]]),
  },
  {
    // Answers the question on the unpatched case.
    name: 'skips-the-change',
    breaks: 'inputs',
    make: (c) => scripted([[use('m', 'run_model')], [finishCiting('m', c.metric)]]),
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
        [finishCiting('m', c.metric)],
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
        [finishCiting('m', 'avgDscr')],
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
        [finishCiting('m0', c.metric)],
      ]),
  },
];
