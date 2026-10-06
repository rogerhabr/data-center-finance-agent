import ExcelJS from 'exceljs';
import type { Worksheet } from 'exceljs';
import { monthsOnlineInYear } from '../engine/finance';
import {
  AIR_DESIGN,
  COOLING,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  TIER_LABELS,
} from '../engine/reference';
import type { CheckResult, ModelInputs, ModelResults, PeriodResult } from '../engine/types';
import { FMT, IN, colLetter, yearCol } from './cells';
import { buildSensitivitySheet } from './sensitivitySheet';
import type { SensitivityRequest } from '../engine/sensitivity';
import { SHEET_NAMES } from './sheets';

const HEADER_ROW = 4;
const INK = 'FF0F2135';
const PANEL = 'FF17324B';
const SOFT = 'FFEDF2F6';

interface RowOptions {
  fmt?: string;
  bold?: boolean;
  total?: boolean;
  note?: string;
}

/**
 * Thin writer over an ExcelJS worksheet that lays out label / unit / year-grid
 * rows and hands back the row number so later formulas can reference it.
 */
class Schedule {
  private cursor = HEADER_ROW + 1;

  constructor(
    readonly ws: Worksheet,
    readonly horizon: number,
  ) {}

  get lastCol(): string {
    return yearCol(this.horizon);
  }

  header(title: string, subtitle: string): void {
    const t = this.ws.getCell('A1');
    t.value = title;
    t.font = { bold: true, size: 14, color: { argb: INK } };
    const s = this.ws.getCell('A2');
    s.value = subtitle;
    s.font = { italic: true, size: 10, color: { argb: 'FF5B6B7D' } };

    const yearCell = this.ws.getCell(`A${HEADER_ROW}`);
    yearCell.value = 'MODEL YEAR';
    for (let y = 1; y <= this.horizon; y += 1) {
      const cell = this.ws.getCell(`${yearCol(y)}${HEADER_ROW}`);
      cell.value = y;
      cell.numFmt = '0';
    }
    for (let c = 1; c <= this.horizon + 2; c += 1) {
      const cell = this.ws.getCell(HEADER_ROW, c);
      cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
      cell.alignment = { horizontal: c <= 2 ? 'left' : 'right' };
    }
    this.ws.getColumn(1).width = 44;
    this.ws.getColumn(2).width = 14;
    for (let y = 1; y <= this.horizon; y += 1) {
      this.ws.getColumn(2 + y).width = 15;
    }
    this.ws.views = [{ state: 'frozen', xSplit: 2, ySplit: HEADER_ROW }];
  }

  blank(count = 1): void {
    this.cursor += count;
  }

  section(label: string): number {
    const row = this.cursor;
    this.cursor += 1;
    const cell = this.ws.getCell(`A${row}`);
    cell.value = label;
    for (let c = 1; c <= this.horizon + 2; c += 1) {
      const target = this.ws.getCell(row, c);
      target.font = { bold: true, size: 9, color: { argb: INK } };
      target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: SOFT } };
    }
    return row;
  }

  /** Scalar row in columns A/B, outside the year grid. */
  scalar(
    label: string,
    unit: string,
    formula: string | null,
    value: number | string,
    opts: RowOptions = {},
  ): number {
    const row = this.cursor;
    this.cursor += 1;
    this.ws.getCell(`A${row}`).value = label;
    this.ws.getCell(`B${row}`).value = unit;
    this.ws.getCell(`B${row}`).font = { size: 9, color: { argb: 'FF6C7B8A' } };
    const cell = this.ws.getCell(`C${row}`);
    cell.value = formula ? { formula, result: value as number } : value;
    cell.numFmt = opts.fmt ?? FMT.usd;
    cell.font = { bold: opts.bold ?? false };
    if (opts.note) {
      const note = this.ws.getCell(`D${row}`);
      note.value = opts.note;
      note.font = { size: 9, italic: true, color: { argb: 'FF8695A5' } };
    }
    return row;
  }

  /** Year-grid row: one formula per model year, with the engine value cached. */
  series(
    label: string,
    unit: string,
    formula: ((year: number) => string) | null,
    value: (year: number) => number | string,
    opts: RowOptions = {},
  ): number {
    const row = this.cursor;
    this.cursor += 1;
    const labelCell = this.ws.getCell(`A${row}`);
    labelCell.value = label;
    labelCell.font = { bold: opts.bold ?? opts.total ?? false };
    const unitCell = this.ws.getCell(`B${row}`);
    unitCell.value = unit;
    unitCell.font = { size: 9, color: { argb: 'FF6C7B8A' } };

    for (let y = 1; y <= this.horizon; y += 1) {
      const cell = this.ws.getCell(`${yearCol(y)}${row}`);
      const cached = value(y);
      cell.value = formula
        ? ({ formula: formula(y), result: cached } as ExcelJS.CellFormulaValue)
        : cached;
      cell.numFmt = opts.fmt ?? FMT.usd;
      cell.font = { bold: opts.bold ?? opts.total ?? false };
      if (opts.total) {
        cell.border = { top: { style: 'thin', color: { argb: 'FFB6C2CE' } } };
      }
    }
    if (opts.total) {
      labelCell.border = { top: { style: 'thin', color: { argb: 'FFB6C2CE' } } };
    }
    return row;
  }
}

const pct = (addr: string) => `${addr}/100`;

/**
 * Excel transcription of `rampMonthSum` from src/engine/finance.ts, cut off at
 * `endRef` (the month the phase's lease expires) the way the engine stops
 * counting a phase once its term has run.
 */
function rampMonthSumFormula(codRef: string, year: number, leaseUpRef: string, endRef?: string): string {
  const a = `((${year}-1)*12-${codRef}+1)`;
  const b = endRef ? `(MIN(${year}*12,${endRef})-${codRef})` : `(${year}*12-${codRef})`;
  const lo = `MAX(${a},1)`;
  const hi = `MIN(${b},${leaseUpRef}-1)`;
  const count = `MAX(0,${hi}-${lo}+1)`;
  const partial = `IF(${count}>0,(${lo}+${hi})*${count}/2/${leaseUpRef},0)`;
  const full = `MAX(0,${b}-MAX(${leaseUpRef}-1,${lo}-1))`;
  return `(${partial}+${full})`;
}

export interface WorkbookMeta {
  generatedAt: Date;
  appVersion: string;
}

