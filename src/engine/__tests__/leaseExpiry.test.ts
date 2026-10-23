import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { runChecks } from '../checks.js';
import { generateCase } from '../fuzz/generate.js';
import {
  CONTRACTED_YIELD_TIGHTENING_PCT,
  exitValuation,
  leaseExpiryAt,
  leaseExpiryDates,
  termToCoverYear,
} from '../leaseExpiry.js';
import type { ModelInputs } from '../types.js';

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

/*
 * Dates, not durations.
 *
 * A lease does not start when the model does; it starts when its phase is handed over.
 * Three places got this wrong in the same way — the advice reported `leaseTermYears` as
 * the year of expiry and tested it against the horizon, the `lease-term-vs-exit` check
 * tested it against the exit year, and `results.leaseExpiryYear` answered "the first year
 * carrying no contracted capacity", which during a long build is a year before anything
 * was let. These are the quantity all three now read.
 */
describe('when the leases actually expire', () => {
  it('has nothing to report on a rolling book', () => {
    expect(leaseExpiryDates(base((i) => void (i.commercial.leaseTermYears = 0)))).toBeNull();
  });

  it('runs each phase from its own handover, not from financial close', () => {
    const inputs = base((i) => {
      i.technical.constructionMonths = 22;
      i.technical.phases = 4;
      i.technical.phaseSpacingMonths = 9;
      i.commercial.leaseTermYears = 15;
    });
    const dates = leaseExpiryDates(inputs)!;
    // First COD at month 22, so the first lease ends at month 202.
    expect(dates.firstYear).toBeCloseTo(202 / 12, 9);
    // Last COD at month 22 + 3 x 9 = 49, so the last ends at month 229.
    expect(dates.lastYear).toBeCloseTo(229 / 12, 9);
    // The number the advice used to print as the year of expiry, wrong by nearly 4 years.
    expect(dates.lastYear).toBeGreaterThan(inputs.commercial.leaseTermYears + 4);
  });

  it('collapses to the term plus the build on a single phase', () => {
    const inputs = base((i) => {
      i.technical.constructionMonths = 24;
      i.technical.phases = 1;
      i.commercial.leaseTermYears = 10;
    });
    const dates = leaseExpiryDates(inputs)!;
    expect(dates.firstYear).toBeCloseTo(12, 9);
    expect(dates.lastYear).toBeCloseTo(12, 9);
  });

  it('counts the shortest term that keeps the last phase let to a date', () => {
    const inputs = base((i) => {
      i.technical.constructionMonths = 22;
      i.technical.phases = 4;
      i.technical.phaseSpacingMonths = 9;
    });
    // Last COD at month 49, so 25 - 49/12 = 20.92 years, rounded up.
    expect(termToCoverYear(inputs, 25)).toBe(21);
    // And it is shorter than the horizon, which is the point: recommending the horizon
    // asks for four years of term nobody needs.
    expect(termToCoverYear(inputs, 25)).toBeLessThan(25);
    // Applying it does carry the last phase past the date.
    const covered = { ...inputs, commercial: { ...inputs.commercial, leaseTermYears: 21 } };
    expect(leaseExpiryDates(covered)!.lastYear).toBeGreaterThanOrEqual(25);
  });

  it('never recommends a term below one year, however late the last handover', () => {
    const inputs = base((i) => {
      i.technical.constructionMonths = 60;
      i.technical.phases = 2;
      i.technical.phaseSpacingMonths = 24;
    });
    expect(termToCoverYear(inputs, 5)).toBe(1);
  });
});

/*
 * The defect that was reaching the screen, and the LLM audit through
 * api/_lib/audit.ts: `results.leaseExpiryYear` meant "the first annual period after year
 * 1 with no contracted capacity". During a build longer than a year nothing is contracted
 * yet, so it answered year 2 — before a single lease existed — and `lease-term-vs-exit`
 * printed "capacity rolls off in model year 2" for a building not yet built. It
 * disagreed with the real expiry on 918 of 1,801 generated cases carrying a lease. The
 * shipped Dubai default has a 22-month build and escaped it by one month, which is how it
 * survived this long.
 */
