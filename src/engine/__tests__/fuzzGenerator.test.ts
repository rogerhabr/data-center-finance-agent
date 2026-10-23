import { describe, expect, it } from 'vitest';
import { GENERATOR_VERSION, generateCase } from '../fuzz/generate.js';
import { INVARIANTS, checkInvariants } from '../fuzz/invariants.js';
import { SIZING_INVARIANTS, checkSizing } from '../fuzz/sizingInvariants.js';
import { defaultCriteria, runFinancing } from '../financing.js';
import { sizeDebt, withSizedDebt } from '../debtSizing.js';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { adviseInputs } from '../advice.js';
import type { CriteriaInputs, ModelInputs } from '../types.js';

/**
 * What the corpus actually varies.
 *
 * The covenant package was fixed on every generated case for the whole life of the
 * campaign: `blankInputs` fills `criteria` from `defaultCriteria()` and the generator
 * never touched it, so 3.2M cases tested every threshold in the set at exactly one
 * value. The failure that hides there is any behaviour that depends on a threshold's
 * value rather than on the comparison — a cap silently clamped at its own default, a
 * zero treated as a default instead of as "no covenant". Measured: three such bugs
 * are caught in 0 of 6,000 cases with the criteria fixed, and in 235, 85 and 842 with
 * them varied.
 */
describe('the fuzz generator varies the covenant package', () => {
  const CASES = 1200;
  const drawn = (() => {
    const seen = new Map<string, Set<number>>();
    for (let seed = 1n; seed <= BigInt(CASES); seed += 1n) {
      const { criteria } = generateCase(seed).inputs;
      for (const [k, v] of Object.entries(criteria)) {
        if (!seen.has(k)) seen.set(k, new Set());
        seen.get(k)!.add(v as number);
      }
    }
    return seen;
  })();

  /*
   * Driven off the shape of CriteriaInputs rather than a list written here, so that
   * adding a covenant without teaching the generator to draw it fails this test
   * instead of quietly shipping one more threshold pinned at its default.
   */
  const fields = Object.keys(defaultCriteria()) as (keyof CriteriaInputs)[];

  it('covers every field of the criteria set, with none left at one value', () => {
    expect(fields.length).toBeGreaterThan(0);
    for (const field of fields) {
      const values = drawn.get(field);
      expect(values, `${field} is never drawn by the generator`).toBeDefined();
      expect(values!.size, `${field} is drawn but never varied`).toBeGreaterThan(1);
    }
  });

  it('draws zero for every threshold, which is how the model says there is no covenant', () => {
    // `judge` returns n/a for a threshold at or below zero. Before this the branch was
    // unreachable for the criteria whose applicability is hardcoded true.
    for (const field of fields) {
      expect([...(drawn.get(field) ?? [])], `${field} never reaches zero`).toContain(0);
    }
  });

  it('keeps every threshold inside a range a lender would recognise', () => {
    for (const field of fields) {
      for (const v of drawn.get(field) ?? []) {
        expect(v, `${field} drew ${v}`).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(v), `${field} drew ${v}`).toBe(true);
      }
    }
    // Ratios and years stay in single or low double digits; only the two percentages
    // and the leverage cap go higher, and none of them is unbounded.
    for (const v of drawn.get('lockupDscr') ?? []) expect(v).toBeLessThanOrEqual(2);
    for (const v of drawn.get('maxGearingPct') ?? []) expect(v).toBeLessThanOrEqual(95);
    for (const v of drawn.get('maxDebtToEbitda') ?? []) expect(v).toBeLessThanOrEqual(15);
  });

  it('gives the same case for the same seed, criteria included', () => {
    const a = generateCase(4242n).inputs.criteria;
    const b = generateCase(4242n).inputs.criteria;
    expect(a).toEqual(b);
    expect(generateCase(4243n).inputs.criteria).not.toEqual(a);
  });

  it('carries a generator version, because a seed means nothing without one', () => {
    expect(GENERATOR_VERSION).toBeGreaterThanOrEqual(5);
    expect(generateCase(7n).seed).toBe(`v${GENERATOR_VERSION}/7`);
  });
});

/**
 * The covenant invariants must be silent on a case that is right.
 *
 * The campaign's whole value rests on this: an invariant that fires on correct
 * behaviour turns a clean run into noise and trains the reader to ignore the report.
 * Checked on cases built to be sound, not on generated ones, so a failure here is
 * unambiguous.
 */
