import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { effectiveAnnual, irr, xirr } from '../finance';
import { runModel, spendShape } from '../model';
import type { ModelInputs } from '../types';

/**
 * Timing. The annual grid books every flow at its year end, which is a fiction
 * during a build that draws monthly and a lease-up that fills monthly. These
 * tests hold the line that the monthly series is a *placement* of the annual
 * figures — never a different set of numbers — and that the three return
 * conventions disagree only in the way timing says they should.
 */

const base = defaultInputs('dubai');
const clone = (mutate: (i: ModelInputs) => void): ModelInputs => {
  const copy: ModelInputs = JSON.parse(JSON.stringify(base));
  mutate(copy);
  return copy;
};

describe('construction spend curve', () => {
  it('draws every funded dollar exactly once, on either curve', () => {
    for (const months of [1, 2, 7, 10, 22, 36]) {
      for (const curve of ['even', 'sCurve'] as const) {
        const shape = spendShape(months, curve);
        expect(shape).toHaveLength(months);
        expect(shape.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 12);
        expect(shape.every((v) => v >= 0)).toBe(true);
      }
    }
  });

  it('is flat when even and humped when S-curved', () => {
    const even = spendShape(10, 'even');
    expect(Math.max(...even) - Math.min(...even)).toBeCloseTo(0, 12);

    const s = spendShape(10, 'sCurve');
    // Peak in the middle, thin at both ends — a contractor's valuation profile.
    const peak = s.indexOf(Math.max(...s));
    expect(peak).toBeGreaterThanOrEqual(3);
    expect(peak).toBeLessThanOrEqual(6);
    expect(s[0]).toBeLessThan(s[peak]);
    expect(s[s.length - 1]).toBeLessThan(s[peak]);
    // Symmetric about the midpoint: the logistic is, and the renormalisation
    // must not break it.
    expect(s[0]).toBeCloseTo(s[s.length - 1], 12);
  });

  it('spends the same total either way, and defers it on the S-curve', () => {
    const flat = runModel(clone((i) => { i.technical.capexCurve = 'even'; }));
    const curved = runModel(clone((i) => { i.technical.capexCurve = 'sCurve'; }));

    const spend = (r: typeof flat) => r.monthly.reduce((a, m) => a + m.capex, 0);
    // Same money. The S-curve is a timing statement, not a cost statement — and
    // the base cost is identical, so any difference here is a leak.
    expect(spend(curved) / spend(flat)).toBeCloseTo(1, 6);

    // Weighted average month of spend is later under the S-curve, because the
    // front of the programme bills less than a flat line would.
    const centroid = (r: typeof flat) => {
      const total = spend(r);
      return r.monthly.reduce((a, m) => a + m.capex * m.month, 0) / total;
    };
    expect(centroid(curved)).toBeGreaterThan(centroid(flat));
  });
});

