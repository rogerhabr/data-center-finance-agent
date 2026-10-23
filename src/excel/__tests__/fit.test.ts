import { describe, expect, it } from 'vitest';
import ExcelJS from 'exceljs';
import { buildWorkbook, renderedWidth } from '../workbook.js';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { runChecks } from '../../engine/checks.js';
import type { ModelInputs } from '../../engine/types.js';

/**
 * Does the workbook fit inside itself?
 *
 * Every other test on this file asks whether the numbers are right. This one
 * asks whether anybody can read them. A value wider than its column renders in
 * Excel as `########` — the formula is perfect, the cached figure is perfect,
 * and the lender opening the file sees hashes where the funded cost should be.
 * Nothing in the recalculation harness can catch that, because LibreOffice
 * computes a value it never has to draw.
 *
 * Column widths in this workbook are fixed constants. That is a reasonable
 * choice — auto-fitting a generated file is guesswork — but it makes the
 * widths an assumption about the largest number the model can produce, and this
 * file is where that assumption is tested against cases chosen to break it.
 */

function overflows(wb: ExcelJS.Workbook): string[] {
  const bad: string[] = [];
  wb.eachSheet((ws) => {
    const widthOf = (col: number) => ws.getColumn(col).width ?? 0;
    /** Excel's default column width, which an untouched column still has. */
    const spillWidthOf = (col: number) => ws.getColumn(col).width ?? 8.43;
    // Text spills into columns whether or not this sheet has written to them,
    // so the walk has to look past the last used one. Real sheets stop at the
    // first occupied neighbour long before this bound.
    const lastCol = Math.max(ws.columnCount || 1, 40);

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        let available = widthOf(colNumber);

        if (cell.isMerged) {
          // Only the top-left of a merge carries the value that is drawn.
          if (cell.master?.address !== cell.address) return;
          // Walk right while the cells belong to this same merge.
          available = 0;
          for (let c = colNumber; c <= lastCol; c += 1) {
            const at = ws.getRow(rowNumber).getCell(c);
            if (!at.isMerged || at.master?.address !== cell.address) break;
            available += widthOf(c);
          }
        }
        if (!available) return;

        const value =
          cell.value !== null && typeof cell.value === 'object' && 'result' in cell.value
            ? (cell.value as { result?: unknown }).result
            : cell.value;

        if (typeof value === 'string' && !cell.isMerged) {
          // Text spills across every empty neighbour, not just the first.
          for (let c = colNumber + 1; c <= lastCol; c += 1) {
            const next = ws.getRow(rowNumber).getCell(c);
            if (next.value !== null && next.value !== undefined && next.value !== '') break;
            available += spillWidthOf(c);
          }
        }

        // A wrapped cell is allowed to be longer than its column: that is what
        // wrapping is for. The row height is what has to be right, and the
        // fitter sets it from the number of lines the text needs.
        if (cell.alignment?.wrapText) {
          const lines = Math.ceil(renderedWidth(value, cell.numFmt) / Math.max(1, available));
          const height = ws.getRow(rowNumber).height ?? 15;
          if (lines > 1 && height < Math.min(6, lines) * 14 - 1) {
            bad.push(`${ws.name}!${cell.address} wraps to ${lines} lines in a row ${height} tall`);
          }
          return;
        }

        const need = renderedWidth(value, cell.numFmt);
        // One character of slack: Excel's unit is not exactly a character and
        // the intent is to catch real clipping, not to police kerning.
        if (need > available + 1) {
          bad.push(
            `${ws.name}!${cell.address} needs ~${need} in ${available}: ${JSON.stringify(value).slice(0, 44)}`,
          );
        }
      });
    });
  });
  return bad;
}

const build = (inputs: ModelInputs): ExcelJS.Workbook => {
  const derived = withDerivedInputs(inputs);
  const results = runModel(derived);
  return buildWorkbook(derived, results, runChecks(derived, results), {
    generatedAt: new Date('2026-09-26T00:00:00Z'),
    appVersion: '1.0.0',
  });
};

/** Cases chosen to produce the widest numbers and the longest labels. */
const CASES: Array<{ name: string; inputs: () => ModelInputs }> = [
  { name: 'reference', inputs: () => defaultInputs('dubai') },
  { name: 'blank', inputs: () => blankInputs('dubai') },
  {
    name: '500 MW campus',
    inputs: () => {
      const i = structuredClone(defaultInputs('dubai'));
      i.technical.dlcLoadKw = 400_000;
      i.technical.airLoadKw = 100_000;
      return i;
    },
  },
  {
    name: 'billion-dollar land and 2N everything',
    inputs: () => {
      const i = structuredClone(defaultInputs('dubai'));
      i.technical.dlcLoadKw = 400_000;
      i.technical.airLoadKw = 100_000;
      i.technical.electricalRedundancy = '2N';
      i.technical.mechanicalRedundancy = '2N';
      i.cost.landUsd = 2_500_000_000;
      i.cost.contingencyPct = 25;
      return i;
    },
  },
  {
    name: 'deeply negative equity',
    inputs: () => {
      const i = structuredClone(defaultInputs('dubai'));
      i.technical.dlcLoadKw = 400_000;
      i.technical.airLoadKw = 100_000;
      i.commercial.priceUsdPerKwMonth = 1;
      i.energy.tariffUsdPerKwh = 0.9;
      return i;
    },
  },
  {
    name: 'long project name',
    inputs: () => {
      const i = structuredClone(defaultInputs('dubai'));
      i.technical.projectName =
        'Gulf Data Hub — Dubai Silicon Oasis Campus, Phase 2 Expansion and Substation Works';
      return i;
    },
  },
];

