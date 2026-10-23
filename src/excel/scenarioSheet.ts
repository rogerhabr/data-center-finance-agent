import type { Worksheet } from 'exceljs';
import { METRIC_FORMATS } from '../engine/sensitivity.js';
import { describeMove, distinctScenarioMoves, type ScenarioMatrix } from '../engine/scenarios.js';

const INK = 'FF0F2135';
const PANEL = 'FF17324B';
const NOTE = 'FF8695A5';
const WARN = 'FFB3261E';
const SOLVED_FILL = 'FFEFF5FF';

/** Where the labels stop and the scenario columns begin. */
const FIRST_DATA_COL = 3; // C

/**
 * Named scenarios, side by side, as values.
 *
 * **Why this sheet is cached values and the Sensitivity sheet is live.** A
 * two-way grid is a data table: Excel can substitute two numbers and recalculate,
 * which is exactly what a grid is. A scenario moves three assumptions at once and
 * a break-even column is the output of a bisection over sixty model runs. Neither
 * is a data table, and there is no formula in Excel that expresses "solve for the
 * price at which cover reaches 1.20". Writing one would mean reimplementing the
 * solver in spreadsheet formulas, which is a second implementation of something
 * this repository already implements twice.
 *
 * So the honest thing is to write the engine's numbers and say on the sheet that
 * they are a snapshot, with the moves spelled out so a reader can reproduce any
 * column by typing the stated values into Inputs. That is the difference between
 * a cached value and a hidden one: the recipe is on the page.
 *
 * Every move's basis is printed under the table, because a scenario deck whose
 * move sizes have no stated authority is arithmetic over guesses, and most of
 * these are labelled estimates.
 */
