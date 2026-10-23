import { describe, expect, it } from 'vitest';
import { checkSummary, runChecks } from '../checks.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import type { CheckStatus } from '../types.js';

/**
 * A case with nothing in it must not report that anything is well.
 *
 * Measured 2026-10-23 on `blankInputs()` — no load, no priced BOQ, no debt:
 *
 *   projectNpv             0
 *   pass   dscr-covenant   The case is funded entirely by equity, so there is no cover to test.
 *   pass   reaches-stabilised  Contracted capacity reaches the stabilised target in year 1.
 *   pass   debt-repaid-in-horizon  The facility amortises to zero by year 0.
 *   ... sixteen of eighteen checks passing
 *
 * Two of those passes contradicted each other: `fws-air-delta` said "No air-side load to
 * reject" while `free-cooling` said "All heat is on the air side". Both were green.
 *
 * None of it is true, and none of it is false either — there was nothing to assess. The
 * engine already knew how to say so for a return: `projectIrrWithTvPct` and `minDscr` come
 * back null on this case. An NPV of zero is a valuation, and a covenant test that passes
 * because there is no debt is a covenant test that did not happen.
 *
 * This is the repository's own rule, from CLAUDE.md: "A missing measurement is not a
 * measurement of zero. No tariff means the energy cost is unknown, not $0. No BOQ means the
 * cost is unpriced, not free."
 */

const empty = () => withDerivedInputs(blankInputs());

/**
 * The checks a case with nothing in it can still answer honestly.
 *
 * These three ask whether the chosen redundancy supports the chosen tier, and a blank case
 * still carries a topology — 5N/4 electrical and N+1 mechanical. The question needs no
 * load, no cost and no debt, so it has a real answer and marking it untestable would be a
 * different lie from the one being fixed here.
 *
 * Everything else needs a quantity the case does not have.
 */
const TOPOLOGY_ONLY = new Set(['redundancy-vs-tier', 'tier-target', 'redundancy-balance']);

describe('a case with nothing in it', () => {
  const inputs = empty();
  const results = runModel(inputs);
  const checks = runChecks(inputs, results);

  /*
   * The denominator first. If `runChecks` ever returns nothing on this case, every
   * assertion below passes over an empty list and this file becomes decoration.
   */
  it('still produces checks to look at', () => {
    expect(checks.length).toBeGreaterThan(10);
  });

  it('passes only the checks a case with nothing in it can actually answer', () => {
    const passing = checks.filter((c) => c.status === 'pass').map((c) => c.id);
    const unexpected = passing.filter((id) => !TOPOLOGY_ONLY.has(id));
    const detail = checks.filter((c) => unexpected.includes(c.id)).map((c) => `${c.id}: ${c.detail}`);
    expect(
      unexpected,
      detail.length ? `these say the case is well when nothing was assessed:\n  ${detail.join('\n  ')}` : '',
    ).toEqual([]);
  });

  /*
   * The allowlist is not allowed to be a place things quietly go. Each entry must really
   * still pass, so a check that regresses to untestable cannot hide behind membership.
   */
  it('really does answer each of the ones it claims it can', () => {
    for (const id of TOPOLOGY_ONLY) {
      const c = checks.find((x) => x.id === id);
      expect(c, `${id} is allowlisted but runChecks did not produce it`).toBeDefined();
      expect(c!.status, `${id} is allowlisted as answerable`).toBe('pass');
    }
  });

  /*
   * And not by calling everything a failure either. A case nobody has filled in yet is not
   * a case that fails its covenants; a reader shown a page of red would start fixing
   * problems that do not exist.
   */
  it('reports no check as failing either', () => {
    const failing = checks.filter((c) => c.status === 'fail');
    expect(failing.map((c) => c.id)).toEqual([]);
  });

  it('marks everything else untestable rather than inventing a verdict', () => {
    for (const c of checks) {
      if (TOPOLOGY_ONLY.has(c.id)) continue;
      expect(c.status, `${c.id} — ${c.detail}`).toBe('untestable');
    }
  });

  /** A status is not an explanation. Each one has to say what was missing. */
  it('gives a reason for each, naming what the case does not have', () => {
    for (const c of checks) {
      expect(c.detail.length, `${c.id} has no detail`).toBeGreaterThan(10);
    }
  });
});

describe('what a case with nothing in it is worth', () => {
  it('does not put a number on it', () => {
    const r = runModel(empty()) as unknown as Record<string, unknown>;
    // The returns already answer this way; the NPVs did not.
    expect(r.projectIrrWithTvPct).toBeNull();
    expect(r.minDscr).toBeNull();
    expect(r.projectNpv, 'an unpriced case is not worth zero, it is unvalued').toBeNull();
  });

  /*
   * The control, and the reason the assertion above is not simply "null is always fine": a
   * real case must still produce a number, or this would be satisfied by an engine that
   * never valued anything.
   */
  it('still values a case that has something in it', () => {
    const r = runModel(withDerivedInputs(defaultInputs('dubai'))) as unknown as Record<string, unknown>;
    expect(typeof r.projectNpv).toBe('number');
  });
});

describe('the summary over a set of checks', () => {
  const of = (...statuses: CheckStatus[]) =>
    statuses.map((status, i) => ({ id: `c${i}`, label: `c${i}`, status, value: '', detail: '' }));

  /*
   * Reached by a direct call rather than through `blankInputs()`, which still answers its
   * three topology checks and so never has nothing at all. A mutation dropping this fell
   * through every case-level test for exactly that reason.
   */
  it('does not call a verdict pass when nothing passed', () => {
    expect(checkSummary(of('untestable', 'untestable')).verdict).toBe('untestable');
  });

  it('still prefers a failure, then a warning, then a pass', () => {
    expect(checkSummary(of('untestable', 'pass', 'warn', 'fail')).verdict).toBe('fail');
    expect(checkSummary(of('untestable', 'pass', 'warn')).verdict).toBe('warn');
    expect(checkSummary(of('untestable', 'pass')).verdict).toBe('pass');
  });

  /** The counts have to add up, or a panel can report "0 failing" over an unassessed case. */
  it('counts every check exactly once', () => {
    const s = checkSummary(of('pass', 'warn', 'fail', 'untestable', 'untestable'));
    expect(s.pass + s.warn + s.fail + s.untestable).toBe(5);
    expect(s.untestable).toBe(2);
  });
});
