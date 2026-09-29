import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import { runFinancing } from '../../engine/financing';
import { resolveCriterion, stepClears } from '../resolve';
import { STAGES } from '../../state';
import type { ModelInputs } from '../../engine/types';

/**
 * The help agent that walks a reader out of a failed test.
 *
 * The property that matters most is negative: a step offered with a button has to clear
 * the test. Resizing the debt to what the DSCR covenant supports clears the two DSCR
 * tests and does not clear loan life or project life cover, and the first version offered
 * the button on all four — a rule written in a comment and not enforced anywhere. A button
 * that leaves the value failing is worse than no button.
 */

/** The unsized case, which is what a reader produces by typing the ceiling in. */
const overGeared = (): ModelInputs => {
  const base = defaultInputs('dubai');
  return { ...base, finance: { ...base.finance, gearingPct: base.criteria.maxGearingPct } };
};

const failing = (inputs: ModelInputs) => {
  const results = runModel(inputs);
  return { results, criteria: runFinancing(inputs, results).criteria.filter((c) => c.status === 'fail') };
};

describe('guided resolution of a failed value', () => {
  it('finds something to say about every failing criterion on a real case', () => {
    const inputs = overGeared();
    const { results, criteria } = failing(inputs);
    // Without this the suite would pass by resolving nothing at all.
    expect(criteria.length, 'the case under test has no failing criteria').toBeGreaterThan(3);
    for (const c of criteria) {
      const resolution = resolveCriterion(c, inputs, results);
      expect(resolution.id).toBe(c.id);
      expect(resolution.gap, `${c.id} has no gap stated`).toContain(c.label);
      expect(
        resolution.steps.length > 0 || resolution.blocked !== null,
        `${c.id} offers neither a step nor a reason there is none`,
      ).toBe(true);
    }
  });

  /*
   * The rule the first version broke. Checked against the engine rather than against the
   * agent's own opinion: apply the step, re-run, and read the criterion back.
   */
  it('never offers a button that leaves the value failing', () => {
    const inputs = overGeared();
    const { results, criteria } = failing(inputs);
    let buttons = 0;
    for (const c of criteria) {
      for (const step of resolveCriterion(c, inputs, results).steps) {
        if (step.apply === null) continue;
        buttons += 1;
        expect(
          stepClears(step, c, inputs, runModel, (next, r) => runFinancing(next, r).criteria),
          `${c.id}: "${step.action}" is offered as applicable but does not clear the test`,
        ).toBe(true);
      }
    }
    // And at least one button exists, or the assertion above is vacuous.
    expect(buttons, 'no applicable step was offered anywhere, so nothing was checked').toBeGreaterThan(0);
  });

  it('keeps a step that helps but is not sufficient, as advice rather than a button', () => {
    const inputs = overGeared();
    const { results, criteria } = failing(inputs);
    const llcr = criteria.find((c) => c.id === 'llcr');
    expect(llcr, 'this case no longer breaches LLCR, so the case for this test has changed').toBeDefined();
    const steps = resolveCriterion(llcr!, inputs, results).steps;
    const resize = steps.find((s) => /Debt \/ equity/.test(s.action));
    expect(resize, 'the resize step was dropped rather than demoted').toBeDefined();
    expect(resize!.apply, 'resizing is offered as sufficient for LLCR, which it is not').toBeNull();
    expect(resize!.why).toMatch(/not enough on its own/i);
    expect(resize!.why).toContain(llcr!.threshold.toFixed(2));
  });

  it('clears the DSCR covenant with its first step, applied', () => {
    const inputs = overGeared();
    const { results, criteria } = failing(inputs);
    const dscr = criteria.find((c) => c.id === 'dscr-covenant');
    expect(dscr).toBeDefined();
    const first = resolveCriterion(dscr!, inputs, results).steps[0];
    expect(first.apply).not.toBeNull();
    const next: ModelInputs = {
      ...inputs,
      finance: { ...inputs.finance, [first.apply!.field]: first.apply!.value },
    };
    const after = runFinancing(next, runModel(next)).criteria.find((c) => c.id === 'dscr-covenant');
    expect(after?.status).not.toBe('fail');
  });

  it('sends the reader to a stage that exists, on every step', () => {
    const inputs = overGeared();
    const { results, criteria } = failing(inputs);
    for (const c of criteria) {
      for (const step of resolveCriterion(c, inputs, results).steps) {
        // A step may name two stages, separated by a slash.
        for (const part of step.stage.split('/').map((x) => x.trim())) {
          const match = /^(\d{2}) (.+)$/.exec(part);
          expect(match, `"${part}" is not a stage reference`).not.toBeNull();
          const stage = STAGES.find((s) => s.index === match![1]);
          expect(stage, `${c.id}: step points at stage ${match![1]}, which does not exist`).toBeDefined();
          expect(match![2], `${c.id}: step calls stage ${match![1]} "${match![2]}"`).toBe(stage!.label);
        }
      }
    }
  });

  it('explains rather than shrugs when the value cannot be computed at all', () => {
    const base = defaultInputs('dubai');
    const inputs = { ...base, finance: { ...base.finance, gearingPct: 0 } };
    const results = runModel(inputs);
    const criterion = runFinancing(inputs, results).criteria.find((c) => c.id === 'dscr-covenant')!;
    // Forced to look like a failure with no value, which is the state the branch is for.
    const resolution = resolveCriterion({ ...criterion, status: 'fail', value: null }, inputs, results);
    expect(resolution.steps).toEqual([]);
    expect(resolution.blocked).toMatch(/no figure for this test/i);
    expect(resolution.blocked).toMatch(/horizon or the tenor/i);
  });

  it('offers both remedies for a gearing ceiling, and does not choose', () => {
    const base = defaultInputs('dubai');
    const inputs = { ...base, finance: { ...base.finance, gearingPct: 90 } };
    const results = runModel(inputs);
    const gearing = runFinancing(inputs, results).criteria.find((c) => c.id === 'gearing');
    expect(gearing?.status).toBe('fail');
    const steps = resolveCriterion(gearing!, inputs, results).steps;
    expect(steps.length).toBe(2);
    expect(steps[0].action).toMatch(/Reduce Debt \/ equity/);
    // The second is to move the policy, which is a mandate question and carries no button.
    expect(steps[1].action).toMatch(/Maximum gearing/);
    expect(steps[1].apply).toBeNull();
  });
});
