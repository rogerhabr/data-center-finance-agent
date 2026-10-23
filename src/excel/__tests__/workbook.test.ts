import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { beforeAll, describe, expect, it } from 'vitest';
import { runChecks } from '../../engine/checks.js';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { COOLING } from '../../engine/reference.js';
import { HYBRID_LABEL, deliveryRatioFor } from '../../engine/coolingProfile.js';
import { solveCoolingDelivery } from '../../engine/coolingDelivery.js';
import { resolveDeployment } from '../../engine/deployment.js';
import { reseedFromReference } from '../../state.js';
import { runModel } from '../../engine/model.js';
import {
  buildWorkbook,
  mechanicalCapacityFactorFormula,
  workbookFileName,
  workbookToBuffer,
} from '../workbook.js';
import { SHEET_NAMES } from '../sheets.js';
import { IN, yearCol } from '../cells.js';
import type { ModelInputs } from '../../engine/types.js';

const inputs = defaultInputs('dubai');
const results = runModel(inputs);
const checks = runChecks(inputs, results);

let reloaded: ExcelJS.Workbook;
let archive: JSZip;

beforeAll(async () => {
  const wb = buildWorkbook(inputs, results, checks, {
    generatedAt: new Date('2026-07-30T00:00:00.000Z'),
    appVersion: '1.0.0',
  });
  // Through workbookToBuffer, so the tests read the file as downloaded —
  // data tables injected — rather than ExcelJS's intermediate output.
  const buffer = await workbookToBuffer(wb);
  reloaded = new ExcelJS.Workbook();
  await reloaded.xlsx.load(buffer);
  archive = await JSZip.loadAsync(buffer);
});

const partText = async (path: string): Promise<string> => {
  const file = archive.file(path);
  if (!file) throw new Error(`missing part ${path}`);
  return file.async('string');
};

const sheet = (name: string): ExcelJS.Worksheet => {
  const ws = reloaded.getWorksheet(name);
  if (!ws) throw new Error(`missing sheet ${name}`);
  return ws;
};

/** Row number whose column A label matches exactly. */
const rowOf = (name: string, label: string): number => {
  const ws = sheet(name);
  for (let r = 1; r <= ws.rowCount; r += 1) {
    if (ws.getCell(`A${r}`).value === label) return r;
  }
  throw new Error(`label "${label}" not found on ${name}`);
};

const cell = (name: string, address: string): ExcelJS.Cell => sheet(name).getCell(address);

/**
 * ExcelJS writes `<v>0</v>` for a zero cached result but its own reader drops
 * falsy results on load, so a formula cell that comes back without `result` is
 * a cached zero. The written XML is asserted directly in `xlsx payload`.
 */
const cachedNumber = (name: string, address: string): number => {
  const value = cell(name, address).value;
  if (typeof value === 'number') return value;
  if (value && typeof value === 'object' && 'formula' in value) {
    const result = (value as ExcelJS.CellFormulaValue).result;
    if (result === undefined || result === '') return 0;
    return Number(result);
  }
  throw new Error(`${name}!${address} is not numeric: ${JSON.stringify(value)}`);
};

const formulaOf = (name: string, address: string): string => {
  const value = cell(name, address).value;
  if (value && typeof value === 'object' && 'formula' in value) {
    return (value as ExcelJS.CellFormulaValue).formula;
  }
  throw new Error(`${name}!${address} carries no formula`);
};

describe('workbook structure', () => {
  it('delivers exactly the nine documented sheets, in order', () => {
    expect(reloaded.worksheets.map((w) => w.name)).toEqual([...SHEET_NAMES]);
  });

  it('asks Excel to recalculate on open so cached values can never mislead', async () => {
    expect(await partText('xl/workbook.xml')).toContain('fullCalcOnLoad="1"');
  });

  it('names the file from the project and the generation date', () => {
    const named = { ...inputs, technical: { ...inputs.technical, projectName: 'Dubai South DC1' } };
    expect(workbookFileName(named, new Date('2026-07-30T00:00:00Z'))).toBe(
      'dubai-south-dc1-financial-model-20260730.xlsx',
    );
  });
});

describe('inputs sheet', () => {
  it('writes each assumption at the address the formula map expects', () => {
    expect(cachedNumber('Inputs', 'B6')).toBe(inputs.technical.itLoadMw);
    // B7 is the derived annual PUE now, not an entered one.
    expect(cachedNumber('Inputs', 'B7')).toBeCloseTo(results.effectivePue, 9);
    expect(cell('Inputs', 'B8').value).toContain('5N/4');
    expect(cell('Inputs', 'B9').value).toContain('N+1');
    expect(cachedNumber('Inputs', 'B29')).toBe(inputs.commercial.priceUsdPerKwMonth);
    expect(cachedNumber('Inputs', 'B33')).toBe(inputs.commercial.leaseTermYears);
    expect(cachedNumber('Inputs', 'B53')).toBe(inputs.finance.gearingPct);
    expect(cachedNumber('Inputs', 'B63')).toBe(inputs.finance.exitEbitdaMultiple);
    expect(cachedNumber('Inputs', 'B64')).toBe(inputs.finance.exitTaxRatePct);
    // The terminal value basis and the figure it reads when that basis says to.
    expect(cell('Inputs', 'B65').value).toBe('Multiple');
    expect(cachedNumber('Inputs', 'B66')).toBe(inputs.finance.terminalValueUsd);
    expect(cachedNumber('Inputs', 'B67')).toBe(inputs.technical.dlcRackKw);
    expect(cachedNumber('Inputs', 'B68')).toBe(inputs.technical.tcsSupplyTempC);
    expect(cachedNumber('Inputs', 'B70')).toBe(inputs.technical.fwsLiquidSupplyTempC);
    expect(cachedNumber('Inputs', 'B73')).toBe(inputs.technical.fwsAirReturnTempC);
    expect(cell('Inputs', 'B5').value).toContain('Dubai');
  });

  /*
   * The two derived PUEs, and which cell the energy line reads.
   *
   * A regression test for a parity break the rest of this suite could not see. The
   * design-day figure was added at row 84 and inherited the cell-map name `effectivePue`,
   * which the Energy sheet's facility formula reads and which must be the ANNUAL figure.
   * The workbook then costed every year of consumption at the design-day peak: energy,
   * opex, cover and returns all 7.1% above what the app displayed, on every case. Only
   * `npm run parity` caught it, by recalculating the sheet — so the cheap half of that
   * check lives here, where it runs on every push.
   */
  it('costs the energy line on the annual PUE, not the design-day one', () => {
    expect(cachedNumber('Inputs', 'B7')).toBeCloseTo(results.effectivePue, 9);
    expect(cachedNumber('Inputs', 'B84')).toBeCloseTo(
      results.architecture.thermal.designDayPue,
      9,
    );
    // Distinguishable: if the two were equal this test could not tell which cell the
    // formula read, and it would pass whichever way round they were.
    expect(results.architecture.thermal.designDayPue).toBeGreaterThan(results.effectivePue * 1.01);
    // The facility row multiplies IT energy by the ANNUAL cell.
    // Year 1 of the "Facility energy consumed" row. Named rather than inlined because a
    // wrong address makes `formulaOf` throw, which is a clearer failure than a passing
    // assertion against the wrong cell.
    const facility = formulaOf('Energy', 'C10');
    expect(facility).toContain(IN.annualPue);
    expect(facility).not.toContain(IN.designDayPue);
  });

  it('holds no formulas among the assumptions themselves', () => {
    // Every row a user types into is a plain value; the sheet is the one place
    // numbers are hard-coded. The exceptions are the rows that are *derived
    // from* other inputs on this sheet, and are formulas precisely so that
    // changing what they depend on moves them: the two cost-of-capital rows, and
    // the contract price, which solves from the yield target and funded cost
    // whenever the price basis says Yield. As a hard value it made the entered
    // rate inert — every schedule reads this cell, not the typed one.
    const ws = sheet('Inputs');
    const derived = [
      rowOf('Inputs', 'WACC'),
      rowOf('Inputs', 'Discount rate used'),
      rowOf('Inputs', 'Contract price used'),
    ];
    for (let r = 4; r <= 89; r += 1) {
      const value = ws.getCell(`B${r}`).value;
      const isFormula = typeof value === 'object' && value !== null && 'formula' in value;
      expect(isFormula).toBe(derived.includes(r));
    }
  });
});

