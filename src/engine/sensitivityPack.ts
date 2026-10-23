import {
  AXIS_LABELS,
  METRIC_LABELS,
  applyAxis,
  defaultColumns,
  metricValue,
  runSensitivity,
  type SensitivityAxis,
  type SensitivityGrid,
  type SensitivityMetric,
  type SensitivityRequest,
} from './sensitivity.js';
import { runModel } from './model.js';
import type { ModelInputs } from './types.js';

/**
 * The full sensitivity pack the workbook ships.
 *
 * The app exports whichever single grid the user last had on screen, which is
 * one slice of a case that has seven flexible assumptions. A workbook that
 * leaves the room has to answer the questions nobody thought to ask before it
 * left, so it carries every coherent pair of axes against both the equity
 * measure and the lender's, plus the one-way move on every axis against every
 * metric, plus named combination scenarios.
 *
 * "Every coherent pair" is doing real work in that sentence — see below.
 */

export const PACK_AXES: SensitivityAxis[] = [
  'lease-price',
  'yield-on-cost',
  'lease-term',
  'capex-index',
  'interest-rate',
  'exit-multiple',
  'gearing',
];

/**
 * Axis pairs that cannot be crossed, because one silently cancels the other.
 *
 * Lease price and yield on cost are the same decision taken from opposite ends:
 * setting a price puts the case in `price` mode, setting a yield puts it in
 * `yield` mode and re-derives the rate from the capex base. Crossing them means
 * whichever axis is applied second wins, and the grid comes out perfectly flat
 * along the other one — eight identical rows presented as a sensitivity, which
 * is worse than no grid at all because it reads as a finding.
 *
 * Verified rather than assumed: crossing them on the reference case yields one
 * distinct row repeated eight times.
 */
export const INCOHERENT_PAIRS: ReadonlyArray<{
  axes: readonly [SensitivityAxis, SensitivityAxis];
  why: string;
}> = [
  {
    axes: ['lease-price', 'yield-on-cost'],
    why:
      'Price and yield on cost are the same decision from opposite ends — one sets the rate, the ' +
      'other derives it — so crossing them leaves the grid flat along whichever was applied first.',
  },
];

/** True when these two axes cancel each other and must not share a grid. */
export function pairIsIncoherent(a: SensitivityAxis, b: SensitivityAxis): boolean {
  if (a === b) return true;
  return INCOHERENT_PAIRS.some(
    ({ axes }) => (axes[0] === a && axes[1] === b) || (axes[0] === b && axes[1] === a),
  );
}

/** Why this pair cannot be crossed, for the UI to say so rather than just refuse. */
export function incoherenceReason(a: SensitivityAxis, b: SensitivityAxis): string | null {
  return (
    INCOHERENT_PAIRS.find(
      ({ axes }) => (axes[0] === a && axes[1] === b) || (axes[0] === b && axes[1] === a),
    )?.why ?? null
  );
}

/** Every pair of axes worth crossing, in a stable order. */
export function coherentAxisPairs(): Array<[SensitivityAxis, SensitivityAxis]> {
  const out: Array<[SensitivityAxis, SensitivityAxis]> = [];
  for (let a = 0; a < PACK_AXES.length; a += 1) {
    for (let b = a + 1; b < PACK_AXES.length; b += 1) {
      if (!pairIsIncoherent(PACK_AXES[a], PACK_AXES[b])) out.push([PACK_AXES[a], PACK_AXES[b]]);
    }
  }
  return out;
}

/**
 * The two metrics every pair is run against.
 *
 * One for each side of the table. Levered IRR with terminal value is what the
 * equity is underwriting; minimum DSCR is the covenant the lender sizes against
 * and the one that fails first. A pack that answered only one of them would
 * still have to be re-run by whoever asked the other.
 */
export const PACK_METRICS: SensitivityMetric[] = ['levered-with-tv', 'min-dscr'];

