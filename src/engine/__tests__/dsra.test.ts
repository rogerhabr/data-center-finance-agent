import { describe, expect, it } from 'vitest';
import { runChecks } from '../checks';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import type { ModelInputs } from '../types';

/**
 * The debt service reserve account.
 *
 * A lender's reserve is a waterfall step, and where it sits in the waterfall is
 * the whole of its meaning: below CFADS, above distributions. Below CFADS
 * because a reserve is protection against a bad year, not evidence of a good
 * one — so it must never move DSCR. Above distributions because the first
 * revenue goes to the account rather than to the sponsor, which is exactly what
 * makes it bite on the equity return.
 */

const base = defaultInputs('dubai');
const clone = (mutate: (i: ModelInputs) => void): ModelInputs => {
  const copy: ModelInputs = JSON.parse(JSON.stringify(base));
  mutate(copy);
  return copy;
};
const withReserve = (months: number) =>
  runModel(clone((i) => (i.finance.dsraMonthsOfDebtService = months)));

describe('where the reserve sits in the waterfall', () => {
  const none = withReserve(0);
  const six = withReserve(6);

  it('does not touch DSCR', () => {
    // The reserve is funded out of cash that has already passed the DSCR test.
    // If any of these move, it has been taken out too early in the waterfall.
    expect(six.minDscr).toBeCloseTo(none.minDscr ?? 0, 9);
    expect(six.avgDscr).toBeCloseTo(none.avgDscr ?? 0, 9);
    six.periods.forEach((p, i) => {
      expect(p.cfads).toBeCloseTo(none.periods[i].cfads, 6);
      expect(p.debtService).toBeCloseTo(none.periods[i].debtService, 6);
    });
  });

  it('does not touch the project cash flow', () => {
    // Trapping cash is a financing arrangement, not an economic cost, so the
    // unlevered return cannot see it.
    six.periods.forEach((p, i) => {
      expect(p.projectCashFlow).toBeCloseTo(none.periods[i].projectCashFlow, 6);
    });
    expect(six.projectNpv).toBeCloseTo(none.projectNpv, 4);
    expect(six.projectIrrWithTvPct).toBeCloseTo(none.projectIrrWithTvPct ?? 0, 9);
  });

  it('does reach equity, and costs it something', () => {
    expect(six.peakDsraBalance).toBeGreaterThan(0);
    // Cash held back early and returned late is worth less. The reserve is
    // released at the exit, so the loss is timing rather than principal.
    expect(six.equityIrrWithTvPct!).toBeLessThan(none.equityIrrWithTvPct!);
  });
});

describe('filling and emptying', () => {
  const r = withReserve(6);

  it('holds six months of the next year of debt service', () => {
    for (let i = 0; i < r.periods.length - 1; i += 1) {
      const expected = (r.periods[i + 1].debtService * 6) / 12;
      expect(r.periods[i].dsraTarget).toBeCloseTo(expected, 6);
    }
  });

  it('empties in the final year, when nothing is left to secure', () => {
    const last = r.periods[r.periods.length - 1];
    expect(last.dsraTarget).toBe(0);
    expect(last.dsraBalance).toBeCloseTo(0, 6);
  });

  it('never holds more than the target, or less than nothing', () => {
    for (const p of r.periods) {
      expect(p.dsraBalance).toBeGreaterThanOrEqual(0);
      expect(p.dsraBalance).toBeLessThanOrEqual(p.dsraTarget + 1e-6);
    }
  });

  it('reconciles: every movement is a change in the balance', () => {
    let previous = 0;
    for (const p of r.periods) {
      expect(p.dsraMovement).toBeCloseTo(p.dsraBalance - previous, 6);
      previous = p.dsraBalance;
    }
  });

  it('traps the first revenue rather than distributing it', () => {
    const none = withReserve(0);
    // The first year the account is funded, equity receives less by exactly the
    // deposit — the sponsor's cash goes to the lender's account instead.
    const first = r.periods.findIndex((p) => p.dsraMovement > 1);
    expect(first).toBeGreaterThanOrEqual(0);
    expect(r.periods[first].equityCashFlow).toBeCloseTo(
      none.periods[first].equityCashFlow - r.periods[first].dsraMovement,
      6,
    );
  });

  it('returns the balance to equity at the exit', () => {
    const exitPeriod = r.periods[Math.round(base.finance.exitYear) - 1];
    const none = withReserve(0);
    expect(r.exitEquityValue - none.exitEquityValue).toBeCloseTo(exitPeriod.dsraBalance, 4);
  });

  it('scales with the months required, but only as far as cash allows', () => {
    const six = withReserve(6).peakDsraBalance;
    const twelve = withReserve(12).peakDsraBalance;
    expect(withReserve(0).peakDsraBalance).toBe(0);
    expect(twelve).toBeGreaterThan(six);
    // Not exactly double. The target doubles, but a reserve fed from operating
    // cash cannot be filled faster than the cash arrives, and by the time the
    // case can afford the larger balance the amortising debt has already pulled
    // the target down. Asking for twice the cover buys about 96% more of it.
    expect(twelve).toBeLessThanOrEqual(six * 2 + 1e-6);
    expect(twelve).toBeGreaterThan(six * 1.9);
  });
});

