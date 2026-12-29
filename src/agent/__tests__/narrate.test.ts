import { describe, expect, it } from 'vitest';
import { metricText, narrate } from '../narrate.js';
import { FORMATTERS } from '../valueRef.js';
import type { RunEntryView } from '../client.js';

let seq = 0;
const entry = (kind: RunEntryView['kind'], payload: unknown): RunEntryView => ({
  seq: (seq += 1),
  uuid: `u${seq}`,
  kind,
  step: 1,
  payload,
  createdAt: '2026-12-15T00:00:00.000Z',
});

describe('reading a run back', () => {
  it('says what a set_inputs did, in the words of its own arguments', () => {
    const [line] = narrate([
      entry('tool_call', { tool: 'set_inputs', decision: 'allow', args: { section: 'technical', values: { itLoadMw: 50 } } }),
    ]);
    expect(line.from).toBe('agent');
    expect(line.text).toBe('Setting it load MW to 50 on technical.');
  });

  it('keeps a plan as steps rather than flattening it into a sentence', () => {
    const [line] = narrate([
      entry('tool_call', { tool: 'plan', decision: 'allow', args: { why: 'Size the hall, then price it.', steps: ['Set the load', 'Run the engine'] } }),
    ]);
    expect(line.text).toBe('Here is the route.');
    expect(line.because).toBe('Size the hall, then price it.');
    expect(line.steps).toEqual(['Set the load', 'Run the engine']);
  });

  it('stays silent on reading the scenario and on results that worked', () => {
    expect(narrate([
      entry('tool_call', { tool: 'get_scenario', decision: 'allow', args: {} }),
      entry('tool_result', { tool: 'run_model', ok: true, result: { equityIrrWithTvPct: 14.2 } }),
    ])).toEqual([]);
  });

  it('speaks when a tool result failed, and says why', () => {
    const [line] = narrate([
      entry('tool_result', { tool: 'eval_formula', ok: false, result: { why: 'Returns!ZZ9 is not cached.' } }),
    ]);
    expect(line.from).toBe('engine');
    expect(line.text).toBe('eval_formula could not be done: Returns!ZZ9 is not cached.');
  });

  /*
   * A parked call has not happened. Narrating it as though it had would tell the reader the
   * change was made, while the gate below is still asking for permission to make it.
   */
  it('does not report a parked or denied call as something it did', () => {
    expect(narrate([
      entry('tool_call', { tool: 'set_inputs', decision: 'park', args: { section: 'finance', values: { gearingPct: 80 } } }),
      entry('tool_call', { tool: 'set_inputs', decision: 'deny', args: { section: 'finance', values: { gearingPct: 80 } } }),
    ])).toEqual([]);
  });

  it('carries the gate question with the diff the surface has to show', () => {
    const diff = { changes: [], metrics: [], error: null };
    const [line] = narrate([
      entry('approval_request', {
        tool: 'set_inputs',
        why: 'The goal did not name gearing.',
        args: { section: 'finance', values: { gearingPct: 80 } },
        diff,
      }),
    ]);
    expect(line.from).toBe('gate');
    expect(line.text).toBe('Setting gearing to 80 on finance.');
    expect(line.because).toBe('The goal did not name gearing.');
    expect(line.diff).toBe(diff);
  });

  it('passes the conclusion through as the finish gate rendered it, with its checks', () => {
    const [line] = narrate([
      entry('note', {
        conclusion: 'The case clears the covenant at 1.42x against 1.30x.',
        headline: 'It clears',
        failingChecks: [{ id: 'plant-carries-design-day', label: 'Plant carries the design day' }],
      }),
    ]);
    // The conclusion is the agent's own gated writing, so it arrives as prose, not as text
    // this module composed. See the note in `conclusionLine`.
    expect(line.text).toBe('');
    expect(line.because).toBe('The case clears the covenant at 1.42x against 1.30x.');
    expect(line.failingChecks).toHaveLength(1);
  });

  it('shows your own steers and decisions in the thread', () => {
    const lines = narrate([
      entry('steer', { text: 'make it 60 MW' }),
      entry('approval', { approve: true }),
      entry('approval', { approve: false }),
    ]);
    expect(lines.map((l) => [l.from, l.text])).toEqual([
      ['you', 'make it 60 MW'],
      ['you', 'Approved.'],
      ['you', 'Declined.'],
    ]);
  });
});

