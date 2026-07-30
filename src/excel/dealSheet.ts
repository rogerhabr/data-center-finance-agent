import type { Worksheet } from 'exceljs';
import { runModel } from '../engine/model';
import type { ModelResults } from '../engine/types';
import type { DealAnalysis, DealLine, DealVariant } from '../deals/types';
import { FMT } from './cells';

const INK = 'FF0F2135';
const PANEL = 'FF17324B';
const CLASSIFIED = 'FF7D2A22';
const NOTE = 'FF8695A5';

/**
 * Writes an attached deal analysis onto its own sheet: the source document's
 * assumptions and outputs, this model's answer for the same case, the gap between
 * them, and the source document's sensitivity grids.
 *
 * The point of the sheet is the comparison. Two IRRs side by side with no
 * statement of what differs between the two models would be worse than useless,
 * so the mapping notes and the reconciliation are written at the same weight as
 * the numbers, not tucked into a footnote.
 */
export function buildDealSheet(
  ws: Worksheet,
  deal: DealAnalysis,
  /** Results for the case currently loaded in the app, for context. */
  liveResults: ModelResults,
): void {
  ws.getColumn(1).width = 44;
  ws.getColumn(2).width = 20;
  ws.getColumn(3).width = 14;
  ws.getColumn(4).width = 20;
  ws.getColumn(5).width = 20;
  for (let c = 6; c <= 16; c += 1) ws.getColumn(c).width = 11;

  let row = 1;

  // The source document's handling marking travels with the numbers.
  const marking = ws.getCell(`A${row}`);
  marking.value = deal.classification;
  marking.font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
  for (let c = 1; c <= 16; c += 1) {
    ws.getCell(row, c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: CLASSIFIED } };
  }
  row += 2;

  const title = ws.getCell(`A${row}`);
  title.value = deal.label;
  title.font = { bold: true, size: 16, color: { argb: INK } };
  row += 1;
  const summary = ws.getCell(`A${row}`);
  summary.value = deal.summary;
  summary.font = { size: 10, color: { argb: 'FF52657A' } };
  ws.mergeCells(`A${row}:H${row}`);
  row += 1;
  const source = ws.getCell(`A${row}`);
  source.value = `Source: ${deal.source}`;
  source.font = { italic: true, size: 9, color: { argb: NOTE } };
  row += 2;

  const band = (label: string) => {
    ws.getCell(`A${row}`).value = label;
    for (let c = 1; c <= 16; c += 1) {
      const cell = ws.getCell(row, c);
      cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    }
    row += 1;
  };

  const wrapped = (text: string, indent = false) => {
    const cell = ws.getCell(`A${row}`);
    cell.value = `${indent ? '— ' : ''}${text}`;
    cell.alignment = { wrapText: true, vertical: 'top' };
    cell.font = { size: 10, color: { argb: 'FF3B4B5C' } };
    ws.mergeCells(`A${row}:H${row}`);
    ws.getRow(row).height = Math.max(16, Math.ceil(text.length / 110) * 15 + 4);
    row += 1;
  };

  const lines = (items: readonly DealLine[]) => {
    for (const line of items) {
      ws.getCell(`A${row}`).value = line.label;
      const value = ws.getCell(`B${row}`);
      value.value = line.value;
      value.numFmt = line.fmt ?? (typeof line.value === 'number' ? FMT.usd : FMT.text);
      value.font = { bold: true, color: { argb: INK } };
      const unit = ws.getCell(`C${row}`);
      unit.value = line.unit;
      unit.font = { size: 9, color: { argb: NOTE } };
      row += 1;
    }
  };

  for (const variant of deal.variants) {
    band(variant.label.toUpperCase());
    if (variant.note) wrapped(variant.note);
    row += 1;

    ws.getCell(`A${row}`).value = 'As stated in the source document';
    ws.getCell(`A${row}`).font = { bold: true, size: 10, color: { argb: 'FF147A62' } };
    row += 1;
    lines(variant.assumptions);
    row += 1;
    lines(variant.outputs);
    row += 1;

    writeComparison(ws, variant, () => row, (next) => (row = next));
    row += 1;

    ws.getCell(`A${row}`).value = 'How this case was mapped onto the model';
    ws.getCell(`A${row}`).font = { bold: true, size: 10, color: { argb: 'FFB66D1F' } };
    row += 1;
    for (const note of variant.mappingNotes) wrapped(note, true);
    row += 1;

    for (const grid of variant.sensitivities) {
      ws.getCell(`A${row}`).value = `${grid.metric} — source document`;
      ws.getCell(`A${row}`).font = { bold: true, size: 10, color: { argb: INK } };
      row += 1;

      ws.getCell(`A${row}`).value = grid.rowAxis;
      ws.getCell(`A${row}`).font = { size: 9, bold: true, color: { argb: NOTE } };
      const axis = ws.getCell(`B${row}`);
      axis.value = grid.columnAxis;
      axis.font = { size: 9, bold: true, color: { argb: NOTE } };
      grid.columns.forEach((column, i) => {
        const cell = ws.getCell(row, 6 + i);
        cell.value = column;
        cell.numFmt = '#,##0';
        cell.font = { bold: true, size: 9 };
        cell.alignment = { horizontal: 'right' };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEDF2F6' } };
      });
      row += 1;

      for (const gridRow of grid.rows) {
        ws.getCell(`A${row}`).value = gridRow.label;
        ws.getCell(`A${row}`).font = { size: 10 };
        gridRow.values.forEach((value, i) => {
          const cell = ws.getCell(row, 6 + i);
          cell.value = value;
          cell.numFmt = '0.0"%"';
          cell.alignment = { horizontal: 'right' };
          // A zero in these grids means "no real IRR", not "zero return".
          if (value === 0) cell.font = { color: { argb: 'FFB66D1F' } };
        });
        row += 1;
      }
      row += 1;
    }
  }

  band('RECONCILIATION — WHY THE TWO SETS OF NUMBERS DIFFER');
  for (const item of deal.reconciliation) wrapped(item, true);
  row += 1;

  band('CASE CURRENTLY LOADED IN THE APP');
  wrapped(
    `The schedules on the other sheets model ${liveResults.architecture.facilityLoadMw.toFixed(1)} MW of ` +
      `facility load at a funded cost of $${(liveResults.capex.total / 1e6).toFixed(1)}m. That case is ` +
      'independent of this sheet — changing an input on Inputs does not move any number above, which is ' +
      'transcribed from the source document and fixed at generation.',
  );
}

