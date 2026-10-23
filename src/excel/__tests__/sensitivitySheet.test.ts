import JSZip from 'jszip';
import { describe, expect, it, beforeAll } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { defaultColumns, runSensitivity } from '../../engine/sensitivity.js';
import { buildWorkbook, workbookToBuffer } from '../workbook.js';
import { IN, OVERRIDE_ROW } from '../cells.js';
import type { SensitivityRequest } from '../../engine/sensitivity.js';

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
let bookXml: string;

beforeAll(async () => {
  const wb = buildWorkbook(inputs, results, [], undefined, [request]);
  const buffer = await workbookToBuffer(wb);
  const zip = await JSZip.loadAsync(buffer);
  const book = await zip.file('xl/workbook.xml')!.async('string');
  const rels = await zip.file('xl/_rels/workbook.xml.rels')!.async('string');
  const rid = /<sheet[^>]*name="Sensitivity"[^>]*r:id="([^"]+)"/.exec(book)![1];
  const target = new RegExp(`Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)![1];
  sheetXml = await zip.file(`xl/${target.replace(/^\/?xl\//, '')}`)!.async('string');
  bookXml = book;
});

describe('the sensitivity grid is a live data table', () => {
  it('writes a well-formed data table for every grid in the pack', () => {
    const all = [...sheetXml.matchAll(/<f t="dataTable"[^>]*\/>/g)].map((m) => m[0]);
    // The workbook now carries the whole pack, not the one grid the user had on
    // screen, so "exactly one" is no longer the invariant. What still has to
    // hold is that each one is a proper two-variable table.
    expect(all.length).toBeGreaterThan(1);
    for (const f of all) {
      expect(f).toContain('dt2D="1"');
      expect(f).toContain('dtr="0"');
      expect(f).toMatch(/ref="[A-Z]+\d+:[A-Z]+\d+"/);
      // Two different input cells. The same cell twice would substitute one
      // axis into both and produce a grid that varies along its diagonal only.
      const [, r1, r2] = /r1="(\$[A-Z]+\$\d+)" r2="(\$[A-Z]+\$\d+)"/.exec(f)!;
      expect(r1).not.toBe(r2);
    }
  });

  it('gives every grid its own region, with none overlapping another', () => {
    // Two tables sharing a cell is a file Excel will refuse to open, and with
    // this many grids stacked on one sheet an off-by-one in the row advance
    // would do it.
    const refs = [...sheetXml.matchAll(/<f t="dataTable" ref="([A-Z]+)(\d+):([A-Z]+)(\d+)"/g)].map(
      (m) => ({
        c1: m[1].charCodeAt(0),
        r1: Number(m[2]),
        c2: m[3].charCodeAt(0),
        r2: Number(m[4]),
      }),
    );
    expect(refs.length).toBeGreaterThan(1);
    expect(new Set(refs.map((r) => `${r.c1}:${r.r1}`)).size).toBe(refs.length);
    for (let i = 0; i < refs.length; i += 1) {
      for (let j = i + 1; j < refs.length; j += 1) {
        const a = refs[i];
        const b = refs[j];
        const overlap = a.c1 <= b.c2 && b.c1 <= a.c2 && a.r1 <= b.r2 && b.r1 <= a.r2;
        expect(overlap, `grid ${i} overlaps grid ${j}`).toBe(false);
      }
    }
  });

  it('holds the tables until F9 so the file does not appear to hang on opening', () => {
    // Every cell of every grid is a whole model re-run. On plain automatic
    // calculation Excel would run all of them before showing anything.
    expect(bookXml).toMatch(/<calcPr[^>]*calcMode="autoNoTable"/);
    // The rest of the book still recalculates on load, or the model would open
    // stale as well as held.
    expect(bookXml).toMatch(/<calcPr[^>]*fullCalcOnLoad="1"/);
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
