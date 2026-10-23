import type { Worksheet } from 'exceljs';
import {
  AXIS_LABELS,
  METRIC_FORMATS,
  METRIC_LABELS,
  type SensitivityAxis,
  type SensitivityMetric,
} from '../engine/sensitivity.js';
import { axisValue } from '../engine/scenarios.js';
import type { ResolvedPack } from '../engine/sensitivityPack.js';
import type { ModelInputs } from '../engine/types.js';
import { OVERRIDE_ROW, colLetter, overrideCell, type OverrideAxis } from './cells.js';
import type { DataTableSpec } from './dataTable.js';

const INK = 'FF0F2135';
const PANEL = 'FF17324B';
const NOTE = 'FF8695A5';
const OVERRIDE_FILL = 'FFFFF8E1';

/** Where on the Returns sheet each metric is struck. */
export type MetricRows = Record<SensitivityMetric, number>;

/** First column of a grid: the corner and the row-axis values. */
const CORNER_COL = 3; // C

export interface SensitivitySheetResult {
  /** Data tables to inject once the workbook is serialised. */
  dataTables: DataTableSpec[];
}

/**
 * Two-way sensitivity grids as live Excel data tables.
 *
 * Each cell is a full re-run of the model at the two axis values, which no
 * ordinary formula can express — so each grid is a two-variable data table, and
 * Excel recalculates the entire workbook once per cell to fill it. Change a
 * tariff on Inputs and every grid moves with it.
 *
 * The axis values are substituted into the override cells at the top of this
 * sheet rather than into the Inputs sheet directly, because Excel will only
 * substitute into cells on the data table's own sheet. The Inputs sheet reads
 * each override back, so a blank override means "use what is typed on Inputs",
 * which is the state a downloaded file is in.
 *
 * Every interior cell also carries the value the engine computed, so the grid
 * reads correctly before anything recalculates and in any reader that does not
 * implement data tables. The self-check under each grid is there because Excel
 * is the only thing that can evaluate one: it compares the table's base-case
 * cell against the same metric computed directly, and says so on the sheet if
 * the two disagree.
 */
