import { describe, expect, it } from 'vitest';
import { formatContestValue, runContests } from '../contest.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { standardBoq } from '../../procurement/boq.js';
import { programmeFromXer } from '../../pmo/programme.js';
import { xerFixture } from '../../pmo/__tests__/fixture.js';
import type { ModelInputs } from '../../engine/types.js';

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

/*
 * A case whose standby plant cannot carry its design day, which is what the PUE contest
 * now requires to be raised at all.
 *
 * `N` installs exactly the annual facility load, so the design-day peak exceeds it
 * outright — measured at 100% of the 126 `N` cases in a 364-case generated sample, and 0%
 * of the 238 `N+1` and `2N` cases. Anything above `N` carries a redundancy margin that
 * absorbs the 5 to 11% gap, which is why the contest is silent on the default case and
 * why that silence is tested below.
 */
const shortCase = (over: Partial<ModelInputs['technical']> = {}): ModelInputs =>
  caseOf({ electricalRedundancy: 'N', ...over });

/*
 * The PUE contest, restated.
 *
 * These tests used to drive the contest by entering a design PUE the loops would not
 * support, and by flipping `energyBasis` to see which discipline held and which
 * challenged. Both inputs are gone: PUE is derived, so the entered-versus-derived
 * argument is settled by construction and there is no basis to flip.
 *
 * The disagreement that remains was underneath the old one all along — the plant is sized
 * on the ANNUAL PUE and has to carry the DESIGN DAY — and it keeps the same shape, so the
 * same four properties are still what matter: it is raised when the two differ, the
 * attribution is the right way round, the gap is priced, and an unpriceable gap says so
 * rather than reporting zero.
 */
describe('the PUE contest', () => {
  /*
   * The silence is the first property, because losing it is how the restatement went
   * wrong the first time.
   *
   * Raised on any difference between the two figures, it fired on every case ever built:
   * the design day has no free cooling and the worst COP of the year, so it is always
   * higher. 364 of 364 generated cases carried the warning, and `electrical` could not
   * reach a clear verdict on any case at all. The two figures differing is expected. What
   * is contestable is whether the plant bought on the annual figure carries the design day.
   */
  it('is silent on a case whose redundancy margin absorbs the design day', () => {
    const inputs = caseOf();
    const results = runModel(inputs);
    // The gap is there and it is real; it just does not bite.
    expect(results.architecture.thermal.designDayPue).toBeGreaterThan(
      results.architecture.thermal.indicativePue,
    );
    expect(runContests(inputs, results).some((c) => c.id === 'contest-pue')).toBe(false);
    // And neither is the capacity restatement of the same argument.
    expect(
      runContests(inputs, results).some((c) => c.id === 'contest-incoming-capacity'),
    ).toBe(false);
  });

  it('is raised, and attributes the two sides the right way round', () => {
    const inputs = shortCase();
    const results = runModel(inputs);
    const contest = runContests(inputs, results).find((c) => c.id === 'contest-pue');
    expect(contest).toBeDefined();
    if (!contest) return;

    // Mechanical holds the annual figure, because that is what the energy line is costed
    // at. Electrical challenges with the design day, because that is the hour the
    // switchgear and the standby plant are bought for. Backwards would send the reader to
    // the wrong card to resolve it.
    expect(contest.held.discipline).toBe('mechanical');
    expect(contest.held.value).toBeCloseTo(results.architecture.thermal.indicativePue, 6);
    expect(contest.challenged.discipline).toBe('electrical');
    expect(contest.challenged.value).toBeCloseTo(results.architecture.thermal.designDayPue, 6);
    expect(contest.gap).toBeCloseTo(contest.challenged.value - contest.held.value, 9);
  });

  /*
   * The direction is not a matter of opinion: the design day has no free cooling and the
   * worst COP of the year, so it can never be the cheaper of the two. A negative gap here
   * would mean the design-day calculation had been built backwards.
   */
  it('always runs hotter at the design day than across the year', () => {
    for (const region of ['dubai', 'dublin', 'frankfurt', 'singapore'] as const) {
      const base = defaultInputs(region);
      const inputs = withDerivedInputs({
        ...base,
        technical: { ...base.technical, electricalRedundancy: 'N' },
      });
      const c = runContests(inputs, runModel(inputs)).find((x) => x.id === 'contest-pue');
      expect(c, region).toBeDefined();
      expect(c!.gap, region).toBeGreaterThan(0);
    }
  });

  it('prices the gap, with the sign the direction implies', () => {
    const inputs = shortCase();
    const c = runContests(inputs, runModel(inputs)).find((x) => x.id === 'contest-pue');
    expect(c?.consequenceUsd).not.toBeNull();
    expect(c!.gap).toBeGreaterThan(0);
    expect(c!.consequenceUsd!).toBeGreaterThan(0);
    expect(c!.consequenceBasis).toBe('per year');
    expect(c!.soWhat).toMatch(/design day/);
  });

  /**
   * The distinction the whole module turns on. With no tariff entered the energy line is
   * zero, and reporting the difference as "$0 a year" tells the reader the argument is
   * free — which is the opposite of true. A gap that cannot be priced is not a gap that
   * costs nothing.
   */
  it('reports an unpriceable gap as unpriced, never as free', () => {
    const blank = blankInputs('dubai');
    const inputs = withDerivedInputs({
      ...blank,
      technical: {
        ...blank.technical,
        dlcLoadKw: 9000,
        airLoadKw: 3000,
        horizonYears: 25,
        electricalRedundancy: 'N',
      },
    });
    // Null now, not zero: an unentered tariff is representable as an absence, which is
    // the point of the change.
    expect(inputs.energy.tariffUsdPerKwh).toBeNull();

    const contests = runContests(inputs, runModel(inputs));
    const pue = contests.find((c) => c.id === 'contest-pue');
    expect(pue).toBeDefined();
    // It is not priced, and it does not claim to be.
    expect(pue!.consequenceUsd).toBeNull();
    expect(pue!.consequenceBasis).toBeNull();
    expect(pue!.soWhat).not.toMatch(/\$0\b/);
    expect(pue!.soWhat).toMatch(/cannot be priced until a delivered tariff/);

    // The same rule on the capex side: no cost basis, no costed shortfall.
    const mva = contests.find((c) => c.id === 'contest-incoming-capacity');
    expect(mva!.consequenceUsd).toBeNull();
    expect(mva!.soWhat).not.toMatch(/\$0\b/);
  });

  it('raises nothing at all on a case with no load', () => {
    const blank = shortCase({ dlcLoadKw: 0, airLoadKw: 0 });
    expect(runContests(blank, runModel(blank)).some((c) => c.id === 'contest-pue')).toBe(false);
  });
});

