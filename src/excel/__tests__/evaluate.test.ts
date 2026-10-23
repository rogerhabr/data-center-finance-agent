import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../../engine/checks.js';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { buildWorkbook } from '../workbook.js';
import { evaluateFormula } from '../evaluate.js';
import { indexWorkbook, type WorkbookIndex } from '../index.js';

/*
 * Every figure the evaluator returns is checked against the engine or against a closed
 * form, never against itself. The finance functions are the ones the evaluator defines,
 * so each is held to its definition.
 */
const inputs = withDerivedInputs(defaultInputs());
const results = runModel(inputs);
let index: WorkbookIndex;

beforeAll(() => {
  index = indexWorkbook(buildWorkbook(inputs, results, runChecks(inputs, results)));
});

describe('arithmetic over the workbook', () => {
  it('sums a row across years to the engine total, and lists every cell it read', () => {
    const e = evaluateFormula(index, 'SUM(Energy!E14:L14)');
    const engine = results.periods.slice(2, 10).reduce((a, p) => a + p.energyCostGross, 0);
    expect(e.error).toBeNull();
    expect(e.value).toBeCloseTo(engine, 3);
    expect(e.read).toHaveLength(8);
    expect(e.read[0]).toEqual({ ref: 'Energy!E14', label: 'Energy cost', header: 'year 3', value: results.periods[2].energyCostGross });
    expect(e.uncached).toEqual([]);
  });

  it('takes a difference across sheets, and a leading = is allowed', () => {
    const e = evaluateFormula(index, '=Cashflow!J8-Cashflow!J25');
    expect(e.value).toBeCloseTo(results.periods[7].ebitda - results.periods[7].cfads, 3);
    expect(e.read.map((r) => r.label)).toEqual(['EBITDA', 'CFADS']);
  });

  it('reads an unqualified reference on the sheet given', () => {
    expect(evaluateFormula(index, 'C34', 'Returns').value).toBeCloseTo(results.equityIrrWithTvPct!, 9);
    expect(evaluateFormula(index, 'B38', 'Inputs').value).toBe(inputs.energy.tariffUsdPerKwh);
  });

  it('reads a cached zero as zero', () => {
    const e = evaluateFormula(index, 'SUM(Revenue!C34:D34)');
    expect(e.value).toBe(0);
    expect(e.uncached).toEqual([]);
  });
});

describe('the finance functions, against their definitions and the engine', () => {
  it('IRR over the equity row reproduces the engine equity IRR', () => {
    const e = evaluateFormula(index, 'IRR(Returns!C24:AA24)*100');
    expect(e.error).toBeNull();
    expect(e.value).toBeCloseTo(results.equityIrrWithTvPct!, 6);
  });

  it('NPV discounts the first flow one period, as Excel does', () => {
    // NPV(10%, 110) = 110 / 1.1 = 100
    expect(evaluateFormula(index, 'NPV(0.1,110)').value).toBeCloseTo(100, 9);
    expect(evaluateFormula(index, 'NPV(0.1,{110,121})').value).toBeCloseTo(200, 9);
  });

  it('IRR solves a known rate, and refuses a series with no root', () => {
    // -100 then 110: IRR 10%
    expect(evaluateFormula(index, 'IRR({-100,110})').value).toBeCloseTo(0.1, 9);
    // -100, 60, 60: 1.1^2 ... solve: r = 13.07%
    expect(evaluateFormula(index, 'IRR({-100,60,60})').value).toBeCloseTo(0.1306623862918, 8);
    expect(evaluateFormula(index, 'IRR({100,110})').error).toBe('#NUM!');
  });

  it('PMT, PV and FV satisfy the annuity identities', () => {
    // 1,000,000 over 10 years at 7%: pmt = 1e6 * 0.07 / (1 - 1.07^-10) = 142,377.50
    expect(evaluateFormula(index, 'PMT(0.07,10,1000000)').value).toBeCloseTo(-142377.5025, 3);
    expect(evaluateFormula(index, 'PV(0.07,10,-142377.5025)').value).toBeCloseTo(1000000, 2);
    expect(evaluateFormula(index, 'FV(0.07,10,0,-1000000)').value).toBeCloseTo(1000000 * 1.07 ** 10, 2);
    expect(evaluateFormula(index, 'PMT(0,10,1000)').value).toBe(-100);
  });

  it('XNPV and XIRR use actual days over 365', () => {
    // -100 on 2026-01-01 (serial 46023), +110 on 2027-01-01 (46388): 365 days → XIRR 10%
    expect(evaluateFormula(index, 'XIRR({-100,110},{46023,46388})').value).toBeCloseTo(0.1, 6);
    expect(evaluateFormula(index, 'XNPV(0.1,{-100,110},{46023,46388})').value).toBeCloseTo(0, 6);
  });

  it('MAX and MIN over a row agree with the engine', () => {
    const cfads = results.periods.map((p) => p.cfads);
    expect(evaluateFormula(index, 'MAX(Cashflow!C25:AA25)').value).toBeCloseTo(Math.max(...cfads), 3);
    expect(evaluateFormula(index, 'MIN(Cashflow!C25:AA25)').value).toBeCloseTo(Math.min(...cfads), 3);
    expect(evaluateFormula(index, 'LARGE({1,5,3},2)').value).toBe(3);
  });
});

describe('what it refuses', () => {
  it('an unknown function is an error, not a guess', () => {
    const e = evaluateFormula(index, 'PLOVER(1)');
    expect(e.value).toBeNull();
    expect(e.error).toBeTruthy();
  });

  it('a division by zero is the Excel error', () => {
    expect(evaluateFormula(index, 'Energy!G10/0').error).toBe('#DIV/0!');
  });

  it('a bare range is not one value', () => {
    const e = evaluateFormula(index, 'Cashflow!C25:AA25');
    expect(e.value).toBeNull();
    expect(e.error).toBeTruthy();
  });

  it('reports a cell with no cached value rather than reading it as zero', () => {
    const synthetic: WorkbookIndex = { ...index, byRef: new Map(index.byRef) };
    synthetic.byRef.set('Returns!Z99', { sheet: 'Returns', address: 'Z99', row: 99, col: 26, label: 'Synthetic', unit: null, header: null, note: null, formula: '1+1', value: null, numFmt: null });
    const e = evaluateFormula(synthetic, 'Z99+1', 'Returns');
    expect(e.uncached).toEqual(['Returns!Z99']);
  });
});