/**
 * Points per axis in the pack grids.
 *
 * The pack exists for coverage, not resolution: the question it answers is
 * "which pairs move this case, and which way", across twenty grids. Five points
 * spanning the full ladder answer that, and they keep the workbook to something
 * Excel will recalculate in a sensible time — every data-table cell is a
 * complete re-run of the model, so the cell count is the cost. The user's own
 * grid is carried at full resolution alongside, for the pair they actually care
 * about.
 */
const PACK_POINTS = 5;

/** Evenly spaced sample of a ladder, always keeping both ends. */
export function samples(ladder: number[], count = PACK_POINTS): number[] {
  if (ladder.length <= count) return [...ladder];
  const out: number[] = [];
  for (let i = 0; i < count; i += 1) {
    out.push(ladder[Math.round((i * (ladder.length - 1)) / (count - 1))]);
  }
  // Rounding can land twice on the same index at the ends of a short ladder.
  return [...new Set(out)];
}

/**
 * Every grid the workbook should carry.
 *
 * `userGrid` — whatever the Sensitivity stage had on screen — goes first and at
 * its own resolution, because it is the one the user was actually looking at and
 * it should be the first thing they find. The pack follows, and any pair that
 * duplicates the user's own is dropped rather than printed twice.
 */
export function standardPack(
  inputs: ModelInputs,
  userGrid?: SensitivityRequest,
): SensitivityRequest[] {
  const out: SensitivityRequest[] = [];
  const seen = new Set<string>();
  const key = (r: SensitivityRequest) =>
    `${r.metric}|${[r.columnAxis, r.rowAxis].slice().sort().join('|')}`;

  if (userGrid && !pairIsIncoherent(userGrid.columnAxis, userGrid.rowAxis)) {
    out.push(userGrid);
    seen.add(key(userGrid));
  }

  for (const metric of PACK_METRICS) {
    for (const [columnAxis, rowAxis] of coherentAxisPairs()) {
      const request: SensitivityRequest = {
        metric,
        columnAxis,
        columns: samples(defaultColumns(inputs, columnAxis)),
        rowAxis,
        rows: samples(defaultColumns(inputs, rowAxis)),
      };
      if (seen.has(key(request))) continue;
      seen.add(key(request));
      out.push(request);
    }
  }
  return out;
}

/** Total interior cells the pack will ask Excel to compute. */
export function packCellCount(requests: readonly SensitivityRequest[]): number {
  return requests.reduce((a, r) => a + r.columns.length * r.rows.length, 0);
}

/**
 * A grid that turned out to say nothing, and why it was left out.
 *
 * Reported rather than silently dropped: the absence of a pair from the pack is
 * itself a finding, and one a reader would otherwise have to rediscover.
 */
export interface DroppedGrid {
  metric: SensitivityMetric;
  columnAxis: SensitivityAxis;
  rowAxis: SensitivityAxis;
  why: string;
}

/** True when every row of the grid is identical, or every column is. */
function isFlat(grid: SensitivityGrid): { flat: boolean; axis: 'row' | 'column' | null } {
  const rowKeys = new Set(grid.rows.map((r) => JSON.stringify(r.cells)));
  if (grid.rows.length > 1 && rowKeys.size === 1) return { flat: true, axis: 'row' };
  const columnKeys = new Set(
    grid.columns.map((_, c) => JSON.stringify(grid.rows.map((r) => r.cells[c]))),
  );
  if (grid.columns.length > 1 && columnKeys.size === 1) return { flat: true, axis: 'column' };
  return { flat: false, axis: null };
}

export interface ResolvedPack {
  grids: SensitivityGrid[];
  dropped: DroppedGrid[];
}

/**
 * The pack, computed, with the grids that say nothing taken out.
 *
 * Some axes simply do not reach some metrics, and no amount of reasoning up
 * front catches all of them — the exit multiple against minimum DSCR is the
 * example that made this necessary. The exit is a sale proceed; it never touches
 * debt service, so all five of those grids came out perfectly flat and would
 * have shipped as sensitivities that were really just the same number printed
 * twenty-five times. A flat grid reads as a finding, which makes it worse than
 * an absent one.
 *
 * So flatness is measured rather than predicted. Every cell has to be computed
 * anyway to cache it into the sheet, which makes the check free.
 */
