import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults.js';
import { runSensitivity, type SensitivityRequest } from '../sensitivity.js';
import {
  PACK_AXES,
  PACK_METRICS,
  coherentAxisPairs,
  incoherenceReason,
  pairIsIncoherent,
  resolvePack,
  samples,
  standardPack,
} from '../sensitivityPack.js';

const inputs = defaultInputs('dubai');

const userGrid: SensitivityRequest = {
  metric: 'levered-with-tv',
  columnAxis: 'lease-price',
  columns: [95, 105, 110, 115, 120, 125, 130, 140],
  rowAxis: 'lease-term',
  rows: [5, 7, 10, 12, 15, 20],
};

describe('the pack covers the case rather than one slice of it', () => {
  it('carries the user’s own grid first, at its own resolution', () => {
    const { grids } = resolvePack(inputs, userGrid);
    expect(grids[0].columnAxis).toBe('lease-price');
    expect(grids[0].rowAxis).toBe('lease-term');
    // Not resampled down to the pack's five points.
    expect(grids[0].columns).toHaveLength(8);
    expect(grids[0].rows).toHaveLength(6);
  });

  it('runs every coherent pair against both the equity and the lender measure', () => {
    const requests = standardPack(inputs, userGrid);
    for (const metric of PACK_METRICS) {
      for (const [a, b] of coherentAxisPairs()) {
        const found = requests.some(
          (r) =>
            r.metric === metric &&
            ((r.columnAxis === a && r.rowAxis === b) || (r.columnAxis === b && r.rowAxis === a)),
        );
        expect(found, `${metric}: ${a} x ${b}`).toBe(true);
      }
    }
  });

  it('ships the same pair once, not once per place it appears', () => {
    const requests = standardPack(inputs, userGrid);
    const keys = requests.map(
      (r) => `${r.metric}|${[r.columnAxis, r.rowAxis].slice().sort().join('|')}`,
    );
    expect(new Set(keys).size).toBe(keys.length);
  });

  it('still covers everything with nothing selected in the app', () => {
    const { grids } = resolvePack(inputs);
    expect(grids.length).toBeGreaterThan(20);
  });
});

/**
 * Price and yield on cost are the same decision from opposite ends: one sets
 * the rate, the other derives it from the capex base. Crossing them means
 * whichever axis is applied second wins and the grid is flat along the other.
 */
describe('axes that cancel each other are never crossed', () => {
  it('knows the pair, and can say why', () => {
    expect(pairIsIncoherent('lease-price', 'yield-on-cost')).toBe(true);
    expect(pairIsIncoherent('yield-on-cost', 'lease-price')).toBe(true);
    expect(incoherenceReason('lease-price', 'yield-on-cost')).toContain('same decision');
    expect(pairIsIncoherent('lease-price', 'capex-index')).toBe(false);
  });

  it('is not a guess — crossing them really does produce one repeated row', () => {
    const grid = runSensitivity(inputs, {
      metric: 'levered-with-tv',
      columnAxis: 'lease-price',
      columns: [100, 110, 120, 130],
      rowAxis: 'yield-on-cost',
      rows: [9, 10, 11, 12],
    });
    const distinct = new Set(grid.rows.map((r) => JSON.stringify(r.cells)));
    expect(distinct.size).toBe(1);
  });

  it('never emits that pair, in either orientation', () => {
    for (const r of standardPack(inputs, userGrid)) {
      expect(pairIsIncoherent(r.columnAxis, r.rowAxis)).toBe(false);
    }
  });

  it('refuses it even when the user had it selected', () => {
    const bad: SensitivityRequest = {
      metric: 'levered-with-tv',
      columnAxis: 'lease-price',
      columns: [100, 120],
      rowAxis: 'yield-on-cost',
      rows: [9, 11],
    };
    const { grids } = resolvePack(inputs, bad);
    expect(
      grids.some((g) => pairIsIncoherent(g.columnAxis, g.rowAxis)),
    ).toBe(false);
  });
});

/**
 * The check that caught what reasoning did not: the exit multiple is a sale
 * proceed and never touches debt service, so it cannot move minimum DSCR. Five
 * such grids would have shipped as sensitivities that were one number printed
 * twenty-five times.
 */
describe('a grid that says nothing is not shipped', () => {
  const { grids, dropped } = resolvePack(inputs, userGrid);

  it('drops the exit multiple against minimum DSCR, and says why', () => {
    const exitDscr = dropped.filter(
      (d) =>
        d.metric === 'min-dscr' && (d.columnAxis === 'exit-multiple' || d.rowAxis === 'exit-multiple'),
    );
    expect(exitDscr.length).toBeGreaterThan(0);
    expect(exitDscr[0].why).toContain('does not move');
  });

  it('leaves no flat grid in what it does ship', () => {
    for (const g of grids) {
      const rowKeys = new Set(g.rows.map((r) => JSON.stringify(r.cells)));
      const colKeys = new Set(
        g.columns.map((_, c) => JSON.stringify(g.rows.map((r) => r.cells[c]))),
      );
      expect(rowKeys.size, `${g.metricLabel}: ${g.rowLabel} is dead`).toBeGreaterThan(1);
      expect(colKeys.size, `${g.metricLabel}: ${g.columnLabel} is dead`).toBeGreaterThan(1);
    }
  });

  it('accounts for every grid it set out to run', () => {
    expect(grids.length + dropped.length).toBe(standardPack(inputs, userGrid).length);
  });
});

describe('the pack stays a size Excel can carry', () => {
  it('samples long ladders down, keeping both ends', () => {
    const ladder = [1, 2, 3, 4, 5, 6, 7, 8];
    const s = samples(ladder, 5);
    expect(s).toHaveLength(5);
    expect(s[0]).toBe(1);
    expect(s[s.length - 1]).toBe(8);
    // Strictly increasing: a repeated point would be a duplicated grid column.
    expect(s.every((v, i) => i === 0 || v > s[i - 1])).toBe(true);
  });

  it('leaves a short ladder alone', () => {
    expect(samples([1, 2, 3], 5)).toEqual([1, 2, 3]);
  });

  it('keeps the whole pack inside a few thousand cells', () => {
    // Every cell is a full re-run of the model, in the export and again in
    // Excel. This is the number that decides whether the file is usable.
    const { grids } = resolvePack(inputs, userGrid);
    const cells = grids.reduce((a, g) => a + g.columns.length * g.rows.length, 0);
    expect(cells).toBeLessThan(2000);
  });

  it('crosses every axis the model exposes', () => {
    const used = new Set(coherentAxisPairs().flat());
    for (const axis of PACK_AXES) expect(used.has(axis), axis).toBe(true);
  });
});