describe('every figure fits the column it is printed in', () => {
  for (const c of CASES) {
    it(`${c.name}`, () => {
      const wb = build(c.inputs());
      const bad = overflows(wb);
      expect(bad, `${bad.length} cell(s) would render as ####`).toEqual([]);
    });
  }
});

describe('the width estimator itself', () => {
  /** A test that cannot fail proves nothing, so the estimator is pinned first. */
  it('counts digits, separators, decimals, suffixes and signs', () => {
    expect(renderedWidth(1234567, '#,##0')).toBe(9); // 1,234,567
    expect(renderedWidth(-1234567, '#,##0;[Red](#,##0)')).toBe(11); // (1,234,567)
    expect(renderedWidth(1.5, '0.00"x"')).toBe(5); // 1.50x
    expect(renderedWidth(12.25, '0.0"%"')).toBe(5); // 12.2%  → 12.25 rounds, width 5
    expect(renderedWidth(1_234_567_890, '#,##0')).toBe(13); // 1,234,567,890
    expect(renderedWidth('a label', '@')).toBe(7);
    expect(renderedWidth(new Date(), 'yyyy-mm-dd')).toBe(10);
    expect(renderedWidth(null, '#,##0')).toBe(0);
  });

  it('would catch a value too wide for its column', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Narrow');
    ws.getColumn(1).width = 6;
    ws.getColumn(2).width = 6;
    const cell = ws.getRow(1).getCell(1);
    cell.value = 1_234_567_890;
    cell.numFmt = '#,##0';
    // Occupy the neighbour so nothing can spill into it.
    ws.getRow(1).getCell(2).value = 1;
    expect(overflows(wb)).toHaveLength(1);
  });

  it('lets text spill into an empty neighbour, which Excel does', () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('Spill');
    ws.getColumn(1).width = 6;
    ws.getRow(1).getCell(1).value = 'a very long heading indeed';
    expect(overflows(wb)).toEqual([]);
  });
});

describe('the workbook is a valid file before it is a correct one', () => {
  it('gives every sheet a name Excel will accept', () => {
    const wb = build(defaultInputs('dubai'));
    const names: string[] = [];
    wb.eachSheet((ws) => names.push(ws.name));
    for (const n of names) {
      // Excel refuses a sheet name over 31 characters or containing : \ / ? * [ ]
      expect(n.length, n).toBeLessThanOrEqual(31);
      expect(/[:\\/?*[\]]/.test(n), n).toBe(false);
      expect(n.trim(), 'a blank sheet name').not.toBe('');
    }
    expect(new Set(names).size, 'duplicate sheet names').toBe(names.length);
  });

  it('gives every populated column a width, so nothing renders at the default', () => {
    const wb = build(defaultInputs('dubai'));
    const missing: string[] = [];
    wb.eachSheet((ws) => {
      const used = new Set<number>();
      ws.eachRow({ includeEmpty: false }, (row) => {
        row.eachCell({ includeEmpty: false }, (_cell, col) => used.add(col));
      });
      for (const col of used) {
        if (!ws.getColumn(col).width) missing.push(`${ws.name} column ${col}`);
      }
    });
    expect(missing).toEqual([]);
  });

  /**
   * A label column that cannot hold its own labels pushes text under the first
   * data column, where it is clipped rather than spilled.
   */
  it('fits every row label in the label column', () => {
    const wb = build(defaultInputs('dubai'));
    const tight: string[] = [];
    wb.eachSheet((ws) => {
      const width = ws.getColumn(1).width ?? 0;
      if (!width) return;
      ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
        const cell = row.getCell(1);
        const label = cell.value;
        if (typeof label !== 'string') return;
        // A wrapped label is not a clipped label.
        if (cell.alignment?.wrapText) return;
        const neighbour = row.getCell(2).value;
        if (neighbour === null || neighbour === undefined || neighbour === '') return;
        if (label.length > width + 1) {
          tight.push(`${ws.name}!A${rowNumber} "${label}" (${label.length}) in ${width}`);
        }
      });
    });
    expect(tight).toEqual([]);
  });
});
