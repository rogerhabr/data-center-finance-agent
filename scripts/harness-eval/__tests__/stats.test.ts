import { describe, expect, it } from 'vitest';
import { clopperPearson, describeRate } from '../stats.js';

/**
 * Pinned to closed forms and to published values, so the interval is checkable by hand.
 *
 * At the edges Clopper–Pearson has a closed form: k = n gives lo = (alpha/2)^(1/n), and
 * k = 0 gives hi = 1 - (alpha/2)^(1/n). In the interior, k = 5 of n = 10 is the textbook
 * case: [0.1871, 0.8129].
 */
describe('clopperPearson', () => {
  it('matches the closed form at k = n', () => {
    for (const n of [1, 9, 35, 105]) {
      const { lo, hi } = clopperPearson(n, n);
      expect(lo).toBeCloseTo(0.025 ** (1 / n), 9);
      expect(hi).toBe(1);
    }
  });

  it('matches the closed form at k = 0', () => {
    for (const n of [1, 9, 35, 105]) {
      const { lo, hi } = clopperPearson(0, n);
      expect(lo).toBe(0);
      expect(hi).toBeCloseTo(1 - 0.025 ** (1 / n), 9);
    }
  });

  it('matches the textbook interior case, 5 of 10', () => {
    const { lo, hi } = clopperPearson(5, 10);
    expect(lo).toBeCloseTo(0.1871, 4);
    expect(hi).toBeCloseTo(0.8129, 4);
  });

  it('is symmetric: k of n mirrors n-k of n', () => {
    const a = clopperPearson(7, 35);
    const b = clopperPearson(28, 35);
    expect(a.lo).toBeCloseTo(1 - b.hi, 9);
    expect(a.hi).toBeCloseTo(1 - b.lo, 9);
  });

  it('narrows as n grows at the same rate', () => {
    const small = clopperPearson(9, 10);
    const large = clopperPearson(90, 100);
    expect(large.hi - large.lo).toBeLessThan(small.hi - small.lo);
  });

  it('refuses an impossible count rather than returning an interval', () => {
    expect(() => clopperPearson(4, 3)).toThrow();
    expect(() => clopperPearson(0, 0)).toThrow();
    expect(() => clopperPearson(1.5, 3)).toThrow();
  });
});

describe('describeRate', () => {
  it('always prints the denominator, and says so when there is nothing to score', () => {
    expect(describeRate(5, 10)).toBe('5/10 (50%, 95% CI 19%–81%)');
    expect(describeRate(0, 0)).toBe('0/0 (nothing scored)');
  });
});