export function buildWorkbook(
  inputs: ModelInputs,
  results: ModelResults,
  checks: readonly CheckResult[],
  meta: WorkbookMeta = { generatedAt: new Date(), appVersion: '1.0.0' },
  /** Sensitivity grids to compute onto the Sensitivity sheet. */
  sensitivities: readonly SensitivityRequest[] = [],
): ExcelJS.Workbook {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'data-center-finance-agent';
  wb.created = meta.generatedAt;
  wb.calcProperties.fullCalcOnLoad = true;

  const sheets = Object.fromEntries(
    SHEET_NAMES.map((name) => [name, wb.addWorksheet(name)]),
  ) as Record<(typeof SHEET_NAMES)[number], Worksheet>;

  const horizon = results.periods.length;
  const P = (y: number): PeriodResult => results.periods[y - 1];
  const last = yearCol(horizon);

  buildInputsSheet(sheets.Inputs, inputs, results);

  const revenue = new Schedule(sheets.Revenue, horizon);
  const energy = new Schedule(sheets.Energy, horizon);
  const capexSheet = new Schedule(sheets.CAPEX, horizon);
  const opexSheet = new Schedule(sheets.OPEX, horizon);
  const debtSheet = new Schedule(sheets.Debt, horizon);
  const cash = new Schedule(sheets.Cashflow, horizon);
  const returns = new Schedule(sheets.Returns, horizon);

  // ---------------------------------------------------------------- Revenue 1/2
  revenue.header(
    'REVENUE — capacity delivery, lease-up and contracted income',
    'Phase COD dates drive delivered MW; the lease-up ramp drives contracted MW.',
  );
  revenue.section('DELIVERY SCHEDULE');
  const phases = inputs.technical.phases;
  const codMonthRows: number[] = [];
  for (let p = 1; p <= phases; p += 1) {
    const cod = inputs.technical.constructionMonths + (p - 1) * inputs.technical.phaseSpacingMonths;
    codMonthRows.push(
      revenue.scalar(
        `Phase ${p} — COD month from financial close`,
        'month',
        `${IN.constructionMonths}+(${p}-1)*${IN.phaseSpacingMonths}`,
        cod,
        { fmt: FMT.num },
      ),
    );
  }
  const codYearRows: number[] = [];
  for (let p = 1; p <= phases; p += 1) {
    const cod = inputs.technical.constructionMonths + (p - 1) * inputs.technical.phaseSpacingMonths;
    codYearRows.push(
      revenue.scalar(
        `Phase ${p} — placed in service, model year`,
        'year',
        `INT(C${codMonthRows[p - 1]}/12)+1`,
        Math.floor(cod / 12) + 1,
        { fmt: FMT.num },
      ),
    );
  }
  revenue.blank();
  revenue.section('DELIVERED AND CONTRACTED CAPACITY');

  const perPhaseMw = `${IN.itLoadMw}/${IN.phases}`;
  const targetOcc = `${pct(IN.targetOccupancyPct)}*(1-${pct(IN.churnPct)})`;
  const onlineRows: number[] = [];
  const contractedRows: number[] = [];
  for (let p = 1; p <= phases; p += 1) {
    const codRef = `$C$${codMonthRows[p - 1]}`;
    onlineRows.push(
      revenue.series(
        `Phase ${p} — delivered capacity`,
        'MW',
        (y) => `MIN(12,MAX(0,${y}*12-${codRef}))/12*${perPhaseMw}`,
        (y) => phaseOnlineMw(inputs, p, y),
        { fmt: FMT.mw },
      ),
    );
  }
  // Lease expiry: a phase stops earning (and drawing tenant power) this many
  // months after its own COD. A zero term is a rolling book with no expiry.
  const leaseEnd = (codRef: string) =>
    `(${codRef}+IF(${IN.leaseTermYears}>0,${IN.leaseTermYears}*12,1E9))`;
  const monthsIn = (from: string, to: string, y: number) =>
    `MAX(0,MIN(${to},${y}*12)-MAX(${from},(${y}-1)*12))`;
  const rentFree = `${IN.leaseUpMode}="Rent-free"`;
  const billedRows: number[] = [];
  for (let p = 1; p <= phases; p += 1) {
    const codRef = `$C$${codMonthRows[p - 1]}`;
    // Rent-free: committed in full from COD, so capacity (and the energy it
    // draws) is there from day one. Absorption: it ramps in over the lease-up.
    contractedRows.push(
      revenue.series(
        `Phase ${p} — contracted capacity`,
        'MW',
        (y) =>
          `${perPhaseMw}*${targetOcc}*IF(${rentFree},${monthsIn(codRef, leaseEnd(codRef), y)},` +
          `${rampMonthSumFormula(codRef, y, IN.leaseUpMonths, leaseEnd(codRef))})/12`,
        (y) => phaseMw(results, inputs, p, y, 'contracted'),
        { fmt: FMT.mw },
      ),
    );
  }
  for (let p = 1; p <= phases; p += 1) {
    const codRef = `$C$${codMonthRows[p - 1]}`;
    // What is invoiced. Under a rent-free concession the invoice waits out the
    // lease-up; under absorption billed and contracted are the same thing.
    billedRows.push(
      revenue.series(
        `Phase ${p} — billed capacity`,
        'MW',
        (y) =>
          `IF(${rentFree},${perPhaseMw}*${targetOcc}*${monthsIn(`(${codRef}+${IN.leaseUpMonths})`, leaseEnd(codRef), y)}/12,` +
          `${yearCol(y)}${contractedRows[p - 1]})`,
        (y) => phaseMw(results, inputs, p, y, 'billed'),
        { fmt: FMT.mw },
      ),
    );
  }
  const rowOnline = revenue.series(
    'Total delivered capacity',
    'MW',
    (y) => sumRows(onlineRows, y),
    (y) => P(y).onlineMw,
    { fmt: FMT.mw, total: true },
  );
  const rowContracted = revenue.series(
    'Total contracted capacity',
    'MW',
    (y) => sumRows(contractedRows, y),
    (y) => P(y).contractedMw,
    { fmt: FMT.mw, total: true },
  );
  const rowBilled = revenue.series(
    'Total billed capacity',
    'MW',
    (y) => sumRows(billedRows, y),
    (y) => P(y).billedMw,
    { fmt: FMT.mw, total: true },
  );
  const rowOccupancy = revenue.series(
    'Occupancy of delivered capacity',
    '%',
    (y) => `IF(${yearCol(y)}${rowOnline}=0,0,${yearCol(y)}${rowContracted}/${yearCol(y)}${rowOnline}*100)`,
    (y) => P(y).occupancyPct,
    { fmt: FMT.pct1 },
  );
  void rowOccupancy;

  // ------------------------------------------------------------------- Energy
  energy.header(
    'ENERGY — PUE, consumption, tariff and power recharge',
    'Consumption tracks contracted capacity at the design PUE and IT utilisation.',
  );
  energy.section('CONSUMPTION');
  const cooling = COOLING[inputs.technical.coolingType];
  const rowWue = energy.scalar(
    'Water usage effectiveness',
    'L/kWh',
    null,
    cooling.wueLitresPerKwh,
    { fmt: FMT.num2, note: `Derived from cooling topology: ${cooling.label}` },
  );
  energy.blank();
  const rowEnContracted = energy.series(
    'Contracted capacity',
    'MW',
    (y) => `Revenue!${yearCol(y)}${rowContracted}`,
    (y) => P(y).contractedMw,
    { fmt: FMT.mw },
  );
  const rowItMwh = energy.series(
    'IT energy consumed',
    'MWh',
    (y) => `${yearCol(y)}${rowEnContracted}*${pct(IN.itUtilisationPct)}*8760`,
    (y) => P(y).energyMwh / inputs.technical.pue,
    { fmt: FMT.num },
  );
  const rowFacilityMwh = energy.series(
    'Facility energy consumed',
    'MWh',
    (y) => `${yearCol(y)}${rowItMwh}*${IN.effectivePue}`,
    (y) => P(y).energyMwh,
    { fmt: FMT.num, total: true },
  );
  energy.blank();
  energy.section('COST AND RECHARGE');
  const rowTariff = energy.series(
    'Delivered tariff',
    'USD/kWh',
    (y) => `${IN.tariffUsdPerKwh}*(1+${pct(IN.tariffEscalationPct)})^(${y}-1)`,
    (y) => inputs.energy.tariffUsdPerKwh * Math.pow(1 + inputs.energy.tariffEscalationPct / 100, y - 1),
    { fmt: '0.000' },
  );
  const rowEnergyCost = energy.series(
    'Energy cost',
    'USD',
    (y) => `${yearCol(y)}${rowFacilityMwh}*1000*${yearCol(y)}${rowTariff}`,
    // The whole bill. What lands in operating cost depends on the presentation,
    // and that split is made on the OPEX sheet rather than here.
    (y) => P(y).energyCostGross,
  );
  const rowRecharge = energy.series(
    'Power recharged to tenants',
    'USD',
    (y) => `${yearCol(y)}${rowEnergyCost}*${pct(IN.powerPassThroughPct)}`,
    (y) => P(y).passThroughRevenue,
  );
  const rowEnergyRetained = energy.series(
    'Energy cost retained by owner',
    'USD',
    // Never below zero: billing above cost is a margin, not a negative cost, and
    // it is picked up on the revenue side instead.
    (y) => `MAX(0,${yearCol(y)}${rowEnergyCost}-${yearCol(y)}${rowRecharge})`,
    (y) => P(y).energyCostRetained,
    { total: true },
  );
  energy.blank();
  energy.section('RESOURCE FOOTPRINT');
  const rowCo2 = energy.series(
    'Scope 2 emissions',
    'tCO2e',
    (y) => `${yearCol(y)}${rowFacilityMwh}*${IN.gridIntensityKgPerKwh}`,
    (y) => P(y).energyMwh * inputs.energy.gridIntensityKgPerKwh,
    { fmt: FMT.num },
  );
  const rowCarbonCost = energy.series(
    'Carbon cost',
    'USD',
    (y) => `${yearCol(y)}${rowCo2}*${IN.carbonPriceUsdPerTon}`,
    (y) => P(y).carbonCost,
  );
  energy.series(
    'Water consumption',
    'm3',
    (y) => `${yearCol(y)}${rowItMwh}*$C$${rowWue}`,
    (y) => (P(y).energyMwh / inputs.technical.pue) * cooling.wueLitresPerKwh,
    { fmt: FMT.num },
  );

  // ---------------------------------------------------------------- Revenue 2/2
  revenue.blank();
  revenue.section('CONTRACTED INCOME');
  // Billed, not contracted: conceded months are delivered but earn nothing.
  const rowKwMonths = revenue.series(
    'Billed capacity',
    'kW-months',
    (y) => `${yearCol(y)}${rowBilled}*1000*12`,
    (y) => P(y).billedMw * 1000 * 12,
    { fmt: FMT.num },
  );
  const rowPriceIndex = revenue.series(
    'Contract price',
    'USD/kW/mo',
    (y) => `${IN.effectivePrice}*(1+${pct(IN.priceEscalationPct)})^(${y}-1)`,
    (y) =>
      results.effectivePriceUsdPerKwMonth *
      Math.pow(1 + inputs.commercial.priceEscalationPct / 100, y - 1),
    { fmt: FMT.usd2 },
  );
  const rowColo = revenue.series(
    'Colocation revenue',
    'USD',
    (y) => `${yearCol(y)}${rowKwMonths}*${yearCol(y)}${rowPriceIndex}`,
    (y) => P(y).coloRevenue,
  );
  const codYearForNrc = Math.max(1, Math.ceil(results.architecture.finalCodMonth / 12));
  const rowNrc = revenue.series(
    'Non-recurring revenue',
    'USD',
    (y) => `IF(${y}=${codYearForNrc},${IN.nonRecurringRevenueUsd},0)`,
    (y) => P(y).nonRecurringRevenue,
  );
  const rowReservation = revenue.series(
    'Reservation revenue',
    'USD',
    (y) => `IF(${y}<${codYearForNrc},${IN.reservationRevenueUsdPerYear},0)`,
    (y) => P(y).reservationRevenue,
  );
  const rowRechargeRev = revenue.series(
    'Power recharge revenue',
    'USD',
    // Net shows only what the recharge earns above cost — usually nothing, since
    // a pass-through is billed at cost. Gross shows the whole recharge.
    (y) =>
      `IF(${IN.energyRecharge}="Net",MAX(0,Energy!${yearCol(y)}${rowRecharge}-Energy!${yearCol(y)}${rowEnergyCost}),Energy!${yearCol(y)}${rowRecharge})`,
    (y) => (inputs.commercial.energyRecharge === 'net'
      ? Math.max(0, P(y).passThroughRevenue - P(y).energyCostGross)
      : P(y).passThroughRevenue),
  );
  const rowRevenue = revenue.series(
    'Total revenue',
    'USD',
    (y) =>
      `${yearCol(y)}${rowColo}+${yearCol(y)}${rowNrc}+${yearCol(y)}${rowReservation}+${yearCol(y)}${rowRechargeRev}`,
    (y) => P(y).revenue,
    { total: true },
  );
  // Two bases the rest of the model needs, both independent of the presentation.
  // Overhead and sustaining capex ride the revenue actually earned — nobody runs
  // an admin function in proportion to the tenant's electricity bill — while
  // receivables ride what is invoiced, and a recharge is invoiced either way.
  const rowEarnedRevenue = revenue.series(
    'Revenue excluding energy recovery',
    'USD',
    (y) =>
      `${yearCol(y)}${rowRevenue}-IF(${IN.energyRecharge}="Net",0,MIN(Energy!${yearCol(y)}${rowRecharge},Energy!${yearCol(y)}${rowEnergyCost}))`,
    (y) =>
      P(y).coloRevenue +
      P(y).nonRecurringRevenue +
      P(y).reservationRevenue +
      Math.max(0, P(y).passThroughRevenue - P(y).energyCostGross),
  );
  const rowBilledRevenue = revenue.series(
    'Total invoiced, including energy',
    'USD',
    (y) =>
      `${yearCol(y)}${rowEarnedRevenue}+MIN(Energy!${yearCol(y)}${rowRecharge},Energy!${yearCol(y)}${rowEnergyCost})`,
    (y) =>
      P(y).coloRevenue +
      P(y).nonRecurringRevenue +
      P(y).reservationRevenue +
      P(y).passThroughRevenue,
  );

  // -------------------------------------------------------------------- CAPEX
  capexSheet.header(
    'CAPEX — cost basis, funded cost and drawdown profile',
    'Interest during construction and the arrangement fee are solved in closed form, not iterated.',
  );
  capexSheet.section('COST BASIS AT FULL BUILD-OUT');
  const c = results.capex;
  const rowShell = capexSheet.scalar('Shell and civil', 'USD', `${IN.shellUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}`, c.shell);
  const rowElec = capexSheet.scalar('Electrical plant', 'USD', `${IN.electricalUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}`, c.electrical);
  const rowMech = capexSheet.scalar('Mechanical plant', 'USD', `${IN.mechanicalUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}`, c.mechanical);
  const rowFit = capexSheet.scalar('Fit-out and commissioning', 'USD', `${IN.fitOutUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}`, c.fitOut);
  const rowDirect = capexSheet.scalar('Direct construction cost', 'USD', `SUM(C${rowShell}:C${rowFit})`, c.directTotal, { bold: true });
  const rowSoft = capexSheet.scalar("Design, PM and owner's cost", 'USD', `C${rowDirect}*${pct(IN.softCostPct)}`, c.softCost);
  const rowCont = capexSheet.scalar('Contingency', 'USD', `(C${rowDirect}+C${rowSoft})*${pct(IN.contingencyPct)}`, c.contingency);
  const rowMaintainable = capexSheet.scalar(
    'Maintainable plant',
    'USD',
    `C${rowDirect}+C${rowSoft}+C${rowCont}`,
    c.maintainableBase,
    {
      note: 'Base for maintenance and insurance. Excludes land, interest during construction and the arrangement fee.',
    },
  );
  const rowLand = capexSheet.scalar('Land', 'USD', `${IN.landUsd}`, c.land);
  const rowBase = capexSheet.scalar(
    'Base funded cost',
    'USD',
    `C${rowDirect}+C${rowSoft}+C${rowCont}+C${rowLand}`,
    c.total - c.interestDuringConstruction - c.arrangementFee,
    { bold: true },
  );
  capexSheet.blank();
  capexSheet.section('FINANCING COST DURING CONSTRUCTION');
  const baseCost = c.total - c.interestDuringConstruction - c.arrangementFee;
  const avgYears = avgOutstandingYears(inputs, baseCost);
  // Closed form of the engine's month-by-month weighting. Both spend profiles are
  // symmetric about the middle of the programme, so a phase's dollars sit at its
  // mid-month, (M-1)/2, on average — even or S-curve alike.
  const finalCodRef = `(${IN.constructionMonths}+(${IN.phases}-1)*${IN.phaseSpacingMonths})`;
  const rowAvgYears = capexSheet.scalar(
    'Average drawdown outstanding to final COD',
    'years',
    `IF(C${rowBase}<=0,0,(C${rowLand}*${finalCodRef}+(C${rowBase}-C${rowLand})*` +
      `(${finalCodRef}-${IN.phaseSpacingMonths}*(${IN.phases}-1)/2-(MAX(1,${IN.constructionMonths})-1)/2))` +
      `/C${rowBase}/12)`,
    avgYears,
    {
      fmt: FMT.num2,
      note: 'Land drawn at close, each phase drawn around its mid-programme month.',
    },
  );
  // An open-book cost that already carries financing charges takes no IDC on top.
  const idcRate = `IF(${IN.capexIncludesFinancingCosts}="Yes",0,${pct(IN.interestRatePct)})`;
  const rowTotal = capexSheet.scalar(
    'Total funded cost',
    'USD',
    `C${rowBase}/(1-${pct(IN.gearingPct)}*(${idcRate}*C${rowAvgYears}+${pct(IN.arrangementFeePct)}))`,
    c.total,
    { bold: true },
  );
  const rowIdc = capexSheet.scalar(
    'Interest during construction',
    'USD',
    `${pct(IN.gearingPct)}*C${rowTotal}*${idcRate}*C${rowAvgYears}`,
    c.interestDuringConstruction,
  );
  const rowFee = capexSheet.scalar(
    'Arrangement fee',
    'USD',
    `${pct(IN.gearingPct)}*C${rowTotal}*${pct(IN.arrangementFeePct)}`,
    c.arrangementFee,
  );
  capexSheet.scalar(
    'Check: base + IDC + fee less total funded cost',
    'USD',
    `C${rowBase}+C${rowIdc}+C${rowFee}-C${rowTotal}`,
    0,
    { fmt: FMT.usd2, note: 'Must be zero.' },
  );
  const rowPerMw = capexSheet.scalar('Total funded cost per MW of IT load', 'USD/MW', `C${rowTotal}/${IN.itLoadMw}`, c.usdPerMwIt);
  void rowPerMw;
  const rowDebtFunded = capexSheet.scalar('Debt funded', 'USD', `C${rowTotal}*${pct(IN.gearingPct)}`, results.debtFunded, { bold: true });
  const rowEquityFunded = capexSheet.scalar('Equity funded', 'USD', `C${rowTotal}-C${rowDebtFunded}`, results.equityFunded, { bold: true });
  // The price in use, live. Funded cost does not depend on the rate, so solving
  // the rate from a target yield on cost is an exact inversion, not a circle.
  // As a typed value it ignored every edit to the entered price.
  const kwContracted = `(MAX(0,${IN.dlcLoadKw})+MAX(0,${IN.airLoadKw}))*${pct(IN.targetOccupancyPct)}`;
  sheets.Inputs.getCell(IN.effectivePrice.replace(/^Inputs!|\$/g, '')).value = {
    formula:
      `IF(AND(${IN.pricingMode}="Yield",${kwContracted}>0,CAPEX!$C$${rowTotal}>0,${IN.targetYieldOnCostPct}>0),` +
      `${pct(IN.targetYieldOnCostPct)}*CAPEX!$C$${rowTotal}/(${kwContracted}*12),${IN.priceUsdPerKwMonth})`,
    result: results.effectivePriceUsdPerKwMonth,
  };
  capexSheet.blank();
  capexSheet.section('DEPRECIABLE POOLS');
  const rowGrossUp = capexSheet.scalar(
    'Allocation factor for soft cost, contingency and financing',
    'x',
    `(C${rowTotal}-C${rowLand})/C${rowDirect}`,
    c.directTotal > 0 ? (c.total - c.land) / c.directTotal : 0,
    { fmt: FMT.ratio },
  );
  const grossUp = c.directTotal > 0 ? (c.total - c.land) / c.directTotal : 0;
  const rowShellPool = capexSheet.scalar('Shell pool (long life)', 'USD', `C${rowShell}*C${rowGrossUp}`, c.shell * grossUp);
  const rowMePool = capexSheet.scalar(
    'M&E and fit-out pool (short life)',
    'USD',
    `(C${rowElec}+C${rowMech}+C${rowFit})*C${rowGrossUp}`,
    (c.electrical + c.mechanical + c.fitOut) * grossUp,
  );
  const rowScale = capexSheet.scalar(
    'Drawdown scale factor',
    'x',
    `C${rowTotal}/C${rowBase}`,
    baseCost > 0 ? c.total / baseCost : 0,
    { fmt: FMT.ratio },
  );
  const rowWorksPerPhase = capexSheet.scalar(
    'Works cost per phase (base)',
    'USD',
    `(C${rowBase}-C${rowLand})/${IN.phases}`,
    (baseCost - c.land) / phases,
  );
  capexSheet.blank();
  capexSheet.section('DRAWDOWN PROFILE');
  const phaseSpendRows: number[] = [];
  // Cumulative share of a phase's works spent by month `m` of the programme:
  // a straight line, or the rebased logistic the engine's S-curve uses.
  const programme = `MAX(1,${IN.constructionMonths})`;
  const spentBy = (m: string) => {
    const u = `MAX(0,MIN(1,(${m})/${programme}))`;
    const L = (v: string) => `1/(1+EXP(-9*(${v}-0.5)))`;
    return (
      `IF(AND(${IN.capexCurve}="S-curve",${IN.constructionMonths}>1),` +
      `(${L(u)}-${L('0')})/(${L('1')}-${L('0')}),${u})`
    );
  };
  for (let p = 1; p <= phases; p += 1) {
    const start = `(${p}-1)*${IN.phaseSpacingMonths}`;
    phaseSpendRows.push(
      capexSheet.series(
        `Phase ${p} works spend`,
        'USD',
        (y) =>
          `$C$${rowWorksPerPhase}*(${spentBy(`${y}*12-${start}`)}-${spentBy(`(${y}-1)*12-${start}`)})`,
        (y) => phaseSpend(inputs, baseCost, p, y),
      ),
    );
  }
  const rowLandSpend = capexSheet.series(
    'Land acquisition',
    'USD',
    (y) => (y === 1 ? `$C$${rowLand}` : '0'),
    (y) => (y === 1 ? c.land : 0),
  );
  const rowBaseSpend = capexSheet.series(
    'Base cost drawn',
    'USD',
    (y) => `${sumRows(phaseSpendRows, y)}+${yearCol(y)}${rowLandSpend}`,
    (y) => phaseSpendTotal(inputs, baseCost, y) + (y === 1 ? c.land : 0),
  );
  const rowCapex = capexSheet.series(
    'Total capex drawn',
    'USD',
    (y) => `${yearCol(y)}${rowBaseSpend}*$C$${rowScale}`,
    (y) => P(y).capex,
    { total: true },
  );
  // Cumulative capex chains off its own previous column, so the row is laid out
  // first and the self-referencing formulas are written once the row is known.
  const rowCumCapex = capexSheet.series(
    'Cumulative capex deployed',
    'USD',
    null,
    (y) => P(y).cumulativeCapex,
  );
  for (let y = 1; y <= horizon; y += 1) {
    const cell = sheets.CAPEX.getCell(`${yearCol(y)}${rowCumCapex}`);
    cell.value = {
      formula:
        y === 1
          ? `${yearCol(1)}${rowCapex}`
          : `${yearCol(y - 1)}${rowCumCapex}+${yearCol(y)}${rowCapex}`,
      result: P(y).cumulativeCapex,
    };
    cell.numFmt = FMT.usd;
  }
  capexSheet.blank();
  capexSheet.section('ASSETS PLACED IN SERVICE');
  const codYearRange = `Revenue!$C$${codYearRows[0]}:$C$${codYearRows[codYearRows.length - 1]}`;
  const rowShellAdd = capexSheet.series(
    'Shell additions',
    'USD',
    (y) => `$C$${rowShellPool}/${IN.phases}*COUNTIF(${codYearRange},${y})`,
    (y) => additionsInYear(inputs, c.shell * grossUp, y),
  );
  const rowMeAdd = capexSheet.series(
    'M&E additions',
    'USD',
    (y) => `$C$${rowMePool}/${IN.phases}*COUNTIF(${codYearRange},${y})`,
    (y) => additionsInYear(inputs, (c.electrical + c.mechanical + c.fitOut) * grossUp, y),
  );

  // --------------------------------------------------------------------- OPEX
  opexSheet.header(
    'OPEX — operating cost build',
    'Energy from the Energy sheet; maintenance and insurance scale on deployed capex.',
  );
  opexSheet.section('OPERATING COST');
  // Net charges only the share the recharge does not recover; gross charges the
  // whole bill and carries the recovery on the revenue side. Both leave EBITDA
  // identical, which is the point.
  const rowOpEnergy = opexSheet.series(
    'Energy',
    'USD',
    (y) =>
      `IF(${IN.energyRecharge}="Net",Energy!${yearCol(y)}${rowEnergyRetained},Energy!${yearCol(y)}${rowEnergyCost})`,
    (y) => P(y).energyCost,
  );
  const rowOpFixed = opexSheet.series(
    'Staff, security and soft services',
    'USD',
    (y) => `${IN.fixedOpexUsdPerMwYear}*Revenue!${yearCol(y)}${rowOnline}*(1+${pct(IN.opexEscalationPct)})^(${y}-1)`,
    (y) => P(y).fixedOpex,
  );
  const rowOpMaint = opexSheet.series(
    'Planned maintenance',
    'USD',
    (y) =>
      `CAPEX!${yearCol(y)}${rowCumCapex}*(CAPEX!$C$${rowMaintainable}/CAPEX!$C$${rowTotal})*${pct(IN.maintenancePctOfCapex)}`,
    (y) => P(y).maintenance,
  );
  const rowOpIns = opexSheet.series(
    'Insurance',
    'USD',
    (y) =>
      `CAPEX!${yearCol(y)}${rowCumCapex}*(CAPEX!$C$${rowMaintainable}/CAPEX!$C$${rowTotal})*${pct(IN.insurancePctOfCapex)}`,
    (y) => P(y).insurance,
  );
  const rowOpWater = opexSheet.series(
    'Water',
    'USD',
    (y) => `${IN.waterUsdPerMwYear}*Revenue!${yearCol(y)}${rowOnline}*(1+${pct(IN.opexEscalationPct)})^(${y}-1)`,
    (y) => P(y).water,
  );
  const rowOpCarbon = opexSheet.series('Carbon', 'USD', (y) => `Energy!${yearCol(y)}${rowCarbonCost}`, (y) => P(y).carbonCost);
  const rowOpSga = opexSheet.series(
    'Corporate overhead recharge',
    'USD',
    (y) => `Revenue!${yearCol(y)}${rowEarnedRevenue}*${pct(IN.sgaPctOfRevenue)}`,
    (y) => P(y).sga,
  );
  const rowOpTotal = opexSheet.series(
    'Total operating cost',
    'USD',
    (y) =>
      `SUM(${yearCol(y)}${rowOpEnergy}:${yearCol(y)}${rowOpSga})`,
    (y) => P(y).opexTotal,
    { total: true },
  );
  void [rowOpFixed, rowOpMaint, rowOpIns, rowOpWater, rowOpCarbon];

  // --------------------------------------------------------------------- Debt
  debtSheet.header(
    'DEBT — facility sizing and amortisation',
    'Sized on funded cost, not on DSCR, so the workbook contains no circular references.',
  );
  debtSheet.section('FACILITY');
  const rowFinalCod = debtSheet.scalar(
    'Final COD month',
    'month',
    `${IN.constructionMonths}+(${IN.phases}-1)*${IN.phaseSpacingMonths}`,
    results.architecture.finalCodMonth,
    { fmt: FMT.num },
  );
  const rowCodYear = debtSheet.scalar(
    'Construction complete, model year',
    'year',
    `MAX(1,ROUNDUP(C${rowFinalCod}/12,0))`,
    Math.max(1, Math.ceil(results.architecture.finalCodMonth / 12)),
    { fmt: FMT.num },
  );
  const rowFacility = debtSheet.scalar('Facility amount', 'USD', `CAPEX!C${rowDebtFunded}`, results.debtFunded, { bold: true });
  const rowService = debtSheet.scalar(
    'Scheduled principal per year',
    'USD',
    `IF(${IN.debtTenorYears}>0,C${rowFacility}/${IN.debtTenorYears},0)`,
    scheduledPrincipal(inputs, results),
    {
      bold: true,
      note: 'Straight-line amortisation: equal principal each year, interest on the reducing balance. First payment the year after construction completion.',
    },
  );
  debtSheet.blank();
  debtSheet.section('AMORTISATION');
  const rowOpening = debtSheet.series('Opening balance', 'USD', null, (y) => openingBalance(results, y));
  const rowDraw = debtSheet.series(
    'Drawdown',
    'USD',
    (y) => `${pct(IN.gearingPct)}*CAPEX!${yearCol(y)}${rowCapex}`,
    (y) => P(y).debtDrawn,
  );
  const rowCashInt = debtSheet.series(
    'Interest paid',
    'USD',
    (y) =>
      `IF(AND(${y}>$C$${rowCodYear},${yearCol(y)}${rowOpening}+${yearCol(y)}${rowDraw}>0.01,${y}<=$C$${rowCodYear}+${IN.debtTenorYears}),(${yearCol(y)}${rowOpening}+${yearCol(y)}${rowDraw})*${pct(IN.interestRatePct)},0)`,
    (y) => P(y).interest,
  );
  const rowSchedService = debtSheet.series(
    'Scheduled principal',
    'USD',
    (y) =>
      `IF(AND(${y}>$C$${rowCodYear},${y}<=$C$${rowCodYear}+${IN.debtTenorYears}),$C$${rowService},0)`,
    (y) => (P(y).principal > 0 ? scheduledPrincipal(inputs, results) : 0),
  );
  const rowPrincipal = debtSheet.series(
    'Principal repaid',
    'USD',
    (y) =>
      `MIN(${yearCol(y)}${rowOpening}+${yearCol(y)}${rowDraw},${yearCol(y)}${rowSchedService})`,
    (y) => P(y).principal,
  );
  const rowClosing = debtSheet.series(
    'Closing balance',
    'USD',
    (y) =>
      `${yearCol(y)}${rowOpening}+${yearCol(y)}${rowDraw}-${yearCol(y)}${rowPrincipal}`,
    (y) => P(y).debtBalance,
    { total: true },
  );
  const rowDebtService = debtSheet.series(
    'Total debt service',
    'USD',
    (y) => `${yearCol(y)}${rowCashInt}+${yearCol(y)}${rowPrincipal}`,
    (y) => P(y).debtService,
    { bold: true },
  );
  // Opening balance chains off the prior closing balance.
  for (let y = 1; y <= horizon; y += 1) {
    const cell = sheets.Debt.getCell(`${yearCol(y)}${rowOpening}`);
    cell.value =
      y === 1
        ? 0
        : { formula: `${yearCol(y - 1)}${rowClosing}`, result: openingBalance(results, y) };
    cell.numFmt = FMT.usd;
  }

  // ----------------------------------------------------------------- Cashflow
  cash.header(
    'CASHFLOW — EBITDA to equity cash flow',
    'Tax carries losses forward; CFADS is struck after cash tax and sustaining capex.',
  );
  cash.section('EARNINGS');
  const rowCfRevenue = cash.series('Revenue', 'USD', (y) => `Revenue!${yearCol(y)}${rowRevenue}`, (y) => P(y).revenue);
  const rowCfOpex = cash.series('Operating cost', 'USD', (y) => `-OPEX!${yearCol(y)}${rowOpTotal}`, (y) => -P(y).opexTotal);
  const rowEbitda = cash.series(
    'EBITDA',
    'USD',
    (y) => `${yearCol(y)}${rowCfRevenue}+${yearCol(y)}${rowCfOpex}`,
    (y) => P(y).ebitda,
    { total: true },
  );
  const rowMargin = cash.series(
    'EBITDA margin',
    '%',
    (y) => `IF(${yearCol(y)}${rowCfRevenue}=0,0,${yearCol(y)}${rowEbitda}/${yearCol(y)}${rowCfRevenue}*100)`,
    (y) => P(y).ebitdaMarginPct,
    { fmt: FMT.pct1 },
  );
  void rowMargin;
  cash.blank();
  cash.section('TAX');
  const yearHeaderRange = `$C$${HEADER_ROW}:$${last}$${HEADER_ROW}`;
  // The life is a live input cell, so a zero in it divides by zero. The engine
  // treats a zero life as "no depreciation charged" and the sheet has to say the
  // same thing rather than propagating #DIV/0! through tax, net income, CFADS
  // and every return below it — which is exactly what it used to do.
  const straightLine = (y: number, lifeCell: string, addRow: number) =>
    `IF(${lifeCell}<=0,0,SUMPRODUCT((${yearHeaderRange}<=${yearCol(y)}$${HEADER_ROW})*` +
    `(${yearHeaderRange}>${yearCol(y)}$${HEADER_ROW}-${lifeCell})*` +
    `CAPEX!$C$${addRow}:$${last}$${addRow})/${lifeCell})`;
  const rowShellDep = cash.series(
    'Depreciation — shell',
    'USD',
    (y) => straightLine(y, IN.shellDepreciationYears, rowShellAdd),
    (y) => shellCharge(inputs, results, y),
  );
  const rowMeDep = cash.series(
    'Depreciation — M&E',
    'USD',
    (y) => straightLine(y, IN.meDepreciationYears, rowMeAdd),
    (y) => P(y).depreciation - shellCharge(inputs, results, y),
  );
  const rowDep = cash.series(
    'Total depreciation',
    'USD',
    (y) => `${yearCol(y)}${rowShellDep}+${yearCol(y)}${rowMeDep}`,
    (y) => P(y).depreciation,
  );
  const rowInterest = cash.series('Interest', 'USD', (y) => `Debt!${yearCol(y)}${rowCashInt}`, (y) => P(y).interest);
  const rowEbt = cash.series(
    'Profit before tax',
    'USD',
    (y) => `${yearCol(y)}${rowEbitda}-${yearCol(y)}${rowDep}-${yearCol(y)}${rowInterest}`,
    (y) => P(y).ebt,
    { total: true },
  );
  const rowLcfOpen = cash.series('Loss carry-forward, opening', 'USD', null, (y) => lcfOpening(results, y));
  const rowTaxable = cash.series(
    'Taxable profit',
    'USD',
    (y) => `MAX(0,${yearCol(y)}${rowEbt}-${yearCol(y)}${rowLcfOpen})`,
    (y) => Math.max(0, P(y).ebt - lcfOpening(results, y)),
  );
  const rowTax = cash.series(
    'Cash tax',
    'USD',
    (y) => `${yearCol(y)}${rowTaxable}*${pct(IN.taxRatePct)}`,
    (y) => P(y).tax,
  );
  const rowLcfClose = cash.series(
    'Loss carry-forward, closing',
    'USD',
    (y) =>
      `${yearCol(y)}${rowLcfOpen}-MIN(${yearCol(y)}${rowLcfOpen},MAX(${yearCol(y)}${rowEbt},0))+MAX(0,-${yearCol(y)}${rowEbt})`,
    (y) => lcfOpening(results, y + 1),
  );
  for (let y = 1; y <= horizon; y += 1) {
    const cell = sheets.Cashflow.getCell(`${yearCol(y)}${rowLcfOpen}`);
    cell.value =
      y === 1 ? 0 : { formula: `${yearCol(y - 1)}${rowLcfClose}`, result: lcfOpening(results, y) };
    cell.numFmt = FMT.usd;
  }
  cash.blank();
  cash.section('CASH AVAILABLE AND EQUITY RETURN');
  const rowSustaining = cash.series(
    'Sustaining capex',
    'USD',
    // Earned revenue, not the invoiced total: reinvestment in the asset does not
    // scale with electricity passed on to the tenant.
    (y) => `Revenue!${yearCol(y)}${rowEarnedRevenue}*${pct(IN.sustainingCapexPctOfRevenue)}`,
    (y) => P(y).sustainingCapex,
  );
  const rowNwc = cash.series(
    'Increase in working capital',
    'USD',
    // Receivables sit against what is invoiced, which includes the recharge
    // whether or not the recharge is presented as revenue.
    (y) =>
      y === 1
        ? `Revenue!${yearCol(y)}${rowBilledRevenue}*${pct(IN.workingCapitalPctOfRevenue)}`
        : `(Revenue!${yearCol(y)}${rowBilledRevenue}-Revenue!${yearCol(y - 1)}${rowBilledRevenue})*${pct(IN.workingCapitalPctOfRevenue)}`,
    (y) => P(y).workingCapitalOutflow,
  );
  const rowCfads = cash.series(
    'CFADS',
    'USD',
    (y) =>
      `${yearCol(y)}${rowEbitda}-${yearCol(y)}${rowTax}-${yearCol(y)}${rowSustaining}-${yearCol(y)}${rowNwc}`,
    (y) => P(y).cfads,
    { total: true },
  );
  // Commitment fee on the undrawn facility through construction, plus a
  // refinancing fee on the balance each time a mini-perm rolls. Typed values
  // here left equity cash still while gearing, rate and fees moved around it.
  const codY = `Debt!$C$${rowCodYear}`;
  const rowFees = cash.series(
    'Financing fees',
    'USD',
    (y) =>
      `IF(${y}<=${codY},MAX(0,Debt!$C$${rowFacility}-SUM(Debt!$C$${rowDraw}:${yearCol(y)}$${rowDraw}))*${pct(IN.commitmentFeePct)},0)` +
      `+IF(AND(${IN.refinancingTenorYears}>0,${y}>${codY},${y}<=${codY}+${IN.debtTenorYears},` +
      `MOD(${y}-${codY},MAX(1,${IN.refinancingTenorYears}))=0,Debt!${yearCol(y)}${rowClosing}>0.01),` +
      `Debt!${yearCol(y)}${rowClosing}*${pct(IN.refinancingFeePct)},0)`,
    (y) => P(y).financingFees,
  );
  const rowCfService = cash.series('Debt service', 'USD', (y) => `Debt!${yearCol(y)}${rowDebtService}`, (y) => P(y).debtService);
  const rowDscr = cash.series(
    'DSCR',
    'x',
    (y) => `IF(${yearCol(y)}${rowCfService}<=0,"",${yearCol(y)}${rowCfads}/${yearCol(y)}${rowCfService})`,
    (y) => P(y).dscr ?? '',
    { fmt: FMT.ratio, bold: true },
  );
  // Debt service reserve. Laid out step by step rather than as one nested
  // formula, because a lender reads this block line by line: what was held, what
  // had to be drawn, what the covenant asks for next year, what got topped up.
  cash.blank();
  cash.section('DEBT SERVICE RESERVE');
  // Values now, formulas once the closing row exists — the same chaining the
  // debt schedule uses, and for the same reason: each opening balance is the
  // prior column's close.
  const rowDsraOpen = cash.series(
    'Opening reserve balance',
    'USD',
    null,
    (y) => (y === 1 ? 0 : P(y - 1).dsraBalance),
  );
  const rowDsraDrawn = cash.series(
    'Drawn to cover debt service',
    'USD',
    (y) =>
      `MAX(0,MIN(${yearCol(y)}${rowDsraOpen},${yearCol(y)}${rowCfService}-${yearCol(y)}${rowCfads}))`,
    (y) => P(y).dsraDrawn,
  );
  const rowDsraTarget = cash.series(
    'Required balance',
    'USD',
    // Forward-looking: what the lender wants held against next year's service.
    // The final year has no next year, so the target falls to zero and the
    // account empties back to equity.
    (y) =>
      y >= horizon
        ? '0'
        : `${yearCol(y + 1)}${rowCfService}*${IN.dsraMonthsOfDebtService}/12`,
    (y) => P(y).dsraTarget,
  );
  const rowDsraDeposit = cash.series(
    'Deposited from operating cash',
    'USD',
    (y) =>
      `MIN(MAX(0,${yearCol(y)}${rowDsraTarget}-${yearCol(y)}${rowDsraOpen}+${yearCol(y)}${rowDsraDrawn}),` +
      `MAX(0,${yearCol(y)}${rowCfads}-${yearCol(y)}${rowCfService}))`,
    (y) => Math.max(0, P(y).dsraMovement + P(y).dsraDrawn),
  );
  const rowDsraClose = cash.series(
    'Closing reserve balance',
    'USD',
    // Whatever survived the draw plus the top-up, capped at the target — the cap
    // is the release, so it needs no line of its own.
    (y) =>
      `MIN(${yearCol(y)}${rowDsraOpen}-${yearCol(y)}${rowDsraDrawn}+${yearCol(y)}${rowDsraDeposit},${yearCol(y)}${rowDsraTarget})`,
    (y) => P(y).dsraBalance,
    { bold: true },
  );
  const rowDsraMovement = cash.series(
    'Cash trapped in the reserve',
    'USD',
    // Closing less opening is exactly deposit minus release minus draw, so the
    // movement never needs re-deriving from its parts.
    (y) => `${yearCol(y)}${rowDsraClose}-${yearCol(y)}${rowDsraOpen}`,
    (y) => P(y).dsraMovement,
  );
  for (let y = 1; y <= horizon; y += 1) {
    const cell = sheets.Cashflow.getCell(`${yearCol(y)}${rowDsraOpen}`);
    cell.value =
      y === 1
        ? 0
        : { formula: `${yearCol(y - 1)}${rowDsraClose}`, result: P(y - 1).dsraBalance };
    cell.numFmt = FMT.usd;
  }

  cash.blank();
  const rowCfCapex = cash.series('Capex', 'USD', (y) => `CAPEX!${yearCol(y)}${rowCapex}`, (y) => P(y).capex);
  const rowCfDraw = cash.series('Debt drawn', 'USD', (y) => `Debt!${yearCol(y)}${rowDraw}`, (y) => P(y).debtDrawn);
  const rowEquityIn = cash.series(
    'Equity injected',
    'USD',
    (y) => `${yearCol(y)}${rowCfCapex}-${yearCol(y)}${rowCfDraw}`,
    (y) => P(y).equityInjection,
  );
  const rowEquityCf = cash.series(
    'Equity cash flow',
    'USD',
    (y) =>
      `-${yearCol(y)}${rowEquityIn}+${yearCol(y)}${rowCfads}-${yearCol(y)}${rowCfService}` +
      `-${yearCol(y)}${rowFees}-${yearCol(y)}${rowDsraMovement}`,
    (y) => P(y).equityCashFlow,
    { total: true },
  );
  const rowUnleveredTax = cash.series(
    'Tax on unlevered earnings',
    'USD',
    (y) => `MAX(0,${yearCol(y)}${rowEbitda}-${yearCol(y)}${rowDep})*${pct(IN.taxRatePct)}`,
    (y) => Math.max(0, P(y).ebitda - P(y).depreciation) * (inputs.finance.taxRatePct / 100),
  );
  const rowProjectCf = cash.series(
    'Project cash flow',
    'USD',
    (y) =>
      `-${yearCol(y)}${rowCfCapex}+${yearCol(y)}${rowEbitda}-${yearCol(y)}${rowUnleveredTax}-${yearCol(y)}${rowSustaining}`,
    (y) => P(y).projectCashFlow,
    { total: true },
  );

  // ------------------------------------------------------------------ Returns
  returns.header(
    'RETURNS — exit, IRR, NPV and cover',
    'Cash flows are truncated at the exit year; change the exit year on Inputs and every metric follows.',
  );
  returns.section('EXIT');
  // The engine clamps the exit year into the modelled horizon, so an exit set
  // beyond the last period is a hold to the horizon rather than an error. The
  // cached values written here have to use the same clamped year: reading
  // periods[exitYear - 1] raw walked off the end of the array and took the whole
  // export down with "Cannot read properties of undefined".
  const exitYear = Math.max(0, Math.min(horizon, Math.round(inputs.finance.exitYear)));
  // Clamped in the formula, not just in the engine: an exit set beyond the
  // horizon is a hold to the horizon, and every truncation below keys off this
  // cell. Reading the raw input here let the sheet run past its own last column.
  const rowExitYear = returns.scalar(
    'Exit year',
    'year',
    `MIN(${IN.horizonYears},MAX(0,${IN.exitYear}))`,
    exitYear,
    { fmt: FMT.num, note: 'Held to the model horizon if a later year is entered.' },
  );
  const rowExitMultiple = returns.scalar('Exit EBITDA multiple', 'x', `${IN.exitEbitdaMultiple}`, inputs.finance.exitEbitdaMultiple, { fmt: FMT.ratio });
  const ebitdaRange = `Cashflow!$C$${rowEbitda}:$${last}$${rowEbitda}`;
  const rowExitEbitda = returns.scalar(
    'EBITDA in exit year',
    'USD',
    `IF($C$${rowExitYear}<1,0,INDEX(${ebitdaRange},1,$C$${rowExitYear}))`,
    exitYear >= 1 ? P(exitYear).ebitda : 0,
  );
  const rowExitEv = returns.scalar(
    'Exit enterprise value',
    'USD',
    `C${rowExitEbitda}*C${rowExitMultiple}`,
    results.exitEnterpriseValue,
    { bold: true },
  );
  const rowExitDebt = returns.scalar(
    'Debt outstanding at exit',
    'USD',
    `IF($C$${rowExitYear}<1,0,INDEX(Debt!$C$${rowClosing}:$${last}$${rowClosing},1,$C$${rowExitYear}))`,
    exitYear >= 1 ? P(exitYear).debtBalance : 0,
  );
  const rowExitTax = returns.scalar(
    'Tax on exit proceeds',
    'USD',
    `MAX(0,C${rowExitEv})*${pct(IN.exitTaxRatePct)}`,
    results.exitTaxPaid,
  );
  const rowExitEvPostTax = returns.scalar(
    'Exit enterprise value, post tax',
    'USD',
    `C${rowExitEv}-C${rowExitTax}`,
    results.exitEnterpriseValuePostTax,
    { bold: true },
  );
  // The reserve is released on repayment and belongs to equity. Leaving it out
  // understated the exit by the whole balance; the engine fixed that, the
  // workbook never followed.
  const rowExitDsra = returns.scalar(
    'Debt service reserve released at exit',
    'USD',
    `IF($C$${rowExitYear}<1,0,INDEX(Cashflow!$C$${rowDsraClose}:$${last}$${rowDsraClose},1,$C$${rowExitYear}))`,
    exitYear >= 1 ? P(exitYear).dsraBalance : 0,
  );
  const rowExitEquity = returns.scalar(
    'Exit equity value',
    'USD',
    `C${rowExitEvPostTax}-C${rowExitDebt}+C${rowExitDsra}`,
    results.exitEquityValue,
    { bold: true },
  );
  // Exit year 0 is a sentinel for "hold to the horizon", not "no cash flows".
  // Truncating at the raw exit year blanked every flow on a held case and
  // returned an NPV and equity multiple of zero.
  const cutoffYear = exitYear >= 1 ? exitYear : horizon;
  const rowCutoff = returns.scalar(
    'Last year of the return cash flows',
    'year',
    `IF($C$${rowExitYear}<1,${horizon},$C$${rowExitYear})`,
    exitYear >= 1 ? exitYear : horizon,
    { fmt: FMT.num, note: 'The exit year, or the model horizon when the asset is held.' },
  );

  returns.blank();
  returns.section('CASH FLOWS TO THE EXIT');
  const rowProjFlow = returns.series(
    'Project cash flow including exit',
    'USD',
    (y) =>
      `IF(${y}>$C$${rowCutoff},"",Cashflow!${yearCol(y)}${rowProjectCf}+IF(${y}=$C$${rowExitYear},$C$${rowExitEvPostTax},0))`,
    (y) =>
      y > cutoffYear
        ? ''
        : P(y).projectCashFlow + (y === exitYear ? results.exitEnterpriseValuePostTax : 0),
  );
  const rowEqFlow = returns.series(
    'Equity cash flow including exit',
    'USD',
    (y) =>
      `IF(${y}>$C$${rowCutoff},"",Cashflow!${yearCol(y)}${rowEquityCf}+IF(${y}=$C$${rowExitYear},$C$${rowExitEquity},0))`,
    (y) =>
      y > cutoffYear ? '' : P(y).equityCashFlow + (y === exitYear ? results.exitEquityValue : 0),
  );
  const rowCumEq = returns.series(
    'Cumulative equity cash flow',
    'USD',
    (y) => `IF(${yearCol(y)}${rowEqFlow}="","",SUM($C$${rowEqFlow}:${yearCol(y)}${rowEqFlow}))`,
    (y) => (y > cutoffYear ? '' : cumulativeEquity(results, exitYear, y)),
  );
  // The same two series without the sale proceeds, so the workbook can state the
  // return with and without the terminal value the way a credit committee asks
  // for it. Both recalculate: change the exit year and all four move.
  const rowProjFlowNoTv = returns.series(
    'Project cash flow excluding exit',
    'USD',
    (y) => `IF(${y}>$C$${rowCutoff},"",Cashflow!${yearCol(y)}${rowProjectCf})`,
    (y) => (y > cutoffYear ? '' : P(y).projectCashFlow),
  );
  const rowEqFlowNoTv = returns.series(
    'Equity cash flow excluding exit',
    'USD',
    (y) => `IF(${y}>$C$${rowCutoff},"",Cashflow!${yearCol(y)}${rowEquityCf})`,
    (y) => (y > cutoffYear ? '' : P(y).equityCashFlow),
  );

  // What the levelised capacity cost discounts: every cost the project bears,
  // with energy swapped to the share the recharge does not recover so the
  // figure is the same under either presentation. Full horizon, no exit credit.
  const rowLevelisedCost = returns.series(
    'Cost borne, levelised basis',
    'USD',
    (y) =>
      `CAPEX!${yearCol(y)}${rowCapex}+OPEX!${yearCol(y)}${rowOpTotal}-OPEX!${yearCol(y)}${rowOpEnergy}` +
      `+Energy!${yearCol(y)}${rowEnergyRetained}+Cashflow!${yearCol(y)}${rowSustaining}`,
    (y) => P(y).capex + P(y).opexTotal - P(y).energyCost + P(y).energyCostRetained + P(y).sustainingCapex,
  );

  returns.blank();
  returns.section('HEADLINE METRICS');
  const projRange = `$C$${rowProjFlow}:$${last}$${rowProjFlow}`;
  const eqRange = `$C$${rowEqFlow}:$${last}$${rowEqFlow}`;
  const projRangeNoTv = `$C$${rowProjFlowNoTv}:$${last}$${rowProjFlowNoTv}`;
  const eqRangeNoTv = `$C$${rowEqFlowNoTv}:$${last}$${rowEqFlowNoTv}`;
  returns.scalar(
    'Unlevered IRR (without TV)',
    '%',
    `IFERROR(IRR(${projRangeNoTv})*100,"n/a")`,
    results.projectIrrNoTvPct ?? 0,
    { fmt: FMT.pct1 },
  );
  const rowProjIrr = returns.scalar(
    'Unlevered IRR (with TV)',
    '%',
    `IFERROR(IRR(${projRange})*100,"n/a")`,
    results.projectIrrWithTvPct ?? 0,
    { fmt: FMT.pct1, bold: true },
  );
  returns.scalar(
    'Levered IRR (without TV)',
    '%',
    `IFERROR(IRR(${eqRangeNoTv})*100,"n/a")`,
    results.equityIrrNoTvPct ?? 0,
    { fmt: FMT.pct1 },
  );
  const rowEqIrr = returns.scalar(
    'Levered IRR (with TV)',
    '%',
    `IFERROR(IRR(${eqRange})*100,"n/a")`,
    results.equityIrrWithTvPct ?? 0,
    { fmt: FMT.pct1, bold: true },
  );
  // The same two returns struck on dated monthly cash. IRR above assumes twelve
  // equal months and books everything at the year end; XIRR weights each flow by
  // its actual day count. Through a construction draw and a lease-up ramp the two
  // genuinely differ, and the gap is the timing assumption made visible.
  const monthlyLast = MONTHLY_FIRST_ROW + Math.max(0, results.monthly.length - 1);
  const monthlyDates = `Monthly!$${monthlyCol('date')}$${MONTHLY_FIRST_ROW}:$${monthlyCol('date')}$${monthlyLast}`;
  // Excel's XIRR does not always fail loudly: on a series that never recovers
  // its capital (no root exists) it can return ~3E-07 instead of #NUM!, which
  // reads as a 0% return. Accept the answer only if it actually zeroes the XNPV.
  const monthlyXirr = (key: 'projectCashFlow' | 'equityCashFlow') => {
    const flows = `Monthly!$${monthlyCol(key)}$${MONTHLY_FIRST_ROW}:$${monthlyCol(key)}$${monthlyLast}`;
    const x = `XIRR(${flows},${monthlyDates})`;
    return (
      `IFERROR(IF(ABS(XNPV(${x},${flows},${monthlyDates}))<=0.000001*SUMPRODUCT(ABS(${flows})),` +
      `${x}*100,"n/a"),"n/a")`
    );
  };
  returns.scalar(
    'Unlevered XIRR (with TV, dated monthly)',
    '%',
    monthlyXirr('projectCashFlow'),
    results.projectReturnTiming.xirrPct ?? 0,
    { fmt: FMT.pct1 },
  );
  returns.scalar(
    'Levered XIRR (with TV, dated monthly)',
    '%',
    monthlyXirr('equityCashFlow'),
    results.equityReturnTiming.xirrPct ?? 0,
    { fmt: FMT.pct1, bold: true },
  );
  const rowNpv = returns.scalar(
    'Project NPV at the discount rate',
    'USD',
    `NPV(${pct(IN.discountRateUsedPct)},${projRange})`,
    results.projectNpv,
    { bold: true },
  );
  // No debt service anywhere is "n/a", as in the engine — MIN over blanks is 0,
  // which reads as a covenant breach on an unlevered case.
  const dscrRange = `Cashflow!$C$${rowDscr}:$${last}$${rowDscr}`;
  const rowMinDscr = returns.scalar(
    'Minimum DSCR',
    'x',
    `IF(COUNT(${dscrRange})=0,"n/a",MIN(${dscrRange}))`,
    results.minDscr ?? 'n/a',
    { fmt: FMT.ratio },
  );
  returns.scalar(
    'Average DSCR',
    'x',
    `IF(COUNT(${dscrRange})=0,"n/a",AVERAGE(${dscrRange}))`,
    results.avgDscr ?? 'n/a',
    { fmt: FMT.ratio },
  );
  returns.scalar('DSCR covenant', 'x', `${IN.dscrCovenant}`, inputs.finance.dscrCovenant, { fmt: FMT.ratio });
  returns.scalar(
    'Years to cumulative equity breakeven',
    'years',
    `COUNTIF(${`$C$${rowCumEq}:$${last}$${rowCumEq}`},"<0")`,
    results.equityPaybackYears === null ? 0 : Math.ceil(results.equityPaybackYears),
    { fmt: FMT.num, note: 'Whole years with negative cumulative equity cash flow.' },
  );
  // First year cumulative equity turns non-negative, interpolated inside it. The
  // ISNUMBER guard matters: past the exit the row is "" and text compares above
  // every number, so a bare >=0 would "pay back" in the first blank column.
  const cumRange = `$C$${rowCumEq}:$${last}$${rowCumEq}`;
  const eqFlowRange = `$C$${rowEqFlow}:$${last}$${rowEqFlow}`;
  const tStar = `MATCH(1,INDEX(ISNUMBER(${cumRange})*(${cumRange}>=0),0),0)`;
  const rowPayback = returns.scalar(
    'Equity payback (interpolated)',
    'years',
    `IFERROR(${tStar}-1+MAX(0,MIN(1,IF(INDEX(${eqFlowRange},1,${tStar})=0,0,` +
      `-IF(${tStar}=1,0,INDEX(${cumRange},1,${tStar}-1))/INDEX(${eqFlowRange},1,${tStar})))),"never")`,
    results.equityPaybackYears ?? 'never',
    { fmt: FMT.num2 },
  );
  const rowMoic = returns.scalar(
    'Equity multiple on invested capital',
    'x',
    `IF(CAPEX!C${rowEquityFunded}=0,"n/a",SUMIF(${eqRange},">0")/CAPEX!C${rowEquityFunded})`,
    results.equityMoic ?? 0,
    { fmt: FMT.ratio },
  );
  returns.scalar(
    'Development yield',
    '%',
    `IF(CAPEX!C${rowTotal}=0,"n/a",Cashflow!${yearCol(results.stabilisedYear)}${rowEbitda}/CAPEX!C${rowTotal}*100)`,
    results.developmentYieldPct,
    { fmt: FMT.pct1, note: `Stabilised EBITDA (year ${results.stabilisedYear}) over total funded cost.` },
  );
  returns.scalar(
    'Build multiple',
    'x',
    `IF(Cashflow!${yearCol(results.stabilisedYear)}${rowEbitda}<=0,"n/a",CAPEX!C${rowTotal}/Cashflow!${yearCol(results.stabilisedYear)}${rowEbitda})`,
    results.buildMultiple ?? 0,
    { fmt: FMT.ratio },
  );
  const rate = pct(IN.discountRateUsedPct);
  const npvKw = `NPV(${rate},Revenue!$C$${rowKwMonths}:$${last}$${rowKwMonths})`;
  const rowLevelised = returns.scalar(
    'Levelised capacity cost',
    'USD/kW/mo',
    `IF(${npvKw}>0,NPV(${rate},$C$${rowLevelisedCost}:$${last}$${rowLevelisedCost})/${npvKw},0)`,
    results.levelisedCostUsdPerKwMonth,
    { fmt: FMT.usd2, note: 'NPV of every cost borne over NPV of billed kW-months, full horizon, no exit credit.' },
  );

  // -------------------------------------------------------------- Sensitivity
  buildSensitivitySheet(sheets.Sensitivity, inputs, sensitivities);

  // -------------------------------------------------------------------- Cover
  buildCoverSheet(sheets.Cover, inputs, results, checks, meta, {
    rowTotal,
    rowDebtFunded,
    rowEquityFunded,
    rowExitEquity,
    rowProjIrr,
    rowEqIrr,
    rowNpv,
    rowMoic,
    rowPayback,
    rowMinDscr,
    rowLevelised,
    stabilised: {
      revenue: `Cashflow!${yearCol(results.stabilisedYear)}${rowCfRevenue}`,
      ebitda: `Cashflow!${yearCol(results.stabilisedYear)}${rowEbitda}`,
      energyCost: `Energy!${yearCol(results.stabilisedYear)}${rowEnergyCost}`,
      energyMwh: `Energy!${yearCol(results.stabilisedYear)}${rowFacilityMwh}`,
    },
  });

  // ------------------------------------------------------------------ Monthly
  buildMonthlySheet(sheets.Monthly, inputs, results, {
    capex: rowCapex,
    colo: rowColo,
    nrc: rowNrc,
    reservation: rowReservation,
    rechargeRevenue: rowRechargeRev,
    opEnergy: rowOpEnergy,
    opCarbon: rowOpCarbon,
    opFixed: rowOpFixed,
    opWater: rowOpWater,
    opSga: rowOpSga,
    opMaint: rowOpMaint,
    opIns: rowOpIns,
    tax: rowTax,
    unleveredTax: rowUnleveredTax,
    sustaining: rowSustaining,
    workingCapital: rowNwc,
    debtService: rowCfService,
    fees: rowFees,
    dsraMovement: rowDsraMovement,
    exitYear,
    exitEquity: rowExitEquity,
    exitEvPostTax: rowExitEvPostTax,
  });

  return wb;
}

