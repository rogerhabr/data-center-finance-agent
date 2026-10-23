import { describe, expect, it } from 'vitest';
import {
  annuityPayment,
  irr,
  monthsOnlineInYear,
  npv,
  paybackYears,
  billedMonths,
  committedMonths,
  rampMonthSum,
  straightLineCharge,
} from '../finance.js';

describe('npv', () => {
  it('discounts each period once', () => {
    expect(npv(0.1, [0, 110])).toBeCloseTo(100, 8);
    expect(npv(0.1, [-100, 110])).toBeCloseTo(0, 8);
  });

  it('is zero at the internal rate of return', () => {
    const flows = [-1000, 300, 400, 500];
    const rate = irr(flows);
    expect(rate).not.toBeNull();
    expect(npv(rate as number, flows)).toBeCloseTo(0, 6);
  });
});

describe('irr', () => {
  it('matches a hand-checked two-period case', () => {
    // -100 + 60/(1+r) + 60/(1+r)^2 = 0 -> r = 13.0662%
    expect(irr([-100, 60, 60]) as number).toBeCloseTo(0.130662, 5);
  });

  it('returns null when the sign never changes', () => {
    expect(irr([-100, -50, -20])).toBeNull();
    expect(irr([100, 50, 20])).toBeNull();
  });

  it('is unchanged by a leading zero period', () => {
    const a = irr([-500, 200, 200, 200]) as number;
    const b = irr([0, -500, 200, 200, 200]) as number;
    expect(b).toBeCloseTo(a, 8);
  });
});

describe('annuityPayment', () => {
  it('matches the Excel PMT convention', () => {
    // PMT(0.05, 10, -100000) = 12950.4575
    expect(annuityPayment(100_000, 0.05, 10)).toBeCloseTo(12_950.4575, 3);
  });

  it('amortises to zero over the tenor', () => {
    const principal = 1_000_000;
    const rate = 0.0725;
    const tenor = 12;
    const pmt = annuityPayment(principal, rate, tenor);
    let balance = principal;
    for (let i = 0; i < tenor; i += 1) {
      balance = balance + balance * rate - pmt;
    }
    expect(balance).toBeCloseTo(0, 4);
  });

  it('falls back to linear repayment at a zero rate', () => {
    expect(annuityPayment(1200, 0, 12)).toBe(100);
  });
});

describe('straightLineCharge', () => {
  it('charges each vintage over its own life only', () => {
    const additions = [0, 1000, 0, 500];
    expect(straightLineCharge(additions, 10, 1)).toBeCloseTo(100, 8);
    expect(straightLineCharge(additions, 10, 3)).toBeCloseTo(150, 8);
    expect(straightLineCharge(additions, 10, 11)).toBeCloseTo(50, 8);
    expect(straightLineCharge(additions, 10, 13)).toBeCloseTo(0, 8);
  });

  it('recovers exactly the amount placed in service', () => {
    const additions = [0, 900];
    let total = 0;
    for (let y = 1; y <= 40; y += 1) total += straightLineCharge(additions, 15, y);
    expect(total).toBeCloseTo(900, 6);
  });
});

describe('paybackYears', () => {
  it('interpolates inside the breakeven year', () => {
    expect(paybackYears([-100, 50, 50])).toBeCloseTo(2, 8);
    expect(paybackYears([-100, 50, 100])).toBeCloseTo(1.5, 8);
  });

  it('returns null when cumulative cash never turns', () => {
    expect(paybackYears([-100, 10, 10])).toBeNull();
  });
});

describe('monthsOnlineInYear', () => {
  it('clips the overlap to the calendar year', () => {
    expect(monthsOnlineInYear(0, 1)).toBe(12);
    expect(monthsOnlineInYear(22, 1)).toBe(0);
    expect(monthsOnlineInYear(22, 2)).toBe(2);
    expect(monthsOnlineInYear(22, 3)).toBe(12);
  });
});

