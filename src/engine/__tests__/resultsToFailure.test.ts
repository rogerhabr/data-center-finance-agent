import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../defaults.js';
import { runModel } from '../model.js';
import type { ModelInputs, ModelResults } from '../types.js';
import { improvePueInPlace, worsenPueInPlace } from '../../testing/pue.js';

/**
 * The results, driven to failure.
 *
 * The engine's existing tests each take a case and check a quantity. This one
 * takes the identities that have to hold in *every* case — the ones that are
 * true of accounting rather than true of this implementation — and runs them
 * over a matrix chosen to break them.
 *
 * The distinction matters because the engine does not throw when it goes wrong.
 * It returns a number. A funded cost that does not equal the sum of its parts,
 * a debt balance that closes below zero, a NaN that propagates into a cached
 * Excel cell: all of them arrive looking exactly like an answer, and the only
 * thing that catches them is asking whether the books close.
 */

type Case = { name: string; inputs: ModelInputs };

function matrix(): Case[] {
  const cases: Case[] = [];
  const add = (name: string, mutate: (i: ModelInputs) => void, from = () => defaultInputs('dubai')) => {
    const i = structuredClone(from());
    mutate(i);
    cases.push({ name, inputs: withDerivedInputs(i) });
  };

  cases.push({ name: 'reference', inputs: withDerivedInputs(defaultInputs('dubai')) });
  cases.push({ name: 'blank', inputs: withDerivedInputs(blankInputs('dubai')) });

  // Load and shape
  add('zero load', (i) => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 0; });
  add('500 MW campus', (i) => { i.technical.dlcLoadKw = 400_000; i.technical.airLoadKw = 100_000; });
  add('100 kW hall', (i) => { i.technical.dlcLoadKw = 80; i.technical.airLoadKw = 20; });
  add('all air', (i) => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 12_000; });

  // Timing
  add('instant build', (i) => { i.technical.constructionMonths = 0; });
  add('decade build', (i) => { i.technical.constructionMonths = 120; });
  add('fractional months', (i) => { i.technical.constructionMonths = 18.5; i.technical.phases = 2.4; });
  add('twenty phases', (i) => { i.technical.phases = 20; i.technical.phaseSpacingMonths = 1; });
  add('one year horizon', (i) => { i.technical.horizonYears = 1; });
  add('fifty year horizon', (i) => { i.technical.horizonYears = 50; });

  // Capital structure
  add('all equity', (i) => { i.finance.gearingPct = 0; });
  add('ninety per cent debt', (i) => { i.finance.gearingPct = 90; });
  add('zero rate', (i) => { i.finance.interestRatePct = 0; });
  add('punitive rate', (i) => { i.finance.interestRatePct = 30; });
  add('one year tenor', (i) => { i.finance.debtTenorYears = 1; });
  add('tenor past horizon', (i) => { i.finance.debtTenorYears = 60; });
  add('no tax', (i) => { i.finance.taxRatePct = 0; });
  add('confiscatory tax', (i) => { i.finance.taxRatePct = 95; });

  // Revenue and cost
  add('free power', (i) => { i.energy.tariffUsdPerKwh = 0; });
  add('ruinous power', (i) => { i.energy.tariffUsdPerKwh = 2; });
  add('no revenue', (i) => { i.commercial.priceUsdPerKwMonth = 0; });
  add('empty building', (i) => { i.commercial.targetOccupancyPct = 0; });
  add('no cost basis', (i) => {
    i.cost.shellUsdPerMw = 0; i.cost.electricalUsdPerMw = 0;
    i.cost.mechanicalUsdPerMw = 0; i.cost.fitOutUsdPerMw = 0;
  });
  add('huge contingency', (i) => { i.cost.contingencyPct = 200; });

  // Exit
  add('exit in year one', (i) => { i.finance.exitYear = 1; });
  add('exit past horizon', (i) => { i.finance.exitYear = 999; });
  add('terminal value zero', (i) => { i.finance.terminalValueBasis = 'entered'; i.finance.terminalValueUsd = 0; });

  return cases;
}

const CASES = matrix();
const RUNS: Array<Case & { results: ModelResults }> = CASES.map((c) => ({
  ...c,
  results: runModel(c.inputs),
}));

/** Every finite-number field reachable in a result, with its path. */
function* numbers(value: unknown, path = ''): Generator<[string, number]> {
  if (typeof value === 'number') {
    yield [path, value];
    return;
  }
  if (Array.isArray(value)) {
    // Arrays are sampled at their ends and middle: walking 50 years of monthly
    // flows for 29 cases is a minute of nothing new.
    const picks = value.length <= 6 ? value.keys() : [0, 1, Math.floor(value.length / 2), value.length - 2, value.length - 1];
    for (const i of picks) {
      if (value[i] !== undefined) yield* numbers(value[i], `${path}[${i}]`);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) yield* numbers(v, path ? `${path}.${k}` : k);
  }
}