// --------------------------------------------------------------------- helpers

function sumRows(rows: readonly number[], year: number): string {
  return rows.map((r) => `${yearCol(year)}${r}`).join('+');
}

function phaseOnlineMw(inputs: ModelInputs, phase: number, year: number): number {
  const t = inputs.technical;
  const cod = t.constructionMonths + (phase - 1) * t.phaseSpacingMonths;
  return (monthsOnlineInYear(cod, year) / 12) * (t.itLoadMw / t.phases);
}

/**
 * One phase's contracted or billed MW in a year, walked month by month exactly
 * as the engine walks it. Cached values only — the cells carry the formulas.
 */
function phaseMw(
  results: ModelResults,
  inputs: ModelInputs,
  phase: number,
  year: number,
  kind: 'contracted' | 'billed',
): number {
  void results;
  const t = inputs.technical;
  const k = inputs.commercial;
  const cod = t.constructionMonths + (phase - 1) * t.phaseSpacingMonths;
  const leaseUp = Math.max(0, k.leaseUpMonths);
  const leaseMonths = k.leaseTermYears > 0 ? k.leaseTermYears * 12 : Number.POSITIVE_INFINITY;
  const target = (k.targetOccupancyPct / 100) * (1 - k.churnPct / 100);
  let sum = 0;
  for (let m = (year - 1) * 12; m < year * 12; m += 1) {
    if (m < cod || m >= cod + leaseMonths) continue;
    if (k.leaseUpMode === 'rentFree') {
      if (kind === 'contracted' || m >= cod + leaseUp) sum += 1;
    } else {
      sum += Math.max(0, Math.min(1, (m - cod + 1) / leaseUp));
    }
  }
  return (t.itLoadMw / t.phases) * target * (sum / 12);
}