export function buildSensitivitySheet(
  ws: Worksheet,
  inputs: ModelInputs,
  pack: ResolvedPack,
  metricRows: MetricRows,
): SensitivitySheetResult {
  ws.getColumn(1).width = 34;
  ws.getColumn(2).width = 16;
  for (let c = 3; c <= 24; c += 1) ws.getColumn(c).width = 13;

  const title = ws.getCell('A1');
  title.value = 'SENSITIVITY — live two-way grids';
  title.font = { bold: true, size: 14, color: { argb: INK } };
  const sub = ws.getCell('A2');
  const cells = pack.grids.reduce((a, g) => a + g.columns.length * g.rows.length, 0);
  sub.value =
    `${pack.grids.length} grids, ${cells} cells. Each cell is a full re-run of the model at the two ` +
    'axis values, as an Excel data table. Calculation is set to "Automatic except data tables" so ' +
    'the file opens at once — change an assumption on Inputs, then press F9 to refresh every grid.';
  sub.font = { italic: true, size: 10, color: { argb: 'FF5B6B7D' } };
  ws.mergeCells('A2:J2');

  // The override block. Written for every axis whether or not a grid uses it, so
  // the resolved cells on Inputs can reference these addresses unconditionally.
  const band = ws.getCell('A4');
  band.value = 'AXIS OVERRIDES — leave blank. The grids below fill these while they calculate.';
  band.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
  for (let c = 1; c <= 6; c += 1) {
    ws.getCell(4, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
  }
  for (const [axis, row] of Object.entries(OVERRIDE_ROW) as Array<[OverrideAxis, number]>) {
    const label = ws.getCell(`A${row}`);
    label.value = AXIS_LABELS[axis as SensitivityAxis];
    label.font = { size: 10, color: { argb: INK } };
    const cell = ws.getCell(`B${row}`);
    cell.value = null;
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: OVERRIDE_FILL } };
    cell.border = {
      top: { style: 'hair' },
      left: { style: 'hair' },
      bottom: { style: 'hair' },
      right: { style: 'hair' },
    };
    const note = ws.getCell(`C${row}`);
    note.value = 'blank = use the Inputs sheet';
    note.font = { size: 9, italic: true, color: { argb: NOTE } };
  }

  const dataTables: DataTableSpec[] = [];
  let row = Math.max(...Object.values(OVERRIDE_ROW)) + 2;

  // What is not here, and why. A pair missing from the pack is a finding in its
  // own right — that one of the two simply does not reach the metric — and a
  // reader who does not find the grid they expected should not have to work out
  // for themselves whether it was an oversight.
  if (pack.dropped.length > 0) {
    const head = ws.getCell(`A${row}`);
    head.value = `LEFT OUT — ${pack.dropped.length} pairs that carry no information`;
    head.font = { bold: true, size: 9, color: { argb: INK } };
    row += 1;
    for (const d of pack.dropped) {
      const line = ws.getCell(`A${row}`);
      line.value =
        `${METRIC_LABELS[d.metric]}: ${AXIS_LABELS[d.rowAxis]} x ${AXIS_LABELS[d.columnAxis]} — ${d.why}`;
      line.font = { size: 9, italic: true, color: { argb: NOTE } };
      row += 1;
    }
    row += 1;
  }

  // Contents. With this many grids, a reader who wants one pair should not have
  // to scroll the sheet to find out whether it is here.
  const contents = ws.getCell(`A${row}`);
  contents.value = 'CONTENTS';
  contents.font = { bold: true, size: 9, color: { argb: INK } };
  row += 1;
  const indexRow = row;
  pack.grids.forEach((g, i) => {
    const line = ws.getCell(`A${indexRow + i}`);
    line.value = `${i + 1}. ${g.metricLabel}: ${g.rowLabel} x ${g.columnLabel}`;
    line.font = { size: 9, color: { argb: NOTE } };
  });
  row = indexRow + pack.grids.length + 2;

  for (const grid of pack.grids) {
    const fmt = METRIC_FORMATS[grid.metric];
    const metricRow = metricRows[grid.metric];

    const head = ws.getCell(`A${row}`);
    head.value = grid.metricLabel;
    for (let c = 1; c <= grid.columns.length + CORNER_COL; c += 1) {
      const cell = ws.getCell(row, c);
      cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    }
    row += 1;

    const legend = ws.getCell(`A${row}`);
    legend.value =
      `Rows: ${grid.rowLabel}   ·   Columns: ${grid.columnLabel}   ·   ` +
      'Excel recalculates these cells; other readers show the values as generated ' +
      'and leave the top-left one blank.';
    legend.font = { size: 9, italic: true, color: { argb: NOTE } };
    row += 1;

    // The corner carries the metric. Excel reads it as the output the table
    // re-evaluates, so it has to be a reference and not a copied number.
    const headerRow = row;
    const corner = ws.getCell(headerRow, CORNER_COL);
    corner.value = {
      formula: `Returns!$C$${metricRow}`,
      result: grid.base ?? 0,
    } as import('exceljs').CellFormulaValue;
    corner.numFmt = fmt;
    corner.font = { bold: true, size: 9 };
    corner.border = { bottom: { style: 'thin' }, right: { style: 'thin' } };
    grid.columns.forEach((column, i) => {
      const cell = ws.getCell(headerRow, CORNER_COL + 1 + i);
      cell.value = column;
      cell.font = { bold: true, size: 9 };
      cell.alignment = { horizontal: 'right' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F6' } };
      cell.border = { bottom: { style: 'thin' } };
    });

    const firstBodyRow = headerRow + 1;
    grid.rows.forEach((gridRow, r) => {
      const at = firstBodyRow + r;
      const label = ws.getCell(at, CORNER_COL);
      label.value = gridRow.value;
      label.font = { bold: true, size: 9 };
      label.alignment = { horizontal: 'right' };
      label.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F6' } };
      label.border = { right: { style: 'thin' } };
      gridRow.cells.forEach((value, c) => {
        const cell = ws.getCell(at, CORNER_COL + 1 + c);
        // A null IRR is not a zero return, and Excel will write whatever the
        // data table computes over the top of this anyway. Zero is the honest
        // placeholder: the cell is numeric either way, and the n/a cases are
        // called out under the grid rather than hidden inside it.
        cell.value = value ?? 0;
        cell.numFmt = fmt;
        cell.alignment = { horizontal: 'right' };
      });
    });

    const lastBodyRow = firstBodyRow + grid.rows.length - 1;
    const firstCol = colLetter(CORNER_COL + 1);
    const lastCol = colLetter(CORNER_COL + grid.columns.length);
    dataTables.push({
      sheet: ws.name,
      anchor: `${firstCol}${firstBodyRow}`,
      ref: `${firstCol}${firstBodyRow}:${lastCol}${lastBodyRow}`,
      // Values along the top row drive the column axis; values down the left
      // column drive the row axis. Swapping these transposes the whole grid,
      // which is exactly what the check below is for.
      rowInput: overrideCell(grid.columnAxis as OverrideAxis),
      colInput: overrideCell(grid.rowAxis as OverrideAxis),
    });

    row = lastBodyRow + 1;

    // Self-check. The grid is the only part of this workbook nothing available
    // to the build can evaluate, so it is asked to prove itself: the cell where
    // both axes sit closest to the case as entered should agree with the metric
    // struck directly on Returns.
    const nearest = (values: number[], actual: number) =>
      values.reduce(
        (best, v, i) => (Math.abs(v - actual) < Math.abs(values[best] - actual) ? i : best),
        0,
      );
    const actualOf = (axis: SensitivityAxis): number => currentAxisValue(inputs, axis);
    const ci = nearest(grid.columns, actualOf(grid.columnAxis));
    const ri = nearest(
      grid.rows.map((r) => r.value),
      actualOf(grid.rowAxis),
    );
    const probe = `${colLetter(CORNER_COL + 1 + ci)}${firstBodyRow + ri}`;
    const interior = `${firstCol}${firstBodyRow}:${lastCol}${lastBodyRow}`;
    const cornerRef = `${colLetter(CORNER_COL)}${headerRow}`;
    const check = ws.getCell(`A${row}`);
    check.value = 'Check: this grid is live and agrees with the model';
    check.font = { size: 9, color: { argb: NOTE } };
    const verdict = ws.getCell(row, CORNER_COL);
    verdict.value = {
      // Two failures to catch, and they look completely different.
      //
      // A reader that ignores the data table leaves the engine's own values in
      // place — correct numbers, quietly frozen. A reader that recognises the
      // region but cannot substitute writes the unsubstituted result into every
      // cell, which is the base case repeated and looks like a grid. LibreOffice
      // does the second. So the check tests both that the near-base cell agrees
      // with the corner and that the grid actually varies across it.
      formula:
        `IF(MAX(${interior})-MIN(${interior})=0,` +
        `"NOT LIVE — every cell equals the base case, so the data table did not ` +
        `substitute. Open this in Excel; other spreadsheet readers do not evaluate ` +
        `data tables.",` +
        `IF(ABS(${probe}-${cornerRef})<=ABS(${cornerRef})*0.35+0.5,"live and agrees",` +
        `"CHECK — the grid disagrees with the model at the base case. Recalculate with ` +
        `Ctrl+Alt+F9; if it persists, the two axes may have been substituted the wrong ` +
        `way round and this grid should not be relied on."))`,
      result: 'live and agrees',
    } as import('exceljs').CellFormulaValue;
    verdict.font = { size: 9, bold: true, color: { argb: 'FF1F6F4A' } };
    row += 1;

    const nulls = grid.rows.reduce(
      (n, r) => n + r.cells.filter((c) => c === null).length,
      0,
    );
    if (nulls > 0) {
      const warn = ws.getCell(`A${row}`);
      warn.value =
        `${nulls} of ${grid.rows.length * grid.columns.length} cells had no real ${grid.metricLabel.toLowerCase()} ` +
        'when this was generated — those cash flows never change sign. They are written as zero.';
      warn.font = { size: 9, italic: true, color: { argb: 'FFB66D1F' } };
      row += 1;
    }
    row += 2;
  }

  return { dataTables };
}

/**
 * The value an axis currently holds in the case being exported.
 *
 * One mapping from axis to field, in `scenarios.ts`. This used to be a second
 * copy of that switch, and a second copy of a mapping is the defect this
 * repository keeps paying for — the design day was carried twice and disagreed
 * for 17 of 21 regions. Adding a third copy for the Scenarios sheet is what made
 * it worth collapsing.
 *
 * The `?? 0` is this caller's own policy and stays here: the value feeds a numeric
 * cell the sheet's formulas read, and text in it would return `#VALUE!` through
 * every dependent grid. The absence is carried by the unpriced banner on the
 * Cover, not by breaking the workbook.
 */
function currentAxisValue(inputs: ModelInputs, axis: SensitivityAxis): number {
  return axisValue(inputs, axis) ?? 0;
}
