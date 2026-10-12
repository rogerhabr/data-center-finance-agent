import { describe, expect, it } from 'vitest';
import { formatContestValue, liveContests, runContests } from '../contest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import { standardBoq } from '../../procurement/boq';
import { programmeFromXer } from '../../pmo/programme';
import { xerFixture } from '../../pmo/__tests__/fixture';
import type { ModelInputs } from '../../engine/types';

/**
 * The contest layer.
 *
 * What this has to get right is not the arithmetic — the engine owns that — but
 * the attribution and the silence. A contest names a discipline as the
 * challenger, and naming the wrong one credits the wrong engineer with the
 * argument. A contest that appears when one side of it has not been filled in is
 * a disagreement the tool invented.
 */

const caseOf = (over: Partial<ModelInputs['technical']> = {}): ModelInputs => {
  const base = defaultInputs('dubai');
  return withDerivedInputs({ ...base, technical: { ...base.technical, ...over } });
};

describe('the PUE contest', () => {
  it('is raised when the loops and the design basis disagree', () => {
    // Entered basis, with a design PUE the loops will not support.
    const inputs = caseOf({ energyBasis: 'entered', pue: 1.15 });
    const results = runModel(inputs);
    const contest = runContests(inputs, results).find((c) => c.id === 'contest-pue');
    expect(contest).toBeDefined();
    if (!contest) return;

    // The case is built on the entered figure, so electrical holds it and
    // mechanical is the one challenging.
    expect(contest.held.discipline).toBe('electrical');
    expect(contest.held.value).toBeCloseTo(1.15, 6);
    expect(contest.challenged.discipline).toBe('mechanical');
    expect(contest.challenged.value).toBeCloseTo(results.architecture.thermal.indicativePue, 6);
    expect(contest.gap).toBeCloseTo(contest.challenged.value - contest.held.value, 9);
  });

  /**
   * Which discipline is challenging flips with the energy basis. Getting this
   * backwards credits the wrong engineer with the argument, and sends the
   * reader to the wrong card to resolve it.
   */
  it('flips who holds and who challenges when the case runs off the loops', () => {
    const inputs = caseOf({ energyBasis: 'loops', pue: 1.15 });
    const results = runModel(inputs);
    const contest = runContests(inputs, results).find((c) => c.id === 'contest-pue');
    expect(contest).toBeDefined();
    if (!contest) return;
    expect(contest.held.discipline).toBe('mechanical');
    expect(contest.held.value).toBeCloseTo(results.architecture.thermal.indicativePue, 6);
    expect(contest.challenged.discipline).toBe('electrical');
    expect(contest.challenged.value).toBeCloseTo(1.15, 6);
  });

  /**
   * The whole point of the layer: a gap priced in dollars, from a model run
   * rather than a proportion. A hotter loop must cost more, not less.
   */
  it('prices the gap, with the sign the direction implies', () => {
    const worse = caseOf({ energyBasis: 'entered', pue: 1.05 });
    const c = runContests(worse, runModel(worse)).find((x) => x.id === 'contest-pue');
    expect(c?.consequenceUsd).not.toBeNull();
    // The loops will be worse than 1.05 anywhere, so the challenge costs money.
    expect(c!.gap).toBeGreaterThan(0);
    expect(c!.consequenceUsd!).toBeGreaterThan(0);
    expect(c!.consequenceBasis).toBe('per year');
    expect(c!.soWhat).toMatch(/hotter than the design basis/);
  });

  /**
   * The distinction the whole module turns on. With no tariff entered both model
   * runs come back at zero energy cost, and reporting their difference as "$0 a
   * year" tells the reader the argument is free — which is the opposite of true.
   * A gap that cannot be priced is not a gap that costs nothing.
   */
  it('reports an unpriceable gap as unpriced, never as free', () => {
    const blank = blankInputs('dubai');
    // The entered PUE is deliberately well clear of what the loops imply (about
    // 1.43 on a blank case), because this test is about how an unpriceable gap is
    // reported and not about where the material/watch boundary sits. It used to
    // be 1.25, which landed within a point of that 15% boundary and flipped when
    // the chiller COP curve was corrected — a fixture that fragile tests the
    // threshold rather than the rule it is named after.
    const inputs = withDerivedInputs({
      ...blank,
      technical: { ...blank.technical, dlcLoadKw: 9000, airLoadKw: 3000, horizonYears: 25, pue: 1.15 },
    });
    // Null now, not zero: an unentered tariff is representable as an absence, which is
    // the point of the change. The rule this test is named after is unaffected.
    expect(inputs.energy.tariffUsdPerKwh).toBeNull();

    const contests = runContests(inputs, runModel(inputs));
    const pue = contests.find((c) => c.id === 'contest-pue');
    expect(pue).toBeDefined();
    // The disagreement is still raised — it is real, and material.
    expect(pue!.severity).toBe('material');
    // But it is not priced, and it does not claim to be.
    expect(pue!.consequenceUsd).toBeNull();
    expect(pue!.consequenceBasis).toBeNull();
    expect(pue!.soWhat).not.toMatch(/\$0\b/);
    expect(pue!.soWhat).toMatch(/cannot be priced until a delivered tariff/);

    // The same rule on the capex side: no cost basis, no costed shortfall.
    const mva = contests.find((c) => c.id === 'contest-incoming-capacity');
    expect(mva!.consequenceUsd).toBeNull();
    expect(mva!.soWhat).not.toMatch(/\$0\b/);
  });

  it('says so, rather than nothing, when the two agree', () => {
    const inputs = caseOf({ energyBasis: 'entered' });
    const results = runModel(inputs);
    const aligned = caseOf({
      energyBasis: 'entered',
      pue: results.architecture.thermal.indicativePue,
    });
    const c = runContests(aligned, runModel(aligned)).find((x) => x.id === 'contest-pue');
    expect(c?.severity).toBe('aligned');
    expect(c?.soWhat).toMatch(/agree/);
    // And it drops out of what the panel leads with.
    expect(liveContests(runContests(aligned, runModel(aligned))).map((x) => x.id)).not.toContain(
      'contest-pue',
    );
  });

  it('raises nothing at all on a case with no load', () => {
    const blank = caseOf({ dlcLoadKw: 0, airLoadKw: 0 });
    expect(runContests(blank, runModel(blank)).some((c) => c.id === 'contest-pue')).toBe(false);
  });
});