/** Cumulative share of a phase's works spent by fraction `x` of its programme. */
function spendCumulative(x: number, curve: ModelInputs['technical']['capexCurve']): number {
  const u = Math.max(0, Math.min(1, x));
  if (curve !== 'sCurve') return u;
  const L = (v: number) => 1 / (1 + Math.exp(-9 * (v - 0.5)));
  return (L(u) - L(0)) / (L(1) - L(0));
}

function phaseSpend(inputs: ModelInputs, baseCost: number, phase: number, year: number): number {
  const t = inputs.technical;
  const works = baseCost - inputs.cost.landUsd;
  const perPhase = works / t.phases;
  const start = (phase - 1) * t.phaseSpacingMonths;
  const months = Math.max(1, t.constructionMonths);
  const curve = t.constructionMonths > 1 ? t.capexCurve : 'even';
  return (
    perPhase *
    (spendCumulative((year * 12 - start) / months, curve) -
      spendCumulative(((year - 1) * 12 - start) / months, curve))
  );
}

function phaseSpendTotal(inputs: ModelInputs, baseCost: number, year: number): number {
  let total = 0;
  for (let p = 1; p <= inputs.technical.phases; p += 1) {
    total += phaseSpend(inputs, baseCost, p, year);
  }
  return total;
}

