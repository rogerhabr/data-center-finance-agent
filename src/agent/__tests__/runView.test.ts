import { describe, expect, it } from 'vitest';
import {
  derivedPlan,
  openGate,
  spendOf,
  statusOf,
  timelineOf,
  type RunEntryView,
  type RunView,
} from '../runView';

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

describe('the derived plan', () => {
  it('is one line per step, in order', () => {
    const plan = derivedPlan([
      entry('tool_call', { tool: 'get_scenario', decision: 'allow' }, 1),
      entry('tool_result', { tool: 'get_scenario', ok: true }, 1),
      entry('tool_call', { tool: 'run_model', decision: 'allow' }, 2),
    ]);
    expect(plan.map((p) => p.step)).toEqual([1, 2]);
  });

  it('marks a step that ended at a gate as waiting, not done', () => {
    const plan = derivedPlan([
      entry('tool_call', { tool: 'set_inputs', decision: 'ask' }, 1),
      entry('approval_request', { tool: 'set_inputs', why: 'x' }, 1),
    ]);
    expect(plan[0].outcome).toBe('waiting');
  });

  it('marks a refused step as refused', () => {
    const plan = derivedPlan([entry('tool_call', { tool: 'nope', decision: 'deny', why: 'x' }, 1)]);
    expect(plan[0].outcome).toBe('refused');
  });

  it('ignores entries that are not actions', () => {
    expect(derivedPlan([entry('note', { said: 'hello' }, 1)])).toEqual([]);
  });
});
