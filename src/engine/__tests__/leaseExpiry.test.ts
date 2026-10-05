import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import {
  CONTRACTED_YIELD_TIGHTENING_PCT,
  exitValuation,
  leaseExpiryAt,
} from '../leaseExpiry';
import type { ModelInputs } from '../types';

const base = (edit: (i: ModelInputs) => void): ModelInputs => {
  const i = structuredClone(defaultInputs('dubai'));
  edit(i);
  return i;
};

describe('the lease book at a date', () => {
  it('reports no expiry for a rolling book, which is not the same as none left', () => {
    const rolling = leaseExpiryAt(base((i) => void (i.commercial.leaseTermYears = 0)), 10);
    expect(rolling.waleYears).toBeNull();
    expect(rolling.contractedPct).toBeNull();
  });

  it('counts a single-phase lease down year for year', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 15;
      i.technical.phases = 1;
      i.technical.phaseSpacingMonths = 0;
      i.technical.constructionMonths = 0;
    });
    // Let at year 0 for fifteen years: ten years in, five remain.
    expect(leaseExpiryAt(inputs, 10).waleYears).toBeCloseTo(5, 9);
    expect(leaseExpiryAt(inputs, 15).waleYears).toBeCloseTo(0, 9);
  });

  it('weights phases that start at their own commercial operation date', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 10;
      i.technical.phases = 2;
      i.technical.phaseSpacingMonths = 24;
      i.technical.constructionMonths = 0;
    });
    // Phase 1 runs 0-10 and has expired; phase 2 runs 2-12 and has two years left.
    const at10 = leaseExpiryAt(inputs, 10);
    expect(at10.waleYears).toBeCloseTo(2, 9);
    // And the average covers only the half of the book still let, which is the point
    // of reporting the two together.
    expect(at10.contractedPct).toBeCloseTo(50, 9);
  });

  it('reports zero rather than hiding a book where everything has expired', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 5;
      i.technical.phases = 1;
      i.technical.phaseSpacingMonths = 0;
      i.technical.constructionMonths = 0;
    });
    const gone = leaseExpiryAt(inputs, 20);
    expect(gone.waleYears).toBe(0);
    expect(gone.contractedPct).toBe(0);
  });
});

describe('what a buyer pays at the exit', () => {
  const EBITDA = 100;

  it('pays exactly the entered multiple when nothing is left to run', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 5;
      i.technical.phases = 1;
      i.technical.phaseSpacingMonths = 0;
      i.technical.constructionMonths = 0;
      i.finance.exitEbitdaMultiple = 18;
    });
    // Sold the day the last lease expires: the asset is wholly reversionary.
    const v = exitValuation(inputs, EBITDA, 5);
    expect(v.waleYears).toBeCloseTo(0, 9);
    expect(v.enterpriseValue).toBeCloseTo(EBITDA * 18, 6);
  });

  it('pays the entered multiple on a rolling book, which has no expiry to price', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 0;
      i.finance.exitEbitdaMultiple = 18;
    });
    const v = exitValuation(inputs, EBITDA, 10);
    expect(v.waleYears).toBeNull();
    expect(v.enterpriseValue).toBeCloseTo(EBITDA * 18, 6);
  });

  it('pays more for a longer unexpired term, and strictly monotonically', () => {
    const at = (term: number) =>
      exitValuation(
        base((i) => {
          i.commercial.leaseTermYears = term;
          i.technical.phases = 1;
          i.technical.phaseSpacingMonths = 0;
          i.technical.constructionMonths = 0;
          i.finance.exitEbitdaMultiple = 18;
        }),
        EBITDA,
        10,
      ).enterpriseValue;
    const values = [10, 12, 15, 20, 25, 30].map(at);
    for (let n = 1; n < values.length; n += 1) {
      expect(values[n]).toBeGreaterThan(values[n - 1]);
    }
    // And the shortest of them is the bare multiple, so the uplift is bounded below by
    // the behaviour this replaced rather than floating free of it.
    expect(values[0]).toBeCloseTo(EBITDA * 18, 6);
  });

  it('capitalises contracted income tighter than the reversion, by the stated spread', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 20;
      i.finance.exitEbitdaMultiple = 18;
    });
    const v = exitValuation(inputs, EBITDA, 10);
    expect(v.reversionaryYieldPct).toBeCloseTo(100 / 18, 9);
    expect(v.contractedYieldPct).toBeCloseTo(
      100 / 18 - CONTRACTED_YIELD_TIGHTENING_PCT,
      9,
    );
    expect(v.contractedYieldPct).toBeLessThan(v.reversionaryYieldPct);
  });

  it('keeps the contracted yield positive however tight the reversion is', () => {
    // A very high multiple drives the reversionary yield below the spread; capitalising
    // at zero or less would be an infinite price.
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 20;
      i.finance.exitEbitdaMultiple = 200;
    });
    const v = exitValuation(inputs, EBITDA, 10);
    expect(v.contractedYieldPct).toBeGreaterThan(0);
    expect(Number.isFinite(v.enterpriseValue)).toBe(true);
  });

  it('leaves a zero or absent multiple alone rather than inventing a price for it', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 20;
      i.finance.exitEbitdaMultiple = 0;
    });
    expect(exitValuation(inputs, EBITDA, 10).enterpriseValue).toBe(0);
  });

  it('scales with earnings, so the multiple means the same at any size', () => {
    const inputs = base((i) => {
      i.commercial.leaseTermYears = 20;
      i.finance.exitEbitdaMultiple = 18;
    });
    const one = exitValuation(inputs, 100, 10).enterpriseValue;
    const ten = exitValuation(inputs, 1000, 10).enterpriseValue;
    expect(ten).toBeCloseTo(one * 10, 6);
  });
});
