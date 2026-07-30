import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../../engine/checks';
import { defaultInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import type { DealAnalysis } from '../../deals/types';
import { SHEET_NAMES } from '../sheets';
import { buildWorkbook } from '../workbook';

/**
 * A synthetic deal. Real deal files are commercially sensitive and gitignored, so
 * the test suite must never depend on one being present — these numbers are made
 * up and chosen to be obviously fake.
 */
const fixture: DealAnalysis = {
  id: 'test-deal',
  label: 'Test Counterparty — 4 MW',
  source: 'Synthetic fixture, not a real proposal',
  classification: 'TEST DATA — NOT CONFIDENTIAL',
  summary: 'A fabricated case used to exercise the deal sheet writer.',
  variants: [
    {
      id: 'only',
      label: 'Solution A',
      note: 'The only variant in the fixture.',
      assumptions: [
        { label: 'Capacity', value: 4, unit: 'MW' },
        { label: 'Lease rate', value: 150, unit: 'USD/kW/mo' },
        { label: 'Repayment type', value: 'Annuity', unit: 'text' },
      ],
      outputs: [
        { label: 'Run-rate revenue', value: 7_200_000, unit: 'USD' },
        { label: 'Run-rate EBITDA', value: 5_000_000, unit: 'USD' },
        { label: 'Project debt', value: 40_000_000, unit: 'USD' },
        { label: 'Levered IRR (with TV)', value: 18.0, unit: '%' },
      ],
      inputs: {
        ...defaultInputs('dubai'),
        technical: { ...defaultInputs('dubai').technical, itLoadMw: 4, horizonYears: 10 },
      },
      mappingNotes: ['Every figure here is invented.'],
      sensitivities: [
        {
          metric: 'Levered IRR (with TV)',
          columnAxis: 'Lease price ($/kW/month)',
          columns: [150, 160, 170],
          rowAxis: 'Lease tenor',
          rows: [
            { label: '10.0 years', values: [18.0, 20.0, 22.0] },
            { label: '7.0 years', values: [0.0, 4.0, 8.0] },
          ],
        },
      ],
    },
  ],
  reconciliation: ['The fixture exists to test layout, not to reconcile to anything.'],
};

const inputs = defaultInputs('dubai');
const results = runModel(inputs);
const checks = runChecks(inputs, results);

const load = async (deal?: DealAnalysis): Promise<ExcelJS.Workbook> => {
  const wb = buildWorkbook(
    inputs,
    results,
    checks,
    { generatedAt: new Date('2026-07-30T00:00:00Z'), appVersion: '1.0.0' },
    deal,
  );
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  return reloaded;
};

let withDeal: ExcelJS.Workbook;
let withoutDeal: ExcelJS.Workbook;

beforeAll(async () => {
  withDeal = await load(fixture);
  withoutDeal = await load(undefined);
});

const textOf = (ws: ExcelJS.Worksheet): string[] => {
  const values: string[] = [];
  ws.eachRow((row) => {
    row.eachCell((cell) => {
      if (typeof cell.value === 'string') values.push(cell.value);
    });
  });
  return values;
};

describe('deal sheet', () => {
  it('adds a tenth sheet only when a deal is attached', () => {
    expect(withoutDeal.worksheets.map((w) => w.name)).toEqual([...SHEET_NAMES]);
    expect(withDeal.worksheets.map((w) => w.name)).toEqual([...SHEET_NAMES, 'Deal Analysis']);
  });

  it('leaves the nine model sheets untouched', async () => {
    for (const name of SHEET_NAMES) {
      const a = withDeal.getWorksheet(name);
      const b = withoutDeal.getWorksheet(name);
      expect(a?.rowCount).toBe(b?.rowCount);
      expect(a?.columnCount).toBe(b?.columnCount);
    }
  });

  it('carries the source document handling marking onto the sheet', () => {
    const ws = withDeal.getWorksheet('Deal Analysis');
    expect(ws?.getCell('A1').value).toBe(fixture.classification);
    expect(textOf(ws as ExcelJS.Worksheet)).toContain(`Source: ${fixture.source}`);
  });

  it('writes the source assumptions, outputs and sensitivity grid', () => {
    const text = textOf(withDeal.getWorksheet('Deal Analysis') as ExcelJS.Worksheet);
    expect(text).toContain('SOLUTION A');
    expect(text).toContain('Lease rate');
    expect(text).toContain('Run-rate EBITDA');
    expect(text).toContain('Levered IRR (with TV) — source document');
    expect(text).toContain('10.0 years');
    expect(text).toContain('7.0 years');
  });

  it('prints the mapping notes and the reconciliation, not just the numbers', () => {
    const text = textOf(withDeal.getWorksheet('Deal Analysis') as ExcelJS.Worksheet);
    expect(text).toContain('How this case was mapped onto the model');
    for (const note of fixture.variants[0].mappingNotes) {
      expect(text).toContain(`— ${note}`);
    }
    for (const item of fixture.reconciliation) {
      expect(text).toContain(`— ${item}`);
    }
  });

  it('puts the source figure, the model figure and the difference side by side', () => {
    const ws = withDeal.getWorksheet('Deal Analysis') as ExcelJS.Worksheet;
    let headerRow = -1;
    ws.eachRow((row, index) => {
      if (row.getCell(1).value === 'Metric' && row.getCell(2).value === 'Source') headerRow = index;
    });
    expect(headerRow).toBeGreaterThan(0);
    expect(ws.getCell(headerRow, 3).value).toBe('This model');
    expect(ws.getCell(headerRow, 4).value).toBe('Difference');

    // Find the debt row and check the difference column is source minus model.
    let debtRow = -1;
    ws.eachRow((row, index) => {
      if (row.getCell(1).value === 'Project debt') debtRow = index;
    });
    const source = Number(ws.getCell(debtRow, 2).value);
    const model = Number(ws.getCell(debtRow, 3).value);
    const delta = Number(ws.getCell(debtRow, 4).value);
    expect(source).toBe(40_000_000);
    expect(delta).toBeCloseTo(model - source, 2);
  });

  it('marks a metric the source does not state as not applicable', () => {
    const ws = withDeal.getWorksheet('Deal Analysis') as ExcelJS.Worksheet;
    let row = -1;
    ws.eachRow((r, index) => {
      if (r.getCell(1).value === 'Development yield') row = index;
    });
    // The fixture states no development yield, so the difference cannot be struck.
    expect(ws.getCell(row, 2).value).toBeFalsy();
    expect(ws.getCell(row, 4).value).toBe('n/a');
  });
});