function additionsInYear(inputs: ModelInputs, pool: number, year: number): number {
  const t = inputs.technical;
  let count = 0;
  for (let p = 0; p < t.phases; p += 1) {
    const cod = t.constructionMonths + p * t.phaseSpacingMonths;
    if (Math.floor(cod / 12) + 1 === year) count += 1;
  }
  return (pool / t.phases) * count;
}

function avgOutstandingYears(inputs: ModelInputs, baseCost: number): number {
  const t = inputs.technical;
  const finalCod = t.constructionMonths + (t.phases - 1) * t.phaseSpacingMonths;
  if (baseCost <= 0) return 0;
  let weighted = inputs.cost.landUsd * finalCod;
  const perPhase = (baseCost - inputs.cost.landUsd) / t.phases;
  const monthly = t.constructionMonths > 0 ? perPhase / t.constructionMonths : perPhase;
  for (let p = 0; p < t.phases; p += 1) {
    const start = p * t.phaseSpacingMonths;
    for (let m = 0; m < t.constructionMonths; m += 1) {
      weighted += monthly * Math.max(0, finalCod - (start + m));
    }
  }
  return weighted / baseCost / 12;
}

/**
 * Equal principal per year over the tenor. The engine amortises straight-line;
 * the workbook has to say the same thing in a formula, or a downloaded model
 * recalculates to a different DSCR than the app displayed.
 */
