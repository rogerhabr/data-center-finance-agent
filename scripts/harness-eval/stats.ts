/**
 * The bound a pass count supports, so a score is never printed as a bare rate.
 *
 * Exact Clopper–Pearson: the interval is the set of pass probabilities p for which the
 * observed count is not in either 2.5% tail of Binomial(n, p). Exact rather than a normal
 * approximation because the counts here are small and sit near 0 and n, which is exactly
 * where the approximations are worst. Solved by bisection on the binomial CDF; n is in the
 * hundreds at most, so the CDF is summed directly.
 */

function binomCdf(k: number, n: number, p: number): number {
  if (k < 0) return 0;
  if (k >= n) return 1;
  if (p <= 0) return 1;
  if (p >= 1) return 0;
  // Sum in log space term by term: C(n,i) p^i (1-p)^(n-i).
  let logTerm = n * Math.log1p(-p); // i = 0
  let sum = Math.exp(logTerm);
  for (let i = 1; i <= k; i += 1) {
    logTerm += Math.log((n - i + 1) / i) + Math.log(p) - Math.log1p(-p);
    sum += Math.exp(logTerm);
  }
  return Math.min(1, sum);
}

function bisect(f: (p: number) => number, target: number, increasing: boolean): number {
  let lo = 0;
  let hi = 1;
  for (let i = 0; i < 100; i += 1) {
    const mid = (lo + hi) / 2;
    const below = f(mid) < target;
    if (below === increasing) lo = mid;
    else hi = mid;
  }
  return (lo + hi) / 2;
}

/** Two-sided 95% interval on the pass probability, given `k` passes in `n` trials. */
export function clopperPearson(k: number, n: number, alpha = 0.05): { lo: number; hi: number } {
  if (!Number.isInteger(k) || !Number.isInteger(n) || n <= 0 || k < 0 || k > n) {
    throw new Error(`clopperPearson needs 0 <= k <= n, n > 0; got k=${k}, n=${n}.`);
  }
  // lo: P(X >= k | p) = alpha/2, i.e. 1 - cdf(k-1) = alpha/2. Increasing in p.
  const lo = k === 0 ? 0 : bisect((p) => 1 - binomCdf(k - 1, n, p), alpha / 2, true);
  // hi: P(X <= k | p) = alpha/2. Decreasing in p.
  const hi = k === n ? 1 : bisect((p) => binomCdf(k, n, p), alpha / 2, false);
  return { lo, hi };
}

/** "31/35 (89%, 95% CI 73%–97%)" — the count, its denominator and what it bounds. */
export function describeRate(k: number, n: number): string {
  if (n === 0) return '0/0 (nothing scored)';
  const { lo, hi } = clopperPearson(k, n);
  const pct = (x: number) => `${Math.round(x * 100)}%`;
  return `${k}/${n} (${pct(k / n)}, 95% CI ${pct(lo)}–${pct(hi)})`;
}