describe('monthly cash reconciles to the annual grid', () => {
  const r = runModel(base);

  it('produces one dated month per model month, in order', () => {
    expect(r.monthly.length).toBeGreaterThan(12);
    r.monthly.forEach((m, i) => {
      expect(m.month).toBe(i);
      expect(m.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    });
    const dates = r.monthly.map((m) => new Date(m.date).getTime());
    for (let i = 1; i < dates.length; i += 1) expect(dates[i]).toBeGreaterThan(dates[i - 1]);
  });

  it('dates each month on its true last day, so February is short', () => {
    const feb = r.monthly.find((m) => m.date.slice(5, 7) === '02');
    expect(feb).toBeDefined();
    expect(['28', '29']).toContain(feb!.date.slice(8, 10));
  });

  it('sums back to every annual line, to the cent', () => {
    // Only the years fully inside the published monthly series: the series is
    // truncated at the exit, so a partial final year would not reconcile.
    const wholeYears = Math.floor(r.monthly.length / 12);
    for (let year = 1; year <= wholeYears; year += 1) {
      const months = r.monthly.slice((year - 1) * 12, year * 12);
      const p = r.periods[year - 1];
      const sum = (pick: (m: (typeof months)[number]) => number) =>
        months.reduce((a, m) => a + pick(m), 0);

      expect(sum((m) => m.capex)).toBeCloseTo(p.capex, 4);
      expect(sum((m) => m.revenue)).toBeCloseTo(p.revenue, 4);
      expect(sum((m) => m.opex)).toBeCloseTo(p.opexTotal, 4);
      expect(sum((m) => m.tax)).toBeCloseTo(p.tax, 4);
      expect(sum((m) => m.debtService)).toBeCloseTo(p.debtService, 4);
      expect(sum((m) => m.debtDrawn)).toBeCloseTo(p.debtDrawn, 4);
      expect(sum((m) => m.sustainingCapex)).toBeCloseTo(p.sustainingCapex, 4);
      expect(sum((m) => m.workingCapitalOutflow)).toBeCloseTo(p.workingCapitalOutflow, 4);
      expect(sum((m) => m.financingFees)).toBeCloseTo(p.financingFees, 4);
    }
  });

  it('sums the equity and project cash flows back to the annual figures', () => {
    const wholeYears = Math.floor(r.monthly.length / 12);
    // The last month carries the exit proceeds, so stop short of the exit year.
    const exitYear = Math.round(base.finance.exitYear);
    for (let year = 1; year <= wholeYears; year += 1) {
      if (year === exitYear) continue;
      const months = r.monthly.slice((year - 1) * 12, year * 12);
      const p = r.periods[year - 1];
      expect(months.reduce((a, m) => a + m.equityCashFlow, 0)).toBeCloseTo(p.equityCashFlow, 4);
      expect(months.reduce((a, m) => a + m.projectCashFlow, 0)).toBeCloseTo(p.projectCashFlow, 4);
    }
  });

  it('places the exit proceeds in the last month, not the first of the year', () => {
    const last = r.monthly[r.monthly.length - 1];
    const exitYear = Math.round(base.finance.exitYear);
    expect(last.month).toBe(exitYear * 12 - 1);
    const rest = r.monthly.slice((exitYear - 1) * 12, r.monthly.length - 1);
    const operating = rest.reduce((a, m) => a + m.equityCashFlow, 0);
    expect(last.equityCashFlow - r.exitEquityValue + operating).toBeCloseTo(
      r.periods[exitYear - 1].equityCashFlow,
      3,
    );
  });
});

describe('the three return conventions', () => {
  const r = runModel(base);

  it('publishes all three for equity and for the project', () => {
    for (const t of [r.equityReturnTiming, r.projectReturnTiming]) {
      expect(t.annualPct).not.toBeNull();
      expect(t.monthlyEffectivePct).not.toBeNull();
      expect(t.xirrPct).not.toBeNull();
    }
    expect(r.equityReturnTiming.annualPct).toBeCloseTo(r.equityIrrWithTvPct!, 9);
    expect(r.projectReturnTiming.annualPct).toBeCloseTo(r.projectIrrWithTvPct!, 9);
  });

  it('agrees within a point or so — a timing refinement, not a different model', () => {
    const t = r.equityReturnTiming;
    expect(Math.abs(t.monthlyEffectivePct! - t.annualPct!)).toBeLessThan(4);
    // Monthly compounding and actual/365 dating are two ways of saying the same
    // thing, so these two must sit far closer to each other than either does to
    // the annual convention.
    expect(Math.abs(t.xirrPct! - t.monthlyEffectivePct!)).toBeLessThan(1);
  });

  it('is lower than the annual figure, because the cash goes out sooner', () => {
    // The annual grid books the whole construction draw at the end of year one.
    // Monthly booking moves most of it earlier, and earlier outflows cost return.
    expect(r.equityReturnTiming.monthlyEffectivePct!).toBeLessThan(
      r.equityReturnTiming.annualPct!,
    );
  });
});

describe('XIRR', () => {
  it('matches IRR when the dates are exactly one year apart', () => {
    const flows = [-1000, 300, 400, 500];
    const dates = flows.map((_, i) => new Date(Date.UTC(2030 + i, 0, 1)));
    const plain = irr(flows)!;
    const dated = xirr(flows, dates)!;
    // Not identical: XIRR is actual/365 and 2032 is a leap year, so the day
    // counts are 365, 731, 1096 rather than a clean 1, 2, 3.
    expect(dated).toBeCloseTo(plain, 3);
  });

  it('solves a hand-checkable case', () => {
    // Double your money in exactly one 365-day year: 100%.
    const dated = xirr(
      [-100, 200],
      [new Date(Date.UTC(2030, 0, 1)), new Date(Date.UTC(2030, 11, 32))],
    );
    expect(dated!).toBeCloseTo(1, 6);
  });

  it('refuses a series that never turns, rather than inventing a rate', () => {
    const dates = [new Date(Date.UTC(2030, 0, 1)), new Date(Date.UTC(2031, 0, 1))];
    expect(xirr([-100, -50], dates)).toBeNull();
    expect(xirr([100, 50], dates)).toBeNull();
    expect(xirr([-100], [dates[0]])).toBeNull();
    // Mismatched lengths are a caller error, not a rate of zero.
    expect(xirr([-100, 200], dates.slice(0, 1))).toBeNull();
  });

  it('compounds a periodic rate into an effective annual one', () => {
    expect(effectiveAnnual(0.01, 12)).toBeCloseTo(0.126825, 6);
    expect(effectiveAnnual(0, 12)).toBe(0);
  });
});

describe('depreciation life of zero', () => {
  it('charges nothing rather than dividing by zero', () => {
    const r = runModel(
      clone((i) => {
        i.finance.shellDepreciationYears = 0;
        i.finance.meDepreciationYears = 0;
      }),
    );
    for (const p of r.periods) {
      expect(Number.isFinite(p.depreciation)).toBe(true);
      expect(p.depreciation).toBe(0);
      expect(Number.isFinite(p.tax)).toBe(true);
    }
    expect(Number.isFinite(r.equityIrrWithTvPct ?? 0)).toBe(true);
  });

  it('is not what a blank model starts on', () => {
    // The bug OAJ found: a case built from the empty template inherited a zero
    // life, which reads as answered and is not.
    const blankFinance = defaultInputs('dubai').finance;
    expect(blankFinance.shellDepreciationYears).toBeGreaterThan(0);
    expect(blankFinance.meDepreciationYears).toBeGreaterThan(0);
  });
});
