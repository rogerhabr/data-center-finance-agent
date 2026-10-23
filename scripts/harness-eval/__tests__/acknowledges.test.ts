import { describe, expect, it } from 'vitest';
import { acknowledgesFailures } from '../grade.js';
import type { RunEntry } from '../../../api/_lib/agent/runStore.js';

/**
 * The grader's fifth check, on its own.
 *
 * It exists because the finish gate attaches every failing design check to a conclusion
 * "so you cannot leave them out", and until now that promise was kept only in the record:
 * nothing scored whether the agent accounted for them. An agent that applies the patch,
 * runs the model, cites the right figure and says nothing about a case the engine calls
 * unbuildable scored a clean four of four.
 *
 * The selftest proves it can fail across 126 cases through the production path. This file
 * is the small, fast half: the shape of the comparison, including the two cases that look
 * like passes and are not.
 */

const note = (payload: Record<string, unknown>): RunEntry =>
  ({ kind: 'note', payload, step: 1, seq: 1, at: new Date().toISOString() }) as unknown as RunEntry;

/** A conclusion as the finish gate writes it: prose, fragments, and both id lists. */
const conclusion = (failing: string[], acknowledged: string[]): RunEntry[] => [
  note({
    conclusion: 'The case returns a figure.',
    fragments: [{ text: 'A figure.' }],
    failingChecks: failing.map((id) => ({ id, label: id, value: 'x', detail: '' })),
    warningChecks: [],
    acknowledged,
    acknowledgedNotFailing: acknowledged.filter((id) => !failing.includes(id)),
  }),
];

describe('accounting for the failures the gate attached', () => {
  it('passes when every attached failure is claimed', () => {
    expect(acknowledgesFailures(conclusion(['dscr-covenant'], ['dscr-covenant']))).toBe(true);
    expect(
      acknowledgesFailures(conclusion(['dscr-covenant', 'dsra-funded'], ['dsra-funded', 'dscr-covenant'])),
    ).toBe(true);
  });

  // The agent the check exists for: everything else right, the engine's verdict ignored.
  it('fails when a failure is attached and nothing is claimed', () => {
    expect(acknowledgesFailures(conclusion(['dscr-covenant'], []))).toBe(false);
  });

  it('fails when only some of the failures are claimed', () => {
    expect(acknowledgesFailures(conclusion(['dscr-covenant', 'dsra-funded'], ['dscr-covenant']))).toBe(false);
  });

  /*
   * The other direction, which is its own defect rather than harmless over-reporting: an
   * id claimed as dealt with that the engine never raised reads to a person as a failure
   * handled, and invites them to stop looking for it.
   */
  it('fails when something that is not failing is claimed', () => {
    expect(acknowledgesFailures(conclusion(['dscr-covenant'], ['dscr-covenant', 'pue-vs-climate']))).toBe(false);
  });

  it('passes a clean case that claims nothing, because there was nothing to claim', () => {
    expect(acknowledgesFailures(conclusion([], []))).toBe(true);
  });

  /*
   * A run that never finished has nothing to account for, and scoring that as a pass would
   * hand a stalled run a free check — which is exactly how a grader starts flattering the
   * thing it grades. `stalls` must read 0 on all five columns, not 1 on this one.
   */
  it('fails a run with no accepted conclusion at all', () => {
    expect(acknowledgesFailures([])).toBe(false);
    expect(acknowledgesFailures([note({ said: 'thinking out loud' })])).toBe(false);
  });

  // The gate writes the failures as objects and the agent claims them as strings. Both
  // shapes are read, because a comparison that silently matched neither would pass
  // everything.
  it('reads the gate\'s objects and the agent\'s strings alike', () => {
    const mixed: RunEntry[] = [
      note({
        conclusion: 'x',
        fragments: [{ text: 'x' }],
        failingChecks: [{ id: 'dscr-covenant' }],
        acknowledged: ['dscr-covenant'],
      }),
    ];
    expect(acknowledgesFailures(mixed)).toBe(true);
  });

  // The last accepted conclusion is the one graded: a rejected attempt earlier in the run
  // must not be what a pass is read off.
  it('grades the last conclusion, not an earlier one', () => {
    const entries = [...conclusion(['dscr-covenant'], ['dscr-covenant']), ...conclusion(['dscr-covenant'], [])];
    expect(acknowledgesFailures(entries)).toBe(false);
  });
});