describe('formula wiring', () => {
  it('drives capex off the Inputs sheet, not off pasted numbers', () => {
    const row = rowOf('CAPEX', 'Shell and civil');
    // The cost index is read through its resolved cell, not the typed one, so a
    // sensitivity grid varying capex moves every direct line with it.
    expect(formulaOf('CAPEX', `C${row}`)).toBe(
      `${IN.shellUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}`,
    );
    expect(cachedNumber('CAPEX', `C${row}`)).toBeCloseTo(results.capex.shell, 2);
  });

  it('closes the funded-cost identity in the workbook itself', () => {
    const row = rowOf('CAPEX', 'Check: base + IDC + fee less total funded cost');
    expect(cachedNumber('CAPEX', `C${row}`)).toBeCloseTo(0, 6);
  });

  it('references the prior column for cumulative and opening-balance rows', () => {
    const cum = rowOf('CAPEX', 'Cumulative capex deployed');
    expect(formulaOf('CAPEX', `D${cum}`)).toContain(`C${cum}`);
    const opening = rowOf('Debt', 'Opening balance');
    const closing = rowOf('Debt', 'Closing balance');
    expect(formulaOf('Debt', `D${opening}`)).toBe(`C${closing}`);
  });

  it('amortises straight-line, matching the engine', () => {
    const row = rowOf('Debt', 'Scheduled principal per year');
    const formula = formulaOf('Debt', `C${row}`);
    // Equal principal each year, not a level annuity. A PMT here would
    // recalculate to a different DSCR than the app displayed.
    expect(formula).not.toContain('PMT(');
    // Divides by the tenor cell, not a baked-in number, so changing the tenor on
    // Inputs re-amortises the whole schedule.
    expect(formula).toContain('/Inputs!$B$55');
    expect(cachedNumber('Debt', `C${row}`)).toBeCloseTo(
      results.debtFunded / inputs.finance.debtTenorYears,
      2,
    );
  });

  it('repays equal principal in every full year of the tenor', () => {
    const repaying = results.periods.filter((p) => p.principal > 0);
    const expected = results.debtFunded / inputs.finance.debtTenorYears;
    // The last year may be a stub as the balance runs out; every other year is level.
    for (const period of repaying.slice(0, -1)) {
      expect(period.principal).toBeCloseTo(expected, 6);
    }
    // Interest falls as the balance reduces, so debt service is front-loaded.
    const services = repaying.map((p) => p.debtService);
    expect(services[0]).toBeGreaterThan(services[services.length - 1]);
  });

  it('carries the non-recurring charge into total revenue', () => {
    const nrcRow = rowOf('Revenue', 'Non-recurring revenue');
    const totalRow = rowOf('Revenue', 'Total revenue');
    expect(formulaOf('Revenue', `C${totalRow}`)).toContain(`C${nrcRow}`);
  });

  it('computes returns with live IRR and NPV formulas', () => {
    const npvRow = rowOf('Returns', 'Project NPV at the discount rate');
    // The NPV reads the rate *in use*, not the entered field — that cell is a
    // formula selecting between the WACC and the entered rate.
    expect(formulaOf('Returns', `C${npvRow}`)).toContain('NPV(Inputs!$B$89/100');
    for (const label of [
      'Unlevered IRR (without TV)',
      'Unlevered IRR (with TV)',
      'Levered IRR (without TV)',
      'Levered IRR (with TV)',
    ]) {
      expect(formulaOf('Returns', `C${rowOf('Returns', label)}`)).toContain('IRR(');
    }
  });

  it('states all four return measures against the engine', () => {
    const read = (label: string) => cachedNumber('Returns', `C${rowOf('Returns', label)}`);
    expect(read('Unlevered IRR (without TV)')).toBeCloseTo(results.projectIrrNoTvPct ?? 0, 4);
    expect(read('Unlevered IRR (with TV)')).toBeCloseTo(results.projectIrrWithTvPct ?? 0, 4);
    expect(read('Levered IRR (without TV)')).toBeCloseTo(results.equityIrrNoTvPct ?? 0, 4);
    expect(read('Levered IRR (with TV)')).toBeCloseTo(results.equityIrrWithTvPct ?? 0, 4);
    expect(read('Development yield')).toBeCloseTo(results.developmentYieldPct, 4);
    expect(read('Build multiple')).toBeCloseTo(results.buildMultiple ?? 0, 4);
  });

  it('taxes the exit in the workbook, not just in the engine', () => {
    const tax = cachedNumber('Returns', `C${rowOf('Returns', 'Tax on exit proceeds')}`);
    const gross = cachedNumber('Returns', `C${rowOf('Returns', 'Exit enterprise value')}`);
    const net = cachedNumber(
      'Returns',
      `C${rowOf('Returns', 'Exit enterprise value, post tax')}`,
    );
    expect(tax).toBeCloseTo(results.exitTaxPaid, 2);
    expect(net).toBeCloseTo(gross - tax, 2);
    expect(formulaOf('Returns', `C${rowOf('Returns', 'Tax on exit proceeds')}`)).toContain(
      'Inputs!$B$64',
    );
  });

  it('reads depreciation off the additions schedule rather than a constant', () => {
    const row = rowOf('Cashflow', 'Depreciation — shell');
    const formula = formulaOf('Cashflow', `${yearCol(6)}${row}`);
    expect(formula).toContain('SUMPRODUCT(');
    expect(formula).toContain('CAPEX!');
    expect(formula).toContain('Inputs!$B$59');
  });

  it('never leaves a formula pointing at row 0 or an empty reference', () => {
    for (const name of SHEET_NAMES) {
      const ws = sheet(name);
      ws.eachRow((row) => {
        row.eachCell((c) => {
          const value = c.value;
          if (value && typeof value === 'object' && 'formula' in value) {
            const formula = (value as ExcelJS.CellFormulaValue).formula;
            expect(formula).not.toMatch(/[A-Z]0\b/);
            expect(formula).not.toContain('undefined');
            expect(formula).not.toContain('NaN');
          }
        });
      });
    }
  });
});

describe('cached values tie to the engine', () => {
  const rows: Array<[string, string, (year: number) => number]> = [
    ['Revenue', 'Total delivered capacity', (y) => results.periods[y - 1].onlineMw],
    ['Revenue', 'Total contracted capacity', (y) => results.periods[y - 1].contractedMw],
    ['Revenue', 'Total revenue', (y) => results.periods[y - 1].revenue],
    ['Energy', 'Facility energy consumed', (y) => results.periods[y - 1].energyMwh],
    // The Energy sheet carries the whole bill; the split between what is charged
    // to opex and what the recharge recovers is made on the OPEX sheet.
    ['Energy', 'Energy cost', (y) => results.periods[y - 1].energyCostGross],
    ['Energy', 'Energy cost retained by owner', (y) => results.periods[y - 1].energyCostRetained],
    ['OPEX', 'Energy', (y) => results.periods[y - 1].energyCost],
    ['OPEX', 'Total operating cost', (y) => results.periods[y - 1].opexTotal],
    ['CAPEX', 'Total capex drawn', (y) => results.periods[y - 1].capex],
    ['Debt', 'Closing balance', (y) => results.periods[y - 1].debtBalance],
    ['Debt', 'Total debt service', (y) => results.periods[y - 1].debtService],
    ['Cashflow', 'EBITDA', (y) => results.periods[y - 1].ebitda],
    ['Cashflow', 'Cash tax', (y) => results.periods[y - 1].tax],
    ['Cashflow', 'CFADS', (y) => results.periods[y - 1].cfads],
    ['Cashflow', 'Equity cash flow', (y) => results.periods[y - 1].equityCashFlow],
    ['Cashflow', 'Project cash flow', (y) => results.periods[y - 1].projectCashFlow],
  ];

  it.each(rows)('%s!%s matches the model in every year', (name, label, expected) => {
    const row = rowOf(name, label);
    for (let y = 1; y <= results.periods.length; y += 1) {
      expect(cachedNumber(name, `${yearCol(y)}${row}`)).toBeCloseTo(expected(y), 2);
    }
  });

  it('reproduces the phase delivery schedule', () => {
    for (let p = 1; p <= inputs.technical.phases; p += 1) {
      const row = rowOf('Revenue', `Phase ${p} — COD month from contract closing`);
      const expected =
        inputs.technical.constructionMonths + (p - 1) * inputs.technical.phaseSpacingMonths;
      expect(cachedNumber('Revenue', `C${row}`)).toBe(expected);
    }
  });

  it('truncates the returns cash flows at the exit year', () => {
    const row = rowOf('Returns', 'Equity cash flow including exit');
    // The model year the exit lands in, not the entered year: it counts from first go-live.
    const exit = results.exitModelYear;
    expect(exit).toBeGreaterThan(inputs.finance.exitYear);
    expect(cachedNumber('Returns', `${yearCol(exit)}${row}`)).toBeCloseTo(
      results.periods[exit - 1].equityCashFlow + results.exitEquityValue,
      2,
    );
    const beyond = cell('Returns', `${yearCol(exit + 1)}${row}`).value as ExcelJS.CellFormulaValue;
    expect(beyond.formula).toContain('Cashflow!');
    expect(beyond.result ?? '').toBe('');
  });
});

describe('cover sheet', () => {
  it('carries the project identity and the generation stamp', () => {
    expect(cell('Cover', 'A1').value).toBe(inputs.technical.projectName);
    expect(String(cell('Cover', 'A3').value)).toContain('2026-07-30');
  });

  it('lists every check evaluated at generation time', () => {
    const ws = sheet('Cover');
    const labels: string[] = [];
    ws.eachRow((row) => {
      const a = row.getCell('A').value;
      if (typeof a === 'string') labels.push(a);
    });
    for (const check of checks) {
      expect(labels).toContain(check.label);
    }
  });
});

describe('xlsx payload', () => {
  it('caches every computed value, including zeros, in the written file', async () => {
    const index = SHEET_NAMES.indexOf('Cashflow') + 1;
    const xml = await partText(`xl/worksheets/sheet${index}.xml`);
    const taxRow = rowOf('Cashflow', 'Cash tax');
    // Year 1 cash tax is zero; the file must still carry the cached zero.
    expect(xml).toMatch(new RegExp(`<c r="C${taxRow}"[^>]*><f>[^<]+</f><v>0</v></c>`));
  });

  it('ships one worksheet part per documented sheet', async () => {
    for (let i = 1; i <= SHEET_NAMES.length; i += 1) {
      expect(archive.file(`xl/worksheets/sheet${i}.xml`)).not.toBeNull();
    }
    expect(archive.file(`xl/worksheets/sheet${SHEET_NAMES.length + 1}.xml`)).toBeNull();
  });
});

/**
 * The engine clamps the exit year into the modelled horizon, so an exit set past
 * the last period is a hold to the horizon. The workbook read periods[exitYear-1]
 * unclamped, walked off the end of the array and failed the whole export with
 * "Cannot read properties of undefined (reading 'ebitda')" — after the user had
 * already been told the file was being generated.
 */
