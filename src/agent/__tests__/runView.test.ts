import { describe, expect, it } from 'vitest';
import {
  planProgress,
  shouldAutoAdvance,
  replanCount,
  statedPlan,
  withSkipped,
  openGate,
  spendOf,
  statusOf,
  timelineOf,
  type RunEntryView,
  type RunView,
} from '../runView.js';

const run = (over: Partial<RunView> = {}): RunView => ({
  runId: 'r1',
  goal: 'Size the Dubai case',
  mode: 'autonomous',
  status: 'running',
  stepCount: 3,
  stepBudget: 40,
  failure: null,
  ...over,
});

let seq = 0;
const entry = (kind: string, payload: unknown, step = 1): RunEntryView => ({
  seq: ++seq,
  uuid: `u${seq}`,
  kind,
  step,
  payload,
  createdAt: '2026-10-12T10:00:00.000Z',
});

describe('whose turn it is', () => {
  it.each([
    ['running', 'working'],
    ['queued', 'working'],
    ['awaiting_approval', 'waiting-on-you'],
    ['done', 'done'],
    ['failed', 'failed'],
    ['cancelled', 'failed'],
  ] as const)('reads %s as %s', (status, tone) => {
    expect(statusOf(run({ status })).tone).toBe(tone);
  });

  // Four states, not six. Queued and running mean the same thing to the only person
  // reading them, and flickering between two words for one state is noise.
  it('does not distinguish queued from running on screen', () => {
    expect(statusOf(run({ status: 'queued' })).label).toBe(
      statusOf(run({ status: 'running' })).label,
    );
  });

  it('only offers a decision when there is one to make', () => {
    expect(statusOf(run({ status: 'running' })).canDecide).toBe(false);
    expect(statusOf(run({ status: 'awaiting_approval' })).canDecide).toBe(true);
    expect(statusOf(run({ status: 'done' })).canDecide).toBe(false);
  });

  it('offers nothing at all once a run is terminal', () => {
    for (const status of ['done', 'failed', 'cancelled'] as const) {
      const s = statusOf(run({ status }));
      expect([s.canStep, s.canSteer, s.canDecide, s.canStop], status).toEqual([
        false,
        false,
        false,
        false,
      ]);
    }
  });

  it('says what went wrong, and says so even when nothing said', () => {
    expect(statusOf(run({ status: 'failed', failure: 'budget gone' })).detail).toContain(
      'budget gone',
    );
    expect(statusOf(run({ status: 'failed', failure: null })).detail).toContain('defect');
  });

  it('tells the reader nothing is applied while a gate is open', () => {
    expect(statusOf(run({ status: 'awaiting_approval' })).detail).toContain('Nothing is applied');
  });
});

describe('spend', () => {
  // A fraction with its denominator, never a percentage. Nobody knows how far through a
  // run is; how much of its budget it has spent is knowable and is a different claim.
  it('prints the denominator', () => {
    expect(spendOf(run({ stepCount: 3, stepBudget: 40 })).text).toBe('3/40 steps');
  });

  it('flags a run closer to its cap than its start', () => {
    expect(spendOf(run({ stepCount: 10, stepBudget: 40 })).pressing).toBe(false);
    expect(spendOf(run({ stepCount: 30, stepBudget: 40 })).pressing).toBe(true);
  });

  it('never divides by zero, whatever the row says', () => {
    expect(() => spendOf(run({ stepBudget: 0 }))).not.toThrow();
    expect(spendOf(run({ stepBudget: 0 })).budget).toBe(1);
  });
});