describe('the monthly series carries it too', () => {
  const r = withReserve(6);

  it('sums each year of monthly movements back to the annual figure', () => {
    const wholeYears = Math.floor(r.monthly.length / 12);
    for (let year = 1; year <= wholeYears; year += 1) {
      const sum = r.monthly
        .slice((year - 1) * 12, year * 12)
        .reduce((a, m) => a + m.dsraMovement, 0);
      expect(sum).toBeCloseTo(r.periods[year - 1].dsraMovement, 4);
    }
  });

  it('leaves the dated return lower than the same case with no reserve', () => {
    expect(r.equityReturnTiming.xirrPct!).toBeLessThan(
      withReserve(0).equityReturnTiming.xirrPct!,
    );
  });
});

describe('drawing on the reserve', () => {
  it('covers a debt service the year cannot, and says which year', () => {
    // Squeeze the income hard enough that a year of debt service outruns CFADS.
    const inputs = clone((i) => {
      i.finance.dsraMonthsOfDebtService = 12;
      i.commercial.priceUsdPerKwMonth = 62;
      i.finance.gearingPct = 85;
      i.finance.debtTenorYears = 8;
    });
    const r = runModel(inputs);
    const drew = r.periods.filter((p) => p.dsraDrawn > 0);
    expect(drew.length).toBeGreaterThan(0);
    expect(r.dsraDrawYears).toEqual(drew.map((p) => p.year));
    for (const p of drew) {
      // Never more than was there, and never more than the hole.
      expect(p.dsraDrawn).toBeLessThanOrEqual(p.debtService - p.cfads + 1e-6);
    }
    expect(runChecks(inputs, r).find((c) => c.id === 'dsra-funded')?.status).not.toBe('pass');
  });
});

describe('guidance', () => {
  it('passes a case whose reserve fills and is never drawn', () => {
    const inputs = clone((i) => (i.finance.dsraMonthsOfDebtService = 6));
    const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'dsra-funded');
    expect(check?.status).toBe('pass');
    expect(check?.value).toContain('6 months');
  });

  it('says nothing at all when the facility carries no reserve', () => {
    const inputs = clone((i) => (i.finance.dsraMonthsOfDebtService = 0));
    expect(
      runChecks(inputs, runModel(inputs)).find((c) => c.id === 'dsra-funded'),
    ).toBeUndefined();
  });

  it('does not call the lease-up ramp underfunded', () => {
    // The account fills out of operating cash, so it fills as the hall does.
    // Flagging that would be the DSCR-in-the-ramp mistake wearing a new hat.
    const inputs = clone((i) => {
      i.finance.dsraMonthsOfDebtService = 6;
      i.commercial.leaseUpMode = 'absorption';
      i.commercial.leaseUpMonths = 36;
      // A TEST FIXTURE rent, not a market figure. At the house 5N/4 arrangement the
      // seeded $165 leaves the reserve short even at run-rate (lowest cover 1.23x), which
      // is an economic result rather than the ramp behaviour this test is about; $180
      // gives a case that fills by run-rate, as the shipped case did at N+1.
      i.commercial.priceUsdPerKwMonth = 180;
    });
    const r = runModel(inputs);
    const rampYears = r.periods.filter((p) => p.year < r.stabilisedYear);
    // Some ramp year genuinely falls short of its target...
    expect(rampYears.some((p) => p.dsraBalance < p.dsraTarget - 1)).toBe(true);
    // ...and the case still passes, because it is full by run-rate.
    expect(r.dsraAlwaysFunded).toBe(true);
  });
});
