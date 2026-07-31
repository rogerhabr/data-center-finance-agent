import type { Worksheet } from 'exceljs';
import {
  METRIC_FORMATS,
  runSensitivity,
  type SensitivityMetric,
  type SensitivityRequest,
} from '../engine/sensitivity';
import type { ModelInputs } from '../engine/types';

const INK = 'FF0F2135';
const PANEL = 'FF17324B';
const NOTE = 'FF8695A5';

/**
 * Writes the sensitivity grids the user configured, computed by the engine.
 *
 * These are values, not formulas, and deliberately so: each cell is a complete
 * re-run of the model on different inputs, which a spreadsheet cannot express
 * without a data table per grid and a recalculation mode most reviewers never
 * enable. The sheet says as much rather than letting a reader assume the cells
 * move when Inputs moves.
 */
export function buildSensitivitySheet(
  ws: Worksheet,
  inputs: ModelInputs,
  requests: readonly SensitivityRequest[],
): void {
  ws.getColumn(1).width = 30;
  ws.getColumn(2).width = 14;
  for (let c = 3; c <= 20; c += 1) ws.getColumn(c).width = 12;

  let row = 1;
  const title = ws.getCell(`A${row}`);
  title.value = 'SENSITIVITY — two-way grids computed by the engine';
  title.font = { bold: true, size: 14, color: { argb: INK } };
  row += 1;
  const sub = ws.getCell(`A${row}`);
  sub.value =
    'Every cell is a full re-run of the model at the stated axis values. These are computed ' +
    'figures fixed at generation, not formulas — change an assumption and export again.';
  sub.font = { italic: true, size: 10, color: { argb: 'FF5B6B7D' } };
  ws.mergeCells(`A${row}:J${row}`);
  row += 2;

  for (const request of requests) {
    const grid = runSensitivity(inputs, request);
    const fmt = METRIC_FORMATS[request.metric as SensitivityMetric];

    const band = ws.getCell(`A${row}`);
    band.value = grid.metricLabel;
    for (let c = 1; c <= grid.columns.length + 2; c += 1) {
      const cell = ws.getCell(row, c);
      cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    }
    row += 1;

    const base = ws.getCell(`A${row}`);
    base.value = `Base case: ${grid.base === null ? 'n/a' : grid.base.toFixed(2)}`;
    base.font = { size: 9, italic: true, color: { argb: NOTE } };
    row += 1;

    // Axis header: rows label in column A, column-axis values across.
    const corner = ws.getCell(`A${row}`);
    corner.value = grid.rowLabel;
    corner.font = { bold: true, size: 9, color: { argb: INK } };
    const axis = ws.getCell(`B${row}`);
    axis.value = grid.columnLabel;
    axis.font = { bold: true, size: 9, color: { argb: INK } };
    grid.columns.forEach((column, i) => {
      const cell = ws.getCell(row, 3 + i);
      cell.value = column;
      cell.font = { bold: true, size: 9 };
      cell.alignment = { horizontal: 'right' };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F6' } };
    });
    row += 1;

    for (const gridRow of grid.rows) {
      const label = ws.getCell(`A${row}`);
      label.value = gridRow.value;
      label.font = { bold: true, size: 10 };
      gridRow.cells.forEach((value, i) => {
        const cell = ws.getCell(row, 3 + i);
        if (value === null) {
          // No real IRR is not the same as a zero return, and printing 0 here
          // would be a lie a reader cannot detect.
          cell.value = 'n/a';
          cell.font = { color: { argb: 'FFB66D1F' }, italic: true };
        } else {
          cell.value = value;
          cell.numFmt = fmt;
        }
        cell.alignment = { horizontal: 'right' };
      });
      row += 1;
    }
    row += 2;
  }
}