export function buildScenarioSheet(ws: Worksheet, matrix: ScenarioMatrix): void {
  ws.getColumn(1).width = 34;
  ws.getColumn(2).width = 10;
  for (let c = FIRST_DATA_COL; c < FIRST_DATA_COL + matrix.columns.length; c += 1) {
    ws.getColumn(c).width = 17;
  }

  const title = ws.getCell('A1');
  title.value = 'SCENARIOS — several assumptions moved at once';
  title.font = { bold: true, size: 14, color: { argb: INK } };

  const sub = ws.getCell('A2');
  sub.value =
    'A SNAPSHOT, NOT A LIVE SHEET. Nothing goes wrong one variable at a time, so these columns ' +
    'move several assumptions together; the break-even columns are solved by bisection over the ' +
    'model and no spreadsheet formula expresses that. These are the figures the engine computed ' +
    'when the file was written, and they will NOT move when you change Inputs. To reproduce a ' +
    'column, type the moves listed under the table into Inputs. The Sensitivity sheet is the live one.';
  sub.font = { italic: true, size: 10, color: { argb: WARN } };
  ws.mergeCells('A2:J2');
  ws.getRow(2).height = 40;
  sub.alignment = { wrapText: true, vertical: 'top' };

  let row = 4;

  // ------------------------------------------------------------- header band
  const bandWidth = FIRST_DATA_COL + matrix.columns.length - 1;
  for (let c = 1; c <= bandWidth; c += 1) {
    const cell = ws.getCell(row, c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    cell.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
    cell.alignment = { wrapText: true, vertical: 'bottom' };
  }
  ws.getCell(row, 1).value = 'Measure';
  matrix.columns.forEach((col, i) => {
    ws.getCell(row, FIRST_DATA_COL + i).value = col.scenario.label;
  });
  ws.getRow(row).height = 30;
  row += 1;

  // The solved axis value, on the columns that have one. Above the metrics
  // because it is the answer those columns exist to give; the metric rows below
  // are what the case looks like once it is there.
  const solvedRow = row;
  ws.getCell(solvedRow, 1).value = 'Solved to';
  ws.getCell(solvedRow, 1).font = { bold: true, size: 10, color: { argb: INK } };
  matrix.columns.forEach((col, i) => {
    const cell = ws.getCell(solvedRow, FIRST_DATA_COL + i);
    if (!col.solved) {
      cell.value = '—';
      cell.font = { size: 10, color: { argb: NOTE } };
      return;
    }
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOLVED_FILL } };
    if (col.solved.value === null) {
      cell.value = 'NOT REACHED';
      cell.font = { size: 9, bold: true, color: { argb: WARN } };
      if (col.solved.unknownBecause) cell.note = col.solved.unknownBecause;
      return;
    }
    cell.value = col.solved.value;
    cell.numFmt = '#,##0.00';
    cell.font = { size: 10, bold: true, color: { argb: INK } };
    cell.note =
      `${col.solved.axisLabel} solved so that the ${col.solved.targetLabel} reaches ` +
      `${col.solved.target}. Achieved ${col.solved.achieved?.toFixed(4) ?? 'n/a'} — printed ` +
      'because a bisection converges to a tolerance, not to a point. ' +
      (col.solved.movePct === null
        ? 'The case has not entered this axis, so the move cannot be expressed as a percentage.'
        : `That is ${col.solved.movePct >= 0 ? '+' : ''}${col.solved.movePct.toFixed(1)}% from ` +
          'the value in this case.');
  });
  row += 1;

  const moveRow = row;
  ws.getCell(moveRow, 1).value = 'Move from this case';
  ws.getCell(moveRow, 1).font = { bold: true, size: 10, color: { argb: INK } };
  matrix.columns.forEach((col, i) => {
    const cell = ws.getCell(moveRow, FIRST_DATA_COL + i);
    cell.font = { size: 9, italic: true, color: { argb: NOTE } };
    cell.alignment = { wrapText: true, vertical: 'top' };
    if (col.solved) {
      cell.value =
        col.solved.movePct === null
          ? 'n/a'
          : `${col.solved.movePct >= 0 ? '+' : ''}${col.solved.movePct.toFixed(1)}%`;
      return;
    }
    cell.value = col.scenario.moves.length === 0 ? 'as entered' : describeMoves(col);
  });
  ws.getRow(moveRow).height = 42;
  row += 2;

  // ------------------------------------------------------------- metric rows
  matrix.metrics.forEach((metric, m) => {
    const label = ws.getCell(row, 1);
    label.value = matrix.metricLabels[m];
    label.font = { size: 10, color: { argb: INK } };

    matrix.columns.forEach((col, i) => {
      const source = col.cells[m];
      const cell = ws.getCell(row, FIRST_DATA_COL + i);
      if (source.value === null) {
        // Words, not a zero. This is a derived cell nothing else reads, so text is
        // safe here in a way it would never be in an input cell — and "n/a" is the
        // truth where 0 would be a return of nothing, which is a different claim.
        cell.value = 'n/a';
        cell.font = { size: 10, italic: true, color: { argb: NOTE } };
        if (source.unknownBecause) cell.note = source.unknownBecause;
      } else {
        cell.value = source.value;
        cell.numFmt = METRIC_FORMATS[metric];
        cell.font = { size: 10, color: { argb: INK } };
        if (source.delta !== null && i > 0) {
          cell.note =
            `${source.delta >= 0 ? '+' : ''}${source.delta.toFixed(2)} against the base case.`;
        }
      }
    });
    row += 1;
  });

  row += 1;

  // ----------------------------------------------------- what each column means
  const narrativeHead = ws.getCell(row, 1);
  narrativeHead.value = 'WHAT EACH COLUMN ASSERTS';
  narrativeHead.font = { bold: true, size: 10, color: { argb: INK } };
  row += 1;
  for (const col of matrix.columns) {
    const cell = ws.getCell(row, 1);
    cell.value = `${col.scenario.label} — ${col.scenario.narrative}`;
    cell.font = { size: 9, color: { argb: 'FF5B6B7D' } };
    ws.mergeCells(row, 1, row, bandWidth);
    cell.alignment = { wrapText: true, vertical: 'top' };
    ws.getRow(row).height = 26;
    row += 1;
    if (col.skipped.length > 0) {
      const warn = ws.getCell(row, 1);
      warn.value =
        `    NOT APPLIED in this column: ${col.skipped
          .map((s) => s.axis)
          .join(', ')} — the case has not entered that assumption, so the move was skipped ` +
        'rather than applied to a blank. This column is therefore a partial scenario.';
      warn.font = { size: 9, bold: true, color: { argb: WARN } };
      ws.mergeCells(row, 1, row, bandWidth);
      warn.alignment = { wrapText: true, vertical: 'top' };
      ws.getRow(row).height = 26;
      row += 1;
    }
  }

  row += 1;

  // ------------------------------------------------- where the move sizes came from
  const provHead = ws.getCell(row, 1);
  const moves = distinctScenarioMoves();
  const estimated = moves.filter((m) => m.basis === 'estimated').length;
  provHead.value =
    `WHERE THE MOVE SIZES CAME FROM — ${moves.length} distinct moves, ` +
    `${estimated} of them labelled estimates`;
  provHead.font = { bold: true, size: 10, color: { argb: estimated > 0 ? WARN : INK } };
  row += 1;

  const caveat = ws.getCell(row, 1);
  caveat.value =
    'A scenario is a set of numbers, and "downside case" is not an authority for any of them. ' +
    'Each move below says what it rests on. An ESTIMATE is not a sourced figure: the publication ' +
    'named could not be opened from the environment this model was built in, so the figure is ' +
    'attributed rather than read, and the column it drives inherits that. Settle them at the ' +
    'addresses given.';
  caveat.font = { size: 9, italic: true, color: { argb: NOTE } };
  ws.mergeCells(row, 1, row, bandWidth);
  caveat.alignment = { wrapText: true, vertical: 'top' };
  ws.getRow(row).height = 42;
  row += 2;

  for (const move of moves) {
    const head = ws.getCell(row, 1);
    head.value =
      `${move.axis} ${describeMove(move)}` +
      `  [${move.basis.toUpperCase()}${move.verified ? ', verified' : ', NOT VERIFIED'}]`;
    head.font = {
      bold: true,
      size: 9,
      color: { argb: move.basis === 'estimated' ? WARN : INK },
    };
    row += 1;

    const src = ws.getCell(row, 1);
    src.value = `    Source: ${move.source}`;
    src.font = { size: 9, color: { argb: 'FF5B6B7D' } };
    ws.mergeCells(row, 1, row, bandWidth);
    src.alignment = { wrapText: true, vertical: 'top' };
    row += 1;

    const method = ws.getCell(row, 1);
    method.value = `    Method: ${move.method}`;
    method.font = { size: 9, color: { argb: 'FF5B6B7D' } };
    ws.mergeCells(row, 1, row, bandWidth);
    method.alignment = { wrapText: true, vertical: 'top' };
    ws.getRow(row).height = 56;
    row += 1;

    if (move.verifyAt) {
      const route = ws.getCell(row, 1);
      route.value = `    Settle at: ${move.verifyAt}`;
      route.font = { size: 9, italic: true, color: { argb: NOTE } };
      ws.mergeCells(row, 1, row, bandWidth);
      route.alignment = { wrapText: true, vertical: 'top' };
      row += 1;
    }
    row += 1;
  }
}

/** The moves in a column, as something a reader can retype into Inputs. */
function describeMoves(col: ScenarioMatrix['columns'][number]): string {
  return col.scenario.moves.map((m) => `${m.axis} ${describeMove(m)}`).join('\n');
}
