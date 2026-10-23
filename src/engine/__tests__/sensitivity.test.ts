import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import {
  applyAxis,
  defaultColumns,
  metricValue,
  runSensitivity,
  solveForTarget,
} from '../sensitivity.js';

const base = defaultInputs('dubai');

describe('axes', () => {
  it('applies each axis to the input it names', () => {
    expect(applyAxis(base, 'lease-price', 200).commercial.priceUsdPerKwMonth).toBe(200);
    expect(applyAxis(base, 'capex-index', 1.4).cost.regionalCostIndex).toBe(1.4);
    expect(applyAxis(base, 'interest-rate', 8).finance.interestRatePct).toBe(8);
    expect(applyAxis(base, 'exit-multiple', 12).finance.exitEbitdaMultiple).toBe(12);
    expect(applyAxis(base, 'gearing', 55).finance.gearingPct).toBe(55);
  });

  it('never leaves the exit outliving the lease term', () => {
    const withExit = { ...base, finance: { ...base.finance, exitYear: 10 } };
    const short = applyAxis(withExit, 'lease-term', 7);
    expect(short.commercial.leaseTermYears).toBe(7);
    // Valuing a vacant building would make every short-tenor column nonsense.
    expect(short.finance.exitYear).toBe(7);

    const long = applyAxis(withExit, 'lease-term', 15);
    expect(long.finance.exitYear).toBe(10);
    expect(long.technical.horizonYears).toBeGreaterThanOrEqual(15);
  });

  it('leaves a disabled exit disabled', () => {
    const noExit = { ...base, finance: { ...base.finance, exitYear: 0 } };
    expect(applyAxis(noExit, 'lease-term', 7).finance.exitYear).toBe(0);
  });

  it('does not mutate the inputs it is given', () => {
    const before = JSON.stringify(base);
    applyAxis(base, 'lease-price', 999);
    expect(JSON.stringify(base)).toBe(before);
  });
});

describe('grids', () => {
  it('returns one cell per column per row, and a base case', () => {
    const grid = runSensitivity(base, {
      metric: 'levered-with-tv',
      columnAxis: 'lease-price',
      columns: [150, 165, 180],
      rowAxis: 'lease-term',
      rows: [7, 10, 15],
    });
    expect(grid.rows).toHaveLength(3);
    for (const row of grid.rows) expect(row.cells).toHaveLength(3);
    expect(grid.base).toBeCloseTo(runModel(base).equityIrrWithTvPct as number, 9);
  });

  it('agrees cell by cell with running the model directly', () => {
    const columns = [150, 200];
    const rows = [8, 12];
    const grid = runSensitivity(base, {
      metric: 'unlevered-with-tv',
      columnAxis: 'lease-price',
      columns,
      rowAxis: 'lease-term',
      rows,
    });
    rows.forEach((term, r) => {
      columns.forEach((price, c) => {
        const direct = runModel(
          applyAxis(applyAxis(base, 'lease-term', term), 'lease-price', price),
        );
        expect(grid.rows[r].cells[c]).toBeCloseTo(direct.projectIrrWithTvPct as number, 9);
      });
    });
  });

  it('rises monotonically in price', () => {
    const grid = runSensitivity(base, {
      metric: 'levered-with-tv',
      columnAxis: 'lease-price',
      columns: [140, 160, 180, 200],
      rowAxis: 'lease-term',
      rows: [10],
    });
    const cells = grid.rows[0].cells as number[];
    for (let i = 1; i < cells.length; i += 1) expect(cells[i]).toBeGreaterThan(cells[i - 1]);
  });

  it('reads every metric off the same run', () => {
    const results = runModel(base);
    expect(metricValue(results, 'unlevered-no-tv')).toBe(results.projectIrrNoTvPct);
    expect(metricValue(results, 'unlevered-with-tv')).toBe(results.projectIrrWithTvPct);
    expect(metricValue(results, 'levered-no-tv')).toBe(results.equityIrrNoTvPct);
    expect(metricValue(results, 'levered-with-tv')).toBe(results.equityIrrWithTvPct);
    expect(metricValue(results, 'min-dscr')).toBe(results.minDscr);
    expect(metricValue(results, 'development-yield')).toBe(results.developmentYieldPct);
  });

  it('offers axis defaults derived from the case', () => {
    const prices = defaultColumns(base, 'lease-price');
    expect(prices.length).toBeGreaterThan(3);
    expect(Math.min(...prices)).toBeLessThan(base.commercial.priceUsdPerKwMonth!);
    expect(Math.max(...prices)).toBeGreaterThan(base.commercial.priceUsdPerKwMonth!);
    expect(defaultColumns(base, 'lease-term')).toContain(10);
  });
});

describe('break-even solver', () => {
  it('finds the price at which the metric hits the target', () => {
    const target = 18;
    const price = solveForTarget(base, 'lease-price', 'levered-with-tv', target, [50, 600]);
    expect(price).not.toBeNull();
    const achieved = runModel(applyAxis(base, 'lease-price', price as number))
      .equityIrrWithTvPct as number;
    expect(achieved).toBeCloseTo(target, 1);
  });

  it('returns null rather than a wrong answer when the target is out of range', () => {
    expect(solveForTarget(base, 'lease-price', 'levered-with-tv', 500, [50, 300])).toBeNull();
  });
});