function scheduledPrincipal(inputs: ModelInputs, results: ModelResults): number {
  const tenor = inputs.finance.debtTenorYears;
  return tenor > 0 ? results.debtFunded / tenor : 0;
}

function openingBalance(results: ModelResults, year: number): number {
  if (year <= 1) return 0;
  return results.periods[year - 2].debtBalance;
}

function lcfOpening(results: ModelResults, year: number): number {
  let lcf = 0;
  for (let y = 1; y < year && y <= results.periods.length; y += 1) {
    const ebt = results.periods[y - 1].ebt;
    if (ebt < 0) lcf += -ebt;
    else lcf -= Math.min(lcf, ebt);
  }
  return lcf;
}

function shellCharge(inputs: ModelInputs, results: ModelResults, year: number): number {
  const c = results.capex;
  const grossUp = c.directTotal > 0 ? (c.total - c.land) / c.directTotal : 0;
  const life = inputs.finance.shellDepreciationYears;
  let charge = 0;
  for (let placed = 1; placed <= year; placed += 1) {
    const addition = additionsInYear(inputs, c.shell * grossUp, placed);
    if (addition > 0 && year - placed < life) charge += addition / life;
  }
  return charge;
}

function cumulativeEquity(results: ModelResults, exitYear: number, year: number): number {
  let total = 0;
  for (let y = 1; y <= year; y += 1) {
    total += results.periods[y - 1].equityCashFlow;
    if (y === exitYear) total += results.exitEquityValue;
  }
  return total;
}

interface InputRowSpec {
  row: number;
  label: string;
  /** A formula when the input is derived from other inputs, as the WACC is. */
  value: string | number | { formula: string; result: number };
  unit: string;
  note?: string;
  fmt?: string;
}

/** Column layout of the Monthly sheet, in order. */
const MONTHLY_COLUMNS = [
  { key: 'month', label: 'Model month', fmt: FMT.num, width: 12 },
  { key: 'date', label: 'Date', fmt: 'yyyy-mm-dd', width: 13 },
  { key: 'capex', label: 'Capex', fmt: FMT.usd, width: 16 },
  { key: 'debtDrawn', label: 'Debt drawn', fmt: FMT.usd, width: 16 },
  { key: 'revenue', label: 'Revenue', fmt: FMT.usd, width: 16 },
  { key: 'opex', label: 'Operating cost', fmt: FMT.usd, width: 16 },
  { key: 'tax', label: 'Tax paid', fmt: FMT.usd, width: 14 },
  { key: 'sustainingCapex', label: 'Sustaining capex', fmt: FMT.usd, width: 16 },
  { key: 'workingCapitalOutflow', label: 'Working capital', fmt: FMT.usd, width: 15 },
  { key: 'debtService', label: 'Debt service', fmt: FMT.usd, width: 16 },
  { key: 'financingFees', label: 'Financing fees', fmt: FMT.usd, width: 14 },
  { key: 'projectCashFlow', label: 'Project cash flow', fmt: FMT.usd, width: 18 },
  { key: 'equityCashFlow', label: 'Equity cash flow', fmt: FMT.usd, width: 18 },
] as const;

const MONTHLY_HEADER_ROW = 4;
const MONTHLY_FIRST_ROW = MONTHLY_HEADER_ROW + 1;

/** Column letter for a Monthly-sheet field, by key. */
function monthlyCol(key: (typeof MONTHLY_COLUMNS)[number]['key']): string {
  return colLetter(MONTHLY_COLUMNS.findIndex((c) => c.key === key) + 1);
}

/**
 * Dated monthly cash, one row per month.
 *
 * The annual grid books every flow at its year end, which through a ten-month
 * construction draw and a lease-up ramp is a fiction worth several points of
 * IRR. This sheet carries the same money on the month it actually moves, and it
 * exists mainly so the workbook can run a real XIRR — which needs dates, and so
 * needs a sheet shaped rows-down rather than years-across.
 *
 * Every money cell is a formula: the annual cell it is placed from, times that
 * month's share of the year. The shares are the engine's own allocation weights,
 * written as values in the columns on the right — they describe timing (when the
 * hall energises, when the invoice starts), not amounts, so they hold still while
 * a price, a rate, gearing or a tariff is edited and the money moves through.
 * Written as plain values, this sheet used to pin the XIRR to the generation
 * case whatever anyone changed.
 */
interface MonthlyRefs {
  capex: number;
  colo: number;
  nrc: number;
  reservation: number;
  rechargeRevenue: number;
  opEnergy: number;
  opCarbon: number;
  opFixed: number;
  opWater: number;
  opSga: number;
  opMaint: number;
  opIns: number;
  tax: number;
  unleveredTax: number;
  sustaining: number;
  workingCapital: number;
  debtService: number;
  fees: number;
  dsraMovement: number;
  exitYear: number;
  exitEquity: number;
  exitEvPostTax: number;
}

const MONTHLY_SHARE_COLUMNS = [
  { key: 'capex', label: 'Share of year — capex' },
  { key: 'energy', label: 'Share of year — energy' },
  { key: 'online', label: 'Share of year — capacity online' },
  { key: 'colo', label: 'Share of year — colocation revenue' },
] as const;

function buildMonthlySheet(
  ws: Worksheet,
  inputs: ModelInputs,
  results: ModelResults,
  refs: MonthlyRefs,
): void {
  const title = ws.getCell('A1');
  title.value = 'MONTHLY CASH FLOW — dated, for XIRR';
  title.font = { bold: true, size: 14, color: { argb: INK } };
  const sub = ws.getCell('A2');
  sub.value =
    'Each annual line placed on the month it moves. Twelve months sum back to the year on the Cashflow sheet.';
  sub.font = { italic: true, size: 10, color: { argb: 'FF5B6B7D' } };

  MONTHLY_COLUMNS.forEach((col, i) => {
    const cell = ws.getCell(`${colLetter(i + 1)}${MONTHLY_HEADER_ROW}`);
    cell.value = col.label;
    cell.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    cell.alignment = { horizontal: 'center', wrapText: true };
    ws.getColumn(i + 1).width = col.width;
  });

  const shareCol = (key: (typeof MONTHLY_SHARE_COLUMNS)[number]['key']) =>
    colLetter(MONTHLY_COLUMNS.length + 1 + MONTHLY_SHARE_COLUMNS.findIndex((c) => c.key === key));
  MONTHLY_SHARE_COLUMNS.forEach((col, i) => {
    const c = MONTHLY_COLUMNS.length + 1 + i;
    const cell = ws.getCell(`${colLetter(c)}${MONTHLY_HEADER_ROW}`);
    cell.value = col.label;
    cell.font = { bold: true, size: 9, color: { argb: 'FF5B6B7D' } };
    cell.alignment = { horizontal: 'center', wrapText: true };
    ws.getColumn(c).width = 13;
  });

  const finalCod = results.architecture.finalCodMonth;
  const lastIndex = results.monthly.length - 1;
  const hasExit = refs.exitYear >= 1;
  results.monthly.forEach((flow, index) => {
    const row = MONTHLY_FIRST_ROW + index;
    const year = Math.floor(flow.month / 12) + 1;
    const Y = yearCol(year);
    const yearEnd = flow.month % 12 === 11;
    const annual = results.periods[year - 1];
    const shares = {
      capex: annual && annual.capex !== 0 ? flow.capex / annual.capex : 0,
      energy: flow.shares.energy,
      online: flow.shares.online,
      colo: flow.shares.colo,
    };
    for (const s of MONTHLY_SHARE_COLUMNS) {
      const cell = ws.getCell(`${shareCol(s.key)}${row}`);
      cell.value = shares[s.key];
      cell.numFmt = '0.0000';
    }
    const at = (key: (typeof MONTHLY_COLUMNS)[number]['key']) => `${monthlyCol(key)}${row}`;
    const sh = (key: (typeof MONTHLY_SHARE_COLUMNS)[number]['key']) => `$${shareCol(key)}${row}`;
    const exitEq = hasExit && index === lastIndex ? `+Returns!$C$${refs.exitEquity}` : '';
    const exitEv = hasExit && index === lastIndex ? `+Returns!$C$${refs.exitEvPostTax}` : '';
    const formulas: Partial<Record<(typeof MONTHLY_COLUMNS)[number]['key'], string>> = {
      capex: `CAPEX!${Y}${refs.capex}*${sh('capex')}`,
      debtDrawn: `${at('capex')}*${pct(IN.gearingPct)}`,
      revenue:
        `Revenue!${Y}${refs.colo}*${sh('colo')}+Revenue!${Y}${refs.reservation}/12` +
        `+Revenue!${Y}${refs.rechargeRevenue}*${sh('energy')}` +
        (flow.month === finalCod ? `+Revenue!${Y}${refs.nrc}` : ''),
      opex:
        `(OPEX!${Y}${refs.opEnergy}+OPEX!${Y}${refs.opCarbon})*${sh('energy')}` +
        `+(OPEX!${Y}${refs.opFixed}+OPEX!${Y}${refs.opWater})*${sh('online')}` +
        `+OPEX!${Y}${refs.opSga}*${sh('colo')}+(OPEX!${Y}${refs.opMaint}+OPEX!${Y}${refs.opIns})/12`,
      tax: yearEnd ? `Cashflow!${Y}${refs.tax}` : '0',
      sustainingCapex: `Cashflow!${Y}${refs.sustaining}/12`,
      workingCapitalOutflow: `Cashflow!${Y}${refs.workingCapital}/12`,
      debtService: `Cashflow!${Y}${refs.debtService}/12`,
      financingFees: `Cashflow!${Y}${refs.fees}/12`,
      projectCashFlow:
        `-${at('capex')}+${at('revenue')}-${at('opex')}` +
        `-${yearEnd ? `Cashflow!${Y}${refs.unleveredTax}` : '0'}` +
        `-${at('sustainingCapex')}-${at('workingCapitalOutflow')}${exitEv}`,
      equityCashFlow:
        `-(${at('capex')}-${at('debtDrawn')})+${at('revenue')}-${at('opex')}-${at('tax')}` +
        `-${at('sustainingCapex')}-${at('workingCapitalOutflow')}-${at('debtService')}-${at('financingFees')}` +
        `-Cashflow!${Y}${refs.dsraMovement}/12${exitEq}`,
    };
    MONTHLY_COLUMNS.forEach((col, i) => {
      const cell = ws.getCell(`${colLetter(i + 1)}${row}`);
      const formula = formulas[col.key];
      // A real date, not a string: XIRR reads day counts off it, and a text date
      // silently makes XIRR return #VALUE!.
      cell.value =
        col.key === 'date'
          ? new Date(`${flow.date}T00:00:00Z`)
          : formula
            ? { formula, result: flow[col.key] }
            : flow[col.key];
      cell.numFmt = col.fmt;
      if (index % 12 === 11) cell.border = { bottom: { style: 'hair', color: { argb: 'FFD5DDE5' } } };
    });
  });
  void inputs;

  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: MONTHLY_HEADER_ROW }];
}