describe('the timeline', () => {
  // Nothing is filtered. A timeline that hides the boring steps can hide the one that
  // mattered, and a complete log is the only reason an append-only log is worth having.
  it('renders one item per entry, dropping none', () => {
    const entries = [
      entry('tool_call', { tool: 'run_model', decision: 'allow', args: {} }),
      entry('tool_result', { tool: 'run_model', ok: true, result: {} }),
      entry('note', { said: 'thinking' }),
      entry('something_new_nobody_wrote_a_case_for', {}),
    ];
    expect(timelineOf(entries)).toHaveLength(4);
  });

  /*
   * A filed proposal is the only durable thing a run leaves behind, and it needs a person.
   * The timeline has to say so, because "propose_knowledge returned" reads as a result and
   * the owner would never go and look.
   */
  it('says a knowledge proposal is waiting for the owner', () => {
    const [item] = timelineOf([entry('tool_result', { tool: 'propose_knowledge', ok: true, result: { filed: 31, status: 'submitted' } })]);
    expect(item.tone).toBe('gate');
    expect(item.title).toContain('#31');
    expect(item.detail).toMatch(/until you approve it/);
  });

  it('reads a refused knowledge proposal like any other refusal', () => {
    const [item] = timelineOf([
      entry('tool_result', { tool: 'propose_knowledge', ok: false, result: { refused: true, problems: ['Quote the passage you read it in, verbatim.'] } }),
    ]);
    expect(item.tone).toBe('bad');
    expect(item.detail).toMatch(/Quote the passage/);
  });

  /*
   * The finish gate re-runs the design checks and writes every failing one onto the
   * conclusion "so you cannot leave them out". That was true of the record and not of the
   * screen: nothing read the field, so the timeline showed the prose alone. A guarantee
   * nobody can see is not a guarantee.
   */
  it('carries the checks the finish gate attached to a conclusion', () => {
    const [item] = timelineOf([
      entry('note', {
        conclusion: 'The case clears its hurdle.',
        failingChecks: [{ id: 'plant-carries-design-day', label: 'Installed plant carries the design-day load', value: '40.0 MW vs 43.6 MW', detail: 'Cannot carry the hour.' }],
        warningChecks: [{ id: 'pue-vs-climate', label: 'PUE consistent with climate band', value: '1.36 vs 1.14–1.30', detail: '' }],
        acknowledged: ['plant-carries-design-day', 'dscr-covenant'],
        acknowledgedNotFailing: ['dscr-covenant'],
      }),
    ]);
    expect(item.detail).toBe('The case clears its hurdle.');
    expect(item.checks?.failing.map((c) => c.id)).toEqual(['plant-carries-design-day']);
    expect(item.checks?.warning.map((c) => c.id)).toEqual(['pue-vs-climate']);
    expect(item.checks?.acknowledged).toEqual(['plant-carries-design-day', 'dscr-covenant']);
    expect(item.checks?.acknowledgedNotFailing).toEqual(['dscr-covenant']);
  });

  // A conclusion the engine says is broken is not good news, whatever the prose says.
  it('does not dress a conclusion with a failing check as good', () => {
    const failing = timelineOf([
      entry('note', { conclusion: 'All well.', failingChecks: [{ id: 'a', label: 'A', value: 'x', detail: '' }], warningChecks: [] }),
    ])[0];
    expect(failing.tone).toBe('bad');
    expect(failing.title).toMatch(/1 failing check\b/);

    const clean = timelineOf([entry('note', { conclusion: 'All well.', failingChecks: [], warningChecks: [] })])[0];
    expect(clean.tone).toBe('good');
    expect(clean.title).toBe('Concluded');
    // An empty list is the engine saying it found nothing, which is not the same as the
    // field being absent — so the structure is still there to render.
    expect(clean.checks).toEqual({ failing: [], warning: [], acknowledged: [], acknowledgedNotFailing: [] });
  });

  it('reads a denied tool as a refusal, not an error', () => {
    const [item] = timelineOf([
      entry('tool_call', { tool: 'wire_money', decision: 'deny', why: 'no such tool' }),
    ]);
    expect(item.tone).toBe('refused');
    expect(item.title).toContain('Refused');
    expect(item.detail).toBe('no such tool');
  });

  /*
   * The most informative line in the log.
   *
   * A conclusion refused for an unsourced figure is the central rule working, and it must
   * read that way rather than as something going wrong — a reader who sees "Error" learns
   * the agent is flaky, and a reader who sees this learns it will not make a number up.
   */
  it('reads a refused conclusion as the rule working', () => {
    const [item] = timelineOf([
      entry('error', { rejected: 'finish', why: ['Fragment 0 contains the figure 14.2 in prose.'] }),
    ]);
    expect(item.tone).toBe('refused');
    expect(item.title).toContain('not sourced');
    expect(item.detail).toContain('14.2');
  });

  it('carries the diff on a gate, so the consequence is in the timeline', () => {
    const diff = { changes: [], metrics: [], error: null };
    const [item] = timelineOf([
      entry('approval_request', { tool: 'set_inputs', why: 'supervised', diff }),
    ]);
    expect(item.tone).toBe('gate');
    expect(item.diff).toBe(diff);
  });

  it('distinguishes an approval from a rejection', () => {
    const [yes] = timelineOf([entry('approval', { approved: true, note: 'fine' })]);
    const [no] = timelineOf([entry('approval', { approved: false, note: 'no' })]);
    expect(yes.tone).toBe('good');
    expect(no.tone).toBe('bad');
  });

  it('shows a conclusion as the conclusion, not as chatter', () => {
    const [item] = timelineOf([entry('note', { conclusion: 'Equity IRR is 15.50%.' })]);
    expect(item.tone).toBe('good');
    expect(item.title).toBe('Concluded');
    expect(item.detail).toContain('15.50%');
  });

  it('survives an entry whose payload is missing or the wrong shape', () => {
    expect(() =>
      timelineOf([
        entry('tool_call', null),
        entry('note', 'a string'),
        entry('approval_request', 42),
      ]),
    ).not.toThrow();
  });
});