describe('the incoming capacity contest', () => {
  const inputs = shortCase();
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

  /*
   * The "no disagreement" case is not reachable, and that is a measurement rather than an
   * assumption.
   *
   * This used to assert that the capacity contest stays silent when the two PUE figures
   * agree, which was easy to arrange when one of them was typed in. They are both derived
   * now, and the design day can never be the cooler of the two: it has no free cooling and
   * the worst COP of the year. Swept across all 21 shipped regions and three cooling
   * topologies, the smallest gap is 0.0289 — at Singapore with no liquid loop, the least
   * free cooling available anywhere in the set — against a 0.005 threshold.
   *
   * So the guard in `contest.ts` is kept and not tested for firing: it is correct if it
   * ever becomes reachable, and nothing in the shipped data reaches it. What is tested is
   * the side that does happen.
   */
  it('is raised wherever the PUE contest is, because it is the same disagreement', () => {
    const inputs = shortCase();
    const contests = runContests(inputs, runModel(inputs));
    expect(contests.some((x) => x.id === 'contest-pue')).toBe(true);
    expect(contests.some((x) => x.id === 'contest-incoming-capacity')).toBe(true);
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
    const inputs = caseOf();
    const contests = runContests(inputs, runModel(inputs));
    const rank = { material: 0, watch: 1, aligned: 2 } as const;
    for (let i = 1; i < contests.length; i += 1) {
      expect(rank[contests[i].severity]).toBeGreaterThanOrEqual(rank[contests[i - 1].severity]);
    }
  });

  it('never returns a contest whose two sides are the same discipline', () => {
    const inputs = caseOf();
    for (const c of runContests(inputs, runModel(inputs))) {
      expect(c.held.discipline).not.toBe(c.challenged.discipline);
    }
  });

  it('never reports a gap that disagrees with its own two positions', () => {
    // Varied through the loops, which is the only way PUE moves now. Four supply
    // temperatures across the plausible range give four different PUEs to check against.
    for (const supply of [18, 24, 30, 38]) {
      const inputs = shortCase({ fwsLiquidSupplyTempC: supply, fwsLiquidReturnTempC: supply + 6 });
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
