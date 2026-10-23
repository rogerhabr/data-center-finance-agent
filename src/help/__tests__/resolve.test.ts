import { describe, expect, it, vi } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { runFinancing } from '../../engine/financing.js';
import { applyAxis } from '../../engine/sensitivity.js';
import { resolveCriterion, stepClears } from '../resolve.js';
import { STAGES } from '../../state.js';
import type { ModelInputs } from '../../engine/types.js';

/**
 * The help agent that walks a reader out of a failed test.
 *
 * The property that matters most is negative: a step offered with a button has to clear
 * the test. Resizing the debt to what the DSCR covenant supports clears the two DSCR
 * tests and does not clear loan life or project life cover, and the first version offered
 * the button on all four — a rule written in a comment and not enforced anywhere. A button
 * that leaves the value failing is worse than no button.
 */

/**
 * A case with nothing ambient about it.
 *
 * `defaultInputs` takes its contract start from the clock — the first of next January —
 * and another suite in this project mocks the clock to 2029 and 2032. Run in the same
 * process the mock leaked in, the cash flows shifted, and the price solve found no answer:
 * three tests here passed alone and failed in the full suite. The date is pinned so the
 * case is fully determined by the test rather than by what else is running.
 */
const PINNED_START = '2027-01-01';

const pinned = (): ModelInputs => {
  const base = defaultInputs('dubai');
  return { ...base, technical: { ...base.technical, startDate: PINNED_START } };
};