describe('the incoming capacity contest', () => {
  const inputs = caseOf({ energyBasis: 'entered', pue: 1.05 });
  const results = runModel(inputs);
  const contests = runContests(inputs, results);
  const c = contests.find((x) => x.id === 'contest-incoming-capacity');

  it('restates the PUE gap as the plant somebody has to buy', () => {
    expect(c).toBeDefined();
    if (!c) return;
    expect(c.held.value).toBeCloseTo(results.architecture.transformerCapacityMva, 6);
    // Transformer capacity is exactly linear in facility load, which is exactly
    // linear in PUE, so the scaling is a fact and not an approximation.
    const pue = contests.find((x) => x.id === 'contest-pue')!;
    expect(c.challenged.value / c.held.value).toBeCloseTo(
      pue.challenged.value / pue.held.value,
      9,
    );
  });

  it('costs the shortfall against the electrical capex line', () => {
    expect(c?.consequenceUsd).not.toBeNull();
    expect(c!.consequenceUsd!).toBeGreaterThan(0);
    expect(c!.consequenceBasis).toBe('one-off');
    expect(c!.soWhat).toMatch(/short of what the cooling design actually draws/);
  });

  /** No disagreement about PUE means no disagreement about the switchgear. */
  it('is not raised when the PUE figures agree', () => {
    const results0 = runModel(caseOf({ energyBasis: 'entered' }));
    const aligned = caseOf({
      energyBasis: 'entered',
      pue: results0.architecture.thermal.indicativePue,
    });
    expect(
      runContests(aligned, runModel(aligned)).some((x) => x.id === 'contest-incoming-capacity'),
    ).toBe(false);
  });
});