describe('exit year beyond the horizon', () => {
  const build = (horizonYears: number, exitYear: number) => {
    const i = {
      ...inputs,
      technical: { ...inputs.technical, horizonYears },
      finance: { ...inputs.finance, exitYear },
    };
    const r = runModel(i);
    return () => buildWorkbook(i, r, runChecks(i, r));
  };

  // Two full workbooks, each computing the whole sensitivity pack before it is
  // written. This one was left on the default five seconds when its neighbour below
  // was given thirty, and it duly failed in a full suite run while a fuzz campaign
  // held all four cores — passing on its own moments later. A test whose result
  // depends on what else the machine is doing reports nothing either way.
  it('exports rather than throwing when the exit is past the last period', () => {
    expect(build(10, 15)).not.toThrow();
    expect(build(20, 25)).not.toThrow();
  }, 30_000);

  // Three full workbooks, and each one now computes the whole sensitivity pack
  // before it is written. The default five seconds was never generous for that.
  it('still exports on the boundaries', () => {
    expect(build(20, 0)).not.toThrow();
    expect(build(20, 20)).not.toThrow();
    expect(build(20, 1)).not.toThrow();
  }, 30_000);

  it('caches the clamped exit EBITDA, matching what the engine used', async () => {
    const i = {
      ...inputs,
      technical: { ...inputs.technical, horizonYears: 10 },
      finance: { ...inputs.finance, exitYear: 15 },
    };
    const r = runModel(i);
    const wb = buildWorkbook(i, r, runChecks(i, r));
    // Through workbookToBuffer, so the tests read the file as downloaded —
  // data tables injected — rather than ExcelJS's intermediate output.
  const buffer = await workbookToBuffer(wb);
    const rl = new ExcelJS.Workbook();
    await rl.xlsx.load(buffer as ArrayBuffer);
    const sheet = rl.getWorksheet('Returns') as ExcelJS.Worksheet;
    let found: number | undefined;
    sheet.eachRow((row) => {
      if (String(row.getCell(1).value ?? '').trim() === 'EBITDA in exit year') {
        const cell = row.getCell(3).value as { result?: number } | number | null;
        found = typeof cell === 'number' ? cell : (cell?.result ?? 0);
      }
    });
    expect(found).toBeCloseTo(r.periods[9].ebitda, 6);
  });
});

/**
 * Every line added to the engine has to reach the workbook, or a downloaded
 * model quietly reports a different case than the app displayed. These are the
 * five lines added after checking the model against a full proposal.
 */
describe('new cash lines reach the workbook', () => {
  it('carries reservation revenue into total revenue', () => {
    const nrc = rowOf('Revenue', 'Non-recurring revenue');
    const res = rowOf('Revenue', 'Reservation revenue');
    const total = rowOf('Revenue', 'Total revenue');
    const formula = formulaOf('Revenue', `C${total}`);
    expect(formula).toContain(`C${nrc}`);
    expect(formula).toContain(`C${res}`);
  });

  it('deducts the increase in working capital inside CFADS', () => {
    const nwc = rowOf('Cashflow', 'Increase in working capital');
    const cfads = rowOf('Cashflow', 'CFADS');
    expect(formulaOf('Cashflow', `D${cfads}`)).toContain(`D${nwc}`);
    // Year one has no prior balance to difference against.
    expect(formulaOf('Cashflow', `C${nwc}`)).not.toContain('-B');
  });

  it('charges financing fees against equity, not the project', () => {
    const fees = rowOf('Cashflow', 'Financing fees');
    // Equity cash is the distribution before lock-up less what the lock-up
    // holds; the fees are charged in the line before it.
    const preLockup = rowOf('Cashflow', 'Distribution before lock-up');
    const equity = rowOf('Cashflow', 'Equity cash flow');
    expect(formulaOf('Cashflow', `C${preLockup}`)).toContain(`C${fees}`);
    expect(formulaOf('Cashflow', `C${equity}`)).toContain(`C${preLockup}`);
    const project = rowOf('Cashflow', 'Project cash flow');
    expect(formulaOf('Cashflow', `C${project}`)).not.toContain(`C${fees}`);
  });

  it('exposes the refinancing and commitment terms as inputs', () => {
    for (const label of ['Commitment fee', 'Refinancing tenor', 'Refinancing fee']) {
      expect(rowOf('Inputs', label)).toBeGreaterThan(0);
    }
  });
});

describe('maintainable plant base reaches the workbook', () => {
  it('sums direct, soft and contingency only', () => {
    const row = rowOf('CAPEX', 'Maintainable plant');
    expect(cachedNumber('CAPEX', `C${row}`)).toBeCloseTo(results.capex.maintainableBase, 2);
    const land = rowOf('CAPEX', 'Land');
    expect(formulaOf('CAPEX', `C${row}`)).not.toContain(`C${land}`);
  });

  it('scales maintenance and insurance by the plant share', () => {
    const row = rowOf('CAPEX', 'Maintainable plant');
    for (const label of ['Planned maintenance', 'Insurance']) {
      expect(formulaOf('OPEX', `C${rowOf('OPEX', label)}`)).toContain(`CAPEX!$C$${row}`);
    }
  });
});

/**
 * The Inputs sheet must carry what the engine *used*, not what was typed.
 * Anything the engine transforms before use — a PUE derived from the loops, a
 * rate solved from a target yield, an exit clamped to the horizon — is a silent
 * parity break if the schedules read the raw entry instead.
 */
describe('schedules read the values the engine used', () => {
  const rebuild = async (mut: (i: ModelInputs) => void) => {
    const i: ModelInputs = JSON.parse(JSON.stringify(inputs));
    mut(i);
    const r = runModel(i);
    const wb = buildWorkbook(i, r, runChecks(i, r));
    const rl = new ExcelJS.Workbook();
    await rl.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    return { i, r, rl };
  };
  const valueOf = (rl: ExcelJS.Workbook, sheet: string, label: string, col = 2) => {
    let out: number | null = null;
    rl.getWorksheet(sheet)?.eachRow((row) => {
      if (String(row.getCell(1).value ?? '').trim() === label) {
        const v = row.getCell(col).value as number | { result?: number } | null;
        out = typeof v === 'number' ? v : ((v as { result?: number })?.result ?? null);
      }
    });
    return out;
  };

  it('writes the derived PUE, annual and at the design day', async () => {
    const { r, rl } = await rebuild((i) => {
      i.technical.coolingType = 'liquid-dlc';
    });
    expect(valueOf(rl, 'Inputs', 'PUE, annual (derived)')).toBeCloseTo(r.effectivePue, 6);
    expect(valueOf(rl, 'Inputs', 'PUE at the design day (derived)')).toBeCloseTo(
      r.architecture.thermal.designDayPue,
      6,
    );
    // The design day is the hotter of the two, always — it has no free cooling in it.
    expect(r.architecture.thermal.designDayPue).toBeGreaterThan(r.effectivePue);
  });

  it('writes the solved rate when the case is priced off a target yield', async () => {
    const { r, rl } = await rebuild((i) => {
      i.commercial.pricingMode = 'yield';
      i.commercial.targetYieldOnCostPct = 11;
    });
    expect(r.effectivePriceUsdPerKwMonth).not.toBeCloseTo(inputs.commercial.priceUsdPerKwMonth!, 2);
    expect(valueOf(rl, 'Inputs', 'Contract price used')).toBeCloseTo(
      r.effectivePriceUsdPerKwMonth!,
      2,
    );
  });

  it('clamps an exit beyond the horizon in the sheet, not only in the engine', async () => {
    const { i, rl } = await rebuild((x) => (x.finance.exitYear = 40));
    expect(valueOf(rl, 'Returns', 'Exit, model year', 3)).toBe(i.technical.horizonYears);
  });

  it('places an exit inside the horizon after construction, as the engine does', async () => {
    const { i, r, rl } = await rebuild((x) => (x.finance.exitYear = 10));
    // Ten years from a month-22 first go-live ends at month 142, in model year 12.
    expect(i.technical.constructionMonths).toBe(22);
    expect(r.exitModelYear).toBe(12);
    expect(valueOf(rl, 'Returns', 'Exit, model year', 3)).toBe(12);
  });
});

/**
 * The monthly sheet and the XIRR that reads it. This is the seam OAJ pointed at
 * from two directions at once: a #DIV/0! that propagated out of a zero
 * depreciation life, and an annual IRR standing in for dated cash.
 */
