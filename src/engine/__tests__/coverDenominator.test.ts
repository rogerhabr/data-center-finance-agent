import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { runFinancing } from '../financing.js';
import { hydrate } from '../../state.js';
import type { ModelInputs } from '../types.js';

/**
 * What the cover ratios divide by, and who decides.
 *
 * LLCR and PLCR are a present value of cash over debt outstanding, and lenders
 * do not all define "outstanding" the same way. The engine used to hold both
 * answers at once: `openingDebt` documented itself as last year's close and then
 * special-cased the first year to add that year's drawdown back. One quantity,
 * two definitions, and a workbook formula that agreed with neither consistently.
 *
 * It is now an input. `atPeriodStart` is the default because LLCR is an
 * operating-period covenant first tested at the first repayment date — while the
 * facility is still drawing there is no balance brought forward, so the honest
 * answer is no ratio rather than an invented one.
 */

/** The cover series lives on the financing position, not on the model results. */
const coverFor = (inputs: ModelInputs) => runFinancing(inputs, runModel(inputs)).cover;

const withBasis = (basis: ModelInputs['finance']['coverDenominator']): ModelInputs => {
  const base = defaultInputs('dubai');
  return withDerivedInputs({
    ...base,
    finance: { ...base.finance, coverDenominator: basis, gearingPct: 60 },
  });
};

describe('the default follows market practice', () => {
  it('defaults a new case to the balance brought forward', () => {
    expect(defaultInputs('dubai').finance.coverDenominator).toBe('atPeriodStart');
  });

  /**
   * The point of the default: a facility still drawing has nothing brought
   * forward, so there is no cover ratio to report. Reporting one would be
   * inventing cover for a loan that is not yet being repaid.
   */
  it('reports no cover in the first year, where nothing is brought forward', () => {
    const cover = coverFor(withBasis('atPeriodStart'));
    expect(cover[0].opening).toBe(0);
    expect(cover[0].llcr).toBeNull();
    expect(cover[0].plcr).toBeNull();
  });

  it('reports cover once the facility is outstanding', () => {
    const first = coverFor(withBasis('atPeriodStart')).find((c) => c.llcr !== null);
    expect(first, 'no year ever reports a cover ratio').toBeDefined();
    expect(first!.opening).toBeGreaterThan(0);
  });
});

describe('the other basis is available and does what it says', () => {
  it('adds the first year drawdown back, so year one carries a ratio', () => {
    const inputs = withBasis('includingDrawdown');
    const periods = runModel(inputs).periods;
    const atStart = coverFor(withBasis('atPeriodStart'));
    const including = coverFor(inputs);

    expect(including[0].opening).toBeGreaterThan(atStart[0].opening);
    // And that difference is exactly the year's drawdown, not an arbitrary shift.
    expect(including[0].opening).toBeCloseTo(periods[0].debtBalance + periods[0].principal, 6);
  });

  /** Later years are the same under either basis — only the drawdown year moves. */
  it('changes nothing after the first year', () => {
    const atStart = coverFor(withBasis('atPeriodStart'));
    const including = coverFor(withBasis('includingDrawdown'));
    for (let i = 1; i < atStart.length; i += 1) {
      expect(including[i].opening, `year ${i + 1}`).toBeCloseTo(atStart[i].opening, 6);
    }
  });
});

describe('an existing saved case keeps the behaviour it was built with', () => {
  /**
   * Hydrating an older save to the new default would silently move its covenant
   * output, which is not a change to make on somebody's behalf while they are
   * not looking. A case saved before this input existed ran on the old special
   * case, so that is what it keeps until its owner chooses otherwise.
   */
  it('hydrates a case with no basis recorded to the old behaviour', () => {
    const base = defaultInputs('dubai') as unknown as Record<string, unknown>;
    const finance = { ...(base.finance as Record<string, unknown>) };
    delete finance.coverDenominator;
    const hydrated = hydrate({ ...base, finance } as unknown as ModelInputs);
    expect(hydrated.finance.coverDenominator).toBe('includingDrawdown');
  });

  it('leaves a recorded basis alone', () => {
    const inputs = withBasis('atPeriodStart');
    expect(hydrate(inputs).finance.coverDenominator).toBe('atPeriodStart');
  });
});