describe('the programme contest', () => {
  /**
   * Silence is the honest output when one side of the argument has not been
   * filled in. A model with no imported programme has an assumption, not a
   * disagreement.
   */
  it('is not raised without an imported programme', () => {
    const inputs = caseOf();
    expect(runContests(inputs, runModel(inputs)).some((c) => c.id === 'contest-programme')).toBe(
      false,
    );
  });

  it('is raised, and priced, when a programme lands later than the case assumes', () => {
    const base = caseOf();
    const results = runModel(base);
    // A programme finishing well after the model's own phasing.
    const late = programmeFromXer(xerFixture({ scheduledEnd: '2032-06-30', planEnd: '2031-01-01' }));
    const inputs: ModelInputs = { ...base, programme: late };
    const c = runContests(inputs, results).find((x) => x.id === 'contest-programme');
    expect(c).toBeDefined();
    if (!c) return;
    expect(c.challenged.discipline).toBe('pmo');
    expect(c.held.discipline).toBe('financial');
    // A date slip has no meaningful denominator, so no percentage is invented.
    expect(c.gapPct).toBeNull();
    expect(c.unit).toBe('months');
  });
});

describe('the scope cost contest', () => {
  it('is not raised without a bill of quantities', () => {
    const inputs = caseOf();
    expect(runContests(inputs, runModel(inputs)).some((c) => c.id === 'contest-scope-cost')).toBe(
      false,
    );
  });

  it('holds the BOQ against the allowances the case is funded on', () => {
    const base = caseOf();
    const results = runModel(base);
    const inputs: ModelInputs = {
      ...base,
      procurement: {
        ...base.procurement,
        packages: standardBoq(base, results.capex, results.architecture),
      },
    };
    const c = runContests(inputs, results).find((x) => x.id === 'contest-scope-cost');
    expect(c).toBeDefined();
    if (!c) return;
    expect(c.held.discipline).toBe('financial');
    expect(c.challenged.discipline).toBe('procurement');
    expect(c.gap).toBeCloseTo(c.challenged.value - c.held.value, 6);
    // A standard BOQ reconciles to the capex lines, so there is nothing to
    // argue about until somebody quotes a package.
    expect(c.severity).toBe('aligned');
  });
});

describe('the panel leads with the worst argument', () => {
  it('sorts material disagreements above ones that are merely noted', () => {
    const inputs = caseOf({ energyBasis: 'entered', pue: 1.05 });
    const contests = runContests(inputs, runModel(inputs));
    const rank = { material: 0, watch: 1, aligned: 2 } as const;
    for (let i = 1; i < contests.length; i += 1) {
      expect(rank[contests[i].severity]).toBeGreaterThanOrEqual(rank[contests[i - 1].severity]);
    }
  });

  it('never returns a contest whose two sides are the same discipline', () => {
    const inputs = caseOf({ energyBasis: 'entered', pue: 1.05 });
    for (const c of runContests(inputs, runModel(inputs))) {
      expect(c.held.discipline).not.toBe(c.challenged.discipline);
    }
  });

  it('never reports a gap that disagrees with its own two positions', () => {
    for (const pue of [1.05, 1.2, 1.4, 1.7]) {
      const inputs = caseOf({ energyBasis: 'entered', pue });
      for (const c of runContests(inputs, runModel(inputs))) {
        expect(c.gap).toBeCloseTo(c.challenged.value - c.held.value, 6);
        if (c.gapPct !== null) {
          expect(c.gapPct).toBeCloseTo((c.gap / c.held.value) * 100, 6);
        }
      }
    }
  });
});

describe('formatting a contested value', () => {
  it('carries the unit, because a bare number is not a position', () => {
    expect(formatContestValue(14.27, 'mva')).toBe('14.3 MVA');
    expect(formatContestValue(3.2, 'months')).toBe('3.2 mo');
    expect(formatContestValue(12.5, 'pct')).toBe('12.5%');
    expect(formatContestValue(5_200_000, 'usd')).toBe('$5.2M');
  });

  /** PUE needs the third decimal: 1.250 and 1.254 are different buildings. */
  it('keeps enough precision on PUE to show a real difference', () => {
    expect(formatContestValue(1.25, 'pue')).toBe('1.25');
    expect(formatContestValue(1.254, 'pue')).toBe('1.254');
  });
});
