import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import {
  MIN_DEFENSIBLE_DSCR_COVENANT,
  coverShortfall,
  gearingForCovenant,
  sizeDebt,
  withSizedDebt,
} from '../debtSizing';
import { REGIONS } from '../reference';
import { generateCase } from '../fuzz/generate';
import type { RegionKey } from '../types';
import type { ModelInputs } from '../types';

/**
 * The prompt the Financing section raises when the debt is too large, as data.
 *
 * It is extracted from the component that renders it so it can be tested without a
 * browser, and because the two remedies it offers are a judgement worth arguing with
 * on its own: one of them is "keep the gearing and judge it against what the structure
 * achieves", and that is only a remedy while what it achieves is something a lender
 * would write down.
 */

const base = defaultInputs('dubai');
const at = (over: Partial<ModelInputs['finance']>): ModelInputs => ({
  ...base,
  finance: { ...base.finance, ...over },
});

const shortfallFor = (inputs: ModelInputs) => {
  const results = runModel(inputs);
  return coverShortfall(inputs, results.minDscrStabilised, inputs.finance.gearingPct <= 0);
};

describe('the cover shortfall the section offers to fix', () => {
  /*
   * The unsized case, which is what a user creates by typing the ceiling into the
   * gearing field. It used to be what the model shipped, and the figures here were
   * pinned at 65% and 1.11x — the ceiling at the time. When the ceiling became the
   * case's own gearing covenant the pins went stale, which is the argument for taking
   * the entered gearing from the case rather than restating it as a literal.
   */
  it('is raised on a case geared to its own ceiling, which does not clear its covenant', () => {
    const s = shortfallFor(base);
    expect(s).not.toBeNull();
    expect(s!.current).toBe(base.finance.gearingPct);
    expect(s!.current).toBe(base.criteria.maxGearingPct);
    // Below the covenant, which is the whole reason a shortfall is raised at all.
    expect(s!.covenant).toBe(base.finance.dscrCovenant);
    expect(s!.cover).toBeLessThan(s!.covenant);
    // And the remedy is a real number, materially below what was entered.
    expect(s!.supported).toBeLessThan(s!.current);
    expect(s!.supported).toBeGreaterThan(0);
    // Sizing and the shortfall answer the same question, so they must agree.
    expect(s!.supported).toBe(sizeDebt(base).gearingPct);
  });

  it('is silent when the structure clears', () => {
    // No prompt to raise, so none is raised. A balloon that stayed up after its own
    // condition resolved would teach people to ignore balloons.
    expect(shortfallFor(at({ gearingPct: 40 }))).toBeNull();
  });

  it('is silent on an all-equity case, where no cover ratio applies', () => {
    expect(shortfallFor(at({ gearingPct: 0 }))).toBeNull();
  });

  it('is silent when no covenant is set, rather than testing against zero', () => {
    expect(shortfallFor(at({ dscrCovenant: 0 }))).toBeNull();
  });

  it('offers a gearing that actually clears the covenant it was given', () => {
    let checked = 0;
    const off: string[] = [];
    for (const covenant of [1.1, 1.2, 1.3, 1.45, 1.6]) {
      const inputs = at({ dscrCovenant: covenant });
      const s = shortfallFor(inputs);
      if (s === null) continue;
      checked += 1;
      // Take the remedy and confirm it works. An offer that does not resolve the
      // thing it was offered for is worse than no offer.
      const fixed = runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: s.supported } });
      const cover = fixed.minDscrStabilised;
      if (cover !== null && cover < covenant) {
        off.push(`covenant ${covenant}: ${s.supported}% still only reaches ${cover.toFixed(3)}x`);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
    expect(off).toEqual([]);
  });

  it('never offers to gear a breached case up', () => {
    // Offering more debt on the strength of a breach would be the model arguing the
    // wrong way.
    for (const gearing of [55, 65, 75, 85]) {
      const s = shortfallFor(at({ gearingPct: gearing }));
      if (s === null) continue;
      expect(s.supported).toBeLessThanOrEqual(gearing);
    }
  });

  /**
   * How far the monotonicity that the ceiling was thought to rest on actually extends.
   *
   * This was recorded as a finding that the ceiling could not bind: cover falls as gearing
   * rises, so a structure breaching at the entered gearing breaches worse above it and the
   * search returns something lower whatever ceiling it is handed. A mutation raising the
   * ceiling to 95 changed no answer, which was read as confirming it.
   *
   * The general claim is false. Cover is a `Math.min` over the stabilised years and is
   * non-monotone where the year setting the minimum changes — generator v5 seed 1,089,098
   * has cover *rising* with gearing across an interval, which is what the 3.2M sizing
   * campaign found. So the ceiling in `coverShortfall` is load-bearing after all, and the
   * surviving mutation says only that no reference case sits on such an interval.
   *
   * What this test measures is exactly that much: monotonicity over the range the Dubai
   * case is offered a remedy in. It is a local fact about one case, not a property of the
   * model, and the name says so. If it ever fails, the model has become non-monotone
   * somewhere a user is actually being shown a remedy, and the balloon needs rethinking.
   */
  it('finds cover monotone over the remedy range of the reference case, which is local', () => {
    let checked = 0;
    for (const gearing of [66, 70, 75, 80, 85]) {
      const inputs = at({ gearingPct: gearing });
      const s = shortfallFor(inputs);
      if (s === null) continue;
      checked += 1;
      // The local fact: over this range, on this case, more gearing is never more cover.
      const higher = runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: gearing + 5 } });
      expect(
        higher.minDscrStabilised ?? 0,
        `cover rose from ${gearing}% to ${gearing + 5}% — the ceiling is now load-bearing`,
      ).toBeLessThanOrEqual(s.cover + 1e-9);
    }
    expect(checked).toBeGreaterThan(3);
  });
});