/** Model output for the deal's own inputs, next to the source figures. */
function writeComparison(
  ws: Worksheet,
  variant: DealVariant,
  getRow: () => number,
  setRow: (next: number) => void,
): void {
  let row = getRow();
  const withExit = runModel(variant.inputs);
  const withoutExit = runModel({
    ...variant.inputs,
    finance: { ...variant.inputs.finance, exitYear: 0 },
  });

  const header = ['Metric', 'Source', 'This model', 'Difference'];
  header.forEach((label, i) => {
    const cell = ws.getCell(row, i === 0 ? 1 : i + 1);
    cell.value = label;
    cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF294E6D' } };
  });
  row += 1;

  const sourceValue = (label: string): number | null => {
    const line = variant.outputs.find((o) => o.label === label);
    return typeof line?.value === 'number' ? line.value : null;
  };

  const rows: Array<[string, number | null, number | null, string]> = [
    ['Run-rate revenue', sourceValue('Run-rate revenue'), withExit.stabilisedRevenue, FMT.usd],
    ['Run-rate EBITDA', sourceValue('Run-rate EBITDA'), withExit.stabilisedEbitda, FMT.usd],
    [
      'Average EBITDA margin',
      sourceValue('Average EBITDA margin'),
      withExit.stabilisedEbitdaMarginPct,
      '0.0"%"',
    ],
    ['Development yield', sourceValue('Development yield'), withExit.developmentYieldPct, '0.0"%"'],
    ['Build multiple', sourceValue('Build multiple'), withExit.buildMultiple, '0.0"x"'],
    ['Project debt', sourceValue('Project debt'), withExit.debtFunded, FMT.usd],
    ['JVCo equity', sourceValue('JVCo equity'), withExit.equityFunded, FMT.usd],
    [
      'Unlevered IRR (without TV)',
      sourceValue('Unlevered IRR (without TV)'),
      withoutExit.projectIrrPct,
      '0.0"%"',
    ],
    [
      'Unlevered IRR (with TV)',
      sourceValue('Unlevered IRR (with TV)'),
      withExit.projectIrrPct,
      '0.0"%"',
    ],
    [
      'Levered IRR (without TV)',
      sourceValue('Levered IRR (without TV)'),
      withoutExit.equityIrrPct,
      '0.0"%"',
    ],
    [
      'Levered IRR (with TV)',
      sourceValue('Levered IRR (with TV)'),
      withExit.equityIrrPct,
      '0.0"%"',
    ],
  ];

  for (const [label, sourceNumber, modelNumber, fmt] of rows) {
    ws.getCell(`A${row}`).value = label;
    const a = ws.getCell(`B${row}`);
    a.value = sourceNumber;
    a.numFmt = fmt;
    const b = ws.getCell(`C${row}`);
    b.value = modelNumber;
    b.numFmt = fmt;
    const delta = ws.getCell(`D${row}`);
    if (sourceNumber !== null && modelNumber !== null) {
      delta.value = modelNumber - sourceNumber;
      delta.numFmt = fmt;
      const material =
        Math.abs(sourceNumber) > 0 && Math.abs(modelNumber - sourceNumber) / Math.abs(sourceNumber) > 0.1;
      delta.font = { bold: material, color: { argb: material ? 'FFB66D1F' : 'FF52657A' } };
    } else {
      delta.value = 'n/a';
      delta.font = { color: { argb: NOTE } };
    }
    row += 1;
  }

  setRow(row);
}
