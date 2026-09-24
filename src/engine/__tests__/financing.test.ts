import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import { criteriaSummary, runFinancing } from '../financing';
import type { ModelInputs } from '../types';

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