describe('monthly cash flow sheet', () => {
  it('ships one dated row per model month', () => {
    const ws = sheet('Monthly');
    // Header on row 4, data from row 5.
    expect(ws.getCell('A4').value).toBe('Model month');
    expect(ws.getCell('B4').value).toBe('Date');
    const firstDate = ws.getCell('B5').value;
    expect(firstDate).toBeInstanceOf(Date);
    expect(ws.getCell('A5').value).toBe(0);

    // To the horizon, not to the exit: an exit year edited in the sheet must be reachable.
    const lastRow = 4 + results.monthlyToHorizon.length;
    expect(results.monthlyToHorizon.length).toBe(inputs.technical.horizonYears * 12);
    expect(ws.getCell(`A${lastRow}`).value).toBe(results.monthlyToHorizon.length - 1);
    // Nothing beyond the series.
    expect(ws.getCell(`A${lastRow + 1}`).value).toBeFalsy();
  });

  it('holds cash to the exit month and books the sale there, from the exit cell', () => {
    const exitMonth = results.exitModelYear * 12 - 1;
    expect(exitMonth).toBeGreaterThan(0);
    const heldAt = (m: number) => cachedNumber('Monthly', `C${5 + m}`);
    expect(heldAt(exitMonth)).toBe(1);
    expect(heldAt(exitMonth + 1)).toBe(0);
    // The flag reads the Returns exit cell, so editing the exit year moves it.
    expect(formulaOf('Monthly', `C${5 + exitMonth}`)).toMatch(/Returns!\$C\$\d+\*12-1/);
    // Equity cash in the exit month carries the sale; the month after carries nothing.
    expect(cachedNumber('Monthly', `N${5 + exitMonth}`)).toBeCloseTo(
      results.monthly[exitMonth].equityCashFlow,
      2,
    );
    expect(cachedNumber('Monthly', `N${5 + exitMonth + 1}`)).toBe(0);
  });

  it('carries dates as real dates, not text, or XIRR returns #VALUE!', async () => {
    const xml = await partText('xl/worksheets/sheet9.xml');
    // A text date would be written with t="s" or t="str"; a serial date is bare.
    expect(xml).not.toMatch(/<c r="B5"[^>]*t="(s|str|inlineStr)"/);
  });

  it('sums back to the annual Cashflow sheet, year by year', () => {
    const wholeYears = Math.floor(results.monthly.length / 12);
    for (let year = 1; year <= wholeYears; year += 1) {
      let capex = 0;
      let revenue = 0;
      for (let i = 0; i < 12; i += 1) {
        const row = 5 + (year - 1) * 12 + i;
        // Formulas now (annual cell x share of year), so read the cached result.
        // Column C is the held flag; the money starts at D.
        capex += cachedNumber('Monthly', `D${row}`);
        revenue += cachedNumber('Monthly', `F${row}`);
      }
      expect(capex).toBeCloseTo(results.periods[year - 1].capex, 2);
      expect(revenue).toBeCloseTo(results.periods[year - 1].revenue, 2);
    }
  });

  it('drives a live XIRR on the Returns sheet, over dates and values', () => {
    const row = rowOf('Returns', 'Levered XIRR (with TV, dated monthly)');
    const formula = formulaOf('Returns', `C${row}`);
    expect(formula).toContain('XIRR(');
    expect(formula).toContain('Monthly!$N$5');
    expect(formula).toContain('Monthly!$B$5');
    expect(cachedNumber('Returns', `C${row}`)).toBeCloseTo(
      results.equityReturnTiming.xirrPct ?? 0,
      6,
    );
  });
});

describe('a zero depreciation life', () => {
  it('charges nothing instead of dividing by zero', async () => {
    const i: ModelInputs = JSON.parse(JSON.stringify(inputs));
    i.finance.shellDepreciationYears = 0;
    i.finance.meDepreciationYears = 0;
    const r = runModel(i);
    const wb = buildWorkbook(i, r, runChecks(i, r));
    const rl = new ExcelJS.Workbook();
    await rl.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);

    const ws = rl.getWorksheet('Cashflow');
    let found = 0;
    ws?.eachRow((row) => {
      const label = String(row.getCell(1).value ?? '').trim();
      if (label !== 'Depreciation — shell' && label !== 'Depreciation — M&E') return;
      found += 1;
      const v = row.getCell(3).value as { formula?: string; result?: unknown } | null;
      // The guard has to be in the formula, not only in the cached value: the
      // user recalculates and Excel evaluates the division for itself.
      expect(v?.formula ?? '').toMatch(/^IF\(Inputs!\$B\$\d+<=0,0,/);
      expect(String(v?.result ?? 0)).not.toContain('DIV');
    });
    expect(found).toBe(2);
  });
});

/**
 * The cost of capital, live in the sheet. The point of making the WACC a formula
 * rather than a value is that changing gearing in the workbook has to move the
 * discount rate and the NPV with it — the feedback loop that did not exist when
 * the rate was a hard-coded number.
 */
describe('WACC chain', () => {
  it('derives the WACC from gearing, the debt rate, tax and the cost of equity', () => {
    const row = rowOf('Inputs', 'WACC');
    const formula = formulaOf('Inputs', `B${row}`);
    // Gearing and the debt rate come through their resolved cells, so a grid on
    // either axis re-strikes the discount rate the NPV is taken at.
    for (const ref of [IN.gearingPct, IN.interestRatePct, IN.taxRatePct, IN.costOfEquityPct]) {
      expect(formula).toContain(ref.replace('Inputs!', ''));
    }
    expect(cachedNumber('Inputs', `B${row}`)).toBeCloseTo(results.waccPct, 9);
  });

  it('selects between the WACC and the entered rate on a basis cell', () => {
    const row = rowOf('Inputs', 'Discount rate used');
    expect(formulaOf('Inputs', `B${row}`)).toBe('IF(Inputs!$B$88="WACC",Inputs!$B$87,Inputs!$B$61)');
    expect(cachedNumber('Inputs', `B${row}`)).toBeCloseTo(results.discountRatePctUsed, 9);
    expect(cell('Inputs', `B${rowOf('Inputs', 'Discount rate basis')}`).value).toBe('WACC');
  });

  it('feeds the NPV from the rate in use, not from the entered field', () => {
    const npv = formulaOf('Returns', `C${rowOf('Returns', 'Project NPV at the discount rate')}`);
    expect(npv).toContain('Inputs!$B$89/100');
    expect(npv).not.toContain('Inputs!$B$61');
  });

  it('writes the basis as text a reader can change', async () => {
    const i: ModelInputs = JSON.parse(JSON.stringify(inputs));
    i.finance.discountRateBasis = 'entered';
    i.finance.discountRatePct = 12;
    const r = runModel(i);
    const wb = buildWorkbook(i, r, runChecks(i, r));
    const rl = new ExcelJS.Workbook();
    await rl.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    const ws = rl.getWorksheet('Inputs');
    expect(ws?.getCell('B88').value).toBe('Entered');
    // The selector still resolves, and to the entered rate this time.
    expect(r.discountRatePctUsed).toBeCloseTo(12, 9);
    expect(r.waccPct).not.toBeCloseTo(12, 3);
  });
});

/**
 * The debt service reserve, live in the sheet. Laid out step by step because a
 * lender reads it line by line, and wired into equity cash flow so changing the
 * months on Inputs re-runs the whole waterfall in Excel.
 */
