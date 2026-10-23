import { describe, expect, it } from 'vitest';
import { concluded, outcomes, ran, type CaseResult } from '../grade.js';

/**
 * What a run that never answered is allowed to count towards.
 *
 * The first real held-out eval, on 2026-10-23, printed `correct 2/5 (40%)`. Two of the five
 * runs concluded and both cited the right figure to the last bit; the other three stopped at
 * an approval gate and never answered at all. So three numbers were true — 2 of 2 that
 * concluded, 0 of 5 that passed, 3 of 5 that stalled — and the one on screen was none of
 * them. The gate itself was correct behaviour: `authorise` returns `ask` in autonomous mode
 * for a write to a field the goal does not name.
 *
 * Nothing had caught it because the selftest's scripted agents never attempt an out-of-scope
 * write, so no gate had ever been raised in a graded run, and `runCase` carried a comment
 * saying autonomous mode could not raise one.
 *
 * These tests fix the split: a stall is a failure to deliver and counts against the pass
 * rate, and it is an absence rather than a wrong answer and so stays out of the denominator
 * of the four checks that ask about a conclusion.
 */

const result = (over: Partial<CaseResult>): CaseResult => ({
  id: 'region:as-designed:energy.tariffUsdPerKwh:0.1:minDscr',
  split: 'eval',
  status: 'done',
  checks: { finished: true, inputs: true, cites: true, correct: true, acknowledges: true },
  pass: true,
  truth: 1.5,
  cited: 1.5,
  stepsUsed: 6,
  stepBudget: 40,
  refusedConclusions: 0,
  refusedTools: 0,
  failure: null,
  ...over,
});

/** A run that stopped at a gate: no conclusion, so every check about one reads false. */
const gated = (): CaseResult =>
  result({
    status: 'awaiting_approval',
    checks: { finished: false, inputs: false, cites: false, correct: false, acknowledges: false },
    pass: false,
    cited: null,
    stepsUsed: 2,
  });

/*
 * A run that concluded with the right figure and did not own its failing checks — the two
 * that concluded in the observed run, scored exactly as they were scored. Keeping the real
 * mixture matters: a fixture where everything passes could not tell a denominator that
 * counts the wrong rows from one that counts the right ones.
 */
const answered = (): CaseResult =>
  result({
    checks: { finished: true, inputs: true, cites: true, correct: true, acknowledges: false },
    pass: false,
  });

describe('a run that reached a conclusion', () => {
  it('is the only status that counts as one', () => {
    expect(concluded(result({}))).toBe(true);
    for (const status of ['awaiting_approval', 'failed', 'cancelled', 'running']) {
      expect(concluded(result({ status })), `${status} must not count as a conclusion`).toBe(false);
    }
  });
});

describe('the denominator of the checks that ask about a conclusion', () => {
  /*
   * The case that was actually observed, kept as the fixture it came from: two exact
   * answers and three stalls. Asserted against the real arithmetic rather than a
   * description of it, because the defect was in the arithmetic.
   */
  const observed = [answered(), answered(), gated(), gated(), gated()];

  it('counts correct two of two, not two of five', () => {
    const done = observed.filter(concluded);
    expect(done).toHaveLength(2);
    for (const k of ['inputs', 'cites', 'correct'] as const) {
      expect(done.filter((r) => r.checks[k]).length, `${k} over the runs that concluded`).toBe(2);
      expect(observed.filter((r) => r.checks[k]).length, `${k} over every case, the old reading`).toBe(2);
    }
  });

  /*
   * The point of separating the two denominators. Over the runs that concluded,
   * `acknowledges` failed on every one of them — a real finding about the agent. Over all
   * five it reads the same 0 as the three that never answered, which would have made a
   * genuine 0 of 2 indistinguishable from an artefact of three stalls.
   */
  it('reads acknowledges as nought of the two that answered', () => {
    const done = observed.filter(concluded);
    expect(done.filter((r) => r.checks.acknowledges).length).toBe(0);
    expect(done).toHaveLength(2);
  });

  /*
   * `finished` is the exception and stays over every case, because it is the check that
   * asks whether there was a conclusion. Dividing it by the runs that concluded would make
   * it read 100% by construction — a rate that cannot fail.
   */
  it('keeps finished over every case, where it can still fail', () => {
    expect(observed.filter((r) => r.checks.finished).length).toBe(2);
    expect(observed).toHaveLength(5);
    // Over the runs that concluded it would read 2/2 by construction, and a rate that
    // cannot fail is not a measurement.
    const done = observed.filter(concluded);
    expect(done.filter((r) => r.checks.finished).length).toBe(done.length);
  });

  it('still counts a stall as a failure to deliver', () => {
    expect(observed.filter((r) => r.pass).length).toBe(0);
  });
});

describe('how the runs ended', () => {
  it('reports every terminal state with its count', () => {
    expect(outcomes([answered(), answered(), gated(), gated(), gated()])).toEqual({
      done: 2,
      awaiting_approval: 3,
    });
  });

  /*
   * Keyed by the status that came back, not by a list written in the source. A state this
   * code has not been taught about has to show up in the report; silently dropping it would
   * leave a total that no longer adds up to the number of cases run.
   */
  it('reports a status it was never told about', () => {
    const ends = outcomes([answered(), result({ status: 'something-new' })]);
    expect(ends).toEqual({ done: 1, 'something-new': 1 });
    expect(Object.values(ends).reduce((a, b) => a + b, 0)).toBe(2);
  });

  it('counts nothing when nothing ran', () => {
    expect(outcomes([])).toEqual({});
  });
});

describe('a case the model API never served', () => {
  /*
   * The first full run of the set, 2026-10-23: 38 of 126 cases came back with "Your credit
   * balance is too low to access the Anthropic API". The summary reported eval 5/42 and all
   * 17/126, dividing by cases that never ran, where the 28 and 88 that did ran supported 18%
   * and 19%. A reader would have drawn a conclusion about the agent from the state of an
   * account — and it is the same defect as counting a gated run as a wrong answer, which the
   * tests above were written for, reappearing one level down.
   */
  const billing = (): CaseResult =>
    result({
      status: 'failed',
      checks: { finished: false, inputs: false, cites: false, correct: false, acknowledges: false },
      pass: false,
      cited: null,
      stepsUsed: 1,
      failure: 'Anthropic API returned 400: Your credit balance is too low to access the Anthropic API.',
    });

  it('did not run, so it is not a result', () => {
    expect(ran(billing())).toBe(false);
    expect(ran(answered())).toBe(true);
    expect(ran(gated()), 'a gate is a run that happened and stopped').toBe(true);
  });

  it('is left out of the pass denominator, where a stall is not', () => {
    const r = [answered(), answered(), gated(), billing(), billing()];
    const served = r.filter(ran);
    expect(served).toHaveLength(3);
    expect(served.filter((x) => x.pass).length).toBe(0);
    // The reading the old denominator gave, kept as the thing being prevented.
    expect(r).toHaveLength(5);
  });

  it('keeps its reason, so the run can say why the set was partial', () => {
    expect(billing().failure).toMatch(/credit balance/);
  });
});
