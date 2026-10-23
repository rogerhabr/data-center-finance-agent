import ExcelJS from 'exceljs';
import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../../engine/checks.js';
import { defaultInputs } from '../../engine/defaults.js';
import { runFinancing } from '../../engine/financing.js';
import { runModel } from '../../engine/model.js';
import { buildWorkbook, workbookToBuffer } from '../workbook.js';
import { yearCol } from '../cells.js';

const inputs = defaultInputs('dubai');
const results = runModel(inputs);
const position = runFinancing(inputs, results);

let ws: ExcelJS.Worksheet;

beforeAll(async () => {
  const wb = buildWorkbook(inputs, results, runChecks(inputs, results));
  const reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(await workbookToBuffer(wb));
  const found = reloaded.getWorksheet('Covenants');
  if (!found) throw new Error('no Covenants sheet');
  ws = found;
});

/** First row with this exact label. Measures come before the tests that read them. */
const rowOf = (label: string): number => {
  let row = 0;
  ws.eachRow((r, n) => {
    if (row === 0 && String(r.getCell('A').value ?? '') === label) row = n;
  });
  if (row === 0) throw new Error(`no row "${label}"`);
  return row;
};

/** A verdict row, which now carries its threshold in the label. */
const testRowOf = (label: string): number => {
  let row = 0;
  ws.eachRow((r, n) => {
    const a = String(r.getCell('A').value ?? '');
    if (row === 0 && (a.startsWith(`${label} — floor`) || a.startsWith(`${label} — ceiling`))) {
      row = n;
    }
  });
  if (row === 0) throw new Error(`no test row "${label}"`);
  return row;
};

const formulaAt = (address: string): string => {
  const v = ws.getCell(address).value;
  if (v && typeof v === 'object' && 'formula' in v) return (v as ExcelJS.CellFormulaValue).formula;
  throw new Error(`${address} carries no formula: ${JSON.stringify(v)}`);
};

const cachedAt = (address: string): number | string => {
  const v = ws.getCell(address).value;
  if (v && typeof v === 'object' && 'formula' in v) {
    return ((v as ExcelJS.CellFormulaValue).result ?? '') as number | string;
  }
  return v as number | string;
};

/**
 * The sheet is only worth having if it computes. A covenant table of pasted
 * numbers tells a board what was true when the file was written, which is
 * exactly when nobody needed telling.
 */
describe('every figure on the covenant sheet is a formula', () => {
  const measures = [
    'Minimum DSCR, stabilised',
    'Minimum ICR',
    'Minimum LLCR',
    'LLCR at close',
    'Minimum PLCR',
    'Gearing achieved',
    'Peak debt / EBITDA',
    'Reserve tail',
    'Weighted average debt life',
    'Equity IRR, with terminal value',
    'Development yield on cost',
  ];

  it('computes every measure rather than carrying it', () => {
    for (const label of measures) {
      expect(() => formulaAt(`C${rowOf(label)}`), label).not.toThrow();
    }
  });

  it('reaches back into the schedules rather than re-deriving', () => {
    // Each of these has to read a sheet that actually holds the cash, or it is
    // a second implementation waiting to disagree with the first.
    expect(formulaAt(`C${rowOf('Peak debt / EBITDA')}`)).toContain('Debt!');
    expect(formulaAt(`C${rowOf('Peak debt / EBITDA')}`)).toContain('Cashflow!');
    expect(formulaAt(`C${rowOf('Gearing achieved')}`)).toContain('CAPEX!');
    expect(formulaAt(`C${rowOf('Weighted average debt life')}`)).toContain('Debt!');
    expect(formulaAt(`C${rowOf('Equity IRR, with terminal value')}`)).toContain('Returns!');
  });

  it('takes every threshold from the Inputs sheet, never from a literal', () => {
    // The whole request was no hardwired values. A threshold baked into the
    // formula cannot be changed by the person reading the workbook, which
    // defeats the point of shipping them a model rather than a PDF.
    const tests = [
      'Minimum DSCR',
      'Distribution lock-up DSCR',
      'Minimum interest cover (ICR)',
      'Loan life cover (LLCR)',
      'Project life cover (PLCR)',
      'Gearing achieved',
      'Peak debt / EBITDA',
      'Reserve tail',
      'Weighted average debt life',
      'Equity IRR',
      'Development yield on cost',
    ];
    const seen = new Set<string>();
    for (const label of tests) {
      const f = formulaAt(`C${testRowOf(label)}`);
      expect(f, `${label} is not a test`).toContain('"Clears"');
      const cells = f.match(/Inputs!\$B\$\d+/g);
      expect(cells, `${label} reads no Inputs cell`).not.toBeNull();
      for (const c of cells ?? []) seen.add(c);
    }
    // Eleven tests, eleven distinct threshold cells — one shared, since the
    // covenant and the lock-up are both struck on minimum DSCR.
    expect(seen.size).toBeGreaterThanOrEqual(10);
  });

  it('writes the year numbers the window tests compare against', () => {
    // Without them every "year past maturity" test reads a blank as zero, never
    // fires, and LLCR goes on being computed for years with no cash left.
    expect(ws.getCell('A4').value).toBe('MODEL YEAR');
    expect(ws.getCell(`${yearCol(1)}4`).value).toBe(1);
    expect(ws.getCell(`${yearCol(results.periods.length)}4`).value).toBe(results.periods.length);
  });
});