describe('the open gate', () => {
  const gate = (why: string, step: number) =>
    entry('approval_request', { tool: 'set_inputs', why, diff: null }, step);

  it('is nothing unless the run is parked on one', () => {
    expect(openGate(run({ status: 'running' }), [gate('a', 1)])).toBeNull();
  });

  it('is the newest gate, not the first', () => {
    const found = openGate(run({ status: 'awaiting_approval' }), [
      gate('older', 1),
      gate('newer', 2),
    ]);
    expect(found?.detail).toBe('newer');
  });

  it('is nothing when the run is parked but no gate was recorded', () => {
    expect(openGate(run({ status: 'awaiting_approval' }), [])).toBeNull();
  });
});

describe('the stated plan', () => {
  const planResult = (steps: string[]) =>
    entry('tool_result', { tool: 'plan', ok: true, result: { steps } }, 1);
  const call = (tool: string, step: number, decision = 'allow') =>
    entry('tool_call', { tool, decision, args: {} }, step);

  it('is empty until Rodge states one', () => {
    expect(statedPlan([call('run_model', 1)])).toEqual([]);
    expect(planProgress([call('run_model', 1)])[0].outcome).toBe('added');
  });

  it('reads the plan Rodge stated', () => {
    expect(statedPlan([planResult(['Read the scenario', 'Run the model'])])).toEqual([
      'Read the scenario',
      'Run the model',
    ]);
  });

  it('takes the latest plan when Rodge re-plans', () => {
    const rows = [planResult(['old one', 'old two']), planResult(['new one'])];
    expect(statedPlan(rows)).toEqual(['new one']);
    expect(replanCount(rows)).toBe(2);
  });

  it('calls a step done at its stated position as planned', () => {
    const rows = planProgress([
      planResult(['Read the scenario', 'Run the model']),
      call('get_scenario', 2),
      call('run_model', 3),
    ]);
    expect(rows.map((r) => r.outcome)).toEqual(['as-planned', 'as-planned']);
  });

  /*
   * Matched by position, not by text.
   *
   * A model restating its own step in different words is the normal case, and treating
   * that as a deviation would make the panel cry wolf until nobody reads it.
   */
  it('does not call a reworded step a deviation', () => {
    const rows = planProgress([planResult(['Compute the returns']), call('run_model', 2)]);
    expect(rows[0].outcome).toBe('as-planned');
    expect(rows[0].stated).toBe('Compute the returns');
    expect(rows[0].actual).toContain('run_model');
  });

  it('calls a refused action a change, whatever it was called', () => {
    const rows = planProgress([
      planResult(['Move some money']),
      entry('tool_call', { tool: 'wire_money', decision: 'deny', why: 'no' }, 2),
    ]);
    expect(rows[0].outcome).toBe('changed');
    expect(rows[0].actual).toContain('Refused');
  });

  it('calls an unannounced action added', () => {
    const rows = planProgress([planResult(['Run the model']), call('run_model', 2), call('run_checks', 3)]);
    expect(rows.map((r) => r.outcome)).toEqual(['as-planned', 'added']);
  });

  /*
   * A step not yet reached is pending, not skipped.
   *
   * Calling it skipped while the run is still going is wrong in the most misleading
   * direction — it tells a reader Rodge abandoned something it is about to do.
   */
  it('is pending while the run continues and skipped once it ends', () => {
    const rows = planProgress([planResult(['One', 'Two', 'Three']), call('run_model', 2)]);
    expect(rows.map((r) => r.outcome)).toEqual(['as-planned', 'pending', 'pending']);
    expect(withSkipped(rows, false).map((r) => r.outcome)).toEqual([
      'as-planned',
      'pending',
      'pending',
    ]);
    expect(withSkipped(rows, true).map((r) => r.outcome)).toEqual([
      'as-planned',
      'skipped',
      'skipped',
    ]);
  });

  it('does not count the plan call itself as a step of the plan', () => {
    const rows = planProgress([
      planResult(['Run the model']),
      call('plan', 1),
      call('run_model', 2),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0].outcome).toBe('as-planned');
  });

  it('survives a plan whose steps are not strings', () => {
    expect(() =>
      statedPlan([entry('tool_result', { tool: 'plan', result: { steps: [1, null, 'ok'] } }, 1)]),
    ).not.toThrow();
    expect(statedPlan([entry('tool_result', { tool: 'plan', result: { steps: [1, 'ok'] } }, 1)])).toEqual(
      ['ok'],
    );
  });
});

