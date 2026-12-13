import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../../engine/checks.js';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { buildWorkbook } from '../workbook.js';
import { cellsOf, derive, findRows, formulaInWords, indexWorkbook, referencesOf, type WorkbookIndex } from '../index.js';

/*
 * The index is read off the workbook the writer built, so every expectation here is a
 * fact about the delivered file: a label a reader sees, a formula LibreOffice recalculates
 * in the parity harness. Nothing is asserted that the sheet does not carry.
 */
const inputs = withDerivedInputs(defaultInputs());
const results = runModel(inputs);
let index: WorkbookIndex;

beforeAll(() => {
  index = indexWorkbook(buildWorkbook(inputs, results, runChecks(inputs, results)));
});

describe('indexing the delivered workbook', () => {
  it('reads every sheet, with labels, units, formulas and the cached values', () => {
    expect(index.sheets.map((s) => s.name)).toContain('Returns');
    expect(index.cells.length).toBeGreaterThan(5000);
    const irr = index.byRef.get('Returns!C34')!;
    expect(irr.label).toBe('Levered IRR (with TV)');
    expect(irr.unit).toBe('%');
    expect(irr.formula).toMatch(/^IF\(NPV/);
    expect(irr.value).toBeCloseTo(results.equityIrrWithTvPct!, 6);
    // A scalar on a year-headed sheet is not "year 1".
    expect(irr.header).toBeNull();
  });

  it('heads a schedule cell with its model year and an input with no year', () => {
    const energy = index.byRef.get('Energy!G14')!;
    expect(energy.label).toBe('Energy cost');
    expect(energy.header).toBe('year 5');
    expect(energy.value).toBeCloseTo(results.periods[4].energyCostGross, 3);
    const tariff = index.byRef.get('Inputs!B38')!;
    expect(tariff.label).toBe('Delivered power tariff');
    expect(tariff.unit).toBe('USD/kWh');
    expect(tariff.header).toBeNull();
    expect(tariff.formula).toBeNull();
    expect(tariff.value).toBe(inputs.energy.tariffUsdPerKwh);
  });

  it('finds every formula cell cached: a zero or an empty string is a value, not an absence', () => {
    // ExcelJS's `cell.value` omits a falsy result, which once read 3,132 cached zeros as
    // uncached and had the agent say the file left them blank. `cell.result` keeps them.
    const uncached = index.cells.filter((c) => c.formula && c.value === null);
    expect(uncached.map((c) => `${c.sheet}!${c.address}`)).toEqual([]);
    expect(index.byRef.get('Revenue!C34')!.value).toBe(0);
  });

  it('carries the number format, so a fraction shown as a percent can be read as one', () => {
    expect(index.byRef.get('Returns!C34')!.numFmt).toBe('0.0"%"');
    expect(index.byRef.get('CAPEX!C19')!.numFmt).toBe('0.0000');
  });
});

describe('references in a formula', () => {
  it('reads sheet-qualified, local and ranged references, and nothing else', () => {
    const refs = referencesOf('IF(Inputs!$B$118="Yes",0,SUM($C$24:$AA$24)*G10/LOG10(100))', 'Returns');
    expect(refs).toEqual([
      { sheet: 'Inputs', col: 2, row: 118 },
      { sheet: 'Returns', col: 3, row: 24, toCol: 27, toRow: 24 },
      { sheet: 'Returns', col: 7, row: 10 },
    ]);
  });

  it('does not read a cell address inside a string literal', () => {
    expect(referencesOf('IF(A1="see B2",C3,0)', 'Cover')).toEqual([
      { sheet: 'Cover', col: 1, row: 1 },
      { sheet: 'Cover', col: 3, row: 3 },
    ]);
  });

  it('resolves a range to the indexed cells it covers, in order', () => {
    const cells = cellsOf(index, { sheet: 'Energy', col: 3, row: 14, toCol: 5, toRow: 14 });
    expect(cells.map((c) => c.address)).toEqual(['C14', 'D14', 'E14']);
    expect(cells.every((c) => c.label === 'Energy cost')).toBe(true);
  });
});

describe('a formula in words', () => {
  it('names the row each reference reads, with its year', () => {
    expect(formulaInWords(index, index.byRef.get('Energy!G14')!)).toBe('[Facility energy consumed, year 5] × 1000 × [Delivered tariff, year 5]');
  });

  it('names an input on another sheet and keeps a string literal intact', () => {
    const words = formulaInWords(index, index.byRef.get('Returns!C34')!)!;
    expect(words).toContain('[Equity cash flow including exit, year 1 to year 25]');
    expect(words).toContain('"n/a"');
    expect(words).not.toContain('n ÷ a');
    const tariff = formulaInWords(index, index.byRef.get('Energy!G13')!)!;
    expect(tariff).toBe('[Delivered power tariff on Inputs] × (1+[Tariff escalation on Inputs] ÷ 100)^(5-1)');
  });

  it('is null on a value cell', () => {
    expect(formulaInWords(index, index.byRef.get('Inputs!B38')!)).toBeNull();
  });
});

describe('finding a row by the words a person uses', () => {
  it('ranks the row named over the check row that mentions it, and reads an acronym', () => {
    const hits = findRows(index, 'IDC', 3);
    expect(hits[0].label).toBe('Interest during construction');
    expect(findRows(index, 'how is interest during construction derived', 1)[0].label).toBe('Interest during construction');
  });

  it('returns a schedule row with one cell per model year', () => {
    const hit = findRows(index, 'energy cost', 1)[0];
    expect(hit.sheet).toBe('Energy');
    expect(hit.cells.filter((c) => c.header?.startsWith('year ')).length).toBe(results.periods.length);
  });

  it('finds nothing for words no label carries', () => {
    expect(findRows(index, 'zzqx plover')).toEqual([]);
  });
});

describe('a derivation', () => {
  it('expands the rows a formula reads, one level per depth, and stops at inputs', () => {
    const d = derive(index, index.byRef.get('Energy!G14')!, 2);
    expect(d.reads.map((r) => r.cell.label)).toEqual(['Facility energy consumed', 'Delivered tariff']);
    const tariff = d.reads[1];
    expect(tariff.reads.map((r) => r.cell.label)).toEqual(['Delivered power tariff', 'Tariff escalation']);
    expect(tariff.reads[0].cell.sheet).toBe('Inputs');
    expect(tariff.reads[0].reads).toEqual([]);
    expect(derive(index, index.byRef.get('Energy!G14')!, 0).reads).toEqual([]);
  });

  it('expands a row read across years once, not once per year', () => {
    const d = derive(index, index.byRef.get('Returns!C34')!, 1);
    const labels = d.reads.map((r) => r.cell.label);
    expect(labels.filter((l) => l === 'Equity cash flow including exit')).toHaveLength(1);
  });
});
