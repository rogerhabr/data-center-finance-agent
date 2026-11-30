import ExcelJS from 'exceljs';
import type { Worksheet } from 'exceljs';
import { withDerivedInputs } from '../engine/defaults.js';
import { monthsOnlineInYear } from '../engine/finance.js';
import { CONTRACTED_YIELD_TIGHTENING_PCT, leaseExpiryAt } from '../engine/leaseExpiry.js';
import {
  MIN_FUNDING_DENOMINATOR,
  S_CURVE_STEEPNESS,
  spendShape,
} from '../engine/model.js';
import {
  AIR_DESIGN,
  COOLING,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  PUE_DESIGN_DAY_LABEL,
  REGIONS,
  TIER_LABELS,
  liquidPathKey,
} from '../engine/reference.js';
import type { CheckResult, ModelInputs, ModelResults, PeriodResult } from '../engine/types.js';
import { EXIT_MODEL_YEAR, FMT, IN, colLetter, overrideCell, yearCol, type OverrideAxis } from './cells.js';
import { exitModelYear } from '../engine/exit.js';
import { buildCovenantSheet } from './covenantSheet.js';
import { buildScenarioSheet } from './scenarioSheet.js';
import { buildSensitivitySheet } from './sensitivitySheet.js';
import { registerDataTables, workbookToBuffer } from './dataTable.js';
// Re-exported so every caller reaches the serialiser through the module that
// built the workbook, and none of them can accidentally bypass the injection.
export { workbookToBuffer } from './dataTable.js';
import type { SensitivityRequest } from '../engine/sensitivity.js';
import { scenarioMatrix } from '../engine/scenarios.js';
import { resolvePack } from '../engine/sensitivityPack.js';
import { SHEET_NAMES } from './sheets.js';
import { loadSharesFromHeatCapacity } from '../engine/coolingDelivery.js';
import { captureRateFor } from '../engine/deployment.js';
import {
  HYBRID_LABEL,
  HYBRID_LIQUID_DONOR,
  REJECTION_COST_FACTOR,
  coolingProfileFor,
  pureDeliveryFactors,
} from '../engine/coolingProfile.js';
import { DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT } from '../engine/coolingDelivery.js';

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
 * Lease length in months, as a formula. A term of zero is a rolling book with
 * no expiry, expressed here as a month count nothing can reach rather than as a
 * branch every caller would have to repeat.
 */
const LEASE_MONTHS = `IF(${IN.leaseTermYears}<=0,1E+09,${IN.leaseTermYears}*12)`;

/**
 * Last month of year `year`, counted from this phase's COD, that the lease is
 * still running for. `k` counts months since COD from 1, so the lease covers
 * k in [1, term] and this is the upper end of the year's window.
 *
 * Every capacity formula below is capped by this. Without it the schedules
 * carried no reference to the lease term at all: the cached values expired on
 * schedule because the engine wrote them, and the formulas underneath did not,
 * so the first recalculation put the whole hall back on lease.
 */
function leaseEnd(codRef: string, year: number): string {
  return `MIN((${year}*12-${codRef}),${LEASE_MONTHS})`;
}

/** First month of year `year` since COD, floored at the first month of the lease. */
function leaseStart(codRef: string, year: number): string {
  return `MAX(((${year}-1)*12-${codRef}+1),1)`;
}

/**
 * Excel transcription of `rampMonthSum` from src/engine/finance.ts, capped at
 * lease expiry. Used for progressive absorption, where capacity is let a piece
 * at a time and each piece bills as soon as it is let.
 */
function rampMonthSumFormula(codRef: string, year: number, leaseUpRef: string): string {
  const b = leaseEnd(codRef, year);
  const lo = leaseStart(codRef, year);
  const hi = `MIN(${b},${leaseUpRef}-1)`;
  const count = `MAX(0,${hi}-${lo}+1)`;
  const partial = `IF(${count}>0,(${lo}+${hi})*${count}/2/${leaseUpRef},0)`;
  const full = `MAX(0,${b}-MAX(${leaseUpRef}-1,${lo}-1))`;
  return `(${partial}+${full})`;
}

/**
 * Months of the year the hall is committed under a rent-free concession: the
 * whole capacity from COD to expiry, because the concession defers the invoice
 * and not the occupancy.
 */
function committedMonthsFormula(codRef: string, year: number): string {
  return `MAX(0,${leaseEnd(codRef, year)}-${leaseStart(codRef, year)}+1)`;
}

/** The same, but only the months past the concession, which are the billed ones. */
function billedMonthsFormula(codRef: string, year: number, leaseUpRef: string): string {
  return `MAX(0,${leaseEnd(codRef, year)}-MAX(${leaseStart(codRef, year)},${leaseUpRef}+1)+1)`;
}

/**
 * Capacity in a year for one phase, on whichever of the two bases is asked for.
 *
 * Walks the months exactly as `runModel` does rather than reproducing its
 * closed form, so the cached values cannot drift from the engine — the closed
 * form lives in the formulas above and the ramp-parity test holds the two
 * together.
 */
function phaseCapacityMw(
  inputs: ModelInputs,
  phase: number,
  year: number,
  basis: 'contracted' | 'billed',
): number {
  const t = inputs.technical;
  const k = inputs.commercial;
  const cod = t.constructionMonths + (phase - 1) * t.phaseSpacingMonths;
  const leaseUp = Math.max(0, k.leaseUpMonths);
  const target = (k.targetOccupancyPct / 100) * (1 - k.churnPct / 100);
  const leaseMonths = k.leaseTermYears > 0 ? k.leaseTermYears * 12 : Number.POSITIVE_INFINITY;
  const rentFree = k.leaseUpMode === 'rentFree';
  let sum = 0;
  for (let m = (year - 1) * 12; m < year * 12; m += 1) {
    if (m < cod) continue;
    // The asset still exists after expiry — it just stops earning.
    if (m >= cod + leaseMonths) continue;
    if (rentFree) {
      if (basis === 'contracted' || m >= cod + leaseUp) sum += 1;
    } else {
      sum += leaseUp > 0 ? Math.max(0, Math.min(1, (m - cod + 1) / leaseUp)) : 1;
    }
  }
  return (t.itLoadMw / t.phases) * target * (sum / 12);
}

export interface WorkbookMeta {
  generatedAt: Date;
  appVersion: string;
}

