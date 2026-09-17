import JSZip from 'jszip';
import { describe, expect, it, beforeAll } from 'vitest';
import { defaultInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import { defaultColumns, runSensitivity } from '../../engine/sensitivity';
import { buildWorkbook, workbookToBuffer } from '../workbook';
import { IN, OVERRIDE_ROW } from '../cells';
import type { SensitivityRequest } from '../../engine/sensitivity';

const inputs = defaultInputs('abu-dhabi');
const results = runModel(inputs);
const request: SensitivityRequest = {
  metric: 'levered-with-tv',
  columnAxis: 'interest-rate',
  columns: defaultColumns(inputs, 'interest-rate'),
  rowAxis: 'gearing',
  rows: defaultColumns(inputs, 'gearing'),
};

let sheetXml: string;

beforeAll(async () => {
  const wb = buildWorkbook(inputs, results, [], undefined, [request]);
  const buffer = await workbookToBuffer(wb);
  const zip = await JSZip.loadAsync(buffer);
  const book = await zip.file('xl/workbook.xml')!.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  const rid = /<sheet[^>]*name="Sensitivity"[^>]*r:id="([^"]+)"/.exec(book)![1];
  const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)![1];
  sheetXml = await zip.file(`xl/${target.replace(/^\/?xl\//, '')}`)!.async('string');
});

describe('the sensitivity grid is a live data table', () => {
  it('writes exactly one data table element, on the interior anchor', () => {
    expect(sheetXml.match(/t="dataTable"/g)).toHaveLength(1);
    const f = /<f t="dataTable"[^>]*\/>/.exec(sheetXml);
    expect(f).not.toBeNull();
    expect(f![0]).toContain('dt2D="1"');
    expect(f![0]).toContain('dtr="0"');
  });

  it('substitutes the column axis across the top and the row axis down the side', () => {
    // The orientation is the one thing that fails silently: swap these and the
    // grid transposes into numbers that still look plausible. Excel's "row input
    // cell" takes the values along the top row, which is this grid's column axis.
    const f = /<f t="dataTable"[^>]*\/>/.exec(sheetXml)![0];
    expect(f).toContain(`r1="$B$${OVERRIDE_ROW[request.columnAxis]}"`);
    expect(f).toContain(`r2="$B$${OVERRIDE_ROW[request.rowAxis]}"`);
  });

  it('covers the whole interior and nothing outside it', () => {
    const ref = /ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/.exec(
      /<f t="dataTable"[^>]*\/>/.exec(sheetXml)![0],
    )!;
    const width = ref[3].charCodeAt(0) - ref[1].charCodeAt(0) + 1;
    const height = Number(ref[4]) - Number(ref[2]) + 1;
    expect(width).toBe(request.columns.length);
    expect(height).toBe(request.rows.length);
  });

  it('keeps the engine value cached on the anchor, so the grid reads right unrecalculated', () => {
    const anchor = /<c r="[A-Z]+\d+"[^>]*><f t="dataTable"[^>]*\/><v>([^<]+)<\/v><\/c>/.exec(
      sheetXml,
    );
    expect(anchor).not.toBeNull();
    const grid = runSensitivity(inputs, request);
    expect(Number(anchor![1])).toBeCloseTo(grid.rows[0].cells[0] ?? 0, 6);
  });

  it('leaves every override blank, so a downloaded file reads the Inputs sheet', () => {
    for (const row of Object.values(OVERRIDE_ROW)) {
      // A written value here would pin the whole model to one scenario.
      expect(sheetXml).not.toMatch(new RegExp(`<c r="B${row}"[^>]*><v>`));
    }
  });

  it('resolves every axis input through its override cell', () => {
    // If a schedule still read the typed cell, that axis would be dead in the
    // grid however correct the data table was.
    const resolved = [
      IN.priceUsdPerKwMonth, IN.targetYieldOnCostPct, IN.leaseTermYears,
      IN.regionalCostIndex, IN.interestRatePct, IN.exitEbitdaMultiple, IN.gearingPct,
    ];
    for (const address of resolved) {
      const row = Number(address.split('$')[2]);
      expect(row).toBeGreaterThanOrEqual(101);
    }
    expect(new Set(resolved).size).toBe(resolved.length);
  });
});