describe('a headline the gate says would move', () => {
  const base = { key: 'minDscr', label: 'Minimum DSCR', format: 'ratio' as const, lowerIsBetter: false };

  it('names both ends and the direction', () => {
    expect(metricText({ ...base, before: 1.42, after: 1.18, delta: -0.24, direction: 'down' }))
      .toBe('Minimum DSCR falls from 1.42× to 1.18×');
  });

  it('says a figure nobody has is unknown rather than zero', () => {
    expect(metricText({ ...base, before: null, after: 1.18, delta: null, direction: 'unknown' }))
      .toBe('Minimum DSCR: unknown → 1.18×');
  });

  it('does not draw a move where there was none', () => {
    expect(metricText({ ...base, before: 1.42, after: 1.42, delta: 0, direction: 'flat' }))
      .toBe('Minimum DSCR stays at 1.42×');
  });
});

/*
 * The gate this module exists behind.
 *
 * Narration is deterministic string-building over a payload, so a figure can only reach a
 * line by having been in the record. This asserts it rather than trusting it: every numeric
 * token in every line must be a rendering of some number the entry actually carried.
 */
describe('no figure reaches a line that was not in the record', () => {
  function numbersIn(value: unknown, out: number[] = []): number[] {
    if (typeof value === 'number' && Number.isFinite(value)) out.push(value);
    else if (Array.isArray(value)) for (const v of value) numbersIn(v, out);
    else if (value && typeof value === 'object') for (const v of Object.values(value)) numbersIn(v, out);
    return out;
  }

  function renderings(payload: unknown): Set<string> {
    const out = new Set<string>();
    for (const n of numbersIn(payload)) {
      out.add(String(n));
      for (const format of Object.values(FORMATTERS)) {
        for (const token of format(n).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? []) out.add(token);
      }
    }
    return out;
  }

  const cases: RunEntryView[] = [
    entry('tool_call', { tool: 'set_inputs', decision: 'allow', args: { section: 'technical', values: { itLoadMw: 50, rackKw: 140, tariffUsdPerKwh: 0.0985 } } }),
    entry('tool_call', { tool: 'set_inputs', decision: 'allow', args: { section: 'cost', values: { landUsd: 1234567 } } }),
    entry('tool_call', { tool: 'eval_formula', decision: 'allow', args: { formula: 'SUM(Energy!E14:L14)', why: 'Energy cost across year 1.' } }),
    entry('approval_request', { tool: 'set_inputs', why: 'Not named by the goal.', args: { section: 'finance', values: { gearingPct: 80 } }, diff: null }),
    entry('tool_result', { tool: 'run_model', ok: false, result: { why: 'The engine could not run.' } }),
    entry('note', { conclusion: 'Rendered elsewhere and passed through.', failingChecks: [] }),
    entry('error', { error: 'Step budget of 40 exhausted.' }),
  ];

  /*
   * Reported live on 29 Dec 2026: the voice bot answered a described case with "The run
   * stopped from an error" and nothing else. The reason existed in all four of these shapes
   * and the narration read none of them, so every distinct failure in the agent reached the
   * reader as the same sentence. A generic line is a last resort, and these assert it is only
   * reached when the payload truly carries nothing.
   */
  it('says why a run stopped, in each shape an error is actually written in', () => {
    const said = (payload: unknown) => narrate([entry('error', payload)])[0]?.text;
    expect(said({ thrown: true, error: 'Anthropic API returned 429: rate limit.' })).toBe(
      'Anthropic API returned 429: rate limit.',
    );
    expect(said({ refused: 'set_inputs', why: 'Not named by the goal.' })).toBe('Not named by the goal.');
    expect(said({ rejected: 'finish', why: ['Rejected: a bare numeral.', 'A ref did not resolve.'] })).toBe(
      'Rejected: a bare numeral. A ref did not resolve.',
    );
    expect(said({ rejected: 'finish' })).toBe('finish was refused.');
    expect(said({ reason: 'budget_exhausted' })).toBe('budget_exhausted');
  });

  it('falls back to the generic line only when the payload says nothing at all', () => {
    expect(narrate([entry('error', { thrown: true })])[0]?.text).toBe('The run stopped on an error.');
  });

  it('holds for every entry kind the narration speaks for', () => {
    for (const e of cases) {
      const allowed = renderings(e.payload);
      for (const line of narrate([e])) {
        /*
         * `text` only. `because` is the agent's own sentence, reproduced verbatim, and
         * asserting over it would be asserting about what a model wrote rather than about
         * what this module composed.
         */
        const quoted = new Set((JSON.stringify(e.payload).replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? []));
        for (const token of line.text.replace(/,/g, '').match(/\d+(?:\.\d+)?/g) ?? []) {
          expect({ token, text: line.text, allowed: [...allowed] })
            .toSatisfy(() => allowed.has(token) || quoted.has(token));
        }
      }
    }
  });
});