describe('continuing on its own', () => {
  const state = (over: Record<string, unknown> = {}) => ({
    autoRun: true,
    run: run({ status: 'running' }),
    busy: false,
    hasProblem: false,
    ...over,
  });

  it('advances a running run', () => {
    expect(shouldAutoAdvance(state())).toBe(true);
  });

  it('does nothing unless it was asked to', () => {
    expect(shouldAutoAdvance(state({ autoRun: false }))).toBe(false);
  });

  it('does not stack a step on top of one in flight', () => {
    expect(shouldAutoAdvance(state({ busy: true }))).toBe(false);
  });

  /*
   * The two that matter.
   *
   * A gate means a person is needed, and continuing past one would apply a change nobody
   * approved. An error means continuing would pile failures onto a run nobody is
   * watching, which is the specific way an unattended agent becomes expensive.
   */
  it('stops at a gate, because a person is needed', () => {
    expect(shouldAutoAdvance(state({ run: run({ status: 'awaiting_approval' }) }))).toBe(false);
  });

  it('stops on an error rather than piling failures on an unwatched run', () => {
    expect(shouldAutoAdvance(state({ hasProblem: true }))).toBe(false);
  });

  it.each(['done', 'failed', 'cancelled'] as const)('stops once the run is %s', (status) => {
    expect(shouldAutoAdvance(state({ run: run({ status }) }))).toBe(false);
  });

  it('does nothing with no run at all', () => {
    expect(shouldAutoAdvance(state({ run: null }))).toBe(false);
  });
});