export function buildWorkbook(
  rawInputs: ModelInputs,
  results: ModelResults,
  checks: readonly CheckResult[],
  meta: WorkbookMeta = { generatedAt: new Date(), appVersion: '1.0.0' },
  /** Sensitivity grids to compute onto the Sensitivity sheet. */
  sensitivities: readonly SensitivityRequest[] = [],
): ExcelJS.Workbook {
  // Through the same normalisation the engine ran, so the month grid this sheet
  // writes into B14/B15 is the one the results were computed on. Skipping it
  // would put a fractional duration in a cell the drawdown loop below counts in
  // whole months, which is a parity break that recalculates silently.
  const inputs = withDerivedInputs(rawInputs);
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
  writeResolvedInputs(sheets.Inputs, inputs);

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
        `Phase ${p} — COD month from contract closing`,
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
  // Contracted and billed are the same number under progressive absorption and
  // very different under a rent-free concession, where the hall is committed in
  // full at handover and the invoice waits. Energy rides contracted — the tenant
  // is drawing power throughout — and revenue rides billed.
  const isRentFree = `${IN.leaseUpMode}="Rent-free"`;
  const billedRows: number[] = [];
  for (let p = 1; p <= phases; p += 1) {
    const codRef = `$C$${codMonthRows[p - 1]}`;
    contractedRows.push(
      revenue.series(
        `Phase ${p} — contracted capacity`,
        'MW',
        (y) =>
          `${perPhaseMw}*${targetOcc}*IF(${isRentFree},${committedMonthsFormula(codRef, y)},${rampMonthSumFormula(codRef, y, IN.leaseUpMonths)})/12`,
        (y) => phaseCapacityMw(inputs, p, y, 'contracted'),
        { fmt: FMT.mw },
      ),
    );
  }
  for (let p = 1; p <= phases; p += 1) {
    const codRef = `$C$${codMonthRows[p - 1]}`;
    billedRows.push(
      revenue.series(
        `Phase ${p} — billed capacity`,
        'MW',
        (y) =>
          `${perPhaseMw}*${targetOcc}*IF(${isRentFree},${billedMonthsFormula(codRef, y, IN.leaseUpMonths)},${rampMonthSumFormula(codRef, y, IN.leaseUpMonths)})/12`,
        (y) => phaseCapacityMw(inputs, p, y, 'billed'),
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
  const cooling = coolingProfileFor(inputs.technical, results.architecture.deployment);
  /*
   * The WUE the engine watered the hall on, read from its result rather than resolved a
   * second time. For `hybrid` the figure is computed from the deployment's heat split,
   * so a second resolution here is a second copy of a derived number — identical today,
   * free to drift the moment the architecture resolves it differently. The label is
   * still the profile's, because the architecture result does not carry one.
   *
   * This cell is a typed value, not a formula, and so does not follow an edit to the
   * rack loads on the Inputs sheet. Neither does anything else: the engine derives
   * `itLoadMw` from those loads, but Inputs!B6 carries the derived figure as a value.
   */
  const wueUsed = results.architecture.wueLitresPerKwh;
  const rowWue = energy.scalar(
    'Water usage effectiveness',
    'L/kWh',
    null,
    wueUsed,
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
    /**
     * Divided by the PUE the energy was actually computed with, not the one on
     * the input form.
     *
     * `energyMwh` is facility energy, accumulated month by month as
     * `contracted x utilisation x effectivePue x hours`. Dividing it by
     * `technical.pue` recovers IT energy only when those two are the same
     * number, which they are only on the `entered` basis. On the `loops` basis
     * the engine derives PUE from the cooling design, and this row was then out
     * by the ratio between them -- 33% on a case where the loops implied 1.39
     * against 2.07 entered.
     *
     * Found by recalculating the workbook: the formula beside this cell is
     * `contracted x utilisation x 8760`, which is right and carries no PUE at
     * all, so the two disagreed on every case using loops.
     */
    (y) => P(y).energyMwh / results.effectivePue,
    { fmt: FMT.num },
  );
  const rowFacilityMwh = energy.series(
    'Facility energy consumed',
    'MWh',
    // The ANNUAL figure: this row is a year of consumption, not a peak hour.
    (y) => `${yearCol(y)}${rowItMwh}*${IN.annualPue}`,
    (y) => P(y).energyMwh,
    { fmt: FMT.num, total: true },
  );
  energy.blank();
  energy.section('COST AND RECHARGE');
  const rowTariff = energy.series(
    'Delivered tariff',
    'USD/kWh',
    (y) => `${IN.tariffUsdPerKwh}*(1+${pct(IN.tariffEscalationPct)})^(${y}-1)`,
    /*
     * Zero when no tariff was entered, and numeric either way.
     *
     * Deliberately NOT the word "unknown" in this cell. It is an input the whole workbook
     * multiplies through, so text here makes every dependent formula return #VALUE! and
     * the file stops being a model — which is worse than the defect, because the entire
     * point of exporting linked formulas is that the recipient can take it apart. The
     * absence is carried instead by the note on the Assumptions input, by the unpriced
     * banner on the Summary, and by the derived cells that nothing depends on.
     */
    (y) => (inputs.energy.tariffUsdPerKwh ?? 0) * Math.pow(1 + inputs.energy.tariffEscalationPct / 100, y - 1),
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
    // Same correction: water tracks IT energy, so it inherited the same error.
    (y) => (P(y).energyMwh / results.effectivePue) * wueUsed,
    { fmt: FMT.num },
  );

  // ---------------------------------------------------------------- Revenue 2/2
  revenue.blank();
  revenue.section('CONTRACTED INCOME');
  // Billed, not contracted. Under a rent-free concession the two differ by the
  // whole concession, and invoicing the contracted figure bills a tenant for
  // months the deal gave away.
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
    // The rate the engine actually charged, which under a yield-on-cost basis is
    // solved from the capex base rather than typed. Caching the entered field
    // here made the cached column disagree with its own formula in yield mode.
    (y) =>
      (results.effectivePriceUsdPerKwMonth ?? 0) *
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
  // Overhead rides the revenue actually earned — nobody runs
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
  /*
   * Mechanical plant carries the cooling delivery overlap, exactly as the engine does.
   *
   * Without the uplift term this formula and the engine agreed only on cases with no
   * overlap, which is every case the parity harness happened to use — so the break
   * would have shipped silently and shown up as a workbook that disagreed with the
   * screen on precisely the halls this feature exists for. The parity harness now runs
   * an overlapped case too.
   */
  const rowMech = capexSheet.scalar(
    'Mechanical plant',
    'USD',
    `${IN.mechanicalUsdPerMw}*${IN.itLoadMw}*${IN.regionalCostIndex}*${mechanicalCapacityFactorFormula()}`,
    c.mechanical,
  );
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
  // Read from the engine rather than re-derived. The copy that stood here
  // assumed a flat spend curve and did not clamp land to the base cost, so it
  // agreed with the engine only because the S-curve happens to share its first
  // moment with a flat line.
  const avgYears = c.avgOutstandingYears;
  const loopGain = c.financingLoopGain;
  const rowAvgYears = capexSheet.scalar(
    'Average drawdown outstanding to final COD',
    'years',
    null,
    avgYears,
    {
      fmt: FMT.num2,
      note: 'Weighted on the monthly drawdown profile at generation time. Regenerate after changing phasing.',
    },
  );
  // The rate interest during construction is actually charged at, which is zero
  // when the build-up already carries financing cost. Written as a row rather
  // than folded into the formulas below so a reader can see why IDC is nil.
  // A fraction, because the IDC formula below multiplies by it. It was written under the
  // literal-percent format, so Excel showed 0.0725 as "0.07%": a reader saw a rate a
  // hundred times too small on the row that explains the IDC.
  const rowIdcRate = capexSheet.scalar(
    'Rate charged on construction drawings',
    'fraction',
    `IF(${IN.capexIncludesFinancingCosts}="Yes",0,${pct(IN.interestRatePct)})`,
    inputs.cost.capexIncludesFinancingCosts ? 0 : inputs.finance.interestRatePct / 100,
    { fmt: FMT.num4 },
  );
  // Interest during construction is charged on debt, debt is a share of funded
  // cost, and funded cost includes the interest. The loop gain is what one
  // dollar of funded cost adds back to itself through that circle; the funded
  // cost is the limit of the series, `base / (1 - gain)`.
  const rowLoopGain = capexSheet.scalar(
    'Financing loop gain',
    'x',
    `${pct(IN.gearingPct)}*(C${rowIdcRate}*C${rowAvgYears}+${pct(IN.arrangementFeePct)})`,
    loopGain,
    {
      fmt: FMT.num2,
      note: 'Financing cost added per dollar of funded cost. At one the structure does not close: every dollar borrowed generates a dollar of interest and fees before revenue.',
    },
  );
  // Floored on the same value as `MIN_FUNDING_DENOMINATOR` in the engine. A gain
  // at or above one has no finite fixed point, and an unfloored division returns
  // a negative funded cost, which reads as a credit rather than as a refusal.
  const rowDenominator = capexSheet.scalar(
    'Funding denominator',
    'x',
    `MAX(1-C${rowLoopGain},${MIN_FUNDING_DENOMINATOR})`,
    Math.max(1 - loopGain, MIN_FUNDING_DENOMINATOR),
    { fmt: FMT.num2, note: 'Floored, so a structure that does not close reports an obviously enormous cost rather than a negative one.' },
  );
  const rowTotal = capexSheet.scalar(
    'Total funded cost',
    'USD',
    `C${rowBase}/C${rowDenominator}`,
    c.total,
    { bold: true },
  );
  // The contract price the schedules read, written here rather than on the
  // Inputs sheet because it needs the funded cost that CAPEX has only just
  // struck. It was a hard value, which made two things inert in a downloaded
  // workbook: the entered rate, because every schedule read this cell instead,
  // and the yield target, because nothing read it at all.
  //
  // The inversion is exact — funded cost does not depend on the rate, since debt
  // is sized on cost — so this is the same closed form as `priceForYieldOnCost`
  // and needs no iteration. Occupancy here is the target before churn, matching
  // `contractedKw`: the yield is quoted on what is contracted, not on what
  // survives churn.
  const contractedKwFormula =
    `(${IN.dlcLoadKw}+${IN.airLoadKw})*${pct(IN.targetOccupancyPct)}`;
  sheets.Inputs.getCell('B85').value = {
    formula:
      `IF(AND(${IN.pricingMode}="Yield",${contractedKwFormula}>0),` +
      `${pct(IN.targetYieldOnCostPct)}*CAPEX!$C$${rowTotal}/(${contractedKwFormula}*12),` +
      `${IN.priceUsdPerKwMonth})`,
    result: results.effectivePriceUsdPerKwMonth,
  } as ExcelJS.CellFormulaValue;

  // Split as the residual of the funded cost, weighted by what each contributes
  // to the loop gain, exactly as the engine does. Charging each on the debt
  // directly gives the same answer wherever the denominator is not floored, and
  // breaks the check row below wherever it is.
  const rowFinancing = capexSheet.scalar(
    'Financing cost during construction',
    'USD',
    `C${rowTotal}-C${rowBase}`,
    c.interestDuringConstruction + c.arrangementFee,
  );
  const idcWeight = `C${rowIdcRate}*C${rowAvgYears}`;
  const rowIdc = capexSheet.scalar(
    'Interest during construction',
    'USD',
    `IF(${idcWeight}+${pct(IN.arrangementFeePct)}>0,` +
      `C${rowFinancing}*(${idcWeight})/(${idcWeight}+${pct(IN.arrangementFeePct)}),0)`,
    c.interestDuringConstruction,
  );
  const rowFee = capexSheet.scalar(
    'Arrangement fee',
    'USD',
    `C${rowFinancing}-C${rowIdc}`,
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
  for (let p = 1; p <= phases; p += 1) {
    const start = `(${p}-1)*${IN.phaseSpacingMonths}`;
    phaseSpendRows.push(
      capexSheet.series(
        `Phase ${p} works spend`,
        'USD',
        (y) => `$C$${rowWorksPerPhase}*${phaseSpendShareFormula(start, y)}`,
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
  /**
   * Funded against the capex actually incurred, not against the whole estimate.
   *
   * These two scalars are written above, before the annual spend row exists, so
   * their formulas are completed here — the same way the cumulative row below
   * is laid out first and filled once its own address is known.
   *
   * They used to read `total x gearing`. The engine instead accumulates what is
   * actually drawn inside the horizon, and the two part company whenever the
   * build programme outlives the model: five phases twenty-one months apart on a
   * seven-year horizon puts final commercial operation in year ten, so nearly a
   * third of the estimate is never spent and cannot be funded. On that case the
   * sheet claimed 2.86bn of debt against the engine's 2.21bn, and the gearing,
   * facility size, scheduled principal and equity multiple all followed it.
   */
  sheets.CAPEX.getCell(`C${rowDebtFunded}`).value = {
    formula: `SUM(${yearCol(1)}${rowCapex}:${yearCol(horizon)}${rowCapex})*${pct(IN.gearingPct)}`,
    result: results.debtFunded,
  };
  sheets.CAPEX.getCell(`C${rowEquityFunded}`).value = {
    formula: `SUM(${yearCol(1)}${rowCapex}:${yearCol(horizon)}${rowCapex})-C${rowDebtFunded}`,
    result: results.equityFunded,
  };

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
    'Energy from the Energy sheet; maintenance, insurance and sustaining capex scale on deployed capex.',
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
    'Site operations staff',
    'USD',
    (y) => `${IN.fixedOpexUsdPerMwYear}*Revenue!${yearCol(y)}${rowOnline}*(1+${pct(IN.opexEscalationPct)})^(${y}-1)`,
    (y) => P(y).fixedOpex,
  );
  const rowOpFm = opexSheet.series(
    'Facilities management',
    'USD',
    (y) =>
      `${IN.facilitiesManagementUsdPerMwYear}*Revenue!${yearCol(y)}${rowOnline}*(1+${pct(IN.opexEscalationPct)})^(${y}-1)`,
    (y) => P(y).facilitiesManagement,
  );
  const rowOpSecurity = opexSheet.series(
    'Security',
    'USD',
    (y) =>
      `${IN.securityUsdPerMwYear}*Revenue!${yearCol(y)}${rowOnline}*(1+${pct(IN.opexEscalationPct)})^(${y}-1)`,
    (y) => P(y).security,
  );
  // Flat, and gated on there being capacity online — the IF is what stops the
  // charge starting a year before anything exists to staff.
  const rowOpExtraStaff = opexSheet.series(
    'Additional site staff',
    'USD',
    (y) =>
      `IF(Revenue!${yearCol(y)}${rowOnline}>0,${IN.additionalSiteStaffUsdPerYear}*(1+${pct(IN.opexEscalationPct)})^(${y}-1),0)`,
    (y) => P(y).additionalSiteStaff,
  );
  // No such gate here: a ground lease is payable from possession, which is years
  // before the first phase earns anything.
  const rowOpLandLease = opexSheet.series(
    'Land lease',
    'USD',
    (y) => `${IN.landLeaseUsdPerYear}*(1+${pct(IN.opexEscalationPct)})^(${y}-1)`,
    (y) => P(y).landLease,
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
  const rowOpManagement = opexSheet.series(
    'Management fee',
    'USD',
    (y) => `Revenue!${yearCol(y)}${rowEarnedRevenue}*${pct(IN.managementFeePctOfRevenue)}`,
    (y) => P(y).managementFee,
  );
  const rowOpSga = opexSheet.series(
    'Corporate overhead recharge',
    'USD',
    (y) => `Revenue!${yearCol(y)}${rowEarnedRevenue}*${pct(IN.sgaPctOfRevenue)}`,
    (y) => P(y).sga,
  );
  // The range runs from the first cost row to the last, so every line added
  // above is inside it by construction. A line appended after this row would
  // not be, which is why they all go above it.
  const rowOpTotal = opexSheet.series(
    'Total operating cost',
    'USD',
    (y) =>
      `SUM(${yearCol(y)}${rowOpEnergy}:${yearCol(y)}${rowOpSga})`,
    (y) => P(y).opexTotal,
    { total: true },
  );
  void [
    rowOpFixed,
    rowOpFm,
    rowOpSecurity,
    rowOpExtraStaff,
    rowOpLandLease,
    rowOpManagement,
    rowOpMaint,
    rowOpIns,
    rowOpWater,
    rowOpCarbon,
  ];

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
  /**
   * Snapped to zero below a dollar, exactly as the engine snaps it.
   *
   * The final repayment clears the facility in decimal and leaves a residue in
   * binary, and a residue is a positive balance to everything that reads it. The
   * engine had this and it made a loan repaid in year two look like it ran to
   * year twenty-nine; snapping there fixed the engine and left the sheet doing
   * the raw arithmetic, so the asymmetry simply changed sides — the workbook
   * then reported a minimum LLCR of -1.5e13 from dividing by its own leftover.
   *
   * Both implementations apply the same materiality rule now. A rule applied on
   * one side of a parity check is not a rule, it is a difference.
   */
  const rowClosing = debtSheet.series(
    'Closing balance',
    'USD',
    (y) =>
      `IF(${yearCol(y)}${rowOpening}+${yearCol(y)}${rowDraw}-${yearCol(y)}${rowPrincipal}<1,0,` +
      `${yearCol(y)}${rowOpening}+${yearCol(y)}${rowDraw}-${yearCol(y)}${rowPrincipal})`,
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
    // Deployed plant, on the same base as planned maintenance on the OPEX sheet:
    // the maintainable share of cumulative capex, which strips out land, IDC and
    // the arrangement fee. Reinvestment scales with the asset, not with what the
    // asset happens to be earning this year.
    (y) =>
      `CAPEX!${yearCol(y)}${rowCumCapex}*(CAPEX!$C$${rowMaintainable}/CAPEX!$C$${rowTotal})*${pct(IN.sustainingCapexPctOfCapex)}`,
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
  // refinancing fee on the balance each time a mini-perm rolls. As typed values
  // these held construction-year equity still while gearing, rate and fees moved
  // around it (T3b: 132 failing probes).
  //
  // The fee base is the facility the engine commits, gearing x total funded cost
  // (`debtFacility` in model.ts), not Debt!"Facility amount", which is what is drawn
  // inside the horizon. They differ only when the build runs past the horizon, and
  // there the sheet undercharged the fee by a constant every construction year.
  const codY = `Debt!$C$${rowCodYear}`;
  const rowFees = cash.series(
    'Financing fees',
    'USD',
    (y) =>
      `IF(${y}<=${codY},MAX(0,${pct(IN.gearingPct)}*CAPEX!$C$${rowTotal}-SUM(Debt!$C$${rowDraw}:${yearCol(y)}$${rowDraw}))*${pct(IN.commitmentFeePct)},0)` +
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
  // Distribution lock-up (engine: applyDistributionLockup). Laid out line by
  // line like the reserve: what equity would have had, whether the test bit,
  // what was held back, what was released.
  cash.blank();
  cash.section('DISTRIBUTION LOCK-UP');
  const rowPreLockup = cash.series(
    'Distribution before lock-up',
    'USD',
    (y) =>
      `-${yearCol(y)}${rowEquityIn}+${yearCol(y)}${rowCfads}-${yearCol(y)}${rowCfService}` +
      `-${yearCol(y)}${rowFees}-${yearCol(y)}${rowDsraMovement}`,
    (y) => P(y).equityCashFlow + (P(y).lockupMovement ?? 0),
  );
  const rowLocked = cash.series(
    'Lock-up applies (1 = distributions held)',
    'flag',
    // Tested on the year's own cover. Never in the final year: the facility is
    // repaid or the asset sold, and the lock-up ends with it.
    (y) =>
      y >= horizon
        ? '0'
        : `IF(AND(${IN.distributionLockup}="Yes",${IN.lockupDscr}>0,${yearCol(y)}${rowCfService}>0),` +
          `IF(${yearCol(y)}${rowCfads}/${yearCol(y)}${rowCfService}<${IN.lockupDscr},1,0),0)`,
    (y) => (results.lockupYears.includes(y) ? 1 : 0),
    { fmt: FMT.num },
  );
  const rowLockOpen = cash.series(
    'Held under lock-up, opening',
    'USD',
    null,
    (y) => (y === 1 ? 0 : P(y - 1).lockupBalance ?? 0),
  );
  const rowLockHeld = cash.series(
    'Held back this year',
    'USD',
    (y) => `IF(${yearCol(y)}${rowLocked}=1,MAX(0,${yearCol(y)}${rowPreLockup}),0)`,
    (y) => Math.max(0, P(y).lockupMovement ?? 0),
  );
  const rowLockReleased = cash.series(
    'Released to equity',
    'USD',
    (y) => `IF(${yearCol(y)}${rowLocked}=1,0,${yearCol(y)}${rowLockOpen})`,
    (y) => Math.max(0, -(P(y).lockupMovement ?? 0)),
  );
  const rowLockClose = cash.series(
    'Held under lock-up, closing',
    'USD',
    (y) => `${yearCol(y)}${rowLockOpen}+${yearCol(y)}${rowLockHeld}-${yearCol(y)}${rowLockReleased}`,
    (y) => P(y).lockupBalance ?? 0,
    { bold: true },
  );
  const rowLockMovement = cash.series(
    'Cash held by the lock-up',
    'USD',
    (y) => `${yearCol(y)}${rowLockClose}-${yearCol(y)}${rowLockOpen}`,
    (y) => P(y).lockupMovement ?? 0,
  );
  for (let y = 1; y <= horizon; y += 1) {
    const cell = sheets.Cashflow.getCell(`${yearCol(y)}${rowLockOpen}`);
    cell.value = y === 1 ? 0 : { formula: `${yearCol(y - 1)}${rowLockClose}`, result: P(y - 1).lockupBalance ?? 0 };
    cell.numFmt = FMT.usd;
  }

  cash.blank();
  const rowEquityCf = cash.series(
    'Equity cash flow',
    'USD',
    (y) => `${yearCol(y)}${rowPreLockup}-${yearCol(y)}${rowLockMovement}`,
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
    /**
     * Working capital is in this line, and it used to be missing from it.
     *
     * The engine's `projectCashFlow` deducts the year's working capital
     * outflow; the formula here did not, so the two disagreed by exactly that
     * figure in every year carrying one. Found by recalculating the workbook:
     * 168 of 290 remaining cell disagreements were this single omitted term,
     * and because the unlevered cash flow feeds the project NPV and the exit
     * bridge, the error ran on into the returns.
     *
     * Cash trapped in receivables is cash the project does not have. Leaving it
     * out overstates the unlevered return of a growing book, which is precisely
     * the case this model is usually asked about.
     */
    (y) =>
      `-${yearCol(y)}${rowCfCapex}+${yearCol(y)}${rowEbitda}-${yearCol(y)}${rowUnleveredTax}` +
      `-${yearCol(y)}${rowSustaining}-${yearCol(y)}${rowNwc}`,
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
  // The model year the exit lands in: entered from first go-live, placed from closing.
  const exitYear = exitModelYear(inputs);
  // Clamped in the formula, not just in the engine: an exit set beyond the
  // horizon is a hold to the horizon, and every truncation below keys off this
  // cell. Reading the raw input here let the sheet run past its own last column.
  const rowExitYear = returns.scalar(
    'Exit, model year',
    'year',
    EXIT_MODEL_YEAR,
    exitYear,
    {
      fmt: FMT.num,
      note: 'The exit year on Inputs counts from the first phase going live; this places it in model years from contract closing, after construction. Held to the horizon if it falls later.',
    },
  );
  // Noted rather than hidden. On an entered basis this cell is inert, and left
  // bare it sits on the sheet next to an implied multiple that disagrees with
  // it, reading as a contradiction rather than as an unused input.
  const rowExitMultiple = returns.scalar(
    'Exit EBITDA multiple',
    'x',
    `${IN.exitEbitdaMultiple}`,
    inputs.finance.exitEbitdaMultiple,
    {
      fmt: FMT.ratio,
      note:
        inputs.finance.terminalValueBasis === 'entered'
          ? 'Not in use: the terminal value is entered on Inputs. The multiple that value implies is two rows down.'
          : 'Applied to the exit year EBITDA below.',
    },
  );
  const ebitdaRange = `Cashflow!$C$${rowEbitda}:$${last}$${rowEbitda}`;
  const rowExitEbitda = returns.scalar(
    'EBITDA in exit year',
    'USD',
    `IF($C$${rowExitYear}<1,0,INDEX(${ebitdaRange},1,$C$${rowExitYear}))`,
    exitYear >= 1 ? P(exitYear).ebitda : 0,
  );
  // Reads the basis, exactly as the engine does. A workbook that always applied
  // the multiple would quietly re-value the exit of any case priced on an
  // entered figure, and it would do it in the one number the whole "with TV"
  // return hangs off.
  // The WALE-aware exit (engine: leaseExpiry.ts `exitValuation`), in cells. The
  // entered multiple sets the reversionary yield; unexpired contracted years
  // capitalise at a yield CONTRACTED_YIELD_TIGHTENING_PCT tighter, and the
  // reversion is discounted back across them. With no live lease, or a rolling
  // book, it collapses to EBITDA x multiple. Written as a flat multiple before,
  // so every finite-lease case recalculated to a different exit than the app.
  const remaining = (p: number) =>
    `MAX(0,Revenue!$C$${codMonthRows[p - 1]}+${IN.leaseTermYears}*12-$C$${rowExitYear}*12)`;
  const phaseRange = Array.from({ length: phases }, (_, i) => i + 1);
  const waleYearsCached = exitYear >= 1 ? leaseExpiryAt(inputs, exitYear).waleYears : null;
  const rowWale = returns.scalar(
    'Unexpired lease at exit (WALE)',
    'years',
    `IF(OR(${IN.leaseTermYears}<=0,$C$${rowExitYear}<1),0,` +
      `IFERROR((${phaseRange.map((p) => remaining(p)).join('+')})/12/` +
      `(${phaseRange.map((p) => `(${remaining(p)}>0)`).join('+')}),0))`,
    waleYearsCached ?? 0,
    { fmt: FMT.num2, note: 'Average unexpired term across phases still let. 0 on a rolling book or with no live lease.' },
  );
  const rowTightening = returns.scalar(
    'Contracted-yield tightening',
    'pct-pts',
    null,
    CONTRACTED_YIELD_TIGHTENING_PCT,
    { fmt: FMT.num2, note: 'How much tighter contracted income capitalises than income that must be re-let. Estimated; see the engine note.' },
  );
  const rowRevYield = returns.scalar(
    'Reversionary yield',
    '%',
    `IF(C${rowExitMultiple}>0,100/C${rowExitMultiple},0)`,
    inputs.finance.exitEbitdaMultiple > 0 ? 100 / inputs.finance.exitEbitdaMultiple : 0,
    { fmt: FMT.pct2 },
  );
  const rowConYield = returns.scalar(
    'Contracted yield',
    '%',
    `MAX(C${rowRevYield}*0.25,C${rowRevYield}-C${rowTightening})`,
    inputs.finance.exitEbitdaMultiple > 0
      ? Math.max(25 / inputs.finance.exitEbitdaMultiple, 100 / inputs.finance.exitEbitdaMultiple - CONTRACTED_YIELD_TIGHTENING_PCT)
      : 0,
    { fmt: FMT.pct2 },
  );
  const dc = `(C${rowConYield}/100)`;
  const rowExitEv = returns.scalar(
    'Exit enterprise value',
    'USD',
    `IF(${IN.terminalValueBasis}="Entered",MAX(0,${IN.terminalValueUsd}),` +
      `IF(OR(C${rowExitMultiple}<=0,C${rowWale}<=0),C${rowExitEbitda}*C${rowExitMultiple},` +
      `C${rowExitEbitda}*((1-(1+${dc})^-C${rowWale})/${dc}+(1/(C${rowRevYield}/100))*(1+${dc})^-C${rowWale})))`,
    results.exitEnterpriseValue,
    { bold: true },
  );
  returns.scalar(
    'Exit multiple implied',
    'x',
    `IF(C${rowExitEbitda}<=0,"n/a",C${rowExitEv}/C${rowExitEbitda})`,
    results.impliedExitMultiple ?? 0,
    {
      fmt: FMT.ratio,
      note: 'What the terminal value works out to against the exit year\'s earnings, whichever way it was arrived at.',
    },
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
  // The reserve is released on repayment and belongs to equity — the engine adds
  // it (model.ts exit block); the sheet did not, and every reserve-carrying case
  // was out by the whole balance (reference case: $23.6M).
  const rowExitDsra = returns.scalar(
    'Debt service reserve released at exit',
    'USD',
    `IF($C$${rowExitYear}<1,0,INDEX(Cashflow!$C$${rowDsraClose}:$${last}$${rowDsraClose},1,$C$${rowExitYear}))`,
    exitYear >= 1 ? P(exitYear).dsraBalance : 0,
  );
  const rowExitLockup = returns.scalar(
    'Lock-up released at exit',
    'USD',
    `IF($C$${rowExitYear}<1,0,INDEX(Cashflow!$C$${rowLockClose}:$${last}$${rowLockClose},1,$C$${rowExitYear}))`,
    exitYear >= 1 ? P(exitYear).lockupBalance ?? 0 : 0,
  );
  const rowExitEquity = returns.scalar(
    'Exit equity value',
    'USD',
    `C${rowExitEvPostTax}-C${rowExitDebt}+C${rowExitDsra}+C${rowExitLockup}`,
    results.exitEquityValue,
    { bold: true },
  );
  returns.blank();
  returns.section('CASH FLOWS TO THE EXIT');
  /**
   * A case with no exit runs to the horizon; it does not stop at year zero.
   *
   * `exitYear` of 0 is a legitimate state meaning no sale is modelled, and the
   * engine reads it that way — it takes the whole series and adds no terminal
   * value. These rows read it as an exit in year zero, so `y > exitYear` was
   * true of every year and the entire block came back blank. NPV over an empty
   * range is 0, COUNTIF of an empty range is 0, SUMIF likewise: the workbook
   * showed no project NPV, no equity multiple and no breakeven year for a case
   * the app returned all four for.
   *
   * Gated on there being an exit at all now, in the formula and in the cached
   * figure beside it, which had the same fault.
   */
  const rowProjFlow = returns.series(
    'Project cash flow including exit',
    'USD',
    (y) =>
      `IF(AND($C$${rowExitYear}>=1,${y}>$C$${rowExitYear}),"",Cashflow!${yearCol(y)}${rowProjectCf}+IF(${y}=$C$${rowExitYear},$C$${rowExitEvPostTax},0))`,
    (y) =>
      exitYear >= 1 && y > exitYear
        ? ''
        : P(y).projectCashFlow + (y === exitYear ? results.exitEnterpriseValuePostTax : 0),
  );
  const rowEqFlow = returns.series(
    'Equity cash flow including exit',
    'USD',
    (y) =>
      `IF(AND($C$${rowExitYear}>=1,${y}>$C$${rowExitYear}),"",Cashflow!${yearCol(y)}${rowEquityCf}+IF(${y}=$C$${rowExitYear},$C$${rowExitEquity},0))`,
    (y) =>
      exitYear >= 1 && y > exitYear
        ? ''
        : P(y).equityCashFlow + (y === exitYear ? results.exitEquityValue : 0),
  );
  const rowCumEq = returns.series(
    'Cumulative equity cash flow',
    'USD',
    (y) => `IF(${yearCol(y)}${rowEqFlow}="","",SUM($C$${rowEqFlow}:${yearCol(y)}${rowEqFlow}))`,
    (y) => (exitYear >= 1 && y > exitYear ? '' : cumulativeEquity(results, exitYear, y)),
  );
  // The same two series without the sale proceeds, so the workbook can state the
  // return with and without the terminal value the way a credit committee asks
  // for it. Both recalculate: change the exit year and all four move.
  //
  // Exit year 0 is "held to the horizon" (`buildFlows` keeps every period), so the
  // truncation is guarded on an exit having been set, as the two rows above are.
  // Without the guard an exit of 0 blanked every year and both no-TV IRRs
  // recalculated to n/a beside a cached engine rate.
  const rowProjFlowNoTv = returns.series(
    'Project cash flow excluding exit',
    'USD',
    (y) => `IF(AND($C$${rowExitYear}>=1,${y}>$C$${rowExitYear}),"",Cashflow!${yearCol(y)}${rowProjectCf})`,
    (y) => (exitYear >= 1 && y > exitYear ? '' : P(y).projectCashFlow),
  );
  const rowEqFlowNoTv = returns.series(
    'Equity cash flow excluding exit',
    'USD',
    (y) => `IF(AND($C$${rowExitYear}>=1,${y}>$C$${rowExitYear}),"",Cashflow!${yearCol(y)}${rowEquityCf})`,
    (y) => (exitYear >= 1 && y > exitYear ? '' : P(y).equityCashFlow),
  );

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
  /**
   * A starting guess, for the same reason XIRR below needs one.
   *
   * IRR is a polynomial root, and a cash flow series that changes sign more than
   * once has more than one. Excel and LibreOffice both start from 0.1 unless
   * told otherwise, and on a series with two roots that default can land on a
   * different one from the engine's solver — 1547% against -4.43% on a case
   * here, with the present value at either rate effectively zero. The engine's
   * own rate names the branch; the formula still solves from the cells, so
   * editing an input still moves the answer.
   */
  const guessOf = (rate: number | null | undefined) =>
    rate === null || rate === undefined || !Number.isFinite(rate) ? '' : `,${(rate / 100).toFixed(6)}`;

  /**
   * IRR with a fallback chain, because one guess is not enough once inputs move.
   *
   * The engine's own rate is the first guess (it names the branch on a series
   * with more than one root). But it is the rate *at generation*: edit an input
   * hard enough — a rate rise that drives the no-TV equity return to -66% — and
   * Excel, starting from a guess near the old answer, fails to converge and
   * reports n/a while the engine has a rate (T3b found it on four flexes). Then
   * try deep-negative guesses (-50%, -70%, -90%: LibreOffice would not converge
   * on a -66% root from -50%), then the default; n/a only if all of them fail.
   *
   * Every stage is held to the domain a rate lives in. On the lock-up case with the
   * rate flexed a further 200bp, LibreOffice's Newton iteration walked from the stale
   * guess to -188%, which is not a rate — one plus it is negative, and the "root" is an
   * artefact of raising a negative base to integer powers — while the engine, which
   * bisects inside (-95%, 1000%), reported -64.6%. A converged number is not an answer
   * until it is inside the domain, so a stage that lands at or below -100% is treated
   * as a failure and the chain moves to the next guess. The parity check against
   * LibreOffice is what proves this, not a unit test of the formula string.
   */
  const irrStage = (range: string, guess: string) =>
    `IF(IRR(${range}${guess})>-1,IRR(${range}${guess})*100,NA())`;
  /*
   * The engine's bracket, applied first (finance.ts, irr): a rate is reported only when
   * the NPV changes sign between -95% and +1000%. A series that turns negative again —
   * leases expiring before an exit moved later — can have two roots or none inside that
   * bracket; the engine reports no IRR, and Excel's IRR, left to itself, would pick one
   * (-0.58% on lease-10y-absorption with the exit three years later). Excel's NPV
   * discounts one period more than the engine's, a positive factor above -100%, so the
   * sign test is the same test.
   */
  const irrChain = (range: string, rate: number | null | undefined) =>
    `IF(NPV(-0.95,${range})*NPV(10,${range})>0,"n/a",` +
    `IFERROR(${irrStage(range, guessOf(rate))},IFERROR(${irrStage(range, ',-0.5')},` +
    `IFERROR(${irrStage(range, ',-0.7')},IFERROR(${irrStage(range, ',-0.9')},IFERROR(${irrStage(range, '')},"n/a"))))))`;

  const projRangeNoTv = `$C$${rowProjFlowNoTv}:$${last}$${rowProjFlowNoTv}`;
  const eqRangeNoTv = `$C$${rowEqFlowNoTv}:$${last}$${rowEqFlowNoTv}`;
  const rowMetricUnleveredNoTv = returns.scalar(
    'Unlevered IRR (without TV)',
    '%',
    irrChain(projRangeNoTv, results.projectIrrNoTvPct),
    results.projectIrrNoTvPct ?? 0,
    { fmt: FMT.pct1 },
  );
  const rowMetricUnleveredTv = returns.scalar(
    'Unlevered IRR (with TV)',
    '%',
    irrChain(projRange, results.projectIrrWithTvPct),
    results.projectIrrWithTvPct ?? 0,
    { fmt: FMT.pct1, bold: true },
  );
  const rowMetricLeveredNoTv = returns.scalar(
    'Levered IRR (without TV)',
    '%',
    irrChain(eqRangeNoTv, results.equityIrrNoTvPct),
    results.equityIrrNoTvPct ?? 0,
    { fmt: FMT.pct1 },
  );
  const rowMetricLeveredTv = returns.scalar(
    'Levered IRR (with TV)',
    '%',
    irrChain(eqRange, results.equityIrrWithTvPct),
    results.equityIrrWithTvPct ?? 0,
    { fmt: FMT.pct1, bold: true },
  );
  // The same two returns struck on dated monthly cash. IRR above assumes twelve
  // equal months and books everything at the year end; XIRR weights each flow by
  // its actual day count. Through a construction draw and a lease-up ramp the two
  // genuinely differ, and the gap is the timing assumption made visible.
  // To the horizon, not to the generation exit: the held flag and the exit proceeds on the
  // Monthly sheet follow the exit cell, and the months after a sale carry zero cash.
  const monthlyLast = MONTHLY_FIRST_ROW + Math.max(0, results.monthlyToHorizon.length - 1);
  const monthlyDates = `Monthly!$${monthlyCol('date')}$${MONTHLY_FIRST_ROW}:$${monthlyCol('date')}$${monthlyLast}`;
  /**
   * XIRR is given a starting guess, and it has to be.
   *
   * A cash flow series that changes sign more than once has more than one rate
   * at which its net present value is zero, and every one of them is a real
   * root. On one generated case the equity series changes sign twice: the engine
   * returns -4.43% and LibreOffice, starting from its default guess of 0.1,
   * walked up to 1547%. Discounting the flows at either rate gives a present
   * value of essentially zero, so neither solver is wrong — the function simply
   * does not have one answer, and the two were reporting different branches of
   * it.
   *
   * The guess is the engine's own rate, which selects the branch without fixing
   * the result: the formula still solves from the cash flows in the sheet, so
   * editing an input moves the answer. What it no longer does is silently pick a
   * different root from the one the app displayed for the same case.
   *
   * Where the engine has no rate the guess is omitted and the default stands.
   */
  //
  // Excel's XIRR also fails quietly: on a series with no root (equity that never
  // recovers its capital) it can return ~3E-07 rather than #NUM!, which reads as a
  // 0% return. The answer is accepted only if it actually zeroes the XNPV.
  const monthlyXirr = (key: 'projectCashFlow' | 'equityCashFlow', rate: number | null | undefined) => {
    const flows = `Monthly!$${monthlyCol(key)}$${MONTHLY_FIRST_ROW}:$${monthlyCol(key)}$${monthlyLast}`;
    const x = `XIRR(${flows},${monthlyDates}${guessOf(rate)})`;
    return (
      `IFERROR(IF(ABS(XNPV(${x},${flows},${monthlyDates}))<=0.000001*SUMPRODUCT(ABS(${flows})),` +
      `${x}*100,"n/a"),"n/a")`
    );
  };
  returns.scalar(
    'Unlevered XIRR (with TV, dated monthly)',
    '%',
    monthlyXirr('projectCashFlow', results.projectReturnTiming.xirrPct),
    results.projectReturnTiming.xirrPct ?? 0,
    { fmt: FMT.pct1 },
  );
  returns.scalar(
    'Levered XIRR (with TV, dated monthly)',
    '%',
    monthlyXirr('equityCashFlow', results.equityReturnTiming.xirrPct),
    results.equityReturnTiming.xirrPct ?? 0,
    { fmt: FMT.pct1, bold: true },
  );
  const rowMetricNpv = returns.scalar(
    'Project NPV at the discount rate',
    'USD',
    `NPV(${pct(IN.discountRateUsedPct)},${projRange})`,
    results.projectNpv ?? 'n/a',
    { bold: true },
  );
  // No debt service anywhere is "n/a", as the engine reports it: MIN over a row
  // of blanks is 0, which reads as a covenant breach on an unlevered case.
  //
  // Bounded at the exit year, as the engine's is: the years after a sale belong to the
  // buyer, and a cover struck on the empty building after the leases ran out was the
  // headline minimum on a case the financing criteria read as comfortably covered.
  // OFFSET from the first year column, one row high and as many columns wide as the
  // years held — the exit year when one is set, the whole horizon when none is.
  const yearsHeld = `IF(${EXIT_MODEL_YEAR}>=1,${EXIT_MODEL_YEAR},${horizon})`;
  const dscrRange = `OFFSET(Cashflow!$C$${rowDscr},0,0,1,${yearsHeld})`;
  const rowMetricMinDscr = returns.scalar(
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
    /**
     * Counted the same way the formula counts, which is what the note promises.
     *
     * This cached `ceil(equityPaybackYears)`, a fractional payback rounded up,
     * against a formula counting whole years that close negative. Those differ
     * by one whenever the cumulative turns positive partway through a year —
     * eleven year-ends in deficit and a payback of 11.3 give 11 and 12. The note
     * says whole years, so whole years is what both sides now report.
     */
    // Over the years held, as the row is: past a set exit the row is "" and COUNTIF
    // does not count it, while this counted every year to the horizon. The generator
    // never drew an exit until v11, so no parity run could reach the disagreement.
    results.periods.filter((_, i) => (exitYear < 1 || i + 1 <= exitYear) && cumulativeEquity(results, exitYear, i + 1) < 0).length,
    { fmt: FMT.num, note: 'Whole years with negative cumulative equity cash flow.' },
  );
  // First year cumulative equity turns non-negative, interpolated inside it, as
  // the engine's paybackYears does. The ISNUMBER guard matters: past the exit the
  // row is "", and text compares above every number.
  const cumRange = `$C$${rowCumEq}:$${last}$${rowCumEq}`;
  const tStar = `MATCH(1,INDEX(ISNUMBER(${cumRange})*(${cumRange}>=0),0),0)`;
  const rowMetricPayback = returns.scalar(
    'Equity payback (interpolated)',
    'years',
    `IFERROR(${tStar}-1+MAX(0,MIN(1,IF(INDEX(${eqRange},1,${tStar})=0,0,` +
      `-IF(${tStar}=1,0,INDEX(${cumRange},1,${tStar}-1))/INDEX(${eqRange},1,${tStar})))),"never")`,
    results.equityPaybackYears ?? 'never',
    { fmt: FMT.num2 },
  );
  const rowMetricMoic = returns.scalar(
    'Equity multiple on invested capital',
    'x',
    `IF(CAPEX!C${rowEquityFunded}=0,"n/a",SUMIF(${eqRange},">0")/CAPEX!C${rowEquityFunded})`,
    results.equityMoic ?? 0,
    { fmt: FMT.ratio },
  );
  const rowMetricDevYield = returns.scalar(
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
  // Live, on the engine's definition: every cost the project bears (energy
  // swapped to the share the recharge does not recover, so the figure is the same
  // under either presentation), full horizon, no exit credit, over NPV of billed
  // kW-months. A typed value before (T3b: 58 failing probes).
  const rateUsed = pct(IN.discountRateUsedPct);
  const costRange = `$C$${rowLevelisedCost}:$${last}$${rowLevelisedCost}`;
  const npvKw = `NPV(${rateUsed},Revenue!$C$${rowKwMonths}:$${last}$${rowKwMonths})`;
  const rowMetricLevelised = returns.scalar(
    'Levelised capacity cost',
    'USD/kW/mo',
    `IF(${npvKw}>0,NPV(${rateUsed},${costRange})/${npvKw},0)`,
    results.levelisedCostUsdPerKwMonth,
    { fmt: FMT.usd2, note: 'NPV of every cost borne over NPV of billed kW-months; full horizon, no exit credit.' },
  );

  // ---------------------------------------------------------------- Covenants
  // Every figure computed on the sheet itself, from the schedules above. A
  // board changes the rate on Inputs and the whole covenant table moves.
  buildCovenantSheet(new Schedule(sheets.Covenants, horizon), inputs, results, {
    cfadsRow: rowCfads,
    debtServiceRow: rowCfService,
    interestRow: rowInterest,
    dscrRow: rowDscr,
    dsraBalanceRow: rowDsraClose,
    ebitdaRow: rowEbitda,
    debtOpeningRow: rowOpening,
    debtDrawRow: rowDraw,
    debtClosingRow: rowClosing,
    debtPrincipalRow: rowPrincipal,
    equityIrrWithTvRow: rowMetricLeveredTv,
    developmentYieldRow: rowMetricDevYield,
    debtFundedRow: rowDebtFunded,
    totalFundedRow: rowTotal,
    stabilisedYear: results.stabilisedYear,
  });

  // -------------------------------------------------------------- Sensitivity
  // The grids are the one part of this workbook that cannot be an ordinary
  // formula — every cell is a whole model re-run — so they are Excel data
  // tables, injected into the file once ExcelJS has written it.
  //
  // The app exports whichever single grid the user last had on screen. A
  // workbook that leaves the room has to answer the questions nobody thought to
  // ask before it left, so that grid is expanded into the full pack: every
  // coherent pair of axes against both the equity measure and the lender's,
  // with the ones that turn out to say nothing left out and listed.
  const pack = resolvePack(inputs, sensitivities[0]);
  const { dataTables } = buildSensitivitySheet(sheets.Sensitivity, inputs, pack, {
    'unlevered-no-tv': rowMetricUnleveredNoTv,
    'unlevered-with-tv': rowMetricUnleveredTv,
    'levered-no-tv': rowMetricLeveredNoTv,
    'levered-with-tv': rowMetricLeveredTv,
    'min-dscr': rowMetricMinDscr,
    'development-yield': rowMetricDevYield,
  });
  registerDataTables(wb, dataTables);

  // ---------------------------------------------------------------- Scenarios
  // The missing middle. Sensitivity moves one assumption or two; this moves
  // several at once and solves three break-evens, neither of which a data table
  // can express. Values rather than formulas, labelled as a snapshot on the
  // sheet, with each move's basis printed under the table.
  buildScenarioSheet(sheets.Scenarios, scenarioMatrix(inputs));

  // -------------------------------------------------------------------- Cover
  buildCoverSheet(sheets.Cover, inputs, results, checks, meta, {
    rowTotal,
    rowDebtFunded,
    rowEquityFunded,
    rowExitEquity,
    rowProjIrr: rowMetricUnleveredTv,
    rowEqIrr: rowMetricLeveredTv,
    rowNpv: rowMetricNpv,
    rowMoic: rowMetricMoic,
    rowPayback: rowMetricPayback,
    rowMinDscr: rowMetricMinDscr,
    rowLevelised: rowMetricLevelised,
    stabilised: {
      revenue: `Cashflow!${yearCol(results.stabilisedYear)}${rowCfRevenue}`,
      ebitda: `Cashflow!${yearCol(results.stabilisedYear)}${rowEbitda}`,
      energyCost: `Energy!${yearCol(results.stabilisedYear)}${rowEnergyCost}`,
      energyMwh: `Energy!${yearCol(results.stabilisedYear)}${rowFacilityMwh}`,
    },
  });

  // ------------------------------------------------------------------ Monthly
  // Last, because every month is a formula on the annual sheets above.
  buildMonthlySheet(sheets.Monthly, results, {
    capex: rowCapex,
    colo: rowColo,
    nrc: rowNrc,
    reservation: rowReservation,
    rechargeRevenue: rowRechargeRev,
    byEnergy: [rowOpEnergy, rowOpCarbon],
    byOnline: [rowOpFixed, rowOpFm, rowOpSecurity, rowOpWater],
    byRevenue: [rowOpSga, rowOpManagement],
    flat: [rowOpMaint, rowOpIns, rowOpExtraStaff, rowOpLandLease],
    tax: rowTax,
    unleveredTax: rowUnleveredTax,
    sustaining: rowSustaining,
    workingCapital: rowNwc,
    debtService: rowCfService,
    fees: rowFees,
    dsraMovement: rowDsraMovement,
    lockupMovement: rowLockMovement,
    exitYear,
    exitYearRow: rowExitYear,
    exitEquity: rowExitEquity,
    exitEvPostTax: rowExitEvPostTax,
  });

  // Last, over every sheet: widen what is too narrow and wrap what cannot be
  // widened. Doing it here rather than per sheet means a row added anywhere
  // cannot reintroduce a clipped label.
  fitEverySheet(wb);

  return wb;
}

// --------------------------------------------------------------------- helpers

/**
 * How wide a formatted value renders, in Excel's column-width unit.
 *
 * Excel measures a column in characters of the default font's zero glyph. This
 * approximates that with the rendered string's length, which is exact for
 * digits and separators and close enough for everything else. It is
 * deliberately conservative in the only direction that matters: it never
 * reports a value as narrower than it is.
 */
export function renderedWidth(value: unknown, numFmt: string | undefined): number {
  if (value === null || value === undefined) return 0;
  if (value instanceof Date) return 10;
  if (typeof value === 'string') return value.length;
  if (typeof value === 'boolean') return 5;
  if (typeof value !== 'number') return 0;
  if (!Number.isFinite(value)) return 7;

  const fmt = numFmt ?? '';
  const abs = Math.abs(value);
  const decimals = /\.(0+)/.exec(fmt)?.[1].length ?? 0;
  const whole = Math.floor(abs).toFixed(0).length;
  const groups = fmt.includes('#,##') ? Math.floor((whole - 1) / 3) : 0;
  const suffix = /"([^"]*)"/.exec(fmt)?.[1]?.length ?? 0;
  const sign = value < 0 ? (fmt.includes('(') ? 2 : 1) : 0;
  return whole + groups + (decimals > 0 ? decimals + 1 : 0) + suffix + sign;
}

/** Beyond this a column stops being a column and starts being a paragraph. */
const MAX_COLUMN_WIDTH = 62;

/** Roughly one line of text at the default font size. */
const LINE_HEIGHT = 14;

/**
 * Makes every written value readable in the file that actually opens.
 *
 * Column widths here were fixed constants, which is a defensible choice for a
 * generated file — but a constant is an assumption about the longest thing the
 * model can produce, and assumptions of that kind are wrong eventually. A
 * number too wide for its column renders as `########`: the formula is right,
 * the cached value is right, and the reader sees hashes where the funded cost
 * should be. A label too wide is silently cut off at the next occupied cell.
 *
 * Two passes, in the order that keeps a schedule looking like a schedule:
 *
 * 1. **Widen.** Any column carrying a value wider than itself grows to fit, up
 *    to a ceiling. This is what saves the numbers, and numbers cannot wrap.
 * 2. **Wrap what is still too long.** Prose — a note, a grid title, an
 *    explanation — is left to wrap onto a second line with the row height to
 *    show it, rather than pushing a column out to 258 characters.
 */
export function fitEverySheet(wb: ExcelJS.Workbook): void {
  wb.eachSheet((ws) => {
    const lastCol = ws.columnCount || 1;
    const needed = new Map<number, number>();
    const prose: Array<{ row: number; col: number; need: number }> = [];

    ws.eachRow({ includeEmpty: false }, (row, rowNumber) => {
      row.eachCell({ includeEmpty: false }, (cell, colNumber) => {
        // A merged range is drawn by its top-left across every column it spans,
        // so widening any one of them is neither necessary nor meaningful.
        if (cell.isMerged) {
          if (cell.master?.address === cell.address) {
            const value = cachedValue(cell);
            let span = 0;
            for (let c = colNumber; c <= lastCol; c += 1) {
              const at = ws.getRow(rowNumber).getCell(c);
              if (!at.isMerged || at.master?.address !== cell.address) break;
              span += ws.getColumn(c).width ?? 0;
            }
            const need = renderedWidth(value, cell.numFmt);
            if (need > span) prose.push({ row: rowNumber, col: colNumber, need: Math.ceil(need / Math.max(1, span)) });
          }
          return;
        }

        const value = cachedValue(cell);
        const need = renderedWidth(value, cell.numFmt);
        if (need === 0) return;

        if (typeof value === 'string') {
          // Text spills across every empty neighbour, so it only needs room of
          // its own up to the next occupied cell.
          let room = ws.getColumn(colNumber).width ?? 0;
          for (let c = colNumber + 1; c <= lastCol; c += 1) {
            const next = ws.getRow(rowNumber).getCell(c);
            if (next.value !== null && next.value !== undefined && next.value !== '') break;
            room += ws.getColumn(c).width ?? 0;
          }
          if (need <= room) return;
          // Widening past the ceiling would turn a schedule into a wall of
          // text, so anything longer wraps instead.
          if (need > MAX_COLUMN_WIDTH) {
            prose.push({ row: rowNumber, col: colNumber, need: Math.ceil(need / Math.max(1, room)) });
            return;
          }
        }

        needed.set(colNumber, Math.max(needed.get(colNumber) ?? 0, need));
      });
    });

    for (const [col, need] of needed) {
      const current = ws.getColumn(col).width ?? 0;
      if (need > current) ws.getColumn(col).width = Math.min(MAX_COLUMN_WIDTH, need + 1);
    }

    for (const p of prose) {
      const cell = ws.getRow(p.row).getCell(p.col);
      cell.alignment = { ...(cell.alignment ?? {}), wrapText: true, vertical: 'top' };
      const lines = Math.min(6, Math.max(2, p.need));
      const row = ws.getRow(p.row);
      row.height = Math.max(row.height ?? 0, lines * LINE_HEIGHT);
    }
  });
}

/** The value Excel actually draws: a formula's cached result, or the literal. */
function cachedValue(cell: ExcelJS.Cell): unknown {
  const v = cell.value;
  return v !== null && typeof v === 'object' && 'result' in v
    ? (v as { result?: unknown }).result
    : v;
}

function sumRows(rows: readonly number[], year: number): string {
  return rows.map((r) => `${yearCol(year)}${r}`).join('+');
}

function phaseOnlineMw(inputs: ModelInputs, phase: number, year: number): number {
  const t = inputs.technical;
  const cod = t.constructionMonths + (phase - 1) * t.phaseSpacingMonths;
  return (monthsOnlineInYear(cod, year) / 12) * (t.itLoadMw / t.phases);
}

/**
 * Share of one phase's works drawn in a model year, as a formula.
 *
 * The engine draws each phase on the cumulative logistic that `spendShape`
 * defines, and the workbook drew it as a straight line — so a downloaded model
 * recalculated to a different drawdown than the app had shown, and with it a
 * different cumulative capex, maintenance base, insurance base and interest
 * during construction. On the shipped reference case that was $6.6m of year-one
 * capex, which is small against the total and not small against year one.
 *
 * The closed form telescopes: the months of a year sum to the difference of the
 * cumulative curve at each end, so no month-by-month sum is needed and the
 * normalisation `spendShape` applies is exactly 1 by construction.
 */
function phaseSpendShareFormula(startRef: string, year: number): string {
  const months = IN.constructionMonths;
  // Progress through this phase's programme at each end of the year, clamped to
  // the build: before it starts nothing is drawn, after it ends nothing more is.
  const at = (monthExpr: string) => `MIN(1,MAX(0,(${monthExpr}-${startRef})/${months}))`;
  const lo = `(1/(1+EXP(${S_CURVE_STEEPNESS}/2)))`;
  const hi = `(1/(1+EXP(-${S_CURVE_STEEPNESS}/2)))`;
  const cum = (x: string) =>
    `((1/(1+EXP(-${S_CURVE_STEEPNESS}*(${x}-0.5))))-${lo})/(${hi}-${lo})`;
  const sCurve = `(${cum(at(`${year}*12`))}-${cum(at(`(${year}-1)*12`))})`;
  const even = `(${at(`${year}*12`)}-${at(`(${year}-1)*12`)})`;
  return `IF(${IN.capexCurve}="S-curve",${sCurve},${even})`;
}

function phaseSpend(inputs: ModelInputs, baseCost: number, phase: number, year: number): number {
  const t = inputs.technical;
  const works = baseCost - inputs.cost.landUsd;
  const perPhase = works / t.phases;
  const start = (phase - 1) * t.phaseSpacingMonths;
  // The same shape the engine draws on, rather than a straight line beside it.
  const months = Math.max(1, t.constructionMonths);
  const shape = spendShape(months, t.capexCurve);
  let share = 0;
  for (let m = 0; m < months; m += 1) {
    const month = start + m;
    if (month >= (year - 1) * 12 && month < year * 12) share += shape[m];
  }
  return perPhase * share;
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

/**
 * `mechanicalCapacityFactor` (coolingDelivery.ts) with the ratio `deliveryRatioFor`
 * (coolingProfile.ts) hands it, as one Excel expression.
 *
 *     factor = 1 + share × (max(1, ratio) − 1)              share clamped to 0-100%
 *     fixed:   ratio − 1 = max(0, capL + capA − 100) / 100    capacities floored at 0
 *     hybrid:  ratio − 1 = (max(0, capL·T − L)·fL + max(0, capA·T − A)·fA) / (L·fL + A·fA)
 *
 * T = L + A, the deployed heats. The hybrid line is the engine's share form multiplied
 * through by T, which is algebraically the same and avoids a division by T that a zero
 * hall would turn into #DIV/0!. Each guard is the engine's: a hall with no heat is 1, a
 * hybrid whose need is not positive is 1, and nothing goes below 1.
 *
 * The branch is on the technology label in Inputs!B11 against `HYBRID_LABEL`, so the
 * technology has one cell rather than a label and a key that could disagree. Both
 * branches reference only Inputs cells, so neither can create a circular reference.
 */
export function mechanicalCapacityFactorFormula(): string {
  const L = `MAX(0,${IN.deployedLiquidHeatKw})`;
  const A = `MAX(0,${IN.deployedAirHeatKw})`;
  const T = `(${L}+${A})`;
  const capL = `MAX(0,${IN.liquidCapacityPct})`;
  const capA = `MAX(0,${IN.airCapacityPct})`;
  const fL = IN.liquidDeliveryCostFactor;
  const fA = IN.airDeliveryCostFactor;
  const need = `(${L}*${fL}+${A}*${fA})`;
  const hybridExcess =
    `IF(${need}<=0,0,(MAX(0,${capL}/100*${T}-${L})*${fL}+MAX(0,${capA}/100*${T}-${A})*${fA})/${need})`;
  const fixedExcess = `MAX(0,${capL}+${capA}-100)/100`;
  const share = `MIN(100,MAX(0,${IN.mechanicalDeliveryShare}))/100`;
  return (
    `(1+${share}*IF(${T}<=0,0,` +
    `MAX(0,IF(${IN.coolingType}="${HYBRID_LABEL}",${hybridExcess},${fixedExcess}))))`
  );
}

/** Bare `B127` from `Inputs!$B$127`, for formulas written on the Inputs sheet itself. */
function local(address: string): string {
  return address.replace(/^Inputs!/, '');
}

/**
 * Inputs rows 127-135: what a hybrid's per-path delivery ratio is struck on.
 *
 * The heats are typed values, as the IT load in B6 is: the engine derives both from the
 * rack loads and the capture rate, and the workbook does not re-derive the deployment.
 * The two pure-path delivery factors are formulas over the reference constants they are
 * decomposed from (coolingProfile.ts, `deliveryCostFactor` and `pureDeliveryFactors`):
 *
 *     del(f) = (f − (1 − d₀)·f_rej) / d₀
 *     fA     = del(f_air hall)
 *     fL     = (del(f_DLC hall) − (1 − c)·fA) / c      c = DLC capture at calibration
 *
 * so the 2.0 and 0.889 a reviewer sees can be taken apart, and a BOQ that prices
 * delivery and rejection separately has one place to go in.
 */
function deliveryRatioRows(inputs: ModelInputs, results: ModelResults): InputRowSpec[] {
  const d = results.architecture.deployment;
  const donor = COOLING[liquidPathKey(HYBRID_LIQUID_DONOR)];
  const factors = pureDeliveryFactors();
  const d0 = `${local(IN.calibrationDeliverySharePct)}/100`;
  const rej = local(IN.rejectionCostFactor);
  const del = (hall: string) => `(${hall}-(1-${d0})*${rej})/(${d0})`;
  const fA = local(IN.airDeliveryCostFactor);
  const c = `${local(IN.liquidDonorCapturePct)}/100`;
  const used = inputs.technical.coolingType === 'hybrid' ? 'Read by the mechanical plant line because this case is hybrid.' : 'Not read by this case: it is a fixed technology, whose overlap is priced at one blended rate.';
  const inUse = `${local(IN.liquidCaptureInUsePct)}/100`;
  const stated = loadSharesFromHeatCapacity(inputs.technical.liquidCapacityPct, inputs.technical.airCapacityPct, captureRateFor(inputs.technical));
  return [
    {
      row: 136,
      label: 'Liquid capture rate in use',
      value: captureRateFor(inputs.technical),
      unit: '%',
      fmt: FMT.pct1,
      note: `DERIVED: the share of a liquid rack's heat the cold plates take to the loop. ${inputs.technical.platformId ? 'The selected platform\'s figure.' : 'The topology default, an ESTIMATE until a vendor capture statement is read.'} Converts the two heat shares above into the shares of IT load a person states.`,
    },
    {
      row: 137,
      label: 'Liquid cooling — built for (share of IT load)',
      value: { formula: `IF(${inUse}>0,${local(IN.liquidCapacityPct)}/(${inUse}),${local(IN.liquidCapacityPct)})`, result: stated.liquidLoadPct },
      unit: '% of IT load',
      fmt: FMT.pct1,
      note: 'The liquid capacity as stated: the share of the IT load the liquid path is built for. Formula from the heat share and the capture rate in use.',
    },
    {
      row: 138,
      label: 'Air cooling — built for (share of IT load)',
      value: { formula: `MAX(0,${local(IN.airCapacityPct)}-${local(IN.liquidShareOfLoadPct)}*(1-${inUse}))`, result: stated.airLoadPct },
      unit: '% of IT load',
      fmt: FMT.pct1,
      note: 'The air capacity as stated. Together the two may exceed 100%: the overlap is spare delivery plant for a ramp; in operation the two deliver exactly the IT load.',
    },
    {
      row: 127,
      label: 'Deployed heat to liquid',
      value: d.liquidHeatKw,
      unit: 'kW',
      fmt: FMT.num,
      note: `DERIVED by the engine from the DLC rack load and the capture rate, carried as a value as the IT load is. The heat the liquid path has to deliver. ${used}`,
    },
    {
      row: 128,
      label: 'Deployed heat to air',
      value: d.airHeatKw,
      unit: 'kW',
      fmt: FMT.num,
      note: 'DERIVED by the engine: the air racks plus the residual every liquid rack still rejects to air.',
    },
    {
      row: 129,
      label: 'Heat rejection cost factor',
      value: REJECTION_COST_FACTOR,
      unit: 'x',
      fmt: FMT.num2,
      note: 'ESTIMATED anchor. Rejection is taken as the same cost per kW for every technology, because the heat leaving the building is the IT load whichever loop brought it; the whole premium of a liquid technology then sits in delivery. Warmer liquid return water probably makes liquid rejection cheaper, so a BOQ that prices rejection separately replaces this.',
    },
    {
      row: 130,
      label: 'Air hall mechanical cost factor',
      value: COOLING.none.mechanicalCostFactor,
      unit: 'x',
      fmt: FMT.num2,
      note: 'Reference hall-level factor for an all-air hall, carried with the basis declared in the engine provenance register.',
    },
    {
      row: 131,
      label: `${donor.label} mechanical cost factor`,
      value: donor.mechanicalCostFactor,
      unit: 'x',
      fmt: FMT.num2,
      note: 'Reference hall-level factor for the liquid path a hybrid borrows, stated at that technology\'s own capture rate (next row).',
    },
    {
      row: 132,
      label: `${donor.label} heat to liquid at calibration`,
      value: donor.defaultHeatToLiquidPct,
      unit: '%',
      fmt: FMT.pct1,
      note: 'The capture rate the factor above is stated at, which is what lets the pure liquid path be deconvolved from it.',
    },
    {
      row: 133,
      label: 'Calibration delivery share',
      value: DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT,
      unit: '% of mech',
      fmt: FMT.pct1,
      note: 'ESTIMATED. The delivery share the hall-level factors are decomposed at. Not the share the overlap is charged at (row 122): that one follows per technology from this decomposition.',
    },
    {
      row: 134,
      label: 'Air path delivery cost factor',
      value: { formula: del(local(IN.airHallMechanicalCostFactor)), result: factors.air },
      unit: 'x',
      fmt: '0.0000',
      note: 'DERIVED: (air hall factor − (1 − d0) × rejection factor) / d0. Prices a hybrid\'s surplus air handlers.',
    },
    {
      row: 135,
      label: 'Liquid path delivery cost factor',
      value: {
        formula: `(${del(local(IN.liquidDonorMechanicalCostFactor))}-(1-${c})*${fA})/(${c})`,
        result: factors.liquid,
      },
      unit: 'x',
      fmt: '0.0000',
      note: 'DERIVED: the liquid technology\'s delivery factor with its air residual removed at its calibration capture. Prices a hybrid\'s surplus CDUs and cold-plate loops.',
    },
  ];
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

/**
 * An input row whose value may genuinely not have been entered.
 *
 * The cell stays numeric at zero, always. These are inputs the rest of the workbook
 * multiplies through, so text in one makes every dependent formula return #VALUE! and the
 * file stops being a model — which is worse than the defect, because linked formulas the
 * recipient can take apart are the whole reason for exporting one. The absence goes into
 * the label and the note, and the Cover sheet opens with a banner listing every one.
 *
 * Declared once rather than written out at each of the five call sites, so the wording a
 * reader of a forwarded file depends on cannot drift between them.
 */
function unentered(spec: {
  row: number;
  label: string;
  value: number | null;
  unit: string;
  fmt?: string;
  note?: string;
  /** False where an empty field is correct rather than missing, as in yield mode. */
  flag?: boolean;
}): InputRowSpec {
  const absent = spec.value === null && spec.flag !== false;
  return {
    row: spec.row,
    label: absent ? `${spec.label} — NOT ENTERED` : spec.label,
    value: spec.value ?? 0,
    unit: spec.unit,
    fmt: spec.fmt,
    note: absent
      ? `NOT ENTERED. This cell is a zero so the workbook still recalculates; it is not a measured figure. Every total and every return in this file that depends on it is understating the case until something is put here.${spec.note ? ` ${spec.note}` : ''}`
      : spec.note,
  };
}

/** Column layout of the Monthly sheet, in order. */
const MONTHLY_COLUMNS = [
  { key: 'month', label: 'Model month', fmt: FMT.num, width: 12 },
  { key: 'date', label: 'Date', fmt: 'yyyy-mm-dd', width: 13 },
  { key: 'held', label: 'Held (1 to the exit month)', fmt: FMT.num, width: 12 },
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
 * month's share of its year. The shares are the engine's own allocation weights
 * (`MonthlyFlow.shares`, plus capex's own profile), written as values in the
 * columns on the right. They describe timing — when the hall energises, when the
 * invoice starts — not amounts, so they hold still while a price, a rate,
 * gearing or a tariff is edited and the money moves through. That is one
 * multiplication per cell, not a second implementation of the allocation.
 *
 * Typed values here pinned both XIRRs to the generation case whatever was
 * edited (T3b: 67 failing probes).
 */
interface MonthlyRefs {
  capex: number;
  colo: number;
  nrc: number;
  reservation: number;
  rechargeRevenue: number;
  /** OPEX rows the engine places on each driver — mirrors `allocate` in model.ts. */
  byEnergy: number[];
  byOnline: number[];
  byRevenue: number[];
  flat: number[];
  tax: number;
  unleveredTax: number;
  sustaining: number;
  workingCapital: number;
  debtService: number;
  fees: number;
  dsraMovement: number;
  lockupMovement: number;
  exitYear: number;
  /** Row of the Returns cell holding the exit model year, which the held flag reads. */
  exitYearRow: number;
  exitEquity: number;
  exitEvPostTax: number;
}

const MONTHLY_SHARE_COLUMNS = [
  { key: 'capex', label: 'Share of year — capex' },
  { key: 'energy', label: 'Share of year — energy' },
  { key: 'online', label: 'Share of year — capacity online' },
  { key: 'colo', label: 'Share of year — colocation revenue' },
] as const;

function buildMonthlySheet(ws: Worksheet, results: ModelResults, refs: MonthlyRefs): void {
  const title = ws.getCell('A1');
  title.value = 'MONTHLY CASH FLOW — dated, for XIRR';
  title.font = { bold: true, size: 14, color: { argb: INK } };
  const sub = ws.getCell('A2');
  sub.value =
    'Each annual line placed on the month it moves: annual cell x share of year (right-hand columns). Twelve months sum back to the year.';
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

  // Same clamp the engine applies (model.ts, codMonthIndex): the one-off lands in
  // the month that belongs to the year the annual series books it in.
  const finalCod = results.architecture.finalCodMonth;
  const codYear = Math.max(1, Math.ceil(finalCod / 12));
  const nrcMonth = Math.min(finalCod, codYear * 12 - 1);
  // The exit month the generation case used, for the cached values only; the formulas read
  // the exit from Returns, so editing the exit year moves the flag and the proceeds.
  const exitMonth = refs.exitYear >= 1 ? refs.exitYear * 12 - 1 : -1;
  const exitCell = `Returns!$C$${refs.exitYearRow}`;
  const sum = (sheet: string, rows: number[], Y: string) => rows.map((r) => `${sheet}!${Y}${r}`).join('+');

  results.monthlyToHorizon.forEach((flow, index) => {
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
    const held = exitMonth < 0 || flow.month <= exitMonth ? 1 : 0;
    const atExit = flow.month === exitMonth;
    const sale = (row: number) => `+IF(AND(${exitCell}>=1,${at('month')}=${exitCell}*12-1),Returns!$C$${row},0)`;
    const formulas: Partial<Record<(typeof MONTHLY_COLUMNS)[number]['key'], string>> = {
      capex: `CAPEX!${Y}${refs.capex}*${sh('capex')}`,
      debtDrawn: `${at('capex')}*${pct(IN.gearingPct)}`,
      revenue:
        `Revenue!${Y}${refs.colo}*${sh('colo')}+Revenue!${Y}${refs.reservation}/12` +
        `+Revenue!${Y}${refs.rechargeRevenue}*${sh('energy')}` +
        (flow.month === nrcMonth ? `+Revenue!${Y}${refs.nrc}` : ''),
      opex:
        `(${sum('OPEX', refs.byEnergy, Y)})*${sh('energy')}` +
        `+(${sum('OPEX', refs.byOnline, Y)})*${sh('online')}` +
        `+(${sum('OPEX', refs.byRevenue, Y)})*${sh('colo')}` +
        `+(${sum('OPEX', refs.flat, Y)})/12`,
      tax: yearEnd ? `Cashflow!${Y}${refs.tax}` : '0',
      sustainingCapex: `Cashflow!${Y}${refs.sustaining}/12`,
      workingCapitalOutflow: `Cashflow!${Y}${refs.workingCapital}/12`,
      debtService: `Cashflow!${Y}${refs.debtService}/12`,
      financingFees: `Cashflow!${Y}${refs.fees}/12`,
      held: `IF(OR(${exitCell}<1,${at('month')}<=${exitCell}*12-1),1,0)`,
      // Cash in the months held, nothing after the sale (it is the buyer's), and the sale
      // proceeds in the month the exit cell places them.
      projectCashFlow:
        `(-${at('capex')}+${at('revenue')}-${at('opex')}` +
        `-${yearEnd ? `Cashflow!${Y}${refs.unleveredTax}` : '0'}` +
        `-${at('sustainingCapex')}-${at('workingCapitalOutflow')})*${at('held')}${sale(refs.exitEvPostTax)}`,
      equityCashFlow:
        `(-(${at('capex')}-${at('debtDrawn')})+${at('revenue')}-${at('opex')}-${at('tax')}` +
        `-${at('sustainingCapex')}-${at('workingCapitalOutflow')}-${at('debtService')}-${at('financingFees')}` +
        `-Cashflow!${Y}${refs.dsraMovement}/12-Cashflow!${Y}${refs.lockupMovement}/12)*${at('held')}${sale(refs.exitEquity)}`,
    };
    const cached: Partial<Record<(typeof MONTHLY_COLUMNS)[number]['key'], number>> = {
      held,
      projectCashFlow: flow.projectCashFlow * held + (atExit ? results.exitEnterpriseValuePostTax : 0),
      equityCashFlow: flow.equityCashFlow * held + (atExit ? results.exitEquityValue : 0),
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
            ? { formula, result: cached[col.key] ?? (flow as unknown as Record<string, number>)[col.key] }
            : (flow as unknown as Record<string, number>)[col.key];
      cell.numFmt = col.fmt;
      if (index % 12 === 11) cell.border = { bottom: { style: 'hair', color: { argb: 'FFD5DDE5' } } };
    });
  });

  ws.views = [{ state: 'frozen', xSplit: 2, ySplit: MONTHLY_HEADER_ROW }];
}

function buildInputsSheet(ws: Worksheet, inputs: ModelInputs, results: ModelResults): void {
  const cr = inputs.criteria;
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
    {
      row: 7,
      label: 'PUE, annual (derived)',
      value: results.effectivePue,
      unit: 'x',
      fmt: FMT.num2,
      note:
        'DERIVED, not entered. Computed from the loop temperatures and the site ASHRAE ' +
        'design conditions, so the hours free cooling runs reduce consumption. Change the ' +
        'loop temperatures on Architecture to move it; there is no PUE to type.',
    },
    unentered({
      row: 85,
      label: 'Contract price used',
      value: results.effectivePriceUsdPerKwMonth,
      unit: 'USD/kW/mo',
      fmt: FMT.usd2,
      note:
        inputs.commercial.pricingMode === 'yield'
          ? `Implied by a ${inputs.commercial.targetYieldOnCostPct}% target yield on cost against the funded capex base.`
          : 'As entered.',
      // In yield mode this is the solved rate and an empty one would be a failed solve,
      // not an unentered field, so the flag follows the mode exactly as the input row does.
      flag: inputs.commercial.pricingMode === 'price',
    }),
    {
      row: 84,
      label: `${PUE_DESIGN_DAY_LABEL} (derived)`,
      value: results.architecture.thermal.designDayPue,
      unit: 'x',
      fmt: FMT.num2,
      note:
        'The same loops at the site design dry bulb, with the economiser contributing ' +
        'nothing and the chillers at their worst COP of the year. The facility load above ' +
        'is struck on the ANNUAL figure, so this is the peak the standby plant and the ' +
        'incomer actually have to carry — size them against this, not against the annual.',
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
      value: coolingProfileFor(t, results.architecture.deployment).label,
      unit: 'text',
      fmt: FMT.text,
      note: `Ceiling ${coolingProfileFor(t, results.architecture.deployment).maxRackDensityKw} kW/rack; PUE floor ${coolingProfileFor(t, results.architecture.deployment).pueFloor.toFixed(2)}`,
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

    unentered({ row: 19, label: 'Shell and civil', value: c.shellUsdPerMw, unit: 'USD/MW' }),
    unentered({ row: 20, label: 'Electrical plant', value: c.electricalUsdPerMw, unit: 'USD/MW' }),
    unentered({ row: 21, label: 'Mechanical plant', value: c.mechanicalUsdPerMw, unit: 'USD/MW' }),
    unentered({
      row: 22,
      label: 'Fit-out and commissioning',
      value: c.fitOutUsdPerMw,
      unit: 'USD/MW',
    }),
    { row: 23, label: 'Land', value: c.landUsd, unit: 'USD' },
    { row: 24, label: "Design, PM and owner's cost", value: c.softCostPct, unit: '%', fmt: FMT.pct1 },
    { row: 25, label: 'Contingency', value: c.contingencyPct, unit: '%', fmt: FMT.pct1 },
    { row: 26, label: 'Regional cost index', value: c.regionalCostIndex, unit: 'x', fmt: FMT.num2 },

    unentered({
      row: 29,
      label: 'Contract price',
      value: k.priceUsdPerKwMonth,
      unit: 'USD/kW/mo',
      fmt: FMT.usd2,
      // Only an absence in price mode. In yield mode the rate is solved from the target and
      // this field is deliberately ignored, so an empty one is correct rather than missing
      // — flagging it there would be the false positive advice already records making once.
      flag: k.pricingMode === 'price',
    }),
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

    {
      row: 38,
      label:
        e.tariffUsdPerKwh === null
          ? 'Delivered power tariff — NOT ENTERED'
          : 'Delivered power tariff',
      value: e.tariffUsdPerKwh ?? 0,
      unit: 'USD/kWh',
      fmt: '0.000',
      note:
        e.tariffUsdPerKwh === null
          ? 'NOT ENTERED. This cell is a zero so the workbook still recalculates; it is not a measured tariff. Energy is the largest operating cost in this model, so EBITDA, every cover ratio and every return in this file are overstated by the whole energy line until a tariff is put here.'
          : undefined,
    },
    { row: 39, label: 'Tariff escalation', value: e.tariffEscalationPct, unit: '%/yr', fmt: FMT.pct1 },
    { row: 40, label: 'Grid carbon intensity', value: e.gridIntensityKgPerKwh, unit: 'kg/kWh', fmt: FMT.num2 },
    { row: 41, label: 'Carbon price', value: e.carbonPriceUsdPerTon, unit: 'USD/t', fmt: FMT.num2 },
    { row: 42, label: 'Water cost', value: e.waterUsdPerMwYear, unit: 'USD/MW/yr' },

    { row: 45, label: 'Site operations staff', value: o.fixedOpexUsdPerMwYear, unit: 'USD/MW/yr' },
    { row: 46, label: 'Planned maintenance', value: o.maintenancePctOfCapex, unit: '% capex', fmt: FMT.pct2 },
    { row: 47, label: 'Insurance', value: o.insurancePctOfCapex, unit: '% capex', fmt: FMT.pct2 },
    { row: 48, label: 'Corporate overhead recharge', value: o.sgaPctOfRevenue, unit: '% revenue', fmt: FMT.pct1 },
    {
      row: 49,
      label: 'Sustaining capex',
      value: o.sustainingCapexPctOfCapex,
      unit: '% capex',
      fmt: FMT.pct2,
      note: 'Struck on deployed plant, on the same base as planned maintenance. Reinvestment scales with the asset, not with what it earns.',
    },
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
    { row: 62, label: 'Exit year', value: f.exitYear, unit: 'years from first go-live', fmt: FMT.num },
    { row: 63, label: 'Exit EBITDA multiple', value: f.exitEbitdaMultiple, unit: 'x', fmt: FMT.ratio },
    {
      row: 65,
      label: 'Terminal value basis',
      value: f.terminalValueBasis === 'entered' ? 'Entered' : 'Multiple',
      unit: 'text',
      fmt: FMT.text,
      note: 'Entered takes the terminal value below as given. Anything else applies the multiple above to exit-year EBITDA.',
    },
    {
      row: 66,
      label: 'Terminal value entered',
      value: f.terminalValueUsd,
      unit: 'USD',
      fmt: FMT.usd,
      note: 'Enterprise value at exit before tax. Read only when the basis above is Entered.',
    },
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
      label: 'Facilities management',
      value: o.facilitiesManagementUsdPerMwYear,
      unit: 'USD/MW/yr',
      note: 'The hard-services contract that holds the plant. Planned maintenance buys the parts; this buys the people.',
    },
    { row: 93, label: 'Security', value: o.securityUsdPerMwYear, unit: 'USD/MW/yr' },
    {
      row: 94,
      label: 'Additional site staff',
      value: o.additionalSiteStaffUsdPerYear,
      unit: 'USD/yr',
      note: 'Flat headcount over and above the per-MW operations team. Starts with the first delivered capacity.',
    },
    {
      row: 95,
      label: 'Land lease',
      value: o.landLeaseUsdPerYear,
      unit: 'USD/yr',
      note: 'Ground rent on a leasehold site, charged from year one. Zero on a freehold site, where the land sits in capex instead.',
    },
    {
      row: 96,
      label: 'Management fee',
      value: o.managementFeePctOfRevenue,
      unit: '% revenue',
      fmt: FMT.pct1,
      note: 'On earned revenue, never on recovered energy.',
    },
    {
      row: 97,
      label: 'Lease-up basis',
      value: k.leaseUpMode === 'rentFree' ? 'Rent-free' : 'Absorption',
      unit: 'text',
      fmt: FMT.text,
      note: 'Rent-free commits the whole hall at COD and defers the invoice. Absorption fills it gradually and bills each piece as it is let. Type either word here.',
    },
    {
      row: 98,
      label: 'Price basis',
      value: k.pricingMode === 'yield' ? 'Yield' : 'Rate',
      unit: 'text',
      fmt: FMT.text,
      note: 'Yield solves the rate from the target below against funded cost. Anything else uses the contract price as entered.',
    },
    { row: 108, label: 'Lock-up DSCR', value: cr.lockupDscr, unit: 'x', fmt: FMT.ratio, note: 'Cover below which distributions are trapped. Tested on the Covenants sheet.' },
    { row: 109, label: 'Minimum ICR', value: cr.minIcr, unit: 'x', fmt: FMT.ratio },
    { row: 110, label: 'Minimum LLCR', value: cr.minLlcr, unit: 'x', fmt: FMT.ratio },
    { row: 111, label: 'Minimum PLCR', value: cr.minPlcr, unit: 'x', fmt: FMT.ratio },
    { row: 112, label: 'Maximum gearing', value: cr.maxGearingPct, unit: '%', fmt: FMT.pct1 },
    { row: 113, label: 'Maximum debt / EBITDA', value: cr.maxDebtToEbitda, unit: 'x', fmt: FMT.ratio },
    { row: 114, label: 'Minimum reserve tail', value: cr.minReserveTailYears, unit: 'years', fmt: FMT.num2 },
    { row: 115, label: 'Maximum average debt life', value: cr.maxWeightedAverageLifeYears, unit: 'years', fmt: FMT.num2 },
    { row: 116, label: 'Minimum equity IRR', value: cr.minEquityIrrPct, unit: '%', fmt: FMT.pct1 },
    { row: 117, label: 'Minimum development yield', value: cr.minDevelopmentYieldPct, unit: '%', fmt: FMT.pct1 },
    ...RESOLVED_INPUTS.map(({ row, label, unit, fmt, value }) => ({
      row,
      label,
      value: value(inputs),
      unit,
      fmt,
      note: 'Reads the Inputs cell it copies unless a Sensitivity grid is filling its override. Do not type here.',
    })),
    {
      row: 100,
      label: 'Construction spend curve',
      value: t.capexCurve === 'sCurve' ? 'S-curve' : 'Even',
      unit: 'text',
      fmt: FMT.text,
      note: 'S-curve bills little on mobilisation, peaks through structure and MEP, and tails off in commissioning. Anything else draws a straight line.',
    },
    {
      row: 118,
      label: 'Cost build-up already includes financing cost',
      value: inputs.cost.capexIncludesFinancingCosts ? 'Yes' : 'No',
      unit: 'text',
      fmt: FMT.text,
      note: 'Yes suppresses interest during construction, because an open-book build-up that already carries it would otherwise count it twice. The arrangement fee is still charged.',
    },
    {
      row: 119,
      label: 'Lock-up traps distributions',
      value: f.distributionLockup ? 'Yes' : 'No',
      unit: 'text',
      fmt: FMT.text,
      note: 'Yes holds back equity distributions in any year cover is below the lock-up DSCR, released when it recovers. No reports the lock-up without trapping cash.',
    },
    {
      // Rows 120-122, not 119: the lock-up flag above took 119 on main while these took
      // it on the branch, and two values in one Inputs cell is a workbook that
      // contradicts itself with no error anywhere. The cell map moved with them.
      row: 120,
      label: 'Liquid cooling capacity (share of IT heat)',
      value: t.liquidCapacityPct,
      unit: '% of IT heat',
      fmt: FMT.pct1,
      note: 'Liquid delivery capacity installed, as a share of the total IT cooling requirement. Not the load split: this is what the path is built to carry. With the air figure below it may exceed 100% — that overlap is what lets liquid ramp up and air ramp down as racks deploy.',
    },
    {
      row: 121,
      label: 'Air cooling capacity (share of IT heat)',
      value: t.airCapacityPct,
      unit: '% of IT heat',
      fmt: FMT.pct1,
      note: 'Air delivery capacity installed, as a share of the total IT cooling requirement. Heat rejection stays at 100% of the IT load however these two are set, because the heat leaving the building does not care which loop brought it to the plant room.',
    },
    {
      row: 123,
      label: 'Fan wall unit — sensible duty',
      value: t.fanWallUnitKw,
      unit: 'kW each',
      fmt: FMT.num,
      note: 'ESTIMATED unless taken from a vendor selection. Sensible duty of one data hall fan wall unit, which sets how many the hall carries. The duty of a given unit moves with the supply and return air temperatures, so a selection at the project conditions is what settles it.',
    },
    {
      row: 124,
      label: 'Electrical room CRAH — sensible duty',
      value: t.electricalRoomCrahKw,
      unit: 'kW each',
      fmt: FMT.num,
      note: 'ESTIMATED unless taken from a vendor selection. Separate plant from the hall, against a separate load: the UPS and switchgear rooms reject conversion and distribution losses, which are not IT load and which liquid cooling does not touch.',
    },
    {
      row: 125,
      label: 'UPS efficiency',
      value: t.upsEfficiencyPct,
      unit: '%',
      fmt: FMT.pct1,
      note: 'ESTIMATED unless taken from the vendor efficiency curve at the design load factor. UPS room heat is IT x (1/efficiency - 1) — the loss as a share of throughput, not of input. A nameplate efficiency quoted at full load flatters the room cooling.',
    },
    {
      row: 126,
      label: 'Switchgear and distribution loss',
      value: t.switchgearLossPct,
      unit: '% of facility',
      fmt: FMT.pct2,
      note: 'ESTIMATED unless taken from the transformer schedule. Struck on the facility load rather than the IT load, because the switchgear carries everything the site draws including the mechanical plant.',
    },
    {
      row: 122,
      label: 'Mechanical plant — delivery share',
      value: c.mechanicalDeliverySharePct,
      unit: '% of mech',
      fmt: FMT.num2,
      note: 'ESTIMATED. The share of the mechanical rate that is cooling delivery — CDUs, CRAHs, secondary pumps, in-hall pipework — and so the only part a capacity overlap scales. The rest is heat rejection and the primary side, struck on the IT load. This is a judgement about how a package divides, not a published figure, and it is the number the whole capex impact of an overlap turns on. Replace it from a mechanical BOQ where delivery and rejection are priced separately. Seeded per technology from the hall cost factor (rows 129-133): about 42% for an air hall, 59% for direct-to-chip, 66% for immersion.',
    },
    ...deliveryRatioRows(inputs, results),
    {
      row: 99,
      label: 'Target yield on cost',
      value: k.targetYieldOnCostPct,
      unit: '%',
      fmt: FMT.pct2,
      note: 'Contracted annual rent over total funded cost. Only read when the price basis above says Yield.',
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
  writeResolvedInputs(ws, inputs);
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

  /*
   * What this file cannot defend, before anything it can.
   *
   * At the top of the Summary because a workbook is read from the top and forwarded
   * without being read at all. Every figure below is arithmetically sound and some of
   * them answer a question nobody asked — and the reader of a forwarded spreadsheet has
   * no advice panel, no cockpit and no way to ask.
   */
  if (results.unpriced.length > 0) {
    const warn = ws.getCell(`A${row}`);
    warn.value = 'THIS CASE IS NOT FULLY PRICED';
    for (let col = 1; col <= 4; col += 1) {
      const target = ws.getCell(row, col);
      target.font = { bold: true, size: 10, color: { argb: 'FFFFFFFF' } };
      target.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB42318' } };
    }
    row += 1;
    for (const line_ of results.unpriced) {
      ws.getCell(`A${row}`).value = line_.label;
      const where = ws.getCell(`B${row}`);
      where.value = 'not entered';
      where.font = { bold: true, color: { argb: 'FFB42318' } };
      const why = ws.getCell(`D${row}`);
      why.value = `${line_.consequence} Enter it on ${line_.stage}.`;
      why.font = { size: 9, italic: true, color: { argb: 'FFB42318' } };
      row += 1;
    }
    row += 1;
  }

  band('CAPITAL');
  line('Total funded cost', `CAPEX!C${refs.rowTotal}`, results.capex.total);
  line('Funded cost per MW of IT load', `CAPEX!C${refs.rowTotal}/Inputs!$B$6`, results.capex.usdPerMwIt);
  line('Debt funded', `CAPEX!C${refs.rowDebtFunded}`, results.debtFunded);
  line('Equity funded', `CAPEX!C${refs.rowEquityFunded}`, results.equityFunded);
  row += 1;

  band('RETURNS');
  // Linked, never typed: the cover is what gets quoted, and a typed headline
  // stays at the generation case while every sheet behind it moves (T3b).
  line('Project IRR', `Returns!C${refs.rowProjIrr}`, results.projectIrrWithTvPct ?? 'n/a', FMT.pct1, 'With terminal value.');
  line('Equity IRR', `Returns!C${refs.rowEqIrr}`, results.equityIrrWithTvPct ?? 'n/a', FMT.pct1);
  line('Project NPV at the discount rate', `Returns!C${refs.rowNpv}`, results.projectNpv ?? 'n/a');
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
  /*
   * A derived figure, so this one can say the words.
   *
   * Nothing in the workbook reads this cell, which is what makes text safe here where it
   * would be destructive in the input above. A zero in a "blended energy cost" cell is
   * indistinguishable from a measured zero the moment the file is emailed on, and that is
   * the exact failure this change exists to close.
   */
  if (results.blendedEnergyCostUsdPerKwh === null) {
    line('Blended energy cost', null, 'no tariff entered', FMT.text, 'unknown, not zero — see the Assumptions tariff');
  } else {
    line(
      'Blended energy cost',
      `IF(${refs.stabilised.energyMwh}<=0,0,${refs.stabilised.energyCost}/(${refs.stabilised.energyMwh}*1000))`,
      results.blendedEnergyCostUsdPerKwh,
      '0.000',
      'USD/kWh at stabilisation',
    );
  }
  row += 1;

  band('COOLING LOOPS');
  const th = results.architecture.thermal;
  line('Heat to liquid', null, th.liquidHeatKw / 1000, FMT.mw, 'MW on the TCS loop');
  line('Heat to air', null, th.airHeatKw / 1000, FMT.mw, 'MW on the CRAH loop');
  line('TCS flow', null, th.tcs.flowM3PerHour, FMT.num, 'm3/h to the cold plates');
  line('FWS flow, liquid side', null, th.fwsLiquid.flowM3PerHour, FMT.num, 'm3/h through the CDUs');
  line('FWS flow, air side', null, th.fwsAir.flowM3PerHour, FMT.num, 'm3/h through the CRAHs');
  // The ambient each COP is struck at, stated rather than implied: a COP cannot
  // be checked without the condition it was computed at, and it is not the design
  // day — it is the mean over the hours that loop's compressors actually run.
  line(
    'Compressor ambient, liquid side',
    null,
    th.liquidCompressorAmbientC,
    FMT.num2,
    `degC mean above the ${th.liquidFreeCooling.fullThresholdC.toFixed(0)} degC economiser threshold`,
  );
  line(
    'Compressor ambient, air side',
    null,
    th.airCompressorAmbientC,
    FMT.num2,
    `degC mean above the ${th.airFreeCooling.fullThresholdC.toFixed(0)} degC economiser threshold`,
  );
  line('Chiller COP, liquid side', null, th.liquidChillerCop, FMT.num2, 'at the ambient above');
  line('Chiller COP, air side', null, th.airChillerCop, FMT.num2, 'at the ambient above');
  line('Free cooling, DLC bank', null, th.liquidFreeCooling.effectiveHours, FMT.num, 'effective hours per year');
  line('  of which chillers fully off', null, th.liquidFreeCooling.fullHours, FMT.num, `below ${th.liquidFreeCooling.fullThresholdC.toFixed(0)} degC ambient`);
  line('  integrated economiser', null, th.liquidFreeCooling.partialHours, FMT.num, `to ${th.liquidFreeCooling.partialThresholdC.toFixed(0)} degC ambient`);
  line('  mechanical only', null, th.liquidFreeCooling.mechanicalHours, FMT.num);
  line('Free cooling, air bank', null, th.airFreeCooling.effectiveHours, FMT.num, 'effective hours per year');
  line('PUE, annual (drives the energy line)', null, th.indicativePue, FMT.num2, 'Derived from these loops and this climate; nothing is entered');
  line(PUE_DESIGN_DAY_LABEL, null, th.designDayPue, FMT.num2, 'Economiser contributing nothing — the peak the plant must carry');
  row += 1;

  band('AIR-SIDE DESIGN BASIS — DATA HALL FAN WALLS');
  /*
   * Reported, not linked, and the sheet says so.
   *
   * The equipment counts below are the engine's sizing written out, not formulas reading
   * the Inputs sheet. The four air-side inputs now appear on Inputs for a reviewer to
   * check what the counts were struck against, which invites the expectation that editing
   * one moves the counts — and it does not. Saying it in the sheet is the difference
   * between a documented snapshot and a workbook that looks broken.
   */
  line(
    'Basis of this block',
    null,
    'Reported from the model. Editing the air-side inputs recalculates in the app, not here.',
    FMT.text,
  );
  const air = results.architecture.airCooling;
  const fw = air.fanWalls;
  line('Distribution', null, AIR_DESIGN.distribution, FMT.text);
  line('Return', null, AIR_DESIGN.containment, FMT.text);
  line('Raised floor', null, AIR_DESIGN.raisedFloor ? 'Yes' : 'No', FMT.text);
  line('Redundancy', null, `${AIR_DESIGN.redundancyPerSide} on each of ${fw.sides} sides`, FMT.text);
  line('Air share of IT load', null, air.airShareOfItPct, FMT.pct1, '% of IT');
  line('Air load in the hall', null, air.dataHallAirLoadKw, FMT.num, 'kW');
  line('Air delivery capacity installed', null, air.dataHallAirCapacityKw, FMT.num, 'kW');
  line('Fan wall unit sensible capacity', null, fw.unitSensibleKw, FMT.num, 'kW each');
  line('Fan wall units required per side', null, fw.unitsPerSideRequired, FMT.num);
  line('Fan wall units installed per side', null, fw.unitsPerSideInstalled, FMT.num);
  line('Fan wall units installed in total', null, fw.totalUnits, FMT.num);
  line('Installed sensible capacity', null, fw.installedCapacityKw, FMT.num, 'kW');
  row += 1;

  /*
   * The electrical rooms, against a load that is not IT load. Reported separately because
   * it is separate plant on a separate duty, and because the heat is produced by the
   * electrical topology whatever the racks are cooled by.
   */
  band('AIR-SIDE DESIGN BASIS — ELECTRICAL ROOM CRAHs');
  const erc = air.electricalRoomCrahs;
  /*
   * A quantity that is not known is written as text, not as zero.
   *
   * A zero in a numeric cell is indistinguishable from a measured zero once the workbook
   * leaves this process, and a reader totalling the column would silently absorb it. The
   * word is awkward in a spreadsheet, which is the point: it has to be answered rather
   * than summed past.
   */
  const lineOrUnknown = (label: string, value: number | null, fmt: string, note?: string) =>
    value === null
      ? line(label, null, 'unknown — input not set', FMT.text, note)
      : line(label, null, value, fmt, note);

  lineOrUnknown('UPS conversion loss', air.upsLossKw, FMT.num, 'kW');
  lineOrUnknown('Switchgear and distribution loss', air.switchgearLossKw, FMT.num, 'kW');
  lineOrUnknown('Electrical room heat', air.electricalRoomHeatKw, FMT.num, 'kW');
  lineOrUnknown('CRAH sensible capacity', erc?.unitSensibleKw ?? null, FMT.num, 'kW each');
  lineOrUnknown('CRAHs required', erc?.unitsPerSideRequired ?? null, FMT.num);
  lineOrUnknown('CRAHs installed', erc?.totalUnits ?? null, FMT.num);
  line(
    'Rejected by',
    null,
    air.electricalRoomsOnCentralPlant ? 'Central chilled water plant' : 'Dedicated DX',
    FMT.text,
  );
  lineOrUnknown('Central plant rejection duty', air.centralRejectionKw, FMT.num, 'kW');
  row += 1;

  band('ENGINEERING');
  const a = results.architecture;
  line('Facility load at design PUE', null, a.facilityLoadMw, FMT.mw, 'MW');
  line('UPS capacity installed', null, a.upsCapacityMw, FMT.mw, 'MW');
  line('Standby generation installed', null, a.gensetCapacityMw, FMT.mw, 'MW');
  lineOrUnknown('Heat rejection', a.coolingLoadTons, FMT.num, 'refrigeration tons');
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
          check.status === 'pass'
            ? 'FF12614E'
            : check.status === 'warn'
              ? 'FFB66D1F'
              : // Grey, not red: an untested check is not a failing one.
                check.status === 'untestable'
                ? 'FF6B7280'
                : 'FF8D372E',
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
    'Inputs!B4:B61 are the only hard-coded assumptions. Every schedule is formula-driven from them.',
    'Prices, tariffs, escalations, cost basis, gearing, rate, tenor, tax, exit year and multiple all recalculate live.',
    'Three values are fixed at generation because they change the shape of the grid rather than a number: the number of phase rows, the model horizon (column count), and the average drawdown period used for interest during construction. Change those in the app and export again.',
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
    ['OPEX', 'Energy, staff, FM, security, land lease, maintenance, insurance, water, carbon, management fee and overhead'],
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

/**
 * The resolved copies of the seven inputs a sensitivity grid can vary.
 *
 * Each returns the entered value unless the matching override on the Sensitivity
 * sheet holds one, and every schedule reads these rather than the typed cells.
 * Excel substitutes a data table's inputs only into cells on the table's own
 * sheet, so the overrides have to live on Sensitivity; this is the wire back.
 *
 * In a downloaded file every override is blank, so each of these equals the cell
 * it copies and the workbook behaves exactly as if they were not here. They hold
 * a value only for the instant Excel is computing one grid cell.
 */
const RESOLVED_INPUTS: Array<{
  axis: OverrideAxis;
  row: number;
  label: string;
  unit: string;
  fmt: string;
  entered: string;
  value: (i: ModelInputs) => number;
}> = [
  { axis: 'lease-price', row: 101, label: 'Contract price in use', unit: 'USD/kW/mo', fmt: FMT.usd2, entered: IN.priceUsdPerKwMonthEntered, value: (i) => i.commercial.priceUsdPerKwMonth ?? 0 },
  { axis: 'yield-on-cost', row: 102, label: 'Target yield on cost in use', unit: '%', fmt: FMT.pct2, entered: IN.targetYieldOnCostPctEntered, value: (i) => i.commercial.targetYieldOnCostPct },
  { axis: 'lease-term', row: 103, label: 'Lease term in use', unit: 'years', fmt: FMT.num, entered: IN.leaseTermYearsEntered, value: (i) => i.commercial.leaseTermYears },
  { axis: 'capex-index', row: 104, label: 'Regional cost index in use', unit: 'x', fmt: FMT.num2, entered: IN.regionalCostIndexEntered, value: (i) => i.cost.regionalCostIndex },
  { axis: 'interest-rate', row: 105, label: 'Interest rate in use', unit: '%/yr', fmt: FMT.pct2, entered: IN.interestRatePctEntered, value: (i) => i.finance.interestRatePct },
  { axis: 'exit-multiple', row: 106, label: 'Exit EBITDA multiple in use', unit: 'x', fmt: FMT.ratio, entered: IN.exitEbitdaMultipleEntered, value: (i) => i.finance.exitEbitdaMultiple },
  { axis: 'gearing', row: 107, label: 'Gearing in use', unit: '% of cost', fmt: FMT.pct1, entered: IN.gearingPctEntered, value: (i) => i.finance.gearingPct },
];

function writeResolvedInputs(ws: Worksheet, inputs: ModelInputs): void {
  for (const spec of RESOLVED_INPUTS) {
    const cell = `Sensitivity!${overrideCell(spec.axis)}`;
    const target = ws.getCell(`B${spec.row}`);
    target.value = {
      formula: `IF(${cell}="",${spec.entered},${cell})`,
      result: spec.value(inputs),
    } as ExcelJS.CellFormulaValue;
    target.numFmt = spec.fmt;
    target.font = { bold: true, color: { argb: 'FF7A8794' } };
  }
}

export async function workbookToBlob(wb: ExcelJS.Workbook): Promise<Blob> {
  // Through workbookToBuffer, never wb.xlsx.writeBuffer directly: that is where
  // the sensitivity data tables are written into the file, and a grid that
  // skipped it would reach the user as a block of dead numbers.
  const buffer = await workbookToBuffer(wb);
  return new Blob([buffer], {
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
export { SHEET_NAMES } from './sheets.js';