describe('the covenant invariants are quiet on a sound case', () => {
  it('finds nothing on a sized reference case, in every region', () => {
    for (const region of ['dubai', 'kuwait-city', 'singapore', 'salalah', 'dublin'] as const) {
      const inputs = withSizedDebt(defaultInputs(region));
      const violations = checkInvariants(inputs, runModel(inputs));
      expect(violations, `${region}: ${violations.map((v) => v.id + ' ' + v.detail).join('; ')}`).toEqual([]);
    }
  });

  /*
   * On the reference regions the gearing entered and the gearing struck on funded cost
   * agree to the last digit, so a check reading the wrong one of the two passes every
   * test built from `defaultInputs`. On generated cases they diverge by up to 67 points
   * — the funding requirement caps what is actually drawn — and that is where a check
   * confusing the entered percentage with the funded position becomes visible.
   */
  it('finds nothing on generated cases whose funded gearing is nothing like the entered figure', () => {
    let examined = 0;
    let widest = 0;
    for (let seed = 1n; seed <= 400n; seed += 1n) {
      const { inputs } = generateCase(seed);
      if (adviseInputs(inputs).some((a) => a.level === 'stop')) continue;
      const results = runModel(inputs);
      if (!(results.capex.total > 0)) continue;
      const funded = (results.debtFunded / results.capex.total) * 100;
      const gap = Math.abs(funded - inputs.finance.gearingPct);
      if (gap < 1) continue;
      examined += 1;
      widest = Math.max(widest, gap);
      const violations = checkInvariants(inputs, results);
      expect(
        violations,
        `${generateCase(seed).seed}: ${violations.map((v) => v.id + ' ' + v.detail).join('; ')}`,
      ).toEqual([]);
    }
    // Without these the test would pass by examining nothing at all.
    expect(examined, 'no case diverged, so nothing was actually tested').toBeGreaterThan(20);
    expect(widest, 'the divergence examined was trivial').toBeGreaterThan(10);
  });

  it('finds nothing on an all-equity case, where most covenants do not apply', () => {
    // The n/a paths, which are the ones an over-eager invariant would trip on.
    const d = defaultInputs('dubai');
    const ungeared = { ...d, finance: { ...d.finance, gearingPct: 0 } };
    expect(checkInvariants(ungeared, runModel(ungeared))).toEqual([]);
  });

  it('finds nothing on a case with no covenants set at all', () => {
    const d = defaultInputs('dubai');
    const zeroed = Object.fromEntries(
      (Object.keys(d.criteria) as (keyof CriteriaInputs)[]).map((k) => [k, 0]),
    ) as unknown as CriteriaInputs;
    const none = { ...d, criteria: zeroed };
    expect(checkInvariants(none, runModel(none))).toEqual([]);
  });
});

/**
 * That the checks are actually run.
 *
 * This is the hole the rest of the suite could not see. The covenant family was
 * unhooked from the checker by hand and every test stayed green, because each one
 * asserts the invariants find nothing on a sound case — and a check that is not
 * running finds nothing very convincingly. The register exists so the wiring is a
 * fact about a value rather than a shape to be confirmed by eye.
 */
describe('the invariant register', () => {
  it('carries every covenant check, so none can be quietly unhooked', () => {
    const families = INVARIANTS.map((i) => i.family);
    for (const family of ['C1', 'C2', 'C3', 'C4', 'C5', 'C6']) {
      expect(families, `${family} is not in the register`).toContain(family);
    }
  });

  it('still carries the checks that were there before the covenants', () => {
    const families = INVARIANTS.map((i) => i.family);
    for (const family of ['A1', 'A4', 'A5', 'B3', 'B5', 'B7']) {
      expect(families, `${family} is not in the register`).toContain(family);
    }
  });

  it('names each family once, so a violation id points at one check', () => {
    const families = INVARIANTS.map((i) => i.family);
    expect(new Set(families).size).toBe(families.length);
  });

  it('calls every member of the register, not a prefix of it', () => {
    /*
     * The gap this closes: truncating the iteration to the first seventeen checks
     * dropped the whole covenant family and nothing noticed, because on a sound case
     * every check returns nothing and a sum of nothings has the same length either way.
     * Probes count calls rather than findings, which is the thing at issue.
     */
    const called: string[] = [];
    const probes = INVARIANTS.map((check) => ({
      family: check.family,
      run: () => {
        called.push(check.family);
        return [];
      },
    }));
    const inputs = withSizedDebt(defaultInputs('dubai'));
    checkInvariants(inputs, runModel(inputs), probes);
    expect(called).toEqual(INVARIANTS.map((c) => c.family));
    // The covenant family sits at the end, which is where a truncation loses it.
    expect(called).toContain('C6');
  });

  it('runs every member of the register, and nothing else', () => {
    const inputs = withSizedDebt(defaultInputs('dubai'));
    const results = runModel(inputs);
    const ran: string[] = [];
    const total = INVARIANTS.reduce((n, check) => {
      const found = check.run({
        inputs,
        results,
        position: () => runFinancing(inputs, results),
        criteria: () => runFinancing(inputs, results).criteria,
      });
      if (found.length) ran.push(check.family);
      return n + found.length;
    }, 0);
    // Sound case, so nothing should be found by anything — and the total the checker
    // returns has to equal the sum of what the register's members return.
    expect(ran, `families firing on a sound case: ${ran.join(' ')}`).toEqual([]);
    expect(checkInvariants(inputs, results).length).toBe(total);
  });

  it('strikes the covenant package once a case however many checks read it', () => {
    // Six covenant checks read the same position. Calling the register twice on one
    // case must not cost twelve runs of the financing.
    const inputs = withSizedDebt(defaultInputs('dubai'));
    const results = runModel(inputs);
    const first = checkInvariants(inputs, results);
    const second = checkInvariants(inputs, results);
    expect(second).toEqual(first);
    // A different case must not be handed the cached covenants of the previous one.
    const other = withSizedDebt(defaultInputs('singapore'));
    expect(checkInvariants(other, runModel(other))).toEqual([]);
  });
});