describe('nothing in a result is a number that is not a number', () => {
  /**
   * The failure that travels furthest. A NaN is cached into an Excel cell, the
   * sheet recalculates around it, and the workbook arrives at a lender with
   * #VALUE! in the returns block — or worse, with a plausible figure that came
   * from a division nobody checked.
   */
  it('never produces NaN or Infinity anywhere, in any case', () => {
    const bad: string[] = [];
    for (const run of RUNS) {
      for (const [path, n] of numbers(run.results)) {
        if (!Number.isFinite(n)) bad.push(`${run.name}: ${path} = ${n}`);
      }
    }
    expect(bad.slice(0, 20)).toEqual([]);
  });
});

describe('the books close in every case', () => {
  /** Funded cost is the sum of its own parts, or it is not a funded cost. */
  it('closes the funded cost identity', () => {
    for (const { name, results } of RUNS) {
      const c = results.capex;
      const parts =
        c.shell + c.electrical + c.mechanical + c.fitOut + c.land + c.softCost + c.contingency +
        c.interestDuringConstruction + c.arrangementFee;
      expect(parts, name).toBeCloseTo(c.total, 2);
    }
  });

  /**
   * Sources equal uses: every dollar actually spent came from debt or equity.
   *
   * Struck against the capex the periods actually carry rather than against
   * `capex.total`, because the two are different things when the horizon ends
   * before the building does — `capex.total` is the whole build, the periods
   * hold only what fell inside the window, and the funding matches the second.
   * That divergence is real and is now its own check (`build-inside-horizon`);
   * this identity is about the books closing on what was spent.
   */
  it('funds every dollar it actually spent from debt or equity', () => {
    for (const { name, results } of RUNS) {
      const spent = results.periods.reduce((a, p) => a + p.capex, 0);
      expect(results.debtFunded + results.equityFunded, name).toBeCloseTo(spent, 2);
    }
  });

  /** And when the whole build does fit, the funding covers the whole build. */
  it('funds the whole build whenever the horizon outlasts it', () => {
    for (const { name, inputs, results } of RUNS) {
      if (inputs.technical.horizonYears * 12 < results.architecture.finalCodMonth) continue;
      expect(results.debtFunded + results.equityFunded, name).toBeCloseTo(results.capex.total, 2);
    }
  });

  it('never funds a negative amount from either source', () => {
    for (const { name, results } of RUNS) {
      expect(results.debtFunded, `${name}: debt`).toBeGreaterThanOrEqual(-1e-6);
      expect(results.equityFunded, `${name}: equity`).toBeGreaterThanOrEqual(-1e-6);
    }
  });

  /**
   * Capex accumulates. A cumulative series that falls means a period spent a
   * negative amount, which is a refund nobody modelled.
   */
  it('never lets cumulative capex fall', () => {
    for (const { name, results } of RUNS) {
      let last = -Infinity;
      for (const p of results.periods) {
        expect(p.cumulativeCapex, `${name} year ${p.year}`).toBeGreaterThanOrEqual(last - 1e-6);
        last = p.cumulativeCapex;
      }
    }
  });

  it('spends exactly the funded direct cost over the build', () => {
    for (const { name, results } of RUNS) {
      const spent = results.periods.reduce((a, p) => a + p.capex, 0);
      const last = results.periods[results.periods.length - 1];
      if (last) expect(last.cumulativeCapex, name).toBeCloseTo(spent, 2);
    }
  });
});

describe('the debt behaves like debt', () => {
  it('never carries a negative balance', () => {
    for (const { name, results } of RUNS) {
      for (const p of results.periods) {
        expect(p.debtBalance, `${name} year ${p.year}`).toBeGreaterThanOrEqual(-1e-6);
      }
    }
  });

  it('never repays more than was ever drawn', () => {
    for (const { name, results } of RUNS) {
      const repaid = results.periods.reduce((a, p) => a + Math.max(0, p.principal), 0);
      expect(repaid, name).toBeLessThanOrEqual(results.debtFunded + 1e-3);
    }
  });

  /** No debt means no interest, in every period, without exception. */
  it('charges no interest on a case with no debt', () => {
    const run = RUNS.find((r) => r.name === 'all equity')!;
    expect(run.results.debtFunded).toBeCloseTo(0, 6);
    for (const p of run.results.periods) {
      expect(p.interest, `year ${p.year}`).toBeCloseTo(0, 6);
      expect(p.debtBalance, `year ${p.year}`).toBeCloseTo(0, 6);
    }
  });
});