/** The unsized case, which is what a reader produces by typing the ceiling in. */
const overGeared = (): ModelInputs => {
  const base = pinned();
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
    // Through applyAxis, which is what the button does — a field poke would miss the
    // couplings the axis owns and would not be testing the same thing.
    const next = applyAxis(inputs, first.apply!.axis, first.apply!.value);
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
    const base = pinned();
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
    const base = pinned();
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

/**
 * The solved figures.
 *
 * Every revenue step used to name a direction and no number, on the stated grounds that
 * the price which clears a covenant is a break-even solve this agent did not perform. It
 * is one, and the engine performs them — so the limitation was in this module, not the
 * model.
 */
describe('the price and the multiple, solved', () => {
  const thinPrice = (): ModelInputs => {
    const base = pinned();
    return { ...base, commercial: { ...base.commercial, priceUsdPerKwMonth: 90 } };
  };

  const stepFor = (inputs: ModelInputs, id: string, matcher: RegExp) => {
    const results = runModel(inputs);
    const criterion = runFinancing(inputs, results).criteria.find((c) => c.id === id);
    expect(criterion?.status, `${id} does not fail on this case`).toBe('fail');
    const step = resolveCriterion(criterion!, inputs, results).steps.find((s) => matcher.test(s.action));
    expect(step, `no step matching ${matcher} for ${id}`).toBeDefined();
    return { step: step!, criterion: criterion! };
  };

  it('names the price at which the covenant is met, and it is met when applied', () => {
    const inputs = overGeared();
    const { step, criterion } = stepFor(inputs, 'dscr-covenant', /Raise Contract price to/);
    expect(step.apply).not.toBeNull();
    // The figure is in the action, not just in the payload, so what is read matches what
    // is applied.
    expect(step.action).toContain(step.apply!.value.toFixed(2));
    const next = applyAxis(inputs, step.apply!.axis, step.apply!.value);
    const after = runFinancing(next, runModel(next)).criteria.find((c) => c.id === criterion.id);
    expect(after?.value ?? 0).toBeGreaterThanOrEqual(criterion.threshold);
    expect(after?.status).not.toBe('fail');
  });

  /*
   * Rounded away from the threshold rather than to it. A covenant met to fifteen decimal
   * places fails the moment anything is rounded for display, and the figure offered has to
   * survive being typed back in.
   */
  it('rounds the figure to the clearing side, not onto the threshold', () => {
    const inputs = overGeared();
    const { step, criterion } = stepFor(inputs, 'dscr-covenant', /Raise Contract price to/);
    const value = step.apply!.value;
    expect(value, 'the figure is not rounded to the cent').toBe(Math.round(value * 100) / 100);

    /*
     * The definition of a break-even rounded to the clearing side: the figure clears and
     * a cent less does not. The first version asserted only that the figure was rounded
     * to the cent, which a plain round-to-nearest satisfies just as well — and a covenant
     * met to fifteen decimal places fails the moment anything is rounded for display.
     */
    const coverAt = (price: number) => {
      const next = applyAxis(inputs, 'lease-price', price);
      return runFinancing(next, runModel(next)).criteria.find((c) => c.id === criterion.id)?.value ?? 0;
    };
    expect(coverAt(value), 'the figure offered does not clear').toBeGreaterThanOrEqual(criterion.threshold);
    expect(coverAt(value - 0.01), 'a cent less also clears, so this is not the break-even').toBeLessThan(
      criterion.threshold,
    );
  });

  /*
   * A ceiling rather than a floor, which the solve has to handle in the other direction:
   * raising the price *lowers* leverage. Every other criterion the price step is offered on
   * is a minimum, so reading the sense as always-minimum passed every test until this one.
   */
  it('solves a maximum the other way round, on leverage', () => {
    /*
     * The cap set just under what the case achieves, so the breach is small and the price
     * that clears it is a modest lift. On a case that breaches badly the solve still finds
     * the figure — measured at 140.71 against 90 entered — but the practical bound withholds
     * the button, and this test is about the arithmetic rather than about that rule.
     */
    const base = pinned();
    const achieved = runFinancing(base, runModel(base)).criteria.find((c) => c.id === 'debt-to-ebitda')!
      .value!;
    const inputs: ModelInputs = {
      ...base,
      criteria: { ...base.criteria, maxDebtToEbitda: Math.floor(achieved * 100) / 100 - 0.2 },
    };
    const { step, criterion } = stepFor(inputs, 'debt-to-ebitda', /Contract price/);
    expect(criterion.sense).toBe('max');
    expect(step.action, 'no figure was solved for a ceiling').toMatch(/to [\d.]+/);
    expect(step.apply, 'a modest lift on a ceiling was not offered as applicable').not.toBeNull();
    const next = applyAxis(inputs, step.apply!.axis, step.apply!.value);
    const after = runFinancing(next, runModel(next)).criteria.find((c) => c.id === criterion.id);
    expect(after?.value ?? Infinity).toBeLessThanOrEqual(criterion.threshold);
    expect(after?.status).not.toBe('fail');
  });

  /*
   * The axis itself, asserted. `stepClears` verifies whatever axis the step names, so a
   * step naming the wrong one is self-consistent and still wrong: it would move the yield
   * target instead of the price and the reader would watch a different field change.
   */
  it('names the lease price axis, not another one that happens to clear', () => {
    const inputs = overGeared();
    const { step } = stepFor(inputs, 'dscr-covenant', /Raise Contract price to/);
    expect(step.apply!.axis).toBe('lease-price');
    const next = applyAxis(inputs, step.apply!.axis, step.apply!.value);
    expect(next.commercial.priceUsdPerKwMonth).toBe(step.apply!.value);
    expect(next.commercial.targetYieldOnCostPct).toBe(inputs.commercial.targetYieldOnCostPct);
  });

  it('reports a figure that would take more than half again as evidence, not as a fix', () => {
    const inputs = overGeared();
    const { step } = stepFor(inputs, 'llcr', /Raise Contract price to/);
    const solved = Number(/to ([\d.]+)/.exec(step.action)![1]);
    expect(solved).toBeGreaterThan(inputs.commercial.priceUsdPerKwMonth! * 1.5);
    // Still stated, because "no sane price fixes loan life cover" is the useful part.
    expect(step.apply, 'a 280% price rise is offered as a button').toBeNull();
    expect(step.why).toMatch(/different scheme/i);
    expect(step.why).toMatch(/revenue is not the lever/i);
  });

  it('says so when no price inside the bracket clears it at all', () => {
    /*
     * A covenant no price up to four times the current can reach. The over-geared case
     * alone used to serve: at the reference capex nothing in the bracket cleared the
     * PLCR. Once the reference hall was priced as a hybrid the mechanical line fell and
     * a price of 659.54 did clear it, so the branch under test — the honest "revenue is
     * not the lever" answer — was no longer reached. The threshold is raised so that it
     * is, which is what this test is about; the economics of the reference case are not.
     */
    const geared = overGeared();
    const inputs = { ...geared, criteria: { ...geared.criteria, minPlcr: 12 } };
    const { step } = stepFor(inputs, 'plcr', /Raise Contract price/);
    expect(step.action).not.toMatch(/to [\d.]/);
    expect(step.why).toMatch(/four times the current/i);
    expect(step.apply).toBeNull();
  });

  it('offers the exit multiple on the levered return and nowhere else', () => {
    const inputs = thinPrice();
    const results = runModel(inputs);
    const criteria = runFinancing(inputs, results).criteria.filter((c) => c.status === 'fail');
    const withMultiple: string[] = [];
    for (const c of criteria) {
      if (resolveCriterion(c, inputs, results).steps.some((s) => /Exit EBITDA multiple|exit multiple/i.test(s.action))) {
        withMultiple.push(c.id);
      }
    }
    // The multiple cannot move a cover ratio or a development yield — the yield is struck
    // before any exit assumption — so offering it there would be a step that does nothing.
    expect(withMultiple).toEqual(['equity-irr']);
  });

  /*
   * The reason the apply is an axis rather than a field. `applyAxis` switches the pricing
   * mode with the price; a bare field patch on a yield-priced case would change nothing and
   * the button would appear broken.
   */
  it('lands the price on a case priced in yield mode, which a field patch would not', () => {
    const base = pinned();
    const yieldMode: ModelInputs = {
      ...base,
      commercial: { ...base.commercial, pricingMode: 'yield', targetYieldOnCostPct: 7 },
      finance: { ...base.finance, gearingPct: base.criteria.maxGearingPct },
    };
    const results = runModel(yieldMode);
    const criterion = runFinancing(yieldMode, results).criteria.find((c) => c.id === 'dscr-covenant');
    if (criterion?.status !== 'fail') return; // nothing to resolve on this case
    const step = resolveCriterion(criterion, yieldMode, results).steps.find((s) => s.apply?.axis === 'lease-price');
    if (!step) return;
    const next = applyAxis(yieldMode, step.apply!.axis, step.apply!.value);
    expect(next.commercial.pricingMode, 'the axis did not switch the case out of yield mode').toBe('price');
    expect(next.commercial.priceUsdPerKwMonth).toBe(step.apply!.value);
  });
});

/**
 * That the pin holds.
 *
 * Without this, someone tidying the helper back to a bare `defaultInputs` restores a suite
 * that passes alone and fails in company, which is the most expensive kind of green.
 */
describe('the suite does not depend on the clock', () => {
  it('builds its case from a contract start the clock cannot move', () => {
    expect(pinned().technical.startDate).toBe(PINNED_START);
    expect(overGeared().technical.startDate).toBe(PINNED_START);
  });

  /*
   * The property, tested rather than asserted about today's date. The first attempt
   * compared the default against the pin and expected them to differ — which is true in
   * most years and false in this one, because the first of next January happens to be the
   * pinned date. A test whose result depends on when it is run is the thing being guarded
   * against, so the clock is moved instead.
   */
  it('holds the pin while the clock moves under it, where the default does not', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2030-06-15T00:00:00Z'));
      expect(defaultInputs('dubai').technical.startDate).toBe('2031-01-01');
      expect(pinned().technical.startDate).toBe(PINNED_START);
    } finally {
      vi.useRealTimers();
    }
  });
});