/**
 * The bounded sizing run.
 *
 * `sizeDebt` had no randomised coverage at all: it costs sixteen runs of the model per
 * case, so folding it into the main campaign would turn forty-six minutes into twelve
 * hours and would put two denominators into one rate. It gets a bounded run of its own,
 * and it earned it on the first 200 cases by falsifying a claim written into the source
 * — that the arm reading absent cover as clearing "never runs". It runs on about 14% of
 * generated cases, and it decides their answer.
 */
describe('the sizing invariant register', () => {
  it('carries every sizing check', () => {
    const families = SIZING_INVARIANTS.map((i) => i.family);
    for (const family of ['S1', 'S2', 'S3', 'S4', 'S5', 'S6', 'S7', 'S8']) {
      expect(families, `${family} is not in the register`).toContain(family);
    }
    expect(new Set(families).size).toBe(families.length);
  });

  it('calls every member, not a prefix of it', () => {
    const called: string[] = [];
    const probes = SIZING_INVARIANTS.map((check) => ({
      family: check.family,
      run: () => {
        called.push(check.family);
        return [];
      },
    }));
    checkSizing(withSizedDebt(defaultInputs('dubai')), probes);
    expect(called).toEqual(SIZING_INVARIANTS.map((c) => c.family));
    expect(called).toContain('S8');
  });

  it('finds nothing on the reference case, in every region', () => {
    for (const region of ['dubai', 'kuwait-city', 'singapore', 'salalah', 'dublin'] as const) {
      const found = checkSizing(defaultInputs(region));
      expect(found, `${region}: ${found.map((v) => v.id + ' ' + v.detail).join('; ')}`).toEqual([]);
    }
  });

  it('finds nothing on an already sized case, because sizing is a fact about the cash flow', () => {
    const found = checkSizing(withSizedDebt(defaultInputs('dubai')));
    expect(found).toEqual([]);
  });
});

/**
 * The label that came out of the falsified claim.
 *
 * A case with no stabilised period carrying debt service has no cover ratio, so its
 * covenant cannot be applied at all and the search returns the ceiling by default. That
 * used to be indistinguishable from a covenant tested and cleared, which let a case be
 * sized to 92% gearing on the strength of a measurement nobody could take.
 */
describe('a covenant that could not be tested says so', () => {
  const shortHorizon = (): ModelInputs => {
    const d = defaultInputs('dubai');
    // The debt outlives the model, so no period is both stabilised and servicing debt.
    return {
      ...d,
      technical: { ...d.technical, horizonYears: 2, constructionMonths: 22 },
      finance: { ...d.finance, debtTenorYears: 12, dscrCovenant: 1.3 },
    };
  };

  it('reports untested rather than a covenant that cleared', () => {
    const inputs = shortHorizon();
    const sized = sizeDebt(inputs);
    // The premise: there is genuinely no cover to test. Without this the case below
    // would prove nothing.
    const at = { ...inputs, finance: { ...inputs.finance, gearingPct: sized.gearingPct } };
    expect(runModel(at).minDscrStabilised).toBeNull();
    expect(sized.gearingPct).toBeGreaterThan(0);
    expect(sized.bound).toBe('untested');
    // And the covenant is real, so this is not the no-covenant case.
    expect(sized.covenant).toBeGreaterThan(0);
  });

  it('still reports a tested covenant as tested', () => {
    const sized = sizeDebt(defaultInputs('dubai'));
    expect(sized.bound).toBe('covenant');
  });

  it('does not claim untested when there is simply no covenant', () => {
    const d = defaultInputs('dubai');
    const sized = sizeDebt({ ...d, finance: { ...d.finance, dscrCovenant: 0 } });
    expect(sized.bound).toBe('ceiling');
  });

  it('passes its own invariants on an untestable case', () => {
    // S1 must not call it a breach and S8 must vouch for the label.
    expect(checkSizing(shortHorizon())).toEqual([]);
  });
});