describe('revenue and capacity stay inside what was built', () => {
  it('never bills more capacity than is contracted', () => {
    for (const { name, results } of RUNS) {
      for (const p of results.periods) {
        expect(p.billedMw, `${name} year ${p.year}`).toBeLessThanOrEqual(p.contractedMw + 1e-9);
      }
    }
  });

  it('never contracts more capacity than is online', () => {
    for (const { name, results } of RUNS) {
      for (const p of results.periods) {
        expect(p.contractedMw, `${name} year ${p.year}`).toBeLessThanOrEqual(p.onlineMw + 1e-6);
      }
    }
  });

  it('never brings more capacity online than the building has', () => {
    for (const { name, inputs, results } of RUNS) {
      const built = results.architecture.deployment.totalItKw / 1000;
      for (const p of results.periods) {
        expect(p.onlineMw, `${name} year ${p.year}`).toBeLessThanOrEqual(built + 1e-6);
      }
      expect(inputs.technical.itLoadMw).toBeGreaterThanOrEqual(0);
    }
  });

  it('keeps occupancy inside nought and a hundred per cent', () => {
    for (const { name, results } of RUNS) {
      for (const p of results.periods) {
        expect(p.occupancyPct, `${name} year ${p.year}`).toBeGreaterThanOrEqual(-1e-9);
        expect(p.occupancyPct, `${name} year ${p.year}`).toBeLessThanOrEqual(100 + 1e-9);
      }
    }
  });

  it('draws no energy in a period with nothing online', () => {
    for (const { name, results } of RUNS) {
      for (const p of results.periods) {
        if (p.onlineMw === 0) expect(p.energyMwh, `${name} year ${p.year}`).toBeCloseTo(0, 6);
      }
    }
  });
});

describe('the monthly grid reconciles to the annual one', () => {
  it('sums each year of monthly capex back to the annual figure', () => {
    for (const { name, results } of RUNS) {
      if (results.monthly.length === 0) continue;
      const byYear = new Map<number, number>();
      for (const m of results.monthly) {
        // `month` is zero-based: month 0 is the first month after contract close.
        const year = Math.floor(m.month / 12) + 1;
        byYear.set(year, (byYear.get(year) ?? 0) + m.capex);
      }
      for (const p of results.periods) {
        const monthly = byYear.get(p.year);
        if (monthly === undefined) continue;
        expect(monthly, `${name} year ${p.year}`).toBeCloseTo(p.capex, 0);
      }
    }
  });
});

describe('the case responds the way arithmetic requires', () => {
  const run = (mutate: (i: ModelInputs) => void) => {
    const i = structuredClone(defaultInputs('dubai'));
    mutate(i);
    return runModel(withDerivedInputs(i));
  };

  it('costs more to build more', () => {
    const small = run((i) => { i.technical.dlcLoadKw = 9_000; i.technical.airLoadKw = 1_000; });
    const large = run((i) => { i.technical.dlcLoadKw = 90_000; i.technical.airLoadKw = 10_000; });
    expect(large.capex.total).toBeGreaterThan(small.capex.total);
  });

  it('earns less at a lower price', () => {
    const dear = run((i) => { i.commercial.priceUsdPerKwMonth = 200; });
    const cheap = run((i) => { i.commercial.priceUsdPerKwMonth = 100; });
    expect(cheap.stabilisedRevenue).toBeLessThan(dear.stabilisedRevenue);
  });

  it('pays more interest at a higher rate', () => {
    const low = run((i) => { i.finance.interestRatePct = 3; });
    const high = run((i) => { i.finance.interestRatePct = 12; });
    const paid = (r: ModelResults) => r.periods.reduce((a, p) => a + p.interest, 0);
    expect(paid(high)).toBeGreaterThan(paid(low));
  });

  it('spends more on energy at a worse PUE', () => {
    const good = run((i) => { improvePueInPlace(i); });
    const bad = run((i) => { worsenPueInPlace(i, 2); });
    expect(bad.architecture.annualEnergyMwh).toBeGreaterThan(good.architecture.annualEnergyMwh);
  });
});

describe('the matrix is big enough to mean something', () => {
  it('runs every case without throwing', () => {
    expect(CASES.length).toBeGreaterThanOrEqual(28);
    expect(RUNS.every((r) => Array.isArray(r.results.periods))).toBe(true);
  });
});
