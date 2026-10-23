import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { criteriaSummary, runFinancing } from '../financing.js';
import { generateCase } from '../fuzz/generate.js';
import { adviseInputs } from '../advice.js';
import type { ModelInputs } from '../types.js';

const at = (over: Partial<ModelInputs['finance']> = {}): ModelInputs => {
  const i = defaultInputs('dubai');
  return { ...i, finance: { ...i.finance, ...over } };
};

const base = at();
const position = runFinancing(base, runModel(base));

describe('the cover ratios', () => {
  /**
   * PLCR looks to the end of the project, LLCR only to the end of the loan, so
   * PLCR is measured over a window that contains LLCR's and can never be lower.
   *
   * This is the invariant that caught the first version: the loan schedule ran
   * seven years past the exit, so LLCR was measured over a *longer* window than
   * PLCR and came out higher in every single year. The facility is repaid out
   * of the sale, so the loan cannot outlive the project.
   */
  it('never puts PLCR below LLCR', () => {
    for (const y of position.cover) {
      if (y.llcr === null || y.plcr === null) continue;
      expect(y.plcr, `year ${y.year}`).toBeGreaterThanOrEqual(y.llcr - 1e-9);
    }
  });

  it('never lets the loan outlive the project', () => {
    expect(position.loanMaturityYear).toBeLessThanOrEqual(position.projectEndYear);
  });

  it('says when the sale is what repays the lender', () => {
    // The reference case amortises past its own exit, which is a refinancing
    // risk rather than a cover one and has to be reported as such.
    expect(position.scheduledMaturityYear).toBeGreaterThan(position.projectEndYear);
    expect(position.repaidAtExit).toBe(true);
    expect(position.reserveTailYears).toBe(0);
    const tail = position.criteria.find((c) => c.id === 'reserve-tail');
    expect(tail?.detail).toContain('repaid out of the sale');
  });

  it('reads ICR above DSCR, because principal is not in it', () => {
    for (const y of position.cover) {
      if (y.dscr === null || y.icr === null) continue;
      expect(y.icr, `year ${y.year}`).toBeGreaterThan(y.dscr);
    }
  });

  it('stops every ratio where the cash stops', () => {
    for (const y of position.cover) {
      if (y.year > position.projectEndYear) {
        expect(y.llcr, `LLCR year ${y.year}`).toBeNull();
        expect(y.plcr, `PLCR year ${y.year}`).toBeNull();
      }
    }
  });

  it('discounts at the debt rate, so a dearer facility covers worse', () => {
    const cheap = at({ interestRatePct: 4 });
    const dear = at({ interestRatePct: 12 });
    const a = runFinancing(cheap, runModel(cheap));
    const b = runFinancing(dear, runModel(dear));
    expect(a.llcrAtClose ?? 0).toBeGreaterThan(b.llcrAtClose ?? 0);
  });
});

describe('the structure measures', () => {
  it('weights debt life by principal, not by tenor', () => {
    // An amortiser has its money back sooner than its tenor says.
    expect(position.weightedAverageLifeYears).not.toBeNull();
    expect(position.weightedAverageLifeYears ?? 0).toBeLessThan(base.finance.debtTenorYears * 2);
    expect(position.weightedAverageLifeYears ?? 0).toBeGreaterThan(0);
  });

  it('measures gearing on funded cost as drawn', () => {
    const r = runModel(base);
    expect(position.gearingAchievedPct).toBeCloseTo((r.debtFunded / r.capex.total) * 100, 6);
  });
});

describe('an ungeared case', () => {
  const cash = at({ gearingPct: 0, debtTenorYears: 0 });
  const p = runFinancing(cash, runModel(cash));

  it('is not judged on cover it cannot have', () => {
    expect(p.ungeared).toBe(true);
    for (const id of ['dscr-covenant', 'icr', 'llcr', 'plcr']) {
      expect(p.criteria.find((c) => c.id === id)?.status, id).toBe('n/a');
    }
  });

  it('is still judged on its return', () => {
    const irr = p.criteria.find((c) => c.id === 'equity-irr');
    expect(irr?.status).not.toBe('n/a');
  });

  it('counts only what it actually tested', () => {
    const s = criteriaSummary(p.criteria);
    expect(s.tested).toBeLessThan(p.criteria.length);
    expect(s.tested).toBeGreaterThan(0);
  });
});

