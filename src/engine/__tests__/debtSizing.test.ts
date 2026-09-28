import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import {
  MIN_DEFENSIBLE_DSCR_COVENANT,
  coverShortfall,
  gearingForCovenant,
} from '../debtSizing';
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
  it('is raised on the shipped reference case, which does not clear its own covenant', () => {
    // The finding that prompted this: 65% gearing, 1.11x against 1.30x.
    const s = shortfallFor(base);
    expect(s).not.toBeNull();
    expect(s!.current).toBe(65);
    expect(s!.cover).toBeCloseTo(1.11, 2);
    expect(s!.covenant).toBe(1.3);
    // And the remedy is a real number, below what was entered.
    expect(s!.supported).toBeLessThan(s!.current);
    expect(s!.supported).toBeCloseTo(56, 0);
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
   * And a recorded finding: the ceiling that expresses that intent cannot bind.
   *
   * Cover falls monotonically as gearing rises, so a structure that breaches at the
   * entered gearing breaches worse above it, and the search returns something lower
   * whatever ceiling it is handed. A mutation raising the ceiling to 95 changed no
   * answer. The property above still holds — it is just held by the monotonicity of
   * the model rather than by the ceiling.
   *
   * This pins that, so a change which broke the monotonicity is told the ceiling has
   * become the only thing stopping the section proposing more debt to fix too much.
   */
  it('records that the ceiling is held by monotonicity, not by itself', () => {
    let checked = 0;
    for (const gearing of [66, 70, 75, 80, 85]) {
      const inputs = at({ gearingPct: gearing });
      const s = shortfallFor(inputs);
      if (s === null) continue;
      checked += 1;
      // The fact the ceiling rests on: more gearing is never more cover.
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