describe('debt service reserve block', () => {
  it('chains the opening balance off the prior closing balance', () => {
    const open = rowOf('Cashflow', 'Opening reserve balance');
    const close = rowOf('Cashflow', 'Closing reserve balance');
    expect(cell('Cashflow', `C${open}`).value).toBe(0);
    expect(formulaOf('Cashflow', `D${open}`)).toBe(`C${close}`);
  });

  it('reads the target off next year, not this one', () => {
    const target = rowOf('Cashflow', 'Required balance');
    const service = rowOf('Cashflow', 'Debt service');
    expect(formulaOf('Cashflow', `C${target}`)).toBe(
      `D${service}*Inputs!$B$90/12`,
    );
    // Nothing left to secure in the final year, so the account empties.
    expect(cachedNumber('Cashflow', `${yearCol(results.periods.length)}${target}`)).toBe(0);
  });

  it('caps the closing balance at the target, which is the release', () => {
    const close = rowOf('Cashflow', 'Closing reserve balance');
    expect(formulaOf('Cashflow', `C${close}`)).toMatch(/^MIN\(/);
    for (let y = 1; y <= results.periods.length; y += 1) {
      expect(cachedNumber('Cashflow', `${yearCol(y)}${close}`)).toBeCloseTo(
        results.periods[y - 1].dsraBalance,
        2,
      );
    }
  });

  it('subtracts the trapped cash from equity, and nothing else', () => {
    const movement = rowOf('Cashflow', 'Cash trapped in the reserve');
    // Taken off in the distribution before lock-up, which equity cash builds on.
    const preLockup = formulaOf('Cashflow', `C${rowOf('Cashflow', 'Distribution before lock-up')}`);
    expect(preLockup).toContain(`-C${movement}`);
    // DSCR is struck above the reserve, so it must not appear in that formula.
    expect(formulaOf('Cashflow', `C${rowOf('Cashflow', 'DSCR')}`)).not.toContain(`${movement}`);
  });

  it('cashes out to the engine on every line of the block', () => {
    for (const [label, pick] of [
      ['Drawn to cover debt service', (p: (typeof results.periods)[number]) => p.dsraDrawn],
      ['Required balance', (p: (typeof results.periods)[number]) => p.dsraTarget],
      ['Cash trapped in the reserve', (p: (typeof results.periods)[number]) => p.dsraMovement],
    ] as const) {
      const row = rowOf('Cashflow', label);
      for (let y = 1; y <= results.periods.length; y += 1) {
        expect(cachedNumber('Cashflow', `${yearCol(y)}${row}`)).toBeCloseTo(
          pick(results.periods[y - 1]),
          2,
        );
      }
    }
  });
});

/**
 * Net versus gross recharge, live in the sheet. The basis is a text cell, so a
 * reader can switch it and watch the margin move without the cash moving.
 */
describe('energy recharge presentation', () => {
  it('carries the basis as a switchable text cell', () => {
    expect(cell('Inputs', 'B91').value).toBe('Net');
  });

  it('charges only the unrecovered share to opex on a net basis', () => {
    const formula = formulaOf('OPEX', `C${rowOf('OPEX', 'Energy')}`);
    expect(formula).toContain('Inputs!$B$91="Net"');
    expect(formula).toContain('Energy!');
    for (let y = 1; y <= results.periods.length; y += 1) {
      expect(cachedNumber('OPEX', `${yearCol(y)}${rowOf('OPEX', 'Energy')}`)).toBeCloseTo(
        results.periods[y - 1].energyCost,
        2,
      );
    }
  });

  it('keeps the revenue-based charges off the recovered energy', () => {
    const earned = rowOf('Revenue', 'Revenue excluding energy recovery');
    for (const row of ['Corporate overhead recharge', 'Management fee']) {
      expect(formulaOf('OPEX', `C${rowOf('OPEX', row)}`)).toContain(`Revenue!C${earned}`);
    }
  });

  it('strikes sustaining capex on deployed plant, not on revenue', () => {
    const formula = formulaOf('Cashflow', `C${rowOf('Cashflow', 'Sustaining capex')}`);
    // Same base as planned maintenance: cumulative capex scaled by the
    // maintainable share, which strips land, IDC and the arrangement fee out.
    expect(formula).toContain('CAPEX!C');
    expect(formula).not.toContain('Revenue!');
    expect(formulaOf('OPEX', `C${rowOf('OPEX', 'Planned maintenance')}`)).toContain('CAPEX!C');
  });

  it('keeps working capital on what is invoiced, recharge included', () => {
    const billed = rowOf('Revenue', 'Total invoiced, including energy');
    expect(
      formulaOf('Cashflow', `C${rowOf('Cashflow', 'Increase in working capital')}`),
    ).toContain(`Revenue!C${billed}`);
    for (let y = 1; y <= results.periods.length; y += 1) {
      const p = results.periods[y - 1];
      expect(cachedNumber('Revenue', `${yearCol(y)}${billed}`)).toBeCloseTo(
        p.coloRevenue + p.nonRecurringRevenue + p.reservationRevenue + p.passThroughRevenue,
        2,
      );
    }
  });
});

describe('the switches the schedules have to be able to see', () => {
  // Each of these was baked into a cached value and absent from every formula,
  // so a downloaded workbook recalculated on whichever branch the transcription
  // happened to carry — silently, and on open, because fullCalcOnLoad is set.
  it('reads the lease term, so capacity expires when the lease does', () => {
    for (let p = 1; p <= inputs.technical.phases; p += 1) {
      expect(formulaOf('Revenue', `C${rowOf('Revenue', `Phase ${p} — contracted capacity`)}`))
        .toContain(IN.leaseTermYears.replace('Inputs!', 'Inputs!'));
    }
  });

  it('reads the lease-up basis, so a concession is not read as a ramp', () => {
    const row = rowOf('Revenue', 'Phase 1 — contracted capacity');
    expect(formulaOf('Revenue', `C${row}`)).toContain(IN.leaseUpMode);
  });

  it('bills off billed capacity, not contracted', () => {
    // Under a rent-free concession the two differ by the whole concession, and
    // invoicing the contracted figure bills months the deal gave away.
    const billed = rowOf('Revenue', 'Total billed capacity');
    expect(formulaOf('Revenue', `C${rowOf('Revenue', 'Billed capacity')}`)).toContain(`C${billed}`);
  });

  it('reads the spend curve, so the drawdown is the one the app drew', () => {
    expect(formulaOf('CAPEX', `C${rowOf('CAPEX', 'Phase 1 works spend')}`)).toContain(IN.capexCurve);
  });

  it('solves the contract price from the yield target when the basis says so', () => {
    const f = formulaOf('Inputs', 'B85');
    expect(f).toContain(IN.pricingMode);
    expect(f).toContain(IN.targetYieldOnCostPct);
    expect(f).toContain(IN.priceUsdPerKwMonth);
  });
});
/**
 * B15 is read by every COD, drawdown and interest formula on the sheet. Writing
 * a fractional duration into it while the engine had already rounded to a whole
 * month put the workbook and the app on different programmes.
 *
 * The sharp edge is `avgOutstandingYears`, which weights the drawdown by the
 * months it stays outstanding: its loop steps `m < constructionMonths` in whole
 * months, so at 18.5 it added nineteen instalments of a sum it had divided by
 * 18.5. That inflated the average outstanding by roughly the same 2.7%, and the
 * funded-cost formula is struck on it — so the file recalculated to a different
 * funded cost than the screen it came from, silently.
 */
describe('a fractional duration reaches the sheet as the month the engine used', () => {
  const fractional: ModelInputs = {
    ...inputs,
    technical: { ...inputs.technical, constructionMonths: 18.5 },
  };

  const fractionalResults = runModel(fractional);
  let sheet: ExcelJS.Workbook;

  beforeAll(async () => {
    const wb = buildWorkbook(fractional, fractionalResults, runChecks(fractional, fractionalResults));
    const buffer = await workbookToBuffer(wb);
    sheet = new ExcelJS.Workbook();
    await sheet.xlsx.load(buffer);
  });

  it('writes the rounded duration, not the fraction that was typed', () => {
    expect(sheet.getWorksheet('Inputs')?.getCell('B15').value).toBe(19);
  });

  it('weights the drawdown over the months the engine actually used', async () => {
    const whole: ModelInputs = {
      ...inputs,
      technical: { ...inputs.technical, constructionMonths: 19 },
    };
    const wholeResults = runModel(whole);
    const wb = buildWorkbook(whole, wholeResults, runChecks(whole, wholeResults));
    const reloadedWhole = new ExcelJS.Workbook();
    await reloadedWhole.xlsx.load(await workbookToBuffer(wb));

    const avgYears = (book: ExcelJS.Workbook): unknown => {
      const capex = book.getWorksheet('CAPEX');
      let row = 0;
      capex?.eachRow((r, n) => {
        if (String(r.getCell('A').value ?? '') === 'Average drawdown outstanding to final COD') {
          row = n;
        }
      });
      expect(row).toBeGreaterThan(0);
      return capex?.getCell(`C${row}`).value;
    };

    // Identical, because 18.5 months is 19 months as far as the grid is
    // concerned. Off the fraction this cell ran ~2.7% high and took the funded
    // cost formula struck on it with it.
    expect(avgYears(sheet)).toEqual(avgYears(reloadedWhole));
  });
});

/**
 * The exit is the one number the whole "with TV" return hangs off, and the
 * workbook computes it from its own formula rather than copying the engine's.
 * A sheet that always applied the multiple would quietly re-value the exit of
 * any case priced on a figure somebody had already agreed.
 */
describe('an entered terminal value survives the round trip into Excel', () => {
  const entered: ModelInputs = {
    ...inputs,
    finance: {
      ...inputs.finance,
      exitYear: 10,
      terminalValueBasis: 'entered',
      terminalValueUsd: 900_000_000,
      // Left at a figure that would give a very different answer if the sheet
      // reached for it anyway.
      exitEbitdaMultiple: 18,
    },
  };

  let sheet: ExcelJS.Workbook;
  const enteredResults = runModel(entered);

  beforeAll(async () => {
    const wb = buildWorkbook(entered, enteredResults, runChecks(entered, enteredResults));
    sheet = new ExcelJS.Workbook();
    await sheet.xlsx.load(await workbookToBuffer(wb));
  });

  const rowOf = (name: string, label: string): number => {
    const ws = sheet.getWorksheet(name);
    let found = 0;
    ws?.eachRow((row, n) => {
      if (String(row.getCell('A').value ?? '') === label) found = n;
    });
    return found;
  };

  it('writes the basis and the value onto the Inputs sheet', () => {
    const ws = sheet.getWorksheet('Inputs');
    expect(ws?.getCell('B65').value).toBe('Entered');
    expect(ws?.getCell('B66').value).toBe(900_000_000);
  });

  it('decides the exit value from the basis, not from the multiple', () => {
    const row = rowOf('Returns', 'Exit enterprise value');
    expect(row).toBeGreaterThan(0);
    const cell = sheet.getWorksheet('Returns')?.getCell(`C${row}`).value as {
      formula?: string;
      result?: number;
    };
    expect(cell.formula).toContain(IN.terminalValueBasis);
    expect(cell.formula).toContain(IN.terminalValueUsd);
    // And the cached value is the engine's, to the dollar.
    expect(cell.result).toBeCloseTo(enteredResults.exitEnterpriseValue, 2);
    expect(cell.result).toBe(900_000_000);
  });

  it('reports the implied multiple off its own exit value', () => {
    const row = rowOf('Returns', 'Exit multiple implied');
    expect(row).toBeGreaterThan(0);
    const cell = sheet.getWorksheet('Returns')?.getCell(`C${row}`).value as {
      formula?: string;
      result?: number;
    };
    expect(cell.result).toBeCloseTo(enteredResults.impliedExitMultiple ?? 0, 4);
    // Struck on the sheet's own cells, so it follows a recalculation rather
    // than reporting what was true at generation time.
    expect(cell.formula).toMatch(/C\d+\/C\d+/);
  });
});

/**
 * The financing solve, as formulas.
 *
 * The sheet has always solved the funded-cost fixed point in closed form. Three
 * things it did not do: read the switch that suppresses interest during
 * construction, floor the denominator the way the engine does, or take IDC and
 * the fee as residuals of the funded cost. The first was a live defect — a user
 * who ticked the box in the UI got an app figure and a workbook figure differing
 * by the whole of IDC — and it went unmeasured because the case generator never
 * set the flag, so no parity run ever compared the two.
 */
describe('the funded-cost solve reaches the sheet', () => {
  const rebuild = async (mut: (i: ModelInputs) => void) => {
    const i: ModelInputs = JSON.parse(JSON.stringify(inputs));
    mut(i);
    const r = runModel(i);
    const wb = buildWorkbook(i, r, runChecks(i, r));
    const rl = new ExcelJS.Workbook();
    await rl.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
    return { i, r, rl };
  };
  /** CAPEX scalars live in column C, and a cached zero comes back as undefined. */
  const capexValue = (rl: ExcelJS.Workbook, label: string): number => {
    const ws = rl.getWorksheet('CAPEX');
    if (!ws) throw new Error('missing CAPEX sheet');
    for (let r = 1; r <= ws.rowCount; r += 1) {
      if (String(ws.getCell(`A${r}`).value ?? '').trim() !== label) continue;
      const v = ws.getCell(`C${r}`).value as number | { result?: number } | null;
      if (typeof v === 'number') return v;
      return (v as { result?: number } | null)?.result ?? 0;
    }
    throw new Error(`CAPEX row "${label}" not found`);
  };
  const formulaOf = (rl: ExcelJS.Workbook, sheetName: string, label: string): string => {
    const ws = rl.getWorksheet(sheetName);
    if (!ws) throw new Error(`missing sheet ${sheetName}`);
    for (let r = 1; r <= ws.rowCount; r += 1) {
      if (String(ws.getCell(`A${r}`).value ?? '').trim() !== label) continue;
      const v = ws.getCell(`C${r}`).value as { formula?: string } | null;
      return v?.formula ?? '';
    }
    throw new Error(`row "${label}" not found on ${sheetName}`);
  };

  it('suppresses interest when the build-up already carries financing cost', async () => {
    const { r, rl } = await rebuild((i) => {
      i.cost.capexIncludesFinancingCosts = true;
    });
    expect(r.capex.interestDuringConstruction).toBe(0);
    expect(capexValue(rl, 'Rate charged on construction drawings')).toBe(0);
    expect(capexValue(rl, 'Interest during construction')).toBe(0);
    // Still charged: the arrangement fee is cash, not capitalised interest.
    expect(capexValue(rl, 'Arrangement fee')).toBeCloseTo(r.capex.arrangementFee, 6);
    // And the switch is on the Inputs sheet, so a reader can flip it and
    // recalculate rather than having to regenerate the file.
    expect(
      rl.getWorksheet('Inputs')?.getCell('B118').value,
    ).toBe('Yes');
    expect(formulaOf(rl, 'CAPEX', 'Rate charged on construction drawings')).toContain('B$118');
  });

  it('writes the rate charged as a fraction, under a fraction format', async () => {
    // It was written under the literal-percent format, so 0.0725 displayed as "0.07%".
    const { r, rl } = await rebuild(() => {});
    const ws = rl.getWorksheet('CAPEX')!;
    let row = 0;
    for (let n = 1; n <= ws.rowCount; n += 1) if (ws.getCell(`A${n}`).value === 'Rate charged on construction drawings') row = n;
    const rate = ws.getCell(`C${row}`);
    expect(capexValue(rl, 'Rate charged on construction drawings')).toBeCloseTo(r.capex.interestDuringConstruction > 0 ? inputs.finance.interestRatePct / 100 : 0, 9);
    expect(rate.numFmt).toBe('0.0000');
    expect(rate.numFmt).not.toContain('%');
  });

  it('charges interest when it does not', async () => {
    const { r, rl } = await rebuild(() => {});
    expect(r.capex.interestDuringConstruction).toBeGreaterThan(0);
    expect(capexValue(rl, 'Interest during construction')).toBeCloseTo(
      r.capex.interestDuringConstruction,
      6,
    );
    expect(rl.getWorksheet('Inputs')?.getCell('B118').value).toBe('No');
  });

  it('floors the funding denominator on the same value the engine does', async () => {
    const { r, rl } = await rebuild((i) => {
      i.technical.constructionMonths = 48;
      i.technical.phases = 8;
      i.technical.phaseSpacingMonths = 12;
      i.finance.gearingPct = 95;
      i.finance.interestRatePct = 20;
    });
    expect(r.capex.financingLoopGain).toBeGreaterThan(1);
    expect(capexValue(rl, 'Financing loop gain')).toBeCloseTo(r.capex.financingLoopGain, 9);
    expect(capexValue(rl, 'Funding denominator')).toBeCloseTo(0.01, 12);
    // Not negative. An unfloored division here returned minus six billion, which
    // a reader would take for a credit rather than a refusal.
    expect(capexValue(rl, 'Total funded cost')).toBeGreaterThan(0);
    expect(formulaOf(rl, 'CAPEX', 'Funding denominator')).toContain('MAX(');
  });

  it('keeps the sheet drawdown rows reading the engine average, not their own', async () => {
    const { r, rl } = await rebuild((i) => {
      i.technical.capexCurve = 'sCurve';
      i.technical.phases = 4;
      i.technical.phaseSpacingMonths = 9;
    });
    expect(capexValue(rl, 'Average drawdown outstanding to final COD')).toBeCloseTo(
      r.capex.avgOutstandingYears,
      12,
    );
  });
});

describe('distribution lock-up block', () => {
  // A case whose cover dips below the 1.20x lock-up, so the trap bites.
  const locked = defaultInputs('dubai');
  locked.finance.interestRatePct += 3;
  const lockedResults = runModel(locked);
  let ws: ExcelJS.Workbook;
  beforeAll(async () => {
    const wb = buildWorkbook(locked, lockedResults, runChecks(locked, lockedResults), {
      generatedAt: new Date('2026-10-07T00:00:00.000Z'),
      appVersion: '1.0.0',
    });
    ws = new ExcelJS.Workbook();
    await ws.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  });

  it('holds back distributions in the years the engine locked them, and ties to it', () => {
    expect(lockedResults.lockupYears.length).toBeGreaterThan(0);
    const sheet = ws.getWorksheet('Cashflow')!;
    const find = (label: string) => {
      for (let r = 1; r <= sheet.rowCount; r += 1) if (sheet.getCell(`A${r}`).value === label) return r;
      throw new Error(label);
    };
    const flag = find('Lock-up applies (1 = distributions held)');
    const moved = find('Cash held by the lock-up');
    for (let y = 1; y <= lockedResults.periods.length; y += 1) {
      const col = String.fromCharCode(66 + y);
      if (y > 24) break; // single-letter columns are enough for the reference horizon
      const f = sheet.getCell(`${col}${flag}`).value as ExcelJS.CellFormulaValue | number;
      const cached = typeof f === 'number' ? f : Number(f.result ?? 0);
      expect(cached, `flag year ${y}`).toBe(lockedResults.lockupYears.includes(y) ? 1 : 0);
      const m = sheet.getCell(`${col}${moved}`).value as ExcelJS.CellFormulaValue;
      expect(Number(m.result ?? 0)).toBeCloseTo(lockedResults.periods[y - 1].lockupMovement, 2);
    }
  });
});

/**
 * Hybrid cooling has no fixed scalars: its WUE and mechanical cost factor are
 * computed from the deployment's heat split. Two ways that reaches the workbook
 * wrongly and still looks right: the WUE cell resolving the static DLC profile
 * (0.30 rather than the weighted 0.255 on this case), and the mechanical line
 * reading a rate seeded off DLC's 1.35 factor rather than the hybrid's 1.23.
 *
 * Case: Abu Dhabi, 7 MW of DLC racks and 3 MW of air racks, derived and reseeded
 * exactly as the app does it. At DLC's 80% capture, 56% of the heat is on the
 * liquid path.
 */
describe('hybrid cooling reaches the workbook as the engine resolved it', () => {
  let hi: ModelInputs;
  let hr: ReturnType<typeof runModel>;
  let hwb: ExcelJS.Workbook;

  beforeAll(async () => {
    const raw = defaultInputs('abu-dhabi');
    raw.technical.coolingType = 'hybrid';
    raw.technical.dlcLoadKw = 7000;
    raw.technical.airLoadKw = 3000;
    hi = reseedFromReference(withDerivedInputs(raw));
    hr = runModel(hi);
    const wb = buildWorkbook(hi, hr, runChecks(hi, hr));
    hwb = new ExcelJS.Workbook();
    await hwb.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  });

  const hrow = (name: string, label: string): number => {
    let n = 0;
    hwb.getWorksheet(name)!.eachRow((row, r) => {
      if (String(row.getCell(1).value ?? '').trim() === label) n = r;
    });
    if (!n) throw new Error(`label "${label}" not found on ${name}`);
    return n;
  };
  const hval = (name: string, address: string) => hwb.getWorksheet(name)!.getCell(address).value;
  const hnum = (name: string, address: string): number => {
    const v = hval(name, address);
    if (typeof v === 'number') return v;
    const res = (v as ExcelJS.CellFormulaValue | null)?.result;
    return res === undefined || res === '' ? 0 : Number(res);
  };
  const hformula = (name: string, address: string): string =>
    (hval(name, address) as ExcelJS.CellFormulaValue).formula;

  it('is the case it claims to be', () => {
    expect(hr.architecture.deployment.liquidHeatSharePct).toBeCloseTo(56, 9);
    expect(hval('Inputs', 'B11')).toBe(HYBRID_LABEL);
  });

  it('writes the weighted WUE the engine used, not the static DLC figure', () => {
    const wue = hnum('Energy', `C${hrow('Energy', 'Water usage effectiveness')}`);
    // By hand: s_L = (0.30 - 0.2 x 0.15) / 0.8 = 0.3375; 0.56 x 0.3375 + 0.44 x 0.15 = 0.255.
    expect(wue).toBeCloseTo(0.255, 12);
    expect(wue).toBe(hr.architecture.wueLitresPerKwh);
    expect(wue).not.toBeCloseTo(COOLING['liquid-dlc'].wueLitresPerKwh, 3);
  });

  it('builds every year of water from IT energy times that WUE cell', () => {
    const wueRow = hrow('Energy', 'Water usage effectiveness');
    const itRow = hrow('Energy', 'IT energy consumed');
    const waterRow = hrow('Energy', 'Water consumption');
    hr.periods.forEach((p, k) => {
      const col = yearCol(k + 1);
      expect(hformula('Energy', `${col}${waterRow}`)).toBe(`${col}${itRow}*$C$${wueRow}`);
      const itMwh = p.energyMwh / hr.effectivePue;
      expect(hnum('Energy', `${col}${itRow}`)).toBeCloseTo(itMwh, 6);
      expect(hnum('Energy', `${col}${waterRow}`)).toBeCloseTo(itMwh * hr.architecture.wueLitresPerKwh, 6);
    });
  });

  it('agrees with the architecture water figure once scaled to the contracted load', () => {
    // waterM3PerYear is stated at full load (itLoadMw x utilisation x 8760 x WUE); the
    // sheet series is at contracted load. They tie through contracted / itLoadMw.
    const waterRow = hrow('Energy', 'Water consumption');
    const last = hr.periods.length;
    const p = hr.periods[last - 1];
    const sheetWater = hnum('Energy', `${yearCol(last)}${waterRow}`);
    expect(sheetWater).toBeGreaterThan(0);
    expect(sheetWater / hr.architecture.waterM3PerYear).toBeCloseTo(p.contractedMw / hi.technical.itLoadMw, 9);
  });

  it('prices mechanical plant off the reseeded hybrid rate, through the capacity-factor formula', () => {
    const row = hrow('CAPEX', 'Mechanical plant');
    expect(hformula('CAPEX', `C${row}`)).toBe(
      `${IN.mechanicalUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}*${mechanicalCapacityFactorFormula()}`,
    );
    expect(hnum('CAPEX', `C${row}`)).toBeCloseTo(hr.capex.mechanical, 2);
    // The rate on the Inputs sheet is the hybrid-seeded one, and it is what the engine priced.
    expect(hval('Inputs', IN.mechanicalUsdPerMw.replace(/^Inputs!|\$/g, ''))).toBe(hi.cost.mechanicalUsdPerMw);
    const dlcSeeded = reseedFromReference({
      ...hi,
      technical: { ...hi.technical, coolingType: 'liquid-dlc' },
    }).cost.mechanicalUsdPerMw!;
    // 1.23 / 1.35 of the DLC-seeded rate, to the rounding the seed applies.
    expect(hi.cost.mechanicalUsdPerMw! / dlcSeeded).toBeCloseTo(1.23 / 1.35, 3);
  });
});

/**
 * Mechanical plant under a capacity overlap, per technology.
 *
 * The engine strikes the uplift on a delivery RATIO: `1 + overlap` for a fixed
 * technology, and for hybrid each path's excess at that path's own delivery cost
 * (coolingProfile.ts, `installedDeliveryRatio`). The cached value cannot tell a right
 * formula from a wrong one, because the writer copies it from the engine. So these tests
 * evaluate the formula STRING the file carries — every `Inputs!` reference replaced by
 * the value the file holds there, Inputs formulas evaluated the same way — and compare
 * that to the engine. Both branches of the IF are exercised: three hybrid cases (over on
 * air only, over on both, over on liquid while short on air), one exact cover, and three
 * fixed technologies with an overlap.
 *
 * By hand, Abu Dhabi, 7,000 kW DLC racks + 3,000 kW air racks, 80% capture:
 *   L = 5,600 kW, A = 4,400 kW; fL = 2.0, fA = 0.8889; need = 0.56·2 + 0.44·0.8889 = 1.5111
 *   56/70: excess = 0.26·0.8889 = 0.2311                    ratio = 1.1529
 *   70/70: excess = 0.14·2 + 0.26·0.8889 = 0.5111            ratio = 1.3382
 *   80/30: excess = 0.24·2 (the air shortfall is not credited) ratio = 1.3176
 */
describe('mechanical capacity factor: the formula string evaluates to the engine', () => {
  type Case = { name: string; cooling: ModelInputs['technical']['coolingType']; dlc: number; air: number; capL: number; capA: number; ratio?: number };
  const CASES: Case[] = [
    { name: 'hybrid 56/70', cooling: 'hybrid', dlc: 7000, air: 3000, capL: 56, capA: 70, ratio: 1.1529 },
    { name: 'hybrid 70/70', cooling: 'hybrid', dlc: 7000, air: 3000, capL: 70, capA: 70, ratio: 1.3382 },
    { name: 'hybrid 80/30', cooling: 'hybrid', dlc: 7000, air: 3000, capL: 80, capA: 30, ratio: 1.3176 },
    { name: 'hybrid 56/44', cooling: 'hybrid', dlc: 7000, air: 3000, capL: 56, capA: 44, ratio: 1 },
    { name: 'dlc 80/40', cooling: 'liquid-dlc', dlc: 7000, air: 3000, capL: 80, capA: 40, ratio: 1.2 },
    { name: 'immersion 100/30', cooling: 'immersion', dlc: 7000, air: 3000, capL: 100, capA: 30, ratio: 1.3 },
    { name: 'none 0/125', cooling: 'none', dlc: 0, air: 10000, capL: 0, capA: 125, ratio: 1.25 },
  ];
  const built = new Map<string, { i: ModelInputs; r: ReturnType<typeof runModel>; wb: ExcelJS.Workbook }>();

  beforeAll(async () => {
    for (const k of CASES) {
      const raw = defaultInputs('abu-dhabi');
      raw.technical.coolingType = k.cooling;
      raw.technical.dlcLoadKw = k.dlc;
      raw.technical.airLoadKw = k.air;
      const i = reseedFromReference(withDerivedInputs(raw));
      i.technical.liquidCapacityPct = k.capL;
      i.technical.airCapacityPct = k.capA;
      const r = runModel(i);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await buildWorkbook(i, r, runChecks(i, r)).xlsx.writeBuffer()) as ArrayBuffer);
      built.set(k.name, { i, r, wb });
    }
  }, 120_000);

  /**
   * A deliberately small evaluator: IF, MIN, MAX, arithmetic, comparisons and one string
   * literal, which is every construct these formulas use. A formula reaching for anything
   * else throws here rather than evaluating to something plausible.
   */
  const evaluate = (wb: ExcelJS.Workbook, formula: string, overrides: Record<number, unknown> = {}): number => {
    const inputs = wb.getWorksheet('Inputs')!;
    const valueAt = (row: number): unknown => {
      if (row in overrides) return overrides[row];
      const v = inputs.getCell(`B${row}`).value;
      if (v && typeof v === 'object' && 'formula' in v) return evaluate(wb, (v as ExcelJS.CellFormulaValue).formula, overrides);
      return v;
    };
    const js = formula
      // The resolved inputs (B101-B107) read a Sensitivity override that is blank in a
      // downloaded file, which is the state being evaluated.
      .replace(/Sensitivity!\$B\$\d+/g, '""')
      .replace(/(?:Inputs!)?\$?B\$?(\d+)/g, (_, n) => JSON.stringify(valueAt(Number(n))))
      .replace(/<>/g, '!==')
      .replace(/(?<![<>!=])=(?!=)/g, '===');
    if (/[A-Za-z_]\w*\(/.test(js.replace(/\b(IF|MIN|MAX)\(/g, ''))) throw new Error(`unsupported function in ${formula}`);
    const fn = new Function('IF', 'MIN', 'MAX', `return (${js});`);
    return fn((c: boolean, a: unknown, b: unknown) => (c ? a : b), Math.min, Math.max) as number;
  };

  const mechCell = (wb: ExcelJS.Workbook): ExcelJS.CellFormulaValue => {
    const ws = wb.getWorksheet('CAPEX')!;
    let n = 0;
    ws.eachRow((row, r) => {
      if (String(row.getCell(1).value ?? '').trim() === 'Mechanical plant') n = r;
    });
    return ws.getCell(`C${n}`).value as ExcelJS.CellFormulaValue;
  };

  it('derives the pure-path delivery factors on the Inputs sheet, 2.0 and 0.8889', () => {
    const { wb } = built.get('hybrid 56/70')!;
    expect(evaluate(wb, `${IN.liquidDeliveryCostFactor}`)).toBeCloseTo(2, 12);
    expect(evaluate(wb, `${IN.airDeliveryCostFactor}`)).toBeCloseTo(0.4 / 0.45, 12);
    const inputs = wb.getWorksheet('Inputs')!;
    // Formulas, not typed results: a reviewer must be able to take them apart.
    for (const addr of [IN.liquidDeliveryCostFactor, IN.airDeliveryCostFactor]) {
      expect(inputs.getCell(addr.replace(/^Inputs!|\$/g, '')).value).toHaveProperty('formula');
    }
  });

  it('writes the deployed heats the engine priced on', () => {
    for (const k of CASES) {
      const { i, wb } = built.get(k.name)!;
      const d = resolveDeployment(i.technical);
      const inputs = wb.getWorksheet('Inputs')!;
      expect(inputs.getCell('B127').value, k.name).toBe(d.liquidHeatKw);
      expect(inputs.getCell('B128').value, k.name).toBe(d.airHeatKw);
    }
  });

  for (const k of CASES) {
    it(`${k.name}: the formula, evaluated from the file's own inputs, is the engine's mechanical line`, () => {
      const { i, r, wb } = built.get(k.name)!;
      const cellValue = mechCell(wb);
      expect(cellValue.formula).toBe(
        `${IN.mechanicalUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}*${mechanicalCapacityFactorFormula()}`,
      );
      const evaluated = evaluate(wb, cellValue.formula);
      expect(evaluated / r.capex.mechanical).toBeCloseTo(1, 12);
      // Against the stated ratio as well, so the engine and the formula cannot agree on
      // something other than the hand calculation above.
      const delivery = solveCoolingDelivery(i.technical, resolveDeployment(i.technical));
      const ratio = deliveryRatioFor(i.technical.coolingType, delivery);
      expect(ratio).toBeCloseTo(k.ratio!, 4);
      const share = i.cost.mechanicalDeliverySharePct / 100;
      const base = i.cost.mechanicalUsdPerMw! * i.technical.itLoadMw * i.cost.regionalCostIndex;
      expect(evaluated / base).toBeCloseTo(1 + share * (ratio - 1), 12);
    });
  }

  it('a hybrid is not priced at the blended 1 + overlap rate', () => {
    // The branch must be taken: at 56/70 the blended rate would charge 26 points of
    // overlap at full price (ratio 1.26), not 26 points of air handlers (1.1529).
    const { i, wb } = built.get('hybrid 56/70')!;
    const f = mechCell(wb).formula;
    const base = i.cost.mechanicalUsdPerMw! * i.technical.itLoadMw * i.cost.regionalCostIndex;
    const asFixed = evaluate(wb, f, { 11: 'Direct-to-chip liquid (DLC)' }) / base;
    expect(asFixed).toBeCloseTo(1 + (i.cost.mechanicalDeliverySharePct / 100) * 0.26, 12);
    expect(evaluate(wb, f) / base).not.toBeCloseTo(asFixed, 3);
  });

  it('keeps the engine guards: no heat is 1, a share outside 0-100 is clamped, nothing below 1', () => {
    const { i, wb } = built.get('hybrid 70/70')!;
    const f = mechanicalCapacityFactorFormula();
    expect(evaluate(wb, f, { 127: 0, 128: 0 })).toBe(1);
    expect(evaluate(wb, f, { 11: 'Direct-to-chip liquid (DLC)', 127: 0, 128: 0 })).toBe(1);
    const at100 = evaluate(wb, f, { 122: 100 });
    expect(evaluate(wb, f, { 122: 250 })).toBe(at100);
    expect(evaluate(wb, f, { 122: -10 })).toBe(1);
    // Factors a reviewer types as nonsense must not make the uplift a discount. Both
    // negative: the need is not positive, which the engine treats as ratio 1.
    expect(evaluate(wb, f, { 134: -5, 135: -5 })).toBe(1);
    void i;
    // A negative air factor with a positive need: at 56/70 the only excess is air, so
    // the excess is negative and only the floor at ratio 1 keeps this from a credit.
    const air = built.get('hybrid 56/70')!.wb;
    expect(evaluate(air, f, { 134: -0.5 })).toBe(1);
  });
});

/**
 * The commitment fee is charged on the facility the engine commits, gearing x total
 * funded cost (model.ts, `debtFacility`), not on what has been drawn by the end of
 * the horizon. The two are the same number unless the build runs past the horizon,
 * which is the only case where the sheet's "Facility amount" (= debt funded inside
 * the model) falls short of the commitment — and the recalculated sheet then
 * undercharged the fee by a constant every construction year. Found by the T3
 * LibreOffice parity run: seeds v10/21 and v10/23, 423 cells, present before hybrid.
 */
describe('commitment fee on a build that runs past the horizon', () => {
  let ti: ModelInputs;
  let tr: ReturnType<typeof runModel>;
  let twb: ExcelJS.Workbook;

  beforeAll(async () => {
    ti = defaultInputs('dubai');
    ti.technical.horizonYears = 3;
    tr = runModel(ti);
    const wb = buildWorkbook(ti, tr, runChecks(ti, tr));
    twb = new ExcelJS.Workbook();
    await twb.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  });

  const trow = (name: string, label: string): number => {
    let n = 0;
    twb.getWorksheet(name)!.eachRow((row, r) => {
      if (String(row.getCell(1).value ?? '').trim() === label) n = r;
    });
    if (!n) throw new Error(`label "${label}" not found on ${name}`);
    return n;
  };
  const tnum = (name: string, address: string): number => {
    const v = twb.getWorksheet(name)!.getCell(address).value;
    if (typeof v === 'number') return v;
    const res = (v as ExcelJS.CellFormulaValue | null)?.result;
    return res === undefined || res === '' ? 0 : Number(res);
  };

  it('is a truncated build', () => {
    const spent = tr.periods.reduce((a, p) => a + p.capex, 0);
    expect(spent).toBeLessThan(tr.capex.total * 0.9);
    expect(tr.periods.some((p) => p.financingFees > 0)).toBe(true);
  });

  it('bases the fee on gearing x total funded cost, and that evaluates to the engine fee', () => {
    const feeRow = trow('Cashflow', 'Financing fees');
    const totalRow = trow('CAPEX', 'Total funded cost');
    const drawRow = trow('Debt', 'Drawdown');
    const gearing = ti.finance.gearingPct / 100;
    const feePct = ti.finance.commitmentFeePct / 100;
    let drawn = 0;
    tr.periods.forEach((p, k) => {
      const col = yearCol(k + 1);
      const f = (twb.getWorksheet('Cashflow')!.getCell(`${col}${feeRow}`).value as ExcelJS.CellFormulaValue).formula;
      expect(f).toContain(`MAX(0,${IN.gearingPct}/100*CAPEX!$C$${totalRow}-SUM(Debt!$C$${drawRow}:${col}$${drawRow}))`);
      // Hand-evaluate the commitment term from the cells the formula names.
      drawn += tnum('Debt', `${col}${drawRow}`);
      const commitment = Math.max(0, gearing * tnum('CAPEX', `C${totalRow}`) - drawn) * feePct;
      expect(commitment).toBeCloseTo(p.financingFees, 2);
    });
  });
});

/**
 * Exit year 0 means "held to the horizon" in the engine (`buildFlows` keeps every
 * period). The flows "including exit" honoured that; the two "excluding exit" rows
 * blanked every year instead, so both no-TV IRRs recalculated to n/a beside a cached
 * engine rate. Found by the T3 LibreOffice parity run (Returns C31/C33, 58 cells over
 * 55 seeds, reported as errors rather than mismatches).
 */
describe('flows excluding exit when the case is held to the horizon', () => {
  let ei: ModelInputs;
  let er: ReturnType<typeof runModel>;
  let ewb: ExcelJS.Workbook;

  beforeAll(async () => {
    ei = defaultInputs('dubai');
    ei.finance.exitYear = 0;
    er = runModel(ei);
    const wb = buildWorkbook(ei, er, runChecks(ei, er));
    ewb = new ExcelJS.Workbook();
    await ewb.xlsx.load((await wb.xlsx.writeBuffer()) as ArrayBuffer);
  });

  const erow = (label: string): number => {
    let n = 0;
    ewb.getWorksheet('Returns')!.eachRow((row, r) => {
      if (String(row.getCell(1).value ?? '').trim() === label) n = r;
    });
    if (!n) throw new Error(`label "${label}" not found on Returns`);
    return n;
  };

  it('has a no-TV rate in the engine to reproduce', () => {
    expect(er.projectIrrNoTvPct).not.toBeNull();
    expect(er.equityIrrNoTvPct).not.toBeNull();
  });

  it('keeps every year in both rows, guarded the way the with-TV rows are', () => {
    const exitRow = erow('Exit, model year');
    const rows: Array<[string, 'projectCashFlow' | 'equityCashFlow']> = [
      ['Project cash flow excluding exit', 'projectCashFlow'],
      ['Equity cash flow excluding exit', 'equityCashFlow'],
    ];
    for (const [label, key] of rows) {
      const row = erow(label);
      er.periods.forEach((p, k) => {
        const v = ewb.getWorksheet('Returns')!.getCell(`${yearCol(k + 1)}${row}`).value as ExcelJS.CellFormulaValue;
        expect(v.formula.startsWith(`IF(AND($C$${exitRow}>=1,${k + 1}>$C$${exitRow}),""`)).toBe(true);
        expect(Number(v.result ?? 0)).toBeCloseTo(p[key], 2);
      });
    }
  });
});

describe('the cooling capacities on the Inputs sheet, in both statements', () => {
  it('labels the stored rows as heat and writes the stated shares as formulas that recalculate', async () => {
    const { indexWorkbook } = await import('../index.js');
    const { evaluateFormula } = await import('../evaluate.js');
    const raw = defaultInputs('dubai');
    raw.technical.coolingType = 'hybrid';
    raw.technical.dlcLoadKw = 4550;
    raw.technical.airLoadKw = 1950;
    raw.technical.liquidCapacityPct = 56;
    raw.technical.airCapacityPct = 84;
    const i = withDerivedInputs(raw);
    const r = runModel(i);
    const wb = buildWorkbook(i, r, runChecks(i, r));
    const idx = indexWorkbook(wb);
    expect(idx.byRef.get('Inputs!B120')!.label).toBe('Liquid cooling capacity (share of IT heat)');
    expect(idx.byRef.get('Inputs!B136')!.value).toBe(80);
    const liquid = idx.byRef.get('Inputs!B137')!;
    const air = idx.byRef.get('Inputs!B138')!;
    expect(liquid.label).toBe('Liquid cooling — built for (share of IT load)');
    expect(liquid.value).toBeCloseTo(70, 9);
    expect(air.value).toBeCloseTo(70, 9);
    // Recalculated from the formulas, not read from the cache.
    expect(evaluateFormula(idx, liquid.formula!, 'Inputs').value).toBeCloseTo(70, 9);
    expect(evaluateFormula(idx, air.formula!, 'Inputs').value).toBeCloseTo(70, 9);
  });
});