describe('the thresholds decide the verdict and nothing else', () => {
  it('changes no figure when a threshold moves', () => {
    const strict: ModelInputs = {
      ...base,
      criteria: { ...base.criteria, minIcr: 99, minLlcr: 99 },
    };
    const p = runFinancing(strict, runModel(strict));
    // Same numbers, different verdicts. A threshold is a policy about the case,
    // not a fact in it.
    expect(p.minIcr).toBeCloseTo(position.minIcr ?? 0, 9);
    expect(p.minLlcr).toBeCloseTo(position.minLlcr ?? 0, 9);
    expect(p.criteria.find((c) => c.id === 'icr')?.status).toBe('fail');
  });

  it('calls a hair over the line marginal rather than clear', () => {
    const value = position.minIcr ?? 0;
    const tight: ModelInputs = {
      ...base,
      criteria: { ...base.criteria, minIcr: value * 0.99 },
    };
    const p = runFinancing(tight, runModel(tight));
    expect(p.criteria.find((c) => c.id === 'icr')?.status).toBe('marginal');
  });

  it('will not test against a threshold nobody set', () => {
    const none: ModelInputs = { ...base, criteria: { ...base.criteria, minIcr: 0 } };
    const p = runFinancing(none, runModel(none));
    expect(p.criteria.find((c) => c.id === 'icr')?.status).toBe('n/a');
  });
});

/**
 * Peak gross debt, over every period rather than only the operating ones.
 *
 * The covenant describes itself as a ceiling on peak gross debt over stabilised
 * contracted EBITDA. The engine took its peak from COD onwards, which excludes
 * the construction drawdown — the point at which a project facility is by
 * definition at its largest. On a case whose facility was fully repaid before
 * the first COD that found no debt at all and returned `null`, so the criterion
 * reported "not applicable" while the workbook, taking its maximum over the
 * whole row, reported 45.19x against a 7.00x ceiling.
 *
 * This scans the generated corpus rather than pinning a seed, and it states how
 * many cases it actually exercised, because a scan that finds nothing passes
 * exactly like a scan that finds everything correct.
 */
describe('peak debt to EBITDA', () => {
  it('takes the peak over every period, including construction', () => {
    let scored = 0;
    let peaksBeforeCod = 0;
    const wrong: string[] = [];

    for (let s = 1n; s <= 400n; s += 1n) {
      const { seed, inputs } = generateCase(s);
      if (adviseInputs(inputs).some((a) => a.level === 'stop')) continue;
      scored += 1;
      const results = runModel(inputs);
      const codYear = Math.floor(inputs.technical.constructionMonths / 12) + 1;
      const overAll = Math.max(0, ...results.periods.map((p) => p.debtBalance));
      const fromCod = Math.max(
        0,
        ...results.periods.filter((p) => p.year >= codYear).map((p) => p.debtBalance),
      );
      if (overAll > fromCod * (1 + 1e-12)) peaksBeforeCod += 1;

      // The stabilised year's own earnings, which is what the criterion is
      // written against — not any year that happens to be profitable.
      const stabilisedEbitdaOf = (r: typeof results) =>
        r.periods[Math.max(0, r.stabilisedYear - 1)]?.ebitda ?? 0;

      if (results.peakDebtToEbitda === null) {
        // Only ever null for want of earnings to divide by, never for want of
        // debt: a facility drawn and repaid in construction still carries the
        // leverage it carried.
        if (overAll > 0 && stabilisedEbitdaOf(results) > 0) {
          wrong.push(`${seed} reported n/a with ${overAll.toExponential(2)} of debt`);
        }
        continue;
      }
      // The denominator read independently off the stabilised period, not
      // recovered from the answer — dividing the answer back out would make this
      // true whatever the numerator was.
      const stabilisedEbitda = stabilisedEbitdaOf(results);
      if (stabilisedEbitda <= 0) {
        wrong.push(`${seed} reported a ratio on ${stabilisedEbitda} of stabilised EBITDA`);
        continue;
      }
      const expected = overAll / stabilisedEbitda;
      if (Math.abs(results.peakDebtToEbitda - expected) > Math.abs(expected) * 1e-9 + 1e-12) {
        wrong.push(
          `${seed} reported ${results.peakDebtToEbitda} against ${expected} on the whole-row peak`,
        );
      }
    }

    // The denominator, printed. Without this the assertion below passes just as
    // happily on a scan where no case peaked in construction at all.
    expect(scored, 'no case was scored — the scan proved nothing').toBeGreaterThan(300);
    expect(
      peaksBeforeCod,
      `${scored} cases scored but none peaked before COD, so this scan cannot detect the filter coming back`,
    ).toBeGreaterThan(5);
    expect(wrong).toEqual([]);
  });

  it('reports null only when there are no stabilised earnings', () => {
    const geared = runModel(at({ gearingPct: 70 }));
    expect(geared.peakDebtToEbitda).not.toBeNull();

    // No debt at all: still a number, because zero leverage is a measurement.
    const ungeared = runModel(at({ gearingPct: 0 }));
    expect(ungeared.peakDebtToEbitda).toBe(0);
  });
});