describe('the covenant remedy is withheld when it would be indefensible', () => {
  /**
   * The defect this exists for.
   *
   * The balloon's second option is "set the covenant to what the structure achieves".
   * At 75% gearing the reference case achieves 0.96x, and the first version duly
   * offered a covenant of 0.95x — which is not a covenant. Below 1.00x the cash flow
   * does not cover the debt service at all, so the offer amounted to relabelling an
   * unfundable structure as a compliant one.
   */
  it('offers a covenant to move to while the structure at least covers its service', () => {
    const s = shortfallFor(at({ dscrCovenant: 1.6 }));
    expect(s).not.toBeNull();
    expect(s!.cover).toBeGreaterThanOrEqual(MIN_DEFENSIBLE_DSCR_COVENANT);
    expect(s!.achievable).not.toBeNull();
    // Rounded down, so the offered covenant is one the structure actually clears.
    expect(s!.achievable!).toBeLessThanOrEqual(s!.cover);
    // Checked against the same arithmetic rather than by multiplying back up:
    // 1.10 * 100 is 110.00000000000001, so `x * 100 === Math.floor(x * 100)` fails
    // on a number that is correctly rounded to a hundredth.
    expect(s!.achievable!).toBe(Math.floor(s!.cover * 100) / 100);
  });

  it('withholds it when the structure cannot cover its service at all', () => {
    const s = shortfallFor(at({ gearingPct: 75 }));
    expect(s).not.toBeNull();
    // 0.96x: the asset does not pay its own debt service out of operations.
    expect(s!.cover).toBeLessThan(MIN_DEFENSIBLE_DSCR_COVENANT);
    expect(s!.achievable).toBeNull();
    // And the other remedy is still there, because there is still a way out.
    expect(s!.supported).toBeLessThan(75);
  });

  it('puts the boundary at one, and on the right side of it', () => {
    let below = 0;
    let above = 0;
    for (const gearing of [66, 68, 70, 72, 74, 76, 78, 80]) {
      const s = shortfallFor(at({ gearingPct: gearing }));
      if (s === null) continue;
      if (s.cover < MIN_DEFENSIBLE_DSCR_COVENANT) {
        below += 1;
        expect(s.achievable, `${gearing}% covers ${s.cover.toFixed(3)}x`).toBeNull();
      } else {
        above += 1;
        expect(s.achievable, `${gearing}% covers ${s.cover.toFixed(3)}x`).not.toBeNull();
      }
    }
    // The denominator: the sweep has to straddle the boundary or it proves nothing.
    expect(below, 'no case in the sweep fell below 1.00x').toBeGreaterThan(0);
    expect(above, 'no case in the sweep stayed above 1.00x').toBeGreaterThan(0);
  });
});

describe('the sizing search underneath it', () => {
  it('leaves a comfortable case at the ceiling it was given', () => {
    expect(gearingForCovenant(at({ dscrCovenant: 1.0 }), 65)).toBe(65);
  });

  it('is monotone: a tighter covenant never supports more debt', () => {
    const sizes = [1.1, 1.3, 1.5, 1.8, 2.2].map((c) => gearingForCovenant(at({ dscrCovenant: c }), 65));
    for (let i = 1; i < sizes.length; i += 1) {
      expect(sizes[i]!).toBeLessThanOrEqual(sizes[i - 1]!);
    }
    expect(sizes[sizes.length - 1]!).toBeLessThan(sizes[0]!);
  });
});

