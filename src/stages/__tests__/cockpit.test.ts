import { describe, expect, it } from 'vitest';
import { adviseInputs } from '../../engine/advice.js';
import { runChecks } from '../../engine/checks.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { STAGES, type Stage } from '../../state.js';
import { cockpitFor, flowState, orUnknown, touchedOn } from '../cockpit.js';
import type { ModelInputs } from '../../engine/types.js';

/**
 * The cockpit's job is to say true things about a stage, including when the true thing is
 * "nobody knows". So most of what is tested here is the shape of its honesty rather than
 * its arithmetic — it has none, by design.
 */

const build = (inputs: ModelInputs) => {
  const results = runModel(inputs);
  return {
    results,
    checks: runChecks(inputs, results),
    advice: adviseInputs(inputs),
  };
};

const cockpit = (stage: Stage, inputs: ModelInputs) => {
  const { results, checks, advice } = build(inputs);
  return cockpitFor(stage, inputs, results, checks, advice);
};

const full = () => withDerivedInputs(defaultInputs());
const empty = () => withDerivedInputs(blankInputs());

describe('every stage has a cockpit', () => {
  it('covers all thirteen, with no stage falling through', () => {
    // The denominator. A switch with a missing arm returns undefined and every assertion
    // below would then be testing one stage thirteen times.
    expect(STAGES).toHaveLength(13);
    for (const stage of STAGES) {
      const c = cockpit(stage.key, full());
      expect(c.stage, stage.key).toBe(stage.key);
      expect(c.decides, `${stage.key} has no sentence saying what it decides`).toBeTruthy();
      expect(c.metrics.length, `${stage.key} produces no figures at all`).toBeGreaterThan(0);
    }
  });

  it('says what each stage decides in its own words, with no two alike', () => {
    const said = STAGES.map((s) => cockpit(s.key, full()).decides);
    expect(new Set(said).size, 'two stages share a description').toBe(STAGES.length);
  });

  it('chains the stages in the rail order, both ways', () => {
    for (let i = 0; i < STAGES.length; i += 1) {
      const c = cockpit(STAGES[i].key, full());
      expect(c.previous).toBe(i === 0 ? null : STAGES[i - 1].key);
      expect(c.next).toBe(i === STAGES.length - 1 ? null : STAGES[i + 1].key);
    }
  });
});

describe('an unknown is never a zero', () => {
  /*
   * The behaviour the whole panel rests on. A missing measurement is not a measurement of
   * zero, and the place that rule gets broken is a dashboard — because `?? 0` makes the
   * layout tidy and the statement false.
   */
  it('reports an unentered tariff as unknown, not as free energy', () => {
    // Null, which is what an unentered tariff now is. A zero means somebody stated that
    // power is free — a different claim, which `adviseInputs` still stops on.
    const inputs = withDerivedInputs({
      ...full(),
      energy: { ...defaultInputs().energy, tariffUsdPerKwh: null },
    });
    const c = cockpit('assumptions', inputs);
    const energy = c.metrics.find((m) => m.label === 'Blended energy cost');
    expect(energy).toBeDefined();
    expect(energy?.value).toBeNull();
    expect(energy?.unknownBecause).toMatch(/not zero/i);
  });

  it('reports no debt service as no cover ratio, rather than a failing one', () => {
    // Zero gearing means there is nothing to cover. A DSCR of 0.00 would say the case
    // breaches its covenant, which is the opposite of the truth.
    const inputs = withDerivedInputs({
      ...full(),
      finance: { ...defaultInputs().finance, gearingPct: 0 },
    });
    const c = cockpit('financing', inputs);
    const dscr = c.metrics.find((m) => m.label === 'Minimum DSCR');
    expect(dscr?.value).toBeNull();
    expect(dscr?.unknownBecause).toMatch(/no debt service/i);
  });

  it('reports an unpriced bill as unpriced, not as costing nothing', () => {
    const c = cockpit('boq', full());
    const priced = c.metrics.find((m) => m.label === 'Priced total');
    expect(priced?.value).toBeNull();
    expect(priced?.unknownBecause).toMatch(/not the same as free/i);
  });

  it('refuses a per-MW figure from a partly priced bill', () => {
    // A rate derived from a third of the works, presented as the works, is the most
    // dangerous number a bill can produce.
    const base = full();
    const inputs = withDerivedInputs({
      ...base,
      boq: {
        entries: [
          { id: base.boq.entries[0]?.id ?? 'x', rate: 1_000, manualQuantity: 1, quantityOverride: null, basis: 'quoted', source: 'quote', pricedOn: '2026-10-01', note: '' },
        ],
      },
    });
    const c = cockpit('boq', inputs);
    const implied = c.metrics.find((m) => m.label === 'Implied per MW');
    expect(implied?.value).toBeNull();
    expect(implied?.unknownBecause).toMatch(/part of the works/i);
  });

  it('says the handover date is unknown when no programme has been imported', () => {
    const c = cockpit('programme', full());
    expect(full().programme).toBeNull();
    const handover = c.metrics.find((m) => m.label === 'Final handover');
    expect(handover?.value).toBeNull();
    expect(handover?.unknownBecause).toMatch(/no programme/i);
  });

  it('gives every unknown a reason, on every stage', () => {
    // A null with no explanation is a dash, and a dash is what this panel exists to avoid.
    let unknowns = 0;
    for (const stage of STAGES) {
      for (const inputs of [full(), empty()]) {
        for (const metric of cockpit(stage.key, inputs).metrics) {
          if (metric.value !== null) continue;
          unknowns += 1;
          expect(
            metric.unknownBecause,
            `${stage.key} / ${metric.label} is unknown and does not say why`,
          ).toBeTruthy();
        }
      }
    }
    // The denominator: if nothing came back unknown, the loop above checked nothing.
    expect(unknowns, 'no unknown metric was produced, so this test asserted nothing').toBeGreaterThan(0);
  });

  it('never reports a non-finite figure as a number', () => {
    // A division by zero somewhere upstream must surface as unknown, not as NaN or ∞ —
    // both of which render as text that looks like a defect rather than a measurement.
    for (const stage of STAGES) {
      for (const inputs of [full(), empty()]) {
        for (const metric of cockpit(stage.key, inputs).metrics) {
          if (metric.value === null) continue;
          expect(
            Number.isFinite(metric.value),
            `${stage.key} / ${metric.label} is ${metric.value}`,
          ).toBe(true);
        }
      }
    }
  });
});