export function resolvePack(inputs: ModelInputs, userGrid?: SensitivityRequest): ResolvedPack {
  const grids: SensitivityGrid[] = [];
  const dropped: DroppedGrid[] = [];

  const consider = (grid: SensitivityGrid, request: SensitivityRequest) => {
    const { flat, axis } = isFlat(grid);
    if (!flat) {
      grids.push(grid);
      return;
    }
    const deadAxis = axis === 'row' ? request.rowAxis : request.columnAxis;
    dropped.push({
      metric: request.metric,
      columnAxis: request.columnAxis,
      rowAxis: request.rowAxis,
      why:
        `${AXIS_LABELS[deadAxis]} does not move ${METRIC_LABELS[request.metric]} at all, ` +
        'so every line of this grid came out identical.',
    });
  };

  const seen = new Set<string>();
  const key = (metric: SensitivityMetric, a: SensitivityAxis, b: SensitivityAxis) =>
    `${metric}|${[a, b].slice().sort().join('|')}`;

  if (userGrid && !pairIsIncoherent(userGrid.columnAxis, userGrid.rowAxis)) {
    consider(runSensitivity(inputs, userGrid), userGrid);
    seen.add(key(userGrid.metric, userGrid.columnAxis, userGrid.rowAxis));
  }

  // One pass per pair, every metric read off the same runs. The pack asks the
  // same pair of axes two questions, and running the model twice to answer them
  // doubled the cost of the whole export for nothing: a cell's inputs do not
  // depend on which metric is being read out of the results.
  for (const [columnAxis, rowAxis] of coherentAxisPairs()) {
    const columns = samples(defaultColumns(inputs, columnAxis));
    const rows = samples(defaultColumns(inputs, rowAxis));
    const wanted = PACK_METRICS.filter((m) => !seen.has(key(m, columnAxis, rowAxis)));
    if (wanted.length === 0) continue;
    for (const m of wanted) seen.add(key(m, columnAxis, rowAxis));

    for (const grid of runSensitivityMulti(inputs, { columnAxis, columns, rowAxis, rows }, wanted)) {
      consider(grid, { metric: grid.metric, columnAxis, columns, rowAxis, rows });
    }
  }
  return { grids, dropped };
}

/**
 * Several metrics off one sweep of the grid.
 *
 * `runSensitivity` runs the model once per cell and reads one number out of the
 * results. Asking it for two metrics over the same axes therefore runs the
 * entire model twice for every cell and throws one set of results away.
 */
function runSensitivityMulti(
  inputs: ModelInputs,
  axes: {
    columnAxis: SensitivityAxis;
    columns: number[];
    rowAxis: SensitivityAxis;
    rows: number[];
  },
  metrics: readonly SensitivityMetric[],
): SensitivityGrid[] {
  const base = runModel(inputs);
  const perMetric = new Map<SensitivityMetric, Array<{ value: number; cells: Array<number | null> }>>();
  for (const m of metrics) perMetric.set(m, []);

  for (const rowValue of axes.rows) {
    const withRow = applyAxis(inputs, axes.rowAxis, rowValue);
    const cells = new Map<SensitivityMetric, Array<number | null>>();
    for (const m of metrics) cells.set(m, []);

    for (const columnValue of axes.columns) {
      const results = runModel(applyAxis(withRow, axes.columnAxis, columnValue));
      for (const m of metrics) cells.get(m)!.push(metricValue(results, m));
    }
    for (const m of metrics) perMetric.get(m)!.push({ value: rowValue, cells: cells.get(m)! });
  }

  return metrics.map((metric) => ({
    metric,
    metricLabel: METRIC_LABELS[metric],
    columnAxis: axes.columnAxis,
    columnLabel: AXIS_LABELS[axes.columnAxis],
    columns: axes.columns,
    rowAxis: axes.rowAxis,
    rowLabel: AXIS_LABELS[axes.rowAxis],
    rows: perMetric.get(metric)!,
    base: metricValue(base, metric),
  }));
}