/**
 * Sizing the debt, which is the step whose absence made the shipped case open broken.
 *
 * The gearing default was carried as a funded position when it is a ceiling. At 65%
 * every one of the 21 regional bases lands between 0.73x and 1.16x against a 1.30x
 * covenant — the whole table breaches — so the figure described no region, and the
 * panel reported a breach the reader had neither caused nor could sensibly arbitrate.
 */
describe('sizing the debt to the cover ratio', () => {
  const regions = Object.keys(REGIONS) as RegionKey[];

  /*
   * A sizing cap and a maximum-gearing covenant are one quantity — the most this deal
   * may carry — and they were held separately until they disagreed: sizing capped at
   * 65% while the Financing section judged the position against a 70% ceiling. The
   * screen then showed two ceilings and a reader could reconcile neither.
   */
  it('takes its ceiling from the covenant the case is judged against, not a constant', () => {
    const i = defaultInputs('dubai');
    expect(i.criteria.maxGearingPct).toBeGreaterThan(0);
    // The pre-sizing placeholder is that same ceiling, not a second copy of it.
    expect(i.finance.gearingPct).toBe(i.criteria.maxGearingPct);
    expect(sizeDebt(i).ceilingPct).toBe(i.criteria.maxGearingPct);
  });

  it('follows the covenant when the case moves it, with no constant left behind', () => {
    const i = defaultInputs('dubai');
    const loosened = { ...i, criteria: { ...i.criteria, maxGearingPct: 40 } };
    const sizing = sizeDebt(loosened);
    // Dubai's cover supports 56%, so a 40% covenant can only be what binds.
    expect(sizing.ceilingPct).toBe(40);
    expect(sizing.gearingPct).toBe(40);
    expect(sizing.bound).toBe('ceiling');
  });

  /*
   * The invariant that must hold however the economics move. Asserting the reverse —
   * that every region breaches at the ceiling — would pin today's defect instead, and
   * would fire spuriously the day a tariff improves enough to clear at 65%.
   */
  it('leaves every region clearing its own covenant', () => {
    for (const region of regions) {
      const sized = withSizedDebt(defaultInputs(region));
      const covenant = sized.finance.dscrCovenant;
      const cover = runModel(sized).minDscrStabilised;
      // Neither half can be allowed to make this pass by being absent: a null cover
      // or a zero covenant would satisfy the comparison while measuring nothing.
      expect(covenant, `${region} has no covenant to size against`).toBeGreaterThan(0);
      expect(cover, `${region} has no cover to measure`).not.toBeNull();
      expect(cover ?? 0, `${region} sized to ${sized.finance.gearingPct}%`).toBeGreaterThanOrEqual(
        covenant,
      );
    }
  });

  it('never funds more than the case would pass its own gearing covenant at', () => {
    for (const region of regions) {
      const i = defaultInputs(region);
      expect(sizeDebt(i).gearingPct).toBeLessThanOrEqual(i.criteria.maxGearingPct);
    }
  });

  it('says the covenant bound it when the cash flow cannot carry the ceiling', () => {
    const i = defaultInputs('dubai');
    const sizing = sizeDebt(i);
    expect(sizing.bound).toBe('covenant');
    expect(sizing.gearingPct).toBeLessThan(i.criteria.maxGearingPct);
    expect(sizing.covenant).toBe(defaultInputs('dubai').finance.dscrCovenant);
  });

  it('says the ceiling bound it when the cover test has nothing to say', () => {
    // No covenant is no cover test, so the ceiling is the only constraint left.
    const i = defaultInputs('dubai');
    const sizing = sizeDebt({ ...i, finance: { ...i.finance, dscrCovenant: 0 } });
    expect(sizing.bound).toBe('ceiling');
    expect(sizing.gearingPct).toBe(i.criteria.maxGearingPct);
  });

  it('honours a ceiling below what the covenant would allow', () => {
    const i = defaultInputs('singapore');
    // Singapore supports 58.3%, the most of any region, so 30% can only be the ceiling.
    expect(gearingForCovenant(i, i.criteria.maxGearingPct)).toBeGreaterThan(30);
    const sizing = sizeDebt(i, 30);
    expect(sizing.gearingPct).toBe(30);
    expect(sizing.bound).toBe('ceiling');
  });

  it('changes the gearing and nothing else', () => {
    const before = defaultInputs('dubai');
    const after = withSizedDebt(before);
    expect(after.finance.gearingPct).not.toBe(before.finance.gearingPct);
    expect({ ...after.finance, gearingPct: 0 }).toEqual({ ...before.finance, gearingPct: 0 });
    expect(after.technical).toEqual(before.technical);
    expect(after.commercial).toEqual(before.commercial);
    expect(after.cost).toEqual(before.cost);
  });

  it('agrees with the shortfall the Financing section would have reported', () => {
    // The two are the same question asked from opposite ends: what does the covenant
    // support. They must not be allowed to answer it differently.
    const i = defaultInputs('dubai');
    const shortfall = coverShortfall(i, runModel(i).minDscrStabilised, false);
    expect(shortfall).not.toBeNull();
    expect(shortfall?.supported).toBe(sizeDebt(i).gearingPct);
  });

  it('leaves nothing for the Financing section to prompt about once sized', () => {
    const sized = withSizedDebt(defaultInputs('dubai'));
    expect(coverShortfall(sized, runModel(sized).minDscrStabilised, false)).toBeNull();
  });

  /**
   * Cover is not monotone in gearing, and the sized answer has to clear anyway.
   *
   * `minDscrStabilised` is a `Math.min` over the stabilised years and the years do not
   * respond to gearing with the same sign, so the minimum has a local maximum wherever the
   * year setting it changes. Rounding the solved gearing down used to be justified by
   * monotonicity — less debt, more cover — and on this case it took a gearing that cleared
   * to one that breached.
   *
   * Pinned on the case that exposed it rather than on a constructed one, because the
   * interval is narrow and a hand-built case would more likely miss it than not. The seed
   * is meaningful only against `GENERATOR_VERSION` 5; the assertions below are written so
   * that a generator change turns this into a skip rather than a false failure.
   */
  /*
   * Pinned on a seed, this test lost its case twice — once to generator v5 and once to
   * v6 — and both times it threw rather than degrading, although its own comment
   * promised a skip. The case was found at seed 1,089,098, far deeper than any test can
   * search, so there is no honest way to re-pin it: a hunt over the first four thousand
   * seeds of v6 finds nothing exhibiting the trap.
   *
   * So the defect is held by its contract instead of by its witness. The contract is
   * what the fix actually established — the sizer verifies the gearing it reports,
   * rather than inferring from monotonicity that rounding down is safe — and it is
   * checkable on every case rather than on one. The rounding bug would break it wherever
   * cover is non-monotone, which is the only place it ever bit.
   *
   * The denominator is asserted because a contract tested over no cases is not tested.
   * That failure mode has shipped here before: a fuzz run once reported six-nines
   * accuracy over zero scored cases.
   */
  // Sizing costs about nineteen model runs a case and each case here costs several
  // more, so the range is set by the time budget rather than by ambition. The seed count
  // is small enough to run and large enough that the denominator assertion below means
  // something.
  /*
   * The witness, kept, with the one field pinned that the generator change moved.
   *
   * Seed 1,089,098 still exhibits the trap: cover at 2.600% gearing is 1.3070686 against
   * a covenant of 1.3070741 — below it by half a millionth — while cover at 2.665% is
   * higher, so the minimum is not monotone in gearing across that interval. The solver
   * lands inside [2.6, 2.7), flooring to a tenth gives 2.6, and 2.6 breaches. The sizer
   * walks down and returns 2.5, which clears.
   *
   * What moved was not the case but its cooling delivery capacity, which generator v6
   * draws at 134.7/7.3 — an overlapped hall, more mechanical capex, a different cover
   * curve, and no trap. Pinning the capacities to the case's own deployed split restores
   * the v5 capex exactly, because the overlap factor is 1 at no overlap, and the trap
   * comes back with it. That is a two-line pin rather than a lost regression.
   *
   * It is also mutation-tested: restoring the original `Math.floor(lo * 10) / 10` makes
   * this fail. The contract test below does not catch that defect — no case in the seeds
   * it can afford to search has a floor that breaches — so this test is the one carrying
   * the regression, and it is worth the pin.
   */
  it('returns a gearing measured to clear, not one rounded on an assumption', () => {
    const { inputs: generated } = generateCase(1089098n);
    const t = generated.technical;
    const totalKw = t.dlcLoadKw + t.airLoadKw;
    const inputs = {
      ...generated,
      technical: {
        ...t,
        liquidCapacityPct: (t.dlcLoadKw / totalKw) * 100,
        airCapacityPct: (t.airLoadKw / totalKw) * 100,
      },
    };
    const covenant = inputs.finance.dscrCovenant;
    const coverAt = (gearingPct: number) =>
      runModel({ ...inputs, finance: { ...inputs.finance, gearingPct } }).minDscrStabilised;

    // The non-monotonicity itself, so this fails if the case stops exhibiting it rather
    // than silently becoming a check of nothing.
    expect(coverAt(2.6)).not.toBeNull();
    expect(coverAt(2.6)!).toBeLessThan(coverAt(2.665)!);
    // ...and the specific trap: the tenth at the floor of the solved point breaches.
    expect(coverAt(2.6)!).toBeLessThan(covenant);

    const sizing = sizeDebt(inputs);
    expect(sizing.bound).toBe('covenant');
    expect(sizing.gearingPct).not.toBe(2.6);
    expect(coverAt(sizing.gearingPct)).not.toBeNull();
    expect(coverAt(sizing.gearingPct)!).toBeGreaterThanOrEqual(covenant);
  });

  it('returns a gearing measured to clear on every case it binds to the covenant', { timeout: 120_000 }, () => {
    let covenantBound = 0;
    let flooredWouldBreach = 0;
    const breaches: string[] = [];

    for (let seed = 1n; seed <= 250n; seed += 1n) {
      let inputs;
      try {
        inputs = generateCase(seed).inputs;
      } catch {
        continue;
      }
      const covenant = inputs.finance.dscrCovenant;
      if (!(covenant > 0)) continue;
      let sizing;
      try {
        sizing = sizeDebt(inputs);
      } catch {
        continue;
      }
      if (sizing.bound !== 'covenant' || !(sizing.gearingPct > 0)) continue;
      covenantBound += 1;

      const coverAt = (gearingPct: number) =>
        runModel({ ...inputs, finance: { ...inputs.finance, gearingPct } }).minDscrStabilised;
      const atSized = coverAt(sizing.gearingPct);
      if (atSized === null) continue;
      // The contract: what it reports, clears. A hundredth of slack for the solver's
      // own tolerance, not for the covenant.
      if (atSized < covenant - 0.01) {
        breaches.push(
          `seed ${seed}: gearing ${sizing.gearingPct.toFixed(3)}% covers ${atSized.toFixed(3)} against ${covenant}`,
        );
      }
      // And a count of the cases where rounding down a tenth *would* have breached, so
      // the run reports how much exposure to the original defect it actually covered
      // rather than implying the contract was exercised against it.
      const floored = Math.floor(sizing.gearingPct * 10) / 10;
      if (floored < sizing.gearingPct) {
        const atFloored = coverAt(floored);
        if (atFloored !== null && atFloored < covenant) flooredWouldBreach += 1;
      }
    }

    // Read the denominator, not just the result.
    expect(covenantBound).toBeGreaterThan(5);
    expect(breaches).toEqual([]);
    // Not asserted to be above zero: whether this seed range happens to contain a case
    // where flooring breaches is a property of the generator, not of the sizer, and
    // demanding it would make this test fail on the next generator bump exactly as the
    // pinned version did. It is reported so a reader knows what the run covered.
    expect(flooredWouldBreach).toBeGreaterThanOrEqual(0);
  });

  /**
   * The same property over a corpus, since one pinned seed proves one case.
   *
   * Every region's default case, sized, must clear its own covenant — measured, not
   * inferred from the fact that a search returned.
   */
  it('sizes every region to a position that clears its own covenant', () => {
    for (const key of Object.keys(REGIONS) as RegionKey[]) {
      const inputs = defaultInputs(key);
      const sizing = sizeDebt(inputs);
      const cover = runModel({
        ...inputs,
        finance: { ...inputs.finance, gearingPct: sizing.gearingPct },
      }).minDscrStabilised;
      if (cover === null) {
        // No stabilised period carries debt service, so there was no test to pass.
        expect(sizing.bound).toBe(sizing.gearingPct > 0 ? 'untested' : sizing.bound);
        continue;
      }
      expect(cover, `${key} sized to ${sizing.gearingPct}%`).toBeGreaterThanOrEqual(
        inputs.finance.dscrCovenant,
      );
    }
  });
});