describe('the guard that turns an absent figure into an unknown', () => {
  /*
   * Tested as a unit, because it cannot be reached through the engine.
   *
   * No case the model produces returns NaN or Infinity for a cockpit metric, so a mutation
   * deleting the `Number.isFinite` arm survived all twenty-two tests above. That is a true
   * report and the guard is still worth having — a division by zero upstream would
   * otherwise render as the text "NaN", which reads as a broken page rather than as a
   * missing measurement. So it is tested here rather than deleted or left unchecked.
   */
  it('passes a real number through', () => {
    const m = orUnknown('x', 1.25, 'ratio', 'because');
    expect(m.value).toBe(1.25);
    expect(m.unknownBecause).toBeUndefined();
  });

  it('turns null and undefined into an unknown with its reason', () => {
    expect(orUnknown('x', null, 'ratio', 'because').value).toBeNull();
    expect(orUnknown('x', undefined, 'ratio', 'because').value).toBeNull();
    expect(orUnknown('x', null, 'ratio', 'because').unknownBecause).toBe('because');
  });

  it('turns NaN and infinity into an unknown rather than printing them', () => {
    expect(orUnknown('x', Number.NaN, 'ratio', 'because').value).toBeNull();
    expect(orUnknown('x', Number.POSITIVE_INFINITY, 'ratio', 'because').value).toBeNull();
    expect(orUnknown('x', Number.NEGATIVE_INFINITY, 'ratio', 'because').value).toBeNull();
  });

  it('keeps a zero that really is a measurement', () => {
    // The other half of the rule. An unknown must not become zero, and a measured zero
    // must not become unknown — a case with no failing checks genuinely has none.
    const m = orUnknown('Checks failing', 0, 'count', 'because');
    expect(m.value).toBe(0);
    expect(m.unknownBecause).toBeUndefined();
  });
});

describe('counting what has been set', () => {
  it('counts nothing on an empty case', () => {
    const t = touchedOn('assumptions', empty());
    expect(t.set).toBe(0);
    expect(t.total).toBeGreaterThan(0);
  });

  it('counts a field the moment it moves off the empty case', () => {
    const before = touchedOn('financing', empty());
    const inputs = withDerivedInputs({
      ...empty(),
      criteria: { ...empty().criteria, minIcr: 2.35 },
    });
    const after = touchedOn('financing', inputs);
    expect(after.set).toBe(before.set + 1);
  });

  it('counts a field against the stage that owns it and no other', () => {
    // Derived from SECTION_STAGE, so this is really a test that the derivation held: a
    // second copy of the mapping would show up here as a field counted on two pages.
    const inputs = withDerivedInputs({
      ...empty(),
      finance: { ...empty().finance, gearingPct: 71 },
    });
    const counted = STAGES.filter((s) => touchedOn(s.key, inputs).set > 0).map((s) => s.key);
    // The grid is the whole case and counts every figure section by design; it is the
    // one stage allowed to count a field another stage owns.
    expect(counted).toEqual(['grid', 'assumptions']);
    expect(touchedOn('grid', inputs).set).toBe(1);
  });

  it('never reports more set than exist', () => {
    for (const stage of STAGES) {
      const t = touchedOn(stage.key, full());
      expect(t.set, stage.key).toBeLessThanOrEqual(t.total);
    }
  });

  it('names the sections it counted, so the figure can be checked', () => {
    expect(touchedOn('architecture', full()).sections).toEqual(['technical']);
    expect(touchedOn('cost', full()).sections).toEqual(['cost']);
    // Assumptions owns four sections, which is why its total is the largest.
    expect(touchedOn('assumptions', full()).sections.sort()).toEqual([
      'commercial',
      'energy',
      'finance',
      'opex',
    ]);
  });
});