describe('rampMonthSum', () => {
  const brute = (a: number, b: number, leaseUp: number) => {
    let sum = 0;
    for (let u = a; u <= b; u += 1) sum += Math.max(0, Math.min(1, u / Math.max(1, leaseUp)));
    return sum;
  };

  it('equals the month-by-month sum the model walks', () => {
    for (const leaseUp of [1, 3, 6, 12, 18, 24, 36]) {
      for (let cod = 0; cod <= 60; cod += 1) {
        for (let year = 1; year <= 8; year += 1) {
          const a = (year - 1) * 12 - cod + 1;
          const b = year * 12 - cod;
          expect(rampMonthSum(a, b, leaseUp)).toBeCloseTo(brute(a, b, leaseUp), 9);
        }
      }
    }
  });
});

describe('the lease window the workbook formulas close over', () => {
  // Same contract as rampMonthSum: these are the closed forms the generated
  // workbook carries as single cell formulas, and the model itself walks months
  // one at a time. A closed form nobody checks against the walk is one nobody
  // should trust, so the walk is the reference here too.
  //
  // `k` counts months since this phase's COD from 1, and the engine contracts a
  // month when `m >= cod` and `m < cod + termMonths` — that is, k in [1, term].
  const walk = (
    a: number,
    b: number,
    termMonths: number,
    leaseUp: number,
    basis: 'committed' | 'billed' | 'ramp',
  ) => {
    let sum = 0;
    for (let k = a; k <= b; k += 1) {
      if (k < 1 || k > termMonths) continue;
      if (basis === 'committed') sum += 1;
      else if (basis === 'billed') sum += k >= Math.max(0, leaseUp) + 1 ? 1 : 0;
      else sum += Math.max(0, Math.min(1, k / Math.max(1, leaseUp)));
    }
    return sum;
  };

  const sweep = (fn: (a: number, b: number, term: number, leaseUp: number) => void) => {
    for (const termYears of [0, 5, 10, 15, 25]) {
      const term = termYears > 0 ? termYears * 12 : Number.POSITIVE_INFINITY;
      for (const leaseUp of [0, 1, 3, 6, 12, 18, 24]) {
        for (let cod = 0; cod <= 48; cod += 1) {
          for (let year = 1; year <= 20; year += 1) {
            fn((year - 1) * 12 - cod + 1, year * 12 - cod, term, leaseUp);
          }
        }
      }
    }
  };

  it('counts committed months against the month walk, at every term', () => {
    sweep((a, b, term, leaseUp) => {
      expect(committedMonths(a, b, term)).toBeCloseTo(walk(a, b, term, leaseUp, 'committed'), 9);
    });
  });

  it('counts billed months against the month walk, at every term and concession', () => {
    sweep((a, b, term, leaseUp) => {
      expect(billedMonths(a, b, term, leaseUp)).toBeCloseTo(walk(a, b, term, leaseUp, 'billed'), 9);
    });
  });

  it('caps the absorption ramp at expiry', () => {
    sweep((a, b, term, leaseUp) => {
      expect(rampMonthSum(a, b, leaseUp, term)).toBeCloseTo(walk(a, b, term, leaseUp, 'ramp'), 9);
    });
  });

  it('bills no more than it commits, ever', () => {
    sweep((a, b, term, leaseUp) => {
      expect(billedMonths(a, b, term, leaseUp)).toBeLessThanOrEqual(committedMonths(a, b, term));
    });
  });

  it('leaves a rolling book unexpired for the whole horizon', () => {
    // Term zero has to behave exactly as the old uncapped form did, or every
    // model saved on a rolling book changes the day this ships.
    for (const leaseUp of [1, 3, 12, 24]) {
      for (let cod = 0; cod <= 36; cod += 1) {
        for (let year = 1; year <= 30; year += 1) {
          const a = (year - 1) * 12 - cod + 1;
          const b = year * 12 - cod;
          expect(rampMonthSum(a, b, leaseUp, Number.POSITIVE_INFINITY)).toBeCloseTo(
            rampMonthSum(a, b, leaseUp),
            9,
          );
        }
      }
    }
  });
});