function buildInputsSheet(ws: Worksheet, inputs: ModelInputs, results: ModelResults): void {
  const { technical: t, cost: c, commercial: k, energy: e, opex: o, finance: f } = inputs;
  const title = ws.getCell('A1');
  title.value = 'INPUTS — every schedule in this workbook reads from column B';
  title.font = { bold: true, size: 14, color: { argb: INK } };
  const sub = ws.getCell('A2');
  sub.value =
    'Edit any value below and the workbook recalculates. Percentages are entered as numbers, e.g. 65 for 65%.';
  sub.font = { italic: true, size: 10, color: { argb: 'FF5B6B7D' } };

  ws.getColumn(1).width = 46;
  ws.getColumn(2).width = 18;
  ws.getColumn(3).width = 14;
  ws.getColumn(4).width = 66;

  const sections: Array<[number, string]> = [
    [3, 'TECHNICAL ARCHITECTURE'],
    [18, 'COST BASIS — USD PER MW OF CRITICAL IT LOAD'],
    [28, 'COMMERCIAL'],
    [37, 'ENERGY'],
    [44, 'OPERATING COST'],
    [52, 'FINANCING AND RETURNS'],
    [66, 'COOLING LOOPS'],
  ];
  for (const [row, label] of sections) {
    const cell = ws.getCell(`A${row}`);
    cell.value = label;
    for (let col = 1; col <= 4; col += 1) {
      const target = ws.getCell(row, col);
      target.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    }
  }

  const rows: InputRowSpec[] = [
    { row: 4, label: 'Project name', value: t.projectName, unit: 'text', fmt: FMT.text },
    { row: 5, label: 'Region', value: REGIONS[t.region].label, unit: 'text', fmt: FMT.text },
    { row: 6, label: 'Critical IT load at full build-out', value: t.itLoadMw, unit: 'MW', fmt: FMT.mw },
    { row: 7, label: 'Design PUE', value: t.pue, unit: 'x', fmt: FMT.num2, note: 'Sizes the plant and the redundancy checks.' },
    {
      row: 85,
      label: 'Contract price used',
      value: results.effectivePriceUsdPerKwMonth,
      unit: 'USD/kW/mo',
      fmt: FMT.usd2,
      note:
        inputs.commercial.pricingMode === 'yield'
          ? `Implied by a ${inputs.commercial.targetYieldOnCostPct}% target yield on cost against the funded capex base.`
          : 'As entered.',
    },
    {
      row: 84,
      label: 'PUE used for the energy line',
      // On the entered basis this is the design PUE, so it follows it; the loop
      // basis is a thermal derivation the workbook does not reproduce.
      value:
        t.energyBasis === 'loops'
          ? results.effectivePue
          : { formula: IN.pue.replace('Inputs!', ''), result: results.effectivePue },
      unit: 'x',
      fmt: FMT.num2,
      note:
        t.energyBasis === 'loops'
          ? 'Derived from the cooling loops and the site ASHRAE design conditions, so free-cooling hours reduce consumption.'
          : 'Design PUE, applied flat across the year.',
    },
    {
      row: 8,
      label: 'Electrical redundancy',
      value: ELECTRICAL_REDUNDANCY[t.electricalRedundancy].label,
      unit: 'text',
      fmt: FMT.text,
      note: `${TIER_LABELS[ELECTRICAL_REDUNDANCY[t.electricalRedundancy].tierLevel]}; installs ${ELECTRICAL_REDUNDANCY[t.electricalRedundancy].factor.toFixed(2)}x critical plant`,
    },
    {
      row: 9,
      label: 'Mechanical redundancy',
      value: MECHANICAL_REDUNDANCY[t.mechanicalRedundancy].label,
      unit: 'text',
      fmt: FMT.text,
      note: `${TIER_LABELS[MECHANICAL_REDUNDANCY[t.mechanicalRedundancy].tierLevel]}; installs ${MECHANICAL_REDUNDANCY[t.mechanicalRedundancy].factor.toFixed(2)}x cooling plant`,
    },
    { row: 10, label: 'DLC racks — total load', value: t.dlcLoadKw, unit: 'kW', fmt: FMT.num },
    {
      row: 11,
      label: 'Cooling topology',
      value: COOLING[t.coolingType].label,
      unit: 'text',
      fmt: FMT.text,
      note: `Ceiling ${COOLING[t.coolingType].maxRackDensityKw} kW/rack; PUE floor ${COOLING[t.coolingType].pueFloor.toFixed(2)}`,
    },
    { row: 12, label: 'Average IT utilisation', value: t.itUtilisationPct, unit: '%', fmt: FMT.pct1 },
    { row: 13, label: 'Delivery phases', value: t.phases, unit: 'count', fmt: FMT.num },
    { row: 14, label: 'Months between phase starts', value: t.phaseSpacingMonths, unit: 'months', fmt: FMT.num },
    { row: 15, label: 'Construction duration per phase', value: t.constructionMonths, unit: 'months', fmt: FMT.num },
    {
      row: 16,
      label: 'Model horizon',
      value: t.horizonYears,
      unit: 'years',
      fmt: FMT.num,
      note: 'Changing this does not add columns to the schedules — regenerate the workbook.',
    },

    { row: 19, label: 'Shell and civil', value: c.shellUsdPerMw, unit: 'USD/MW' },
    { row: 20, label: 'Electrical plant', value: c.electricalUsdPerMw, unit: 'USD/MW' },
    { row: 21, label: 'Mechanical plant', value: c.mechanicalUsdPerMw, unit: 'USD/MW' },
    { row: 22, label: 'Fit-out and commissioning', value: c.fitOutUsdPerMw, unit: 'USD/MW' },
    { row: 23, label: 'Land', value: c.landUsd, unit: 'USD' },
    { row: 24, label: "Design, PM and owner's cost", value: c.softCostPct, unit: '%', fmt: FMT.pct1 },
    { row: 25, label: 'Contingency', value: c.contingencyPct, unit: '%', fmt: FMT.pct1 },
    { row: 26, label: 'Regional cost index', value: c.regionalCostIndex, unit: 'x', fmt: FMT.num2 },

    { row: 29, label: 'Contract price', value: k.priceUsdPerKwMonth, unit: 'USD/kW/mo', fmt: FMT.usd2 },
    { row: 30, label: 'Price escalation', value: k.priceEscalationPct, unit: '%/yr', fmt: FMT.pct1 },
    { row: 31, label: 'Stabilised occupancy', value: k.targetOccupancyPct, unit: '%', fmt: FMT.pct1 },
    { row: 32, label: 'Lease-up period', value: k.leaseUpMonths, unit: 'months', fmt: FMT.num },
    {
      row: 33,
      label: 'Contracted lease term',
      value: k.leaseTermYears,
      unit: 'years',
      fmt: FMT.num,
      note: 'Runs from each phase COD. Zero is a rolling book with no expiry.',
    },
    { row: 34, label: 'Churn permanently unlet', value: k.churnPct, unit: '%', fmt: FMT.pct1 },
    { row: 35, label: 'Energy recharged to tenants', value: k.powerPassThroughPct, unit: '%', fmt: FMT.pct1 },

    { row: 38, label: 'Delivered power tariff', value: e.tariffUsdPerKwh, unit: 'USD/kWh', fmt: '0.000' },
    { row: 39, label: 'Tariff escalation', value: e.tariffEscalationPct, unit: '%/yr', fmt: FMT.pct1 },
    { row: 40, label: 'Grid carbon intensity', value: e.gridIntensityKgPerKwh, unit: 'kg/kWh', fmt: FMT.num2 },
    { row: 41, label: 'Carbon price', value: e.carbonPriceUsdPerTon, unit: 'USD/t', fmt: FMT.num2 },
    { row: 42, label: 'Water cost', value: e.waterUsdPerMwYear, unit: 'USD/MW/yr' },

    { row: 45, label: 'Staff, security and soft services', value: o.fixedOpexUsdPerMwYear, unit: 'USD/MW/yr' },
    { row: 46, label: 'Planned maintenance', value: o.maintenancePctOfCapex, unit: '% capex', fmt: FMT.pct2 },
    { row: 47, label: 'Insurance', value: o.insurancePctOfCapex, unit: '% capex', fmt: FMT.pct2 },
    { row: 48, label: 'Corporate overhead recharge', value: o.sgaPctOfRevenue, unit: '% revenue', fmt: FMT.pct1 },
    { row: 49, label: 'Sustaining capex', value: o.sustainingCapexPctOfRevenue, unit: '% revenue', fmt: FMT.pct1 },
    { row: 50, label: 'Operating cost escalation', value: o.opexEscalationPct, unit: '%/yr', fmt: FMT.pct1 },

    { row: 53, label: 'Gearing', value: f.gearingPct, unit: '% of cost', fmt: FMT.pct1 },
    { row: 54, label: 'Interest rate', value: f.interestRatePct, unit: '%/yr', fmt: FMT.pct2 },
    { row: 55, label: 'Debt tenor', value: f.debtTenorYears, unit: 'years', fmt: FMT.num },
    { row: 56, label: 'Arrangement fee', value: f.arrangementFeePct, unit: '% of debt', fmt: FMT.pct2 },
    { row: 57, label: 'DSCR covenant', value: f.dscrCovenant, unit: 'x', fmt: FMT.ratio },
    { row: 58, label: 'Corporate tax rate', value: f.taxRatePct, unit: '%', fmt: FMT.pct1 },
    { row: 59, label: 'Shell depreciation life', value: f.shellDepreciationYears, unit: 'years', fmt: FMT.num },
    { row: 60, label: 'M&E depreciation life', value: f.meDepreciationYears, unit: 'years', fmt: FMT.num },
    { row: 61, label: 'Discount rate for NPV', value: f.discountRatePct, unit: '%', fmt: FMT.pct2 },
    { row: 62, label: 'Exit year', value: f.exitYear, unit: 'model year', fmt: FMT.num },
    { row: 63, label: 'Exit EBITDA multiple', value: f.exitEbitdaMultiple, unit: 'x', fmt: FMT.ratio },
    {
      row: 67,
      label: 'DLC rack density',
      value: t.dlcRackKw,
      unit: 'kW/rack',
      fmt: FMT.num2,
    },
    { row: 74, label: 'Air racks — total load', value: t.airLoadKw, unit: 'kW', fmt: FMT.num },
    { row: 75, label: 'Air rack density', value: t.airRackKw, unit: 'kW/rack', fmt: FMT.num2 },
    {
      row: 76,
      label: 'Target Uptime tier',
      value: t.targetTierLevel === 0 ? 'No target set' : TIER_LABELS[t.targetTierLevel],
      unit: 'text',
      fmt: FMT.text,
      note: 'A requirement, not a result. The redundancy choices are how it is met.',
    },
    {
      row: 77,
      label: 'Design ambient dry-bulb',
      value: t.designDryBulbC,
      unit: 'degC',
      fmt: FMT.num2,
      note: 'Site figure. Drives free-cooling hours.',
    },
    {
      row: 78,
      label: 'Non-recurring revenue at COD',
      value: inputs.commercial.nonRecurringRevenueUsd,
      unit: 'USD',
      fmt: FMT.usd,
      note: 'One-off charge recognised in the final COD year. Entered, never derived.',
    },
    {
      row: 79,
      label: 'Reservation revenue',
      value: inputs.commercial.reservationRevenueUsdPerYear,
      unit: 'USD/yr',
      fmt: FMT.usd,
      note: 'Earned each year until the final COD, while capacity is held but not occupied.',
    },
    {
      row: 80,
      label: 'Working capital',
      value: inputs.commercial.workingCapitalPctOfRevenue,
      unit: '% revenue',
      fmt: FMT.pct1,
      note: 'Carried as a share of revenue. Only the year-on-year increase costs cash.',
    },
    { row: 81, label: 'Commitment fee', value: inputs.finance.commitmentFeePct, unit: '%/yr undrawn', fmt: FMT.pct2 },
    { row: 82, label: 'Refinancing tenor', value: inputs.finance.refinancingTenorYears, unit: 'years', fmt: FMT.num, note: '0 means the facility is never refinanced.' },
    { row: 83, label: 'Refinancing fee', value: inputs.finance.refinancingFeePct, unit: '% of balance', fmt: FMT.pct2 },
    { row: 68, label: 'TCS supply to cold plates', value: t.tcsSupplyTempC, unit: 'degC', fmt: FMT.num2 },
    { row: 69, label: 'TCS return from cold plates', value: t.tcsReturnTempC, unit: 'degC', fmt: FMT.num2 },
    {
      row: 70,
      label: 'FWS supply to CDU',
      value: t.fwsLiquidSupplyTempC,
      unit: 'degC',
      fmt: FMT.num2,
      note: 'Must run colder than TCS supply for the heat exchanger to work.',
    },
    { row: 71, label: 'FWS return from CDU', value: t.fwsLiquidReturnTempC, unit: 'degC', fmt: FMT.num2 },
    {
      row: 72,
      label: 'FWS supply to CRAHs',
      value: t.fwsAirSupplyTempC,
      unit: 'degC',
      fmt: FMT.num2,
      note: 'Every degree warmer improves chiller COP and buys free-cooling hours.',
    },
    { row: 73, label: 'FWS return from CRAHs', value: t.fwsAirReturnTempC, unit: 'degC', fmt: FMT.num2 },
    {
      row: 64,
      label: 'Tax on exit proceeds',
      value: f.exitTaxRatePct,
      unit: '%',
      fmt: FMT.pct1,
      note: 'Charged on the terminal value before debt is repaid out of it.',
    },
    // Cost of capital. The WACC and the rate in use are formulas, not values, so
    // changing gearing on this sheet moves the discount rate and the NPV the way
    // it moves them in reality. A hard-coded rate left the NPV completely still
    // while the capital structure changed underneath it.
    {
      row: 86,
      label: 'Cost of equity',
      value: f.costOfEquityPct,
      unit: '%',
      fmt: FMT.pct2,
      note: 'The only term of the WACC not already an input in its own right.',
    },
    {
      row: 87,
      label: 'WACC',
      value: {
        formula:
          `${pct(IN.gearingPct)}*${IN.interestRatePct}*(1-${pct(IN.taxRatePct)})` +
          `+(1-${pct(IN.gearingPct)})*${IN.costOfEquityPct}`,
        result: results.waccPct,
      },
      unit: '%',
      fmt: FMT.pct2,
      note: 'Gearing x after-tax cost of debt, plus equity x cost of equity.',
    },
    {
      row: 88,
      label: 'Discount rate basis',
      value: f.discountRateBasis === 'wacc' ? 'WACC' : 'Entered',
      unit: 'text',
      fmt: FMT.text,
      note: 'Type WACC in this cell to value off the capital structure, anything else to use the entered rate.',
    },
    {
      row: 91,
      label: 'Recharged energy shown as',
      value: k.energyRecharge === 'net' ? 'Net' : 'Gross',
      unit: 'text',
      fmt: FMT.text,
      note: 'Net keeps recovered energy out of both revenue and cost. Gross books the recharge as revenue and the whole bill as cost. EBITDA is the same either way.',
    },
    {
      row: 90,
      label: 'Debt service reserve',
      value: f.dsraMonthsOfDebtService,
      unit: 'months',
      fmt: FMT.num,
      note: 'Months of the next year\'s debt service held in reserve. 0 means the facility carries none.',
    },
    {
      row: 89,
      label: 'Discount rate used',
      value: {
        formula: `IF(${IN.discountRateBasis}="WACC",${IN.waccPct},${IN.discountRatePct})`,
        result: results.discountRatePctUsed,
      },
      unit: '%',
      fmt: FMT.pct2,
      note: 'What the NPV and both levelised measures are struck at.',
    },
    {
      row: 92,
      label: 'Construction spend profile',
      value: t.capexCurve === 'sCurve' ? 'S-curve' : 'Even',
      unit: 'text',
      fmt: FMT.text,
      note: 'Type S-curve for a contractor valuation profile, anything else to draw the works evenly.',
    },
    {
      row: 93,
      label: 'Lease-up basis',
      value: k.leaseUpMode === 'rentFree' ? 'Rent-free' : 'Absorption',
      unit: 'text',
      fmt: FMT.text,
      note: 'Rent-free: committed in full at COD, billed after the lease-up months. Anything else: capacity ramps in over them.',
    },
    {
      row: 94,
      label: 'Pricing basis',
      value: k.pricingMode === 'yield' ? 'Yield' : 'Price',
      unit: 'text',
      fmt: FMT.text,
      note: 'Yield solves the contract price from the target yield on cost below; anything else uses the entered price.',
    },
    {
      row: 95,
      label: 'Target yield on cost',
      value: k.targetYieldOnCostPct,
      unit: '%',
      fmt: FMT.pct2,
      note: 'Contracted annual rent over total funded cost. Read only when the pricing basis is Yield.',
    },
    {
      row: 96,
      label: 'Capex already includes financing costs',
      value: inputs.cost.capexIncludesFinancingCosts ? 'Yes' : 'No',
      unit: 'text',
      fmt: FMT.text,
      note: 'Yes suppresses interest during construction so it is not counted twice.',
    },
  ];

  const expected = new Map(
    Object.entries(IN).map(([key, addr]) => [Number(addr.split('$')[2]), key]),
  );
  for (const spec of rows) {
    if (!expected.has(spec.row)) {
      throw new Error(`Inputs row ${spec.row} (${spec.label}) is not declared in the IN cell map`);
    }
    ws.getCell(`A${spec.row}`).value = spec.label;
    const value = ws.getCell(`B${spec.row}`);
    value.value = spec.value;
    value.numFmt = spec.fmt ?? FMT.usd;
    value.font = { bold: true };
    value.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFF8E1' } };
    value.border = {
      top: { style: 'thin', color: { argb: 'FFD8DEE5' } },
      left: { style: 'thin', color: { argb: 'FFD8DEE5' } },
      bottom: { style: 'thin', color: { argb: 'FFD8DEE5' } },
      right: { style: 'thin', color: { argb: 'FFD8DEE5' } },
    };
    const unit = ws.getCell(`C${spec.row}`);
    unit.value = spec.unit;
    unit.font = { size: 9, color: { argb: 'FF6C7B8A' } };
    if (spec.note) {
      const note = ws.getCell(`D${spec.row}`);
      note.value = spec.note;
      note.font = { size: 9, italic: true, color: { argb: 'FF8695A5' } };
    }
  }
  if (rows.length !== expected.size) {
    throw new Error(
      `Inputs sheet writes ${rows.length} rows but the IN cell map declares ${expected.size}`,
    );
  }
  ws.views = [{ state: 'frozen', ySplit: 3 }];
}