describe('the expiry year the model reports', () => {
  const expiry = (edit: (i: ModelInputs) => void) => {
    const inputs = withDerivedInputs(base(edit));
    return { inputs, year: runModel(inputs).leaseExpiryYear };
  };

  it('is never a year before the first lease was even signed', () => {
    const { inputs, year } = expiry((i) => {
      i.technical.constructionMonths = 36;
      i.technical.phases = 3;
      i.technical.phaseSpacingMonths = 22;
      i.commercial.leaseTermYears = 23;
      i.technical.horizonYears = 25;
    });
    const firstCod = inputs.technical.constructionMonths / 12;
    if (year !== null) expect(year).toBeGreaterThan(firstCod);
    // This case's last lease runs past the horizon, so nothing expires inside it.
    expect(year).toBeNull();
  });

  it('is the first wholly vacant year, after the last lease has ended', () => {
    const { inputs, year } = expiry((i) => {
      i.technical.constructionMonths = 22;
      i.technical.phases = 4;
      i.technical.phaseSpacingMonths = 9;
      i.commercial.leaseTermYears = 15;
      i.technical.horizonYears = 25;
    });
    const last = leaseExpiryDates(inputs)!.lastYear;
    expect(year).not.toBeNull();
    // The year begins after the last lease ended, and is the first that does.
    expect(year! - 1).toBeGreaterThanOrEqual(last);
    expect(year! - 2).toBeLessThan(last);
  });

  it('holds that invariant across the generated cases, not just a fixture', () => {
    let withLease = 0;
    for (let seed = 1n; seed <= 400n; seed += 1n) {
      const { inputs } = generateCase(seed);
      const dates = leaseExpiryDates(inputs);
      const year = runModel(inputs).leaseExpiryYear;
      if (dates === null) {
        // A rolling book never empties.
        expect(year, `seed ${seed}`).toBeNull();
        continue;
      }
      withLease += 1;
      if (year === null) {
        // Nothing expired inside the horizon, so the last lease must outlast it.
        expect(Math.ceil(dates.lastYear + 1), `seed ${seed}`).toBeGreaterThan(
          inputs.technical.horizonYears,
        );
      } else {
        // Never before the first handover — the whole shape of the old defect.
        expect(year, `seed ${seed}`).toBeGreaterThan(inputs.technical.constructionMonths / 12);
        expect(year - 1, `seed ${seed}`).toBeGreaterThanOrEqual(dates.lastYear);
      }
    }
    // Without a denominator this would pass on a sample containing no leases at all.
    expect(withLease, 'no generated case carried a lease, so nothing was checked').toBeGreaterThan(
      100,
    );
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

/*
 * The check that reports all this. It compared the term with the exit year — a duration
 * against a date — so it failed a 15-year lease exiting in year 18, where the last phase
 * actually runs to 19.1; and it called any such case "a vacant building", which overstates
 * a book with three of four phases still contracted.
 */
describe('the lease-runs-to-the-exit check', () => {
  const at = (lease: number, exitYear: number) => {
    const inputs = withDerivedInputs(
      base((i) => {
        i.commercial.leaseTermYears = lease;
        i.finance.exitYear = exitYear;
      }),
    );
    return runChecks(inputs, runModel(inputs)).find((c) => c.id === 'lease-term-vs-exit')!;
  };

  it('passes a book wholly let at the exit', () => {
    const c = at(15, 10);
    expect(c.status).toBe('pass');
    expect(c.value).toContain('100% let');
  });

  /*
   * The corrected case. The old check failed both of these on `15 < 18`; the lease runs
   * to 19.1, so part of the book is still contracted and the exit prices a reversion on
   * the rest — a different conversation from a vacant building.
   */
  it.each([
    [17, '75%'],
    [18, '50%'],
  ])('warns rather than fails when the book is partly rolled off at exit year %s', (exitYear, share) => {
    const c = at(15, exitYear as number);
    expect(c.status).toBe('warn');
    expect(c.value).toContain(share as string);
    expect(c.detail).toMatch(/has rolled off by the exit/);
  });

  it('fails only when every lease has gone', () => {
    const c = at(15, 20);
    expect(c.status).toBe('fail');
    expect(c.value).toContain('0% let');
    expect(c.detail).toMatch(/vacant building/);
  });

  it('reports the share and the term left, so the number is checkable', () => {
    // WALE is the quantity `exitValuation` prices the exit with, so the check and the
    // valuation cannot disagree about what the buyer is getting.
    const c = at(15, 17);
    const wale = leaseExpiryAt(
      withDerivedInputs(base((i) => void (i.commercial.leaseTermYears = 15))),
      17,
    ).waleYears!;
    expect(c.value).toContain(`WALE ${wale.toFixed(1)}y`);
  });

  it('passes with no exit modelled, because there is no exit to strike', () => {
    const c = at(15, 0);
    expect(c.status).toBe('pass');
    expect(c.value).toContain('no exit modelled');
  });
});

/*
 * The debt-tenor check, which was giving false reassurance rather than crying wolf.
 *
 * It compared `debtTenorYears` with `leaseTermYears`: two durations counted from
 * different starts. Amortisation begins after the LAST phase's COD — `year > codYear` in
 * model.ts — while each lease runs from its OWN phase's COD, so the bare comparison
 * flatters the debt. Measured across 1,801 generated cases carrying both a lease and
 * debt, it said `pass` on 198 of them (11.0%) where the facility actually matures after
 * the contracted income has begun to go, and it never once warned about a case that was
 * in fact fine. The direction is the point: this was the dangerous way round.
 */
describe('the debt-amortises-inside-the-lease check', () => {
  const at = (lease: number, tenor: number) => {
    const inputs = withDerivedInputs(
      base((i) => {
        i.commercial.leaseTermYears = lease;
        i.finance.debtTenorYears = tenor;
      }),
    );
    return runChecks(inputs, runModel(inputs)).find((c) => c.id === 'debt-tenor-vs-lease-term');
  };

  it('passes a facility repaid before the first lease expires', () => {
    const c = at(15, 11)!;
    expect(c.status).toBe('pass');
    expect(c.detail).toMatch(/fully contracted income/);
  });

  /*
   * The corrected cases. A 12-year tenor on a 15-year lease reads as comfortable on the
   * durations — and the facility matures in year 17, after the first phase's lease has
   * expired in 16.8.
   */
  it.each([12, 13, 14])('warns on a %s-year tenor the old comparison passed', (tenor) => {
    const c = at(15, tenor)!;
    expect(c.status).toBe('warn');
    // The old test: tenor <= term said this was fine.
    expect(tenor).toBeLessThanOrEqual(15);
  });

  it('distinguishes a tail that overlaps the roll-off from one that outlives it', () => {
    const tail = at(15, 13)!;
    expect(tail.detail).toMatch(/depend on space being re-let/);
    const outlives = at(15, 20)!;
    expect(outlives.detail).toMatch(/outlives the contracted income entirely/);
    // Both warn, but they are different credits and must not read alike.
    expect(tail.detail).not.toBe(outlives.detail);
  });

  it('reports both sides as dates, so the reader can judge the materiality', () => {
    const c = at(15, 14)!;
    expect(c.value).toMatch(/debt matures year 19/);
    expect(c.value).toMatch(/16\.8 to 19\.1/);
  });

  it('is absent on a rolling book, which has no term for debt to outlive', () => {
    expect(at(0, 12)).toBeUndefined();
  });

  /*
   * The property that makes the check meaningful at all: whatever the inputs, a `pass`
   * must mean the facility really is repaid before any capacity rolls off. Checked over
   * the generated cases rather than on fixtures, with a denominator.
   */
  it('never passes a case whose debt outlives any contracted income', () => {
    let passes = 0;
    for (let seed = 1n; seed <= 400n; seed += 1n) {
      const { inputs } = generateCase(seed);
      if (!(inputs.commercial.leaseTermYears > 0) || !(inputs.finance.debtTenorYears > 0)) continue;
      const results = runModel(inputs);
      const c = runChecks(inputs, results).find((x) => x.id === 'debt-tenor-vs-lease-term');
      if (c?.status !== 'pass') continue;
      passes += 1;
      const maturity =
        Math.ceil(results.architecture.finalCodMonth / 12) + inputs.finance.debtTenorYears;
      expect(maturity, `seed ${seed}`).toBeLessThanOrEqual(leaseExpiryDates(inputs)!.firstYear);
    }
    expect(passes, 'no case passed, so the invariant was never exercised').toBeGreaterThan(20);
  });
});