describe('what the flow says about moving on', () => {
  it('is clear only when nothing is flagged and nothing is unknown', () => {
    const c = cockpit('cost', full());
    const flow = flowState(c);
    if (c.open.length === 0 && c.metrics.every((m) => m.value !== null)) {
      expect(flow.tone).toBe('clear');
    } else {
      expect(flow.tone).not.toBe('clear');
    }
  });

  it('names a blocking value as blocking, and still does not forbid leaving', () => {
    const c = cockpit('architecture', empty());
    const flow = flowState(c);
    expect(c.blocking.length).toBeGreaterThan(0);
    expect(flow.tone).toBe('stop');
    // The model must never refuse a design decision, so the wording has to say the reader
    // may move on and what it will cost them.
    expect(flow.message).toMatch(/can move on/i);
    expect(flow.message).toMatch(/unknown rather than wrong/i);
  });

  it('counts the unknowns when nothing is flagged but figures are missing', () => {
    const c = cockpit('boq', full());
    expect(c.open).toHaveLength(0);
    const flow = flowState(c);
    expect(flow.tone).toBe('check');
    expect(flow.message).toMatch(/still unknown/);
    // The denominator is printed, which is the house rule for any proportion.
    expect(flow.message).toMatch(new RegExp(`of the ${c.metrics.length}`));
  });

  it('describes a second look as a design decision rather than an error', () => {
    const base = full();
    const inputs = withDerivedInputs({
      ...base,
      // A gearing far outside the plausible band raises advice without blocking.
      finance: { ...base.finance, gearingPct: 95 },
    });
    const c = cockpit('assumptions', inputs);
    expect(c.open.length).toBeGreaterThan(0);
    const flow = flowState(c);
    expect(flow.tone).not.toBe('clear');
    if (c.blocking.length === 0) {
      expect(flow.message).toMatch(/design decision/i);
    }
  });

  it('gets the singular right, because a panel that says "1 values" is not trusted', () => {
    const one = flowState({
      ...cockpit('cost', full()),
      open: [
        {
          section: 'cost',
          key: 'contingencyPct',
          label: 'Contingency',
          message: 'x',
          level: 'check',
        } as never,
      ],
      blocking: [],
    });
    expect(one.message).toMatch(/1 value are|1 value is|1 value /);
    expect(one.message).not.toMatch(/1 values/);
  });
});

describe('advice belongs to the stage that owns the field', () => {
  /*
   * A flag on Assumptions is not a reason to stop somebody leaving Architecture.
   *
   * This needed a case that actually raises advice. The first version of these tests used
   * the reference case, which raises none — so a mutation replacing the stage filter with
   * `() => true` survived every one of them: filtering an empty list by anything gives an
   * empty list. The empty case raises plenty, which is what makes the filter observable.
   */
  const noisy = () => empty();

  it('raises something, or there is nothing to attribute', () => {
    // The denominator, asserted before anything is concluded from it.
    const { advice } = build(noisy());
    expect(advice.length).toBeGreaterThan(0);
    const stages = new Set(advice.map((a) => a.section));
    expect(stages.size, 'all the advice is on one section, so leakage is unobservable').toBeGreaterThan(1);
  });

  it('shows a stage only its own flags, and the counts add up to the whole', () => {
    const inputs = noisy();
    const { results, checks, advice } = build(inputs);
    let total = 0;
    for (const stage of STAGES) {
      const c = cockpitFor(stage.key, inputs, results, checks, advice);
      total += c.open.length;
      for (const item of c.open) {
        // Every flag on this page is a flag about a field this page owns.
        expect(
          touchedOn(stage.key, inputs).sections,
          `${stage.key} is showing a flag about ${item.section}`,
        ).toContain(item.section);
      }
    }
    // Nothing shown twice and nothing lost: the per-stage counts partition the advice.
    expect(total).toBe(advice.length);
  });

  it('does not show Architecture a flag that belongs to Assumptions', () => {
    const inputs = noisy();
    const { results, checks, advice } = build(inputs);
    const architecture = cockpitFor('architecture', inputs, results, checks, advice);
    const assumptions = cockpitFor('assumptions', inputs, results, checks, advice);
    expect(assumptions.open.length).toBeGreaterThan(0);
    const leaked = architecture.open.filter((a) => assumptions.open.includes(a));
    expect(leaked).toEqual([]);
  });
});

describe('the stage dependencies it states', () => {
  it('tells the reader where procurement dates come from', () => {
    expect(cockpit('procurement', full()).needs).toMatch(/programme/i);
  });

  it('says nothing where there is nothing non-obvious to say', () => {
    // Architecture reads from nothing, and inventing a dependency for symmetry would be
    // noise on the page that matters most.
    expect(cockpit('architecture', full()).needs).toBeNull();
  });
});
