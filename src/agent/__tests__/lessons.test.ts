import { describe, expect, it } from 'vitest';
import { lintFragments } from '../valueRef.js';
import {
  lessonsFrom,
  mergeLessons,
  recallBlock,
  RECALL_LIMIT,
  RECALL_THRESHOLD,
  type Lesson,
  type RunRecord,
} from '../lessons.js';

/**
 * What the agent carries forward, and what it is not allowed to.
 *
 * The measured problem, first complete harness eval on 2026-10-23: 54 of 126 cases stopped
 * at an approval gate because the agent reached for a field the goal did not name. It made
 * that mistake 54 times and nothing carried it forward.
 *
 * The two rules these tests exist to hold are the house rules one level up. The agent does
 * not compose its own memory, because a lesson it writes about itself is as uncheckable as a
 * figure it writes about the world — so a lesson is derived from the record. And a lesson
 * carries method rather than measurements, because a remembered number would have no basis
 * and no provenance, which is what `knowledge_entries` exists to give a figure.
 */

const parked = (goal: string, section: string, values: Record<string, unknown>): RunRecord => ({
  goal,
  status: 'awaiting_approval',
  entries: [{ kind: 'approval_request', payload: { tool: 'set_inputs', args: { section, values } } }],
});

describe('what a run teaches', () => {
  it('records the field it reached for when the goal did not name it', () => {
    const out = lessonsFrom(parked('Size the Dubai case at a higher rack density.', 'finance', { gearingPct: 70 }));
    expect(out).toEqual([{ kind: 'reached-outside-the-goal', field: 'finance.gearingPct', seen: 1 }]);
  });

  /*
   * The case that must NOT teach anything. A run can park on a field the goal DID name —
   * that is supervised mode working as designed — and recording it would train the agent
   * away from changes it is entitled to make. Tested against the same parser the gate uses,
   * so the two cannot drift into disagreeing about what "named" means.
   */
  it('teaches nothing when the goal named the field', () => {
    expect(lessonsFrom(parked('Take gearing to a lower level.', 'finance', { gearingPct: 50 }))).toEqual([]);
  });

  it('folds several reaches in one run into one lesson each, not one per attempt', () => {
    const run: RunRecord = {
      goal: 'Size the Dubai case.',
      status: 'awaiting_approval',
      entries: [
        { kind: 'approval_request', payload: { tool: 'set_inputs', args: { section: 'finance', values: { gearingPct: 70 } } } },
        { kind: 'approval_request', payload: { tool: 'set_inputs', args: { section: 'finance', values: { gearingPct: 60 } } } },
      ],
    };
    expect(lessonsFrom(run)).toHaveLength(1);
  });

  it('separates a finish that was refused first from one that was not', () => {
    const base = { goal: 'Size it.', status: 'done' } as const;
    expect(lessonsFrom({ ...base, entries: [] })[0].kind).toBe('clean-finish');
    expect(
      lessonsFrom({ ...base, entries: [{ kind: 'error', payload: { rejected: 'finish' } }] })[0].kind,
    ).toBe('conclusion-refused');
  });

  it('ignores a tool that is not a write', () => {
    const run: RunRecord = {
      goal: 'Size it.',
      status: 'awaiting_approval',
      entries: [{ kind: 'approval_request', payload: { tool: 'run_model', args: {} } }],
    };
    expect(lessonsFrom(run)).toEqual([]);
  });
});

describe('what is remembered across runs', () => {
  const lesson = (field: string, seen = 1): Lesson => ({ kind: 'reached-outside-the-goal', field, seen });

  it('counts a repeat rather than listing it twice', () => {
    const merged = mergeLessons([lesson('finance.gearingPct')], [lesson('finance.gearingPct')]);
    expect(merged).toHaveLength(1);
    expect(merged[0].seen).toBe(2);
  });

  it('keeps distinct fields apart', () => {
    expect(mergeLessons([lesson('finance.gearingPct')], [lesson('technical.dlcRackKw')])).toHaveLength(2);
  });

  it('puts what goes wrong most often first', () => {
    const merged = mergeLessons([lesson('a.b', 1), lesson('c.d', 5)], []);
    expect(merged.map((l) => l.field)).toEqual(['c.d', 'a.b']);
  });
});

describe('the block that reaches the prompt', () => {
  const seen = (n: number): Lesson => ({ kind: 'reached-outside-the-goal', field: 'finance.gearingPct', seen: n });

  /*
   * An anecdote is not a habit. One run that parked may have been the right call on an
   * unusual goal, and promoting it would teach from a sample of one.
   */
  it('says nothing about a lesson seen only once', () => {
    expect(recallBlock([seen(RECALL_THRESHOLD - 1)])).toBe('');
  });

  it('speaks once it has been seen enough', () => {
    expect(recallBlock([seen(RECALL_THRESHOLD)])).toMatch(/finance\.gearingPct/);
  });

  /*
   * Empty rather than a heading over nothing: a prompt that announces a memory and shows
   * none teaches the model that the section is noise, and it is resent every single turn.
   */
  it('is empty when nothing has been learnt', () => {
    expect(recallBlock([])).toBe('');
  });

  it('is bounded, because the prompt is resent on every turn', () => {
    const many = Array.from({ length: RECALL_LIMIT + 5 }, (_, i) => ({
      kind: 'reached-outside-the-goal' as const,
      field: `finance.f${'x'.repeat(i)}`,
      seen: RECALL_THRESHOLD,
    }));
    expect(recallBlock(many).split('\n- ').length - 1).toBe(RECALL_LIMIT);
  });

  /**
   * THE RULE THAT MAY NOT BEND. Nothing numeric reaches the model as prose.
   *
   * The sentences carry no digits by construction, but a field path arrives here from a run
   * record, and a record is not a thing this module controls. So the block is linted with
   * the same rule that governs a conclusion, and a lesson that cannot pass is dropped rather
   * than mangled — a half-sanitised sentence is worse than a missing one.
   */
  it('drops a lesson whose field would put a figure in the prompt', () => {
    const block = recallBlock([{ kind: 'reached-outside-the-goal', field: 'finance.gearing70Pct', seen: 9 }]);
    expect(block).toBe('');
  });

  it('never emits a block the conclusion lint would refuse', () => {
    const block = recallBlock([
      seen(9),
      { kind: 'conclusion-refused', field: null, seen: 4 },
      { kind: 'clean-finish', field: null, seen: 3 },
    ]);
    expect(block).not.toBe('');
    expect(lintFragments([{ text: block }])).toEqual([]);
  });
});