describe('the sheet agrees with the engine', () => {
  const close = (label: string, actual: number | null, places = 4) => {
    const cached = cachedAt(`C${rowOf(label)}`);
    if (actual === null) {
      expect(cached, label).toBe('');
      return;
    }
    expect(Number(cached), label).toBeCloseTo(actual, places);
  };

  it('carries the engine value on every measure', () => {
    close('Minimum DSCR, stabilised', results.minDscrStabilised);
    close('Minimum ICR', position.minIcr);
    close('Minimum LLCR', position.minLlcr);
    close('LLCR at close', position.llcrAtClose);
    close('Minimum PLCR', position.minPlcr);
    close('Gearing achieved', position.gearingAchievedPct);
    close('Reserve tail', position.reserveTailYears);
    close('Weighted average debt life', position.weightedAverageLifeYears);
  });

  it('reads the same window the engine measured over', () => {
    expect(cachedAt(`C${rowOf('Project ends in year')}`)).toBe(position.projectEndYear);
    expect(cachedAt(`C${rowOf('Debt schedule would clear in year')}`)).toBe(
      position.scheduledMaturityYear,
    );
    expect(cachedAt(`C${rowOf('Debt is actually repaid in year')}`)).toBe(position.loanMaturityYear);
  });

  it('stops LLCR and PLCR where the engine stops them', () => {
    const llcr = rowOf('LLCR — loan life cover');
    const plcr = rowOf('PLCR — project life cover');
    for (let y = 1; y <= results.periods.length; y += 1) {
      const engineLlcr = position.cover[y - 1].llcr;
      const cell = cachedAt(`${yearCol(y)}${llcr}`);
      if (engineLlcr === null) {
        expect(cell, `LLCR year ${y} should be blank`).toBe('');
      } else {
        expect(Number(cell), `LLCR year ${y}`).toBeCloseTo(engineLlcr, 6);
      }
      const enginePlcr = position.cover[y - 1].plcr;
      const pcell = cachedAt(`${yearCol(y)}${plcr}`);
      if (enginePlcr === null) {
        expect(pcell, `PLCR year ${y} should be blank`).toBe('');
      } else {
        expect(Number(pcell), `PLCR year ${y}`).toBeCloseTo(enginePlcr, 6);
      }
    }
  });

  it('counts the same breaches the app does', () => {
    const failed = position.criteria.filter((x) => x.status === 'fail').length;
    expect(cachedAt(`C${rowOf('Criteria breached')}`)).toBe(failed);
    // And counts them off its own verdict cells rather than being told.
    expect(formulaAt(`C${rowOf('Criteria breached')}`)).toContain('COUNTIF');
  });
});

/**
 * Every verdict row, and the two ways one could read "Clears" without clearing.
 *
 * The measure rows above return the text `"n/a"` when a figure does not solve —
 * an equity IRR on a series that never turns, for one. Text sorts above every
 * number in a spreadsheet, so `"n/a">=15` evaluated TRUE and the row read
 * **Clears** against its floor. A case with no computable return showed as
 * clearing its hurdle, and because the verdicts are text the numeric parity
 * sweep never compared them; the only thing that caught it was the breach count
 * being one out.
 *
 * The second is a threshold of zero, which `judge` treats as no covenant at all
 * while the sheet happily tested against it.
 */
describe('a verdict cannot clear on a value that is not a number', () => {
  it('guards every test row on ISNUMBER and on a positive threshold', () => {
    const verdicts: Array<{ label: string; formula: string }> = [];
    ws.eachRow((r) => {
      const label = String(r.getCell('A').value ?? '');
      if (!/ — (floor|ceiling) /.test(label)) return;
      const v = r.getCell('C').value as { formula?: string } | null;
      verdicts.push({ label, formula: v?.formula ?? '' });
    });

    // The denominator. Eleven criteria are written; a loop that found none would
    // pass every assertion below.
    expect(verdicts.length, 'no verdict rows were found').toBe(position.criteria.length);

    for (const { label, formula } of verdicts) {
      expect(formula, `${label} has no formula`).not.toBe('');
      expect(formula, `${label} would clear on the text "n/a"`).toContain('ISNUMBER(');
      expect(formula, `${label} tests against a non-positive threshold`).toContain('<=0');
      expect(formula, `${label} lost its BREACH branch`).toContain('BREACH');
      // The tolerance the engine judges on, mirrored. Without it a ratio sitting
      // on its threshold cleared in the app and breached here.
      expect(formula, `${label} carries no tolerance`).toMatch(/\*\(1[-+]0\.000000001000\)/);
    }
  });

  it('counts the verdicts it wrote, not a number it was handed', () => {
    const row = rowOf('Criteria breached');
    const v = ws.getCell(`C${row}`).value as { formula?: string; result?: number } | null;
    expect(v?.formula, 'the breach count is hard-coded').toContain('COUNTIF(');
    expect(v?.result).toBe(position.criteria.filter((x) => x.status === 'fail').length);
  });
});