function buildCoverSheet(
  ws: Worksheet,
  inputs: ModelInputs,
  results: ModelResults,
  checks: readonly CheckResult[],
  meta: WorkbookMeta,
  refs: {
    rowTotal: number;
    rowDebtFunded: number;
    rowEquityFunded: number;
    rowExitEquity: number;
    rowProjIrr: number;
    rowEqIrr: number;
    rowNpv: number;
    rowMoic: number;
    rowPayback: number;
    rowMinDscr: number;
    rowLevelised: number;
    stabilised: { revenue: string; ebitda: string; energyCost: string; energyMwh: string };
  },
): void {
  ws.getColumn(1).width = 46;
  ws.getColumn(2).width = 22;
  ws.getColumn(3).width = 16;
  ws.getColumn(4).width = 74;

  const title = ws.getCell('A1');
  title.value = inputs.technical.projectName || 'Unnamed campus';
  title.font = { bold: true, size: 20, color: { argb: INK } };
  const sub = ws.getCell('A2');
  sub.value =
    `${REGIONS[inputs.technical.region].label} · ${inputs.technical.itLoadMw} MW critical IT load · ` +
    `${ELECTRICAL_REDUNDANCY[inputs.technical.electricalRedundancy].label} electrical · ` +
    `${MECHANICAL_REDUNDANCY[inputs.technical.mechanicalRedundancy].label} mechanical`;
  sub.font = { size: 11, color: { argb: 'FF52657A' } };
  const stamp = ws.getCell('A3');
  stamp.value = `Generated ${meta.generatedAt.toISOString()} by data-center-finance-agent v${meta.appVersion}`;
  stamp.font = { italic: true, size: 9, color: { argb: 'FF8695A5' } };

  let row = 5;
  const band = (label: string) => {
    const cell = ws.getCell(`A${row}`);
    cell.value = label;
    for (let col = 1; col <= 4; col += 1) {
      const target = ws.getCell(row, col);
      target.font = { bold: true, size: 9, color: { argb: 'FFFFFFFF' } };
      target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: PANEL } };
    }
    row += 1;
  };
  const line = (
    label: string,
    formula: string | null,
    value: number | string,
    fmt: string = FMT.usd,
    note?: string,
  ) => {
    ws.getCell(`A${row}`).value = label;
    const cell = ws.getCell(`B${row}`);
    cell.value = formula ? { formula, result: value as number } : value;
    cell.numFmt = fmt;
    cell.font = { bold: true, color: { argb: INK } };
    if (note) {
      const n = ws.getCell(`D${row}`);
      n.value = note;
      n.font = { size: 9, italic: true, color: { argb: 'FF8695A5' } };
    }
    row += 1;
  };

  band('CAPITAL');
  line('Total funded cost', `CAPEX!C${refs.rowTotal}`, results.capex.total);
  line('Funded cost per MW of IT load', `CAPEX!C${refs.rowTotal}/Inputs!$B$6`, results.capex.usdPerMwIt);
  line('Debt funded', `CAPEX!C${refs.rowDebtFunded}`, results.debtFunded);
  line('Equity funded', `CAPEX!C${refs.rowEquityFunded}`, results.equityFunded);
  row += 1;

  band('RETURNS');
  // Linked, never typed: the cover is what gets quoted, and a typed headline
  // stays at the generation case while every sheet behind it moves.
  line('Project IRR', `Returns!C${refs.rowProjIrr}`, results.projectIrrWithTvPct ?? 'n/a', FMT.pct1, 'With terminal value.');
  line('Equity IRR', `Returns!C${refs.rowEqIrr}`, results.equityIrrWithTvPct ?? 'n/a', FMT.pct1);
  line('Project NPV at the discount rate', `Returns!C${refs.rowNpv}`, results.projectNpv);
  line('Equity multiple', `Returns!C${refs.rowMoic}`, results.equityMoic ?? 'n/a', FMT.ratio);
  line(
    'Equity payback',
    `Returns!C${refs.rowPayback}`,
    results.equityPaybackYears === null ? 'never' : results.equityPaybackYears,
    FMT.num2,
    'Interpolated inside the breakeven year.',
  );
  line('Exit equity value', `Returns!C${refs.rowExitEquity}`, results.exitEquityValue);
  row += 1;

  band('OPERATIONS AT STABILISATION');
  line('Stabilised year', null, results.stabilisedYear, FMT.num, 'First year billed capacity reaches run-rate. Fixed at generation.');
  line('Revenue', refs.stabilised.revenue, results.stabilisedRevenue);
  line('EBITDA', refs.stabilised.ebitda, results.stabilisedEbitda);
  line(
    'EBITDA margin',
    `IF(${refs.stabilised.revenue}=0,0,${refs.stabilised.ebitda}/${refs.stabilised.revenue}*100)`,
    results.stabilisedEbitdaMarginPct,
    FMT.pct1,
  );
  line('Minimum DSCR', `Returns!C${refs.rowMinDscr}`, results.minDscr ?? 'n/a', FMT.ratio);
  line('Levelised capacity cost', `Returns!C${refs.rowLevelised}`, results.levelisedCostUsdPerKwMonth, FMT.usd2, 'USD/kW/month');
  line(
    'Blended energy cost',
    `IF(${refs.stabilised.energyMwh}<=0,0,${refs.stabilised.energyCost}/(${refs.stabilised.energyMwh}*1000))`,
    results.blendedEnergyCostUsdPerKwh,
    '0.000',
    'USD/kWh at stabilisation',
  );
  row += 1;

  band('COOLING LOOPS');
  const th = results.architecture.thermal;
  line('Heat to liquid', null, th.liquidHeatKw / 1000, FMT.mw, 'MW on the TCS loop');
  line('Heat to air', null, th.airHeatKw / 1000, FMT.mw, 'MW on the CRAH loop');
  line('TCS flow', null, th.tcs.flowM3PerHour, FMT.num, 'm3/h to the cold plates');
  line('FWS flow, liquid side', null, th.fwsLiquid.flowM3PerHour, FMT.num, 'm3/h through the CDUs');
  line('FWS flow, air side', null, th.fwsAir.flowM3PerHour, FMT.num, 'm3/h through the CRAHs');
  line('Chiller COP, liquid side', null, th.liquidChillerCop, FMT.num2);
  line('Chiller COP, air side', null, th.airChillerCop, FMT.num2);
  line('Free cooling, DLC bank', null, th.liquidFreeCooling.effectiveHours, FMT.num, 'effective hours per year');
  line('  of which chillers fully off', null, th.liquidFreeCooling.fullHours, FMT.num, `below ${th.liquidFreeCooling.fullThresholdC.toFixed(0)} degC ambient`);
  line('  integrated economiser', null, th.liquidFreeCooling.partialHours, FMT.num, `to ${th.liquidFreeCooling.partialThresholdC.toFixed(0)} degC ambient`);
  line('  mechanical only', null, th.liquidFreeCooling.mechanicalHours, FMT.num);
  line('Free cooling, air bank', null, th.airFreeCooling.effectiveHours, FMT.num, 'effective hours per year');
  line('PUE implied by these loops', null, th.indicativePue, FMT.num2, `Against ${inputs.technical.pue.toFixed(2)} entered, which is what the model uses`);
  row += 1;

  band('AIR-SIDE DESIGN BASIS');
  const ah = results.architecture.airHandling;
  line('Distribution', null, AIR_DESIGN.distribution, FMT.text);
  line('Return', null, AIR_DESIGN.containment, FMT.text);
  line('Raised floor', null, AIR_DESIGN.raisedFloor ? 'Yes' : 'No', FMT.text);
  line('Redundancy', null, `${AIR_DESIGN.redundancyPerSide} on each of ${AIR_DESIGN.sidesOfRoom} sides`, FMT.text);
  line('Handler sensible capacity', null, ah.unitSensibleKw, FMT.num, 'kW each');
  line('Handlers required per side', null, ah.unitsPerSideRequired, FMT.num);
  line('Handlers installed per side', null, ah.unitsPerSideInstalled, FMT.num);
  line('Handlers installed in total', null, ah.totalUnits, FMT.num);
  line('Installed sensible capacity', null, ah.installedCapacityKw, FMT.num, 'kW');
  row += 1;

  band('ENGINEERING');
  const a = results.architecture;
  line('Facility load at design PUE', null, a.facilityLoadMw, FMT.mw, 'MW');
  line('UPS capacity installed', null, a.upsCapacityMw, FMT.mw, 'MW');
  line('Standby generation installed', null, a.gensetCapacityMw, FMT.mw, 'MW');
  line('Heat rejection', null, a.coolingLoadTons, FMT.num, 'refrigeration tons');
  line('White space', null, a.whiteSpaceSqm, FMT.num, 'm2');
  line('Racks at design density', null, a.rackCount, FMT.num);
  line('Annual facility energy', null, a.annualEnergyMwh, FMT.num, 'MWh at full build-out');
  line('Annual scope 2 emissions', null, a.annualCo2Tonnes, FMT.num, 'tCO2e at full build-out');
  row += 1;

  band('MODEL CHECKS AT GENERATION');
  for (const check of checks) {
    ws.getCell(`A${row}`).value = check.label;
    const status = ws.getCell(`B${row}`);
    status.value = check.status.toUpperCase();
    status.font = {
      bold: true,
      color: {
        argb:
          check.status === 'pass' ? 'FF12614E' : check.status === 'warn' ? 'FFB66D1F' : 'FF8D372E',
      },
    };
    ws.getCell(`C${row}`).value = check.value;
    const detail = ws.getCell(`D${row}`);
    detail.value = check.detail;
    detail.font = { size: 9, color: { argb: 'FF52657A' } };
    row += 1;
  }
  row += 1;

  band('HOW THIS WORKBOOK RECALCULATES');
  const notes = [
    'Column B of the Inputs sheet holds the only hard-coded assumptions. Every schedule, the Monthly sheet and this cover are formula-driven from them.',
    'Prices (or the yield on cost they are solved from), tariffs, escalations, cost basis, spend profile, lease-up basis, lease term, gearing, rate, fees, tenor, tax, exit year and multiple all recalculate live.',
    'Fixed at generation because they change the shape of the grid rather than a number: the number of phase rows, the model horizon (column count), the stabilised year, the monthly timing shares, and the PUE when it is derived from the cooling loops. Change those in the app and export again.',
    'Debt is sized on funded cost rather than on a DSCR target, so the workbook contains no circular references and needs no iterative calculation.',
    'Interest during construction is capitalised into funded cost and drawn pro-rata, so it is never charged twice.',
  ];
  for (const note of notes) {
    const cell = ws.getCell(`A${row}`);
    cell.value = note;
    cell.alignment = { wrapText: true, vertical: 'top' };
    cell.font = { size: 10, color: { argb: 'FF3B4B5C' } };
    ws.mergeCells(`A${row}:D${row}`);
    ws.getRow(row).height = 28;
    row += 1;
  }
  row += 1;

  band('SHEET INDEX');
  const index: Array<[string, string]> = [
    ['Inputs', 'Every assumption, with units and engineering notes'],
    ['CAPEX', 'Cost basis, funded cost, IDC, drawdown profile and depreciable pools'],
    ['Revenue', 'Phase delivery, lease-up ramp, contracted capacity and income'],
    ['Energy', 'PUE, consumption, tariff, recharge, emissions and water'],
    ['OPEX', 'Energy, staff, maintenance, insurance, water, carbon and overhead'],
    ['Debt', 'Facility sizing and straight-line amortisation'],
    ['Cashflow', 'EBITDA, depreciation, tax with loss carry-forward, CFADS, DSCR, equity cash flow'],
    ['Returns', 'Exit, IRR, NPV, cover ratios and levelised cost'],
  ];
  for (const [sheet, description] of index) {
    ws.getCell(`A${row}`).value = sheet;
    ws.getCell(`A${row}`).font = { bold: true, color: { argb: 'FF147A62' } };
    const d = ws.getCell(`B${row}`);
    d.value = description;
    d.font = { size: 10, color: { argb: 'FF52657A' } };
    ws.mergeCells(`B${row}:D${row}`);
    row += 1;
  }
}

export async function workbookToBlob(wb: ExcelJS.Workbook): Promise<Blob> {
  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer as ArrayBuffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
}

export function workbookFileName(inputs: ModelInputs, at: Date = new Date()): string {
  const slug = (inputs.technical.projectName || 'data-center')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  const stamp = at.toISOString().slice(0, 10).replace(/-/g, '');
  return `${slug || 'data-center'}-financial-model-${stamp}.xlsx`;
}

export { colLetter };
export { SHEET_NAMES } from './sheets';
