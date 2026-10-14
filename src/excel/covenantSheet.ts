import type { ModelInputs, ModelResults } from '../engine/types';
import {
  COVENANT_EPSILON_RELATIVE,
  runFinancing,
  type Criterion,
} from '../engine/financing';
import { FMT, IN, colLetter, yearCol } from './cells';

/** The row every schedule writes its model-year numbers on. */
const HEADER_ROW = 4;

/**
 * The covenant sheet, computed entirely in Excel.
 *
 * Every figure here is a formula reaching back into the Debt and Cashflow
 * schedules — not one is a number this build worked out and pasted. That is the
 * whole point of the sheet: a credit committee changes the interest rate on
 * Inputs and watches every cover ratio, every threshold test and the verdict
 * move with it, rather than being handed a table that was true once.
 *
 * LLCR and PLCR are the two that make this awkward, because each is the present
 * value of a window that ends somewhere the sheet has to work out for itself.
 * They are done with two helper rows that zero the cash outside each window, so
 * a plain `NPV` over a fixed range is exact: beyond maturity the loan-life row
 * is zero and contributes nothing, and past the exit the project-life row is
 * zero too. No range arithmetic, and every step of it visible on the sheet.
 */

/** Rows on other sheets this one reads. All of them, so nothing is re-derived. */
export interface CovenantSource {
  cfadsRow: number;
  debtServiceRow: number;
  interestRow: number;
  dscrRow: number;
  dsraBalanceRow: number;
  debtOpeningRow: number;
  debtDrawRow: number;
  debtClosingRow: number;
  debtPrincipalRow: number;
  /** EBITDA on the Cashflow sheet, for the leverage measure. */
  ebitdaRow: number;
  /** Returns-sheet rows for the two figures already struck there. */
  equityIrrWithTvRow: number;
  developmentYieldRow: number;
  /** CAPEX-sheet rows: the funded cost the gearing is measured on. */
  debtFundedRow: number;
  totalFundedRow: number;
  /** First year the covenant is tested from, so lease-up is not judged. */
  stabilisedYear: number;
}

interface Schedule {
  /** Writes the title and, crucially, the MODEL YEAR row the formulas read. */
  header(title: string, subtitle: string): void;
  section(label: string): number;
  blank(count?: number): void;
  scalar(
    label: string,
    unit: string,
    formula: string | null,
    value: number | string,
    opts?: { fmt?: string; bold?: boolean; note?: string },
  ): number;
  series(
    label: string,
    unit: string,
    formula: ((year: number) => string) | null,
    value: (year: number) => number | string,
    opts?: { fmt?: string; bold?: boolean; total?: boolean },
  ): number;
}

export function buildCovenantSheet(
  sheet: Schedule,
  inputs: ModelInputs,
  results: ModelResults,
  src: CovenantSource,
): void {
  // Not decoration. The year numbers this writes on row 4 are what the window
  // tests below compare against, and without them every `year > maturity` test
  // reads a blank as zero and never fires — so LLCR went on being computed for
  // years that had no cash left in them.
  sheet.header(
    'COVENANTS — every cover ratio, leverage test and criterion',
    'Computed here from the Debt and Cashflow schedules, not pasted. Change any assumption on Inputs and every test below moves with it.',
  );

  const position = runFinancing(inputs, results);
  const horizon = results.periods.length;
  const last = yearCol(horizon);
  const cover = position.cover;
  const at = (y: number) => cover[y - 1];

  const CF = (row: number, y: number) => `Cashflow!${yearCol(y)}${row}`;
  const DEBT = (row: number, y: number) => `Debt!${yearCol(y)}${row}`;
  const range = (row: number, from: number) => `${yearCol(from)}${row}:${last}${row}`;

  // ------------------------------------------------------------- the window
  sheet.section('THE WINDOW EVERY COVER RATIO IS MEASURED OVER');

  const rowProjectEnd = sheet.scalar(
    'Project ends in year',
    'year',
    `IF(AND(${IN.exitYear}>=1,${IN.exitYear}<=${IN.horizonYears}),${IN.exitYear},${IN.horizonYears})`,
    position.projectEndYear,
    {
      fmt: FMT.num,
      note: 'The exit if there is one, otherwise the horizon. Nothing is earned after it.',
    },
  );

  /**
   * Counted rather than looked up: the facility is outstanding from year one
   * until it is not, so the count of years carrying a balance is the year it
   * clears. A MATCH would break the moment a year of zero draw appeared.
   *
   * Counted over the closing balance **or** the year's debt service, which is
   * what that reasoning is actually true of.
   *
   * Two corrections, both found by recalculating the sheet against the engine.
   * It used to count the opening balance, which is zero in year one because
   * nothing is brought forward into it, so the count started a year late. And
   * counting a balance alone misses the final year of the loan, where the
   * closing balance is zero precisely because the last payment cleared it —
   * that year is still a year of the facility, and the engine's maturity index
   * includes it. Together they left the sheet a year short whenever the loan
   * cleared before the horizon, which then gated the loan-life cash test and
   * every ratio drawn from it.
   *
   * And it is a MAX over the model-year row rather than a count, because a count
   * equals the last year only while the condition runs unbroken from year one.
   * A facility that draws late leaves early years with neither a balance nor a
   * payment, and the count then falls short by however many of those there were.
   * Taking the largest model year that carries either is the engine's own
   * definition written out.
   */
  const rowScheduledMaturity = sheet.scalar(
    'Debt schedule would clear in year',
    'year',
    `SUMPRODUCT(MAX(((Debt!${range(src.debtClosingRow, 1)}>0)+` +
      `(Cashflow!${range(src.debtServiceRow, 1)}>0)>0)*${range(4, 1)}))`,
    position.scheduledMaturityYear,
    {
      fmt: FMT.num,
      note: 'On the amortisation schedule alone, taking no view on whether the project lasts that long.',
    },
  );

  const rowMaturity = sheet.scalar(
    'Debt is actually repaid in year',
    'year',
    `MIN(C${rowScheduledMaturity},C${rowProjectEnd})`,
    position.loanMaturityYear,
    {
      fmt: FMT.num,
      bold: true,
      note: 'A facility whose schedule outlives the project is cleared by the sale, so that is when the lender is repaid.',
    },
  );

  sheet.blank();

  // --------------------------------------------------------- the cover series
  sheet.section('COVER, YEAR BY YEAR');

  const rowCfads = sheet.series(
    'Cash available for debt service',
    'USD',
    (y) => CF(src.cfadsRow, y),
    (y) => at(y).cfads,
  );

  /**
   * Debt outstanding for the year, as the cover ratios below measure it.
   *
   * The formula used to be a plain `Debt!<col><opening>`, which is the balance
   * *before* the year's drawdown. The cached figure beside it was the engine's
   * `openingDebt`, which for year 1 alone adds that drawdown back. So the two
   * disagreed on every case: the app showed the drawn facility and the
   * recalculated workbook showed nothing, and it propagated into the loan-life
   * cash test, LLCR, minimum LLCR, LLCR at close and the breach count.
   *
   * The formula now expresses what the engine computes. For year 1 that is
   * opening plus drawdown; for later years the opening balance already is the
   * previous close, so nothing changes there.
   *
   * **The underlying inconsistency is not fixed here and is not mine to fix.**
   * `openingDebt` documents itself as "last year's close" and then special-cases
   * year 1 to include that year's drawdown, so the engine uses two definitions
   * of one quantity. Without the special case a first-year LLCR would divide by
   * zero and be correctly suppressed by the guard; with it, year 1 reports a
   * ratio. Which behaviour is wanted is a covenant-modelling decision. What is
   * not a decision is that the two implementations must agree, which is what
   * this change restores.
   */
  const rowOpening = sheet.series(
    'Debt outstanding at the start of the year',
    'USD',
    // Follows the case's own choice of denominator, so the sheet and the engine
    // are never expressing two different covenant definitions at once.
    (y) =>
      y === 1 && inputs.finance.coverDenominator === 'includingDrawdown'
        ? `${DEBT(src.debtOpeningRow, y)}+${DEBT(src.debtDrawRow, y)}`
        : DEBT(src.debtOpeningRow, y),
    // The engine's own figure, not a second derivation of it.
    (y) => cover[y - 1].opening,
  );

  const rowInterest = sheet.series(
    'Interest',
    'USD',
    (y) => CF(src.interestRow, y),
    (y) => results.periods[y - 1].interest,
  );

  const rowDscr = sheet.series(
    'DSCR',
    'x',
    (y) => CF(src.dscrRow, y),
    (y) => at(y).dscr ?? '',
    { fmt: FMT.ratio },
  );

  const rowIcr = sheet.series(
    'ICR — cash over interest alone',
    'x',
    (y) => `IF(${yearCol(y)}${rowInterest}<=0,"",${yearCol(y)}${rowCfads}/${yearCol(y)}${rowInterest})`,
    (y) => at(y).icr ?? '',
    { fmt: FMT.ratio },
  );

  sheet.blank();
  sheet.section('THE TWO WINDOWS, AS CASH ROWS — SO NPV OVER A FIXED RANGE IS EXACT');

  /**
   * Inside the loan life means inside the window, not "had a balance that year".
   *
   * The formula also required the year's opening balance to be positive, which
   * the cached figure beside it did not. Those are different questions: a year
   * can sit inside the loan life with nothing brought forward into it — year one
   * under the market cover basis is exactly that, since the facility has not
   * drawn yet. The extra condition zeroed that year's cash, and because this row
   * is the NPV range the loan-life ratio is struck over, it moved LLCR for every
   * year as well.
   */
  const rowLoanLifeCash = sheet.series(
    'Cash inside the loan life',
    'USD',
    (y) =>
      `IF(${yearCol(y)}$${HEADER_ROW}<=C${rowMaturity},${yearCol(y)}${rowCfads},0)`,
    (y) => (y <= position.loanMaturityYear ? at(y).cfads : 0),
  );

  const rowProjectLifeCash = sheet.series(
    'Cash inside the project life',
    'USD',
    (y) => `IF(${yearCol(y)}$${HEADER_ROW}<=C${rowProjectEnd},${yearCol(y)}${rowCfads},0)`,
    (y) => (y <= position.projectEndYear ? at(y).cfads : 0),
  );

  sheet.blank();

  const rowLlcr = sheet.series(
    'LLCR — loan life cover',
    'x',
    (y) =>
      `IF(OR(${yearCol(y)}${rowOpening}<=0,${yearCol(y)}$${HEADER_ROW}>C${rowMaturity}),"",` +
      `(NPV(${pctOf(IN.interestRatePct)},${range(rowLoanLifeCash, y)})` +
      `${y > 1 ? `+Cashflow!${yearCol(y - 1)}${src.dsraBalanceRow}` : ''})` +
      `/${yearCol(y)}${rowOpening})`,
    (y) => at(y).llcr ?? '',
    { fmt: FMT.ratio },
  );

  const rowPlcr = sheet.series(
    'PLCR — project life cover',
    'x',
    (y) =>
      `IF(OR(${yearCol(y)}${rowOpening}<=0,${yearCol(y)}$${HEADER_ROW}>C${rowProjectEnd}),"",` +
      `(NPV(${pctOf(IN.interestRatePct)},${range(rowProjectLifeCash, y)})` +
      `${y > 1 ? `+Cashflow!${yearCol(y - 1)}${src.dsraBalanceRow}` : ''})` +
      `/${yearCol(y)}${rowOpening})`,
    (y) => at(y).plcr ?? '',
    { fmt: FMT.ratio },
  );

  // Only the years a covenant is actually written against. The lease-up carries
  // full debt service against a half-let building, which is a real cash profile
  // and not a breach of anything.
  const rowTested = sheet.series(
    'DSCR in the tested years',
    'x',
    (y) =>
      // And only the years held: after a sale the building is the buyer's, and the
      // engine's stabilised minimum stops at the project end for the same reason.
      `IF(AND(${yearCol(y)}${rowCfads}<>"",Cashflow!${yearCol(y)}${src.debtServiceRow}>0,${yearCol(y)}$${HEADER_ROW}>=${src.stabilisedYear},${yearCol(y)}$${HEADER_ROW}<=C${rowProjectEnd}),${yearCol(y)}${rowDscr},"")`,
    (y) => {
      const p = results.periods[y - 1];
      return p.debtService > 0 && p.year >= src.stabilisedYear && p.year <= position.projectEndYear ? (at(y).dscr ?? '') : '';
    },
    { fmt: FMT.ratio },
  );

  sheet.blank();

  // ------------------------------------------------------------- the measures
  sheet.section('WHAT THE STRUCTURE MEASURES');

  const measures = {
    minDscr: sheet.scalar(
      'Minimum DSCR, stabilised',
      'x',
      `IF(COUNT(${range(rowTested, 1)})=0,"",MIN(${range(rowTested, 1)}))`,
      results.minDscrStabilised ?? '',
      { fmt: FMT.ratio },
    ),
    minIcr: sheet.scalar(
      'Minimum ICR',
      'x',
      `IF(COUNT(${range(rowIcr, 1)})=0,"",MIN(${range(rowIcr, 1)}))`,
      position.minIcr ?? '',
      { fmt: FMT.ratio },
    ),
    minLlcr: sheet.scalar(
      'Minimum LLCR',
      'x',
      `IF(COUNT(${range(rowLlcr, 1)})=0,"",MIN(${range(rowLlcr, 1)}))`,
      position.minLlcr ?? '',
      { fmt: FMT.ratio },
    ),
    llcrClose: sheet.scalar(
      'LLCR at close',
      'x',
      `IF(COUNT(${range(rowLlcr, 1)})=0,"",INDEX(${range(rowLlcr, 1)},1,MATCH(TRUE,INDEX(${range(rowLlcr, 1)}<>"",0),0)))`,
      position.llcrAtClose ?? '',
      { fmt: FMT.ratio, note: 'The first year the facility is outstanding, which is the figure a term sheet quotes.' },
    ),
    minPlcr: sheet.scalar(
      'Minimum PLCR',
      'x',
      `IF(COUNT(${range(rowPlcr, 1)})=0,"",MIN(${range(rowPlcr, 1)}))`,
      position.minPlcr ?? '',
      { fmt: FMT.ratio },
    ),
    gearing: sheet.scalar(
      'Gearing achieved',
      '%',
      `IF(CAPEX!C${src.totalFundedRow}<=0,"",CAPEX!C${src.debtFundedRow}/CAPEX!C${src.totalFundedRow}*100)`,
      position.gearingAchievedPct,
      { fmt: FMT.pct1, note: 'On funded cost as drawn, so capitalised interest and the fee are inside it.' },
    ),
    // Struck here rather than read off Returns, which does not carry it. Peak
    // gross debt over the stabilised year's contracted earnings.
    debtToEbitda: sheet.scalar(
      'Peak debt / EBITDA',
      'x',
      `IF(Cashflow!${yearCol(src.stabilisedYear)}${src.ebitdaRow}<=0,"",` +
        `MAX(Debt!${range(src.debtClosingRow, 1)})/Cashflow!${yearCol(src.stabilisedYear)}${src.ebitdaRow})`,
      results.peakDebtToEbitda ?? '',
      { fmt: FMT.ratio },
    ),
    tail: sheet.scalar(
      'Reserve tail',
      'years',
      `MAX(0,C${rowProjectEnd}-C${rowScheduledMaturity})`,
      position.reserveTailYears,
      {
        fmt: FMT.num2,
        note: 'Measured on the schedule, not on the sale: a facility that only clears because the asset was sold has no tail.',
      },
    ),
    wal: sheet.scalar(
      'Weighted average debt life',
      'years',
      `IF(SUM(Debt!${range(src.debtPrincipalRow, 1)})<=0,"",` +
        `SUMPRODUCT(Debt!${range(src.debtPrincipalRow, 1)},$C$${HEADER_ROW}:$${last}$${HEADER_ROW})/SUM(Debt!${range(src.debtPrincipalRow, 1)}))`,
      position.weightedAverageLifeYears ?? '',
      { fmt: FMT.num2 },
    ),
    equityIrr: sheet.scalar(
      'Equity IRR, with terminal value',
      '%',
      `Returns!C${src.equityIrrWithTvRow}`,
      results.equityIrrWithTvPct ?? '',
      { fmt: FMT.pct1 },
    ),
    devYield: sheet.scalar(
      'Development yield on cost',
      '%',
      `Returns!C${src.developmentYieldRow}`,
      results.developmentYieldPct,
      { fmt: FMT.pct1 },
    ),
  };

  sheet.blank();

  // ------------------------------------------------------------ the verdict
  sheet.section('AGAINST THE THRESHOLDS — EVERY TEST A FORMULA');

  /** Cell on this sheet holding the measured figure, per criterion. */
  const valueCell: Record<string, number> = {
    'dscr-covenant': measures.minDscr,
    'dscr-lockup': measures.minDscr,
    icr: measures.minIcr,
    llcr: measures.minLlcr,
    plcr: measures.minPlcr,
    gearing: measures.gearing,
    'debt-to-ebitda': measures.debtToEbitda,
    'reserve-tail': measures.tail,
    'debt-life': measures.wal,
    'equity-irr': measures.equityIrr,
    'development-yield': measures.devYield,
  };

  /** Inputs cell holding the threshold, per criterion. */
  const thresholdCell: Record<string, string> = {
    'dscr-covenant': IN.dscrCovenant,
    'dscr-lockup': IN.lockupDscr,
    icr: IN.minIcr,
    llcr: IN.minLlcr,
    plcr: IN.minPlcr,
    gearing: IN.maxGearingPct,
    'debt-to-ebitda': IN.maxDebtToEbitda,
    'reserve-tail': IN.minReserveTailYears,
    'debt-life': IN.maxWeightedAverageLifeYears,
    'equity-irr': IN.minEquityIrrPct,
    'development-yield': IN.minDevelopmentYieldPct,
  };

  const verdictRows: number[] = [];
  for (const criterion of position.criteria) {
    const v = valueCell[criterion.id];
    const t = thresholdCell[criterion.id];
    if (v === undefined || t === undefined) continue;
    verdictRows.push(writeTest(sheet, criterion, `C${v}`, t));
  }

  sheet.blank();
  const failing = position.criteria.filter((x) => x.status === 'fail').length;
  if (verdictRows.length > 0) {
    // Counts the verdict cells it just wrote, rather than being told the answer:
    // change a threshold on Inputs and this follows with everything else.
    const first = verdictRows[0];
    const lastRow = verdictRows[verdictRows.length - 1];
    sheet.scalar(
      'Criteria breached',
      'count',
      `COUNTIF($C$${first}:$C$${lastRow},"BREACH")`,
      failing,
      { fmt: FMT.num, bold: true },
    );
    sheet.scalar(
      'Verdict',
      'text',
      `IF(COUNTIF($C$${first}:$C$${lastRow},"BREACH")=0,"Every criterion clears",` +
        `COUNTIF($C$${first}:$C$${lastRow},"BREACH")&" criteria breached")`,
      failing === 0 ? 'Every criterion clears' : `${failing} criteria breached`,
      { fmt: FMT.text, bold: true },
    );
  }
}

/** A percentage cell read as a rate, the convention the rest of the workbook uses. */
function pctOf(cell: string): string {
  return `${cell}/100`;
}

function writeTest(
  sheet: Schedule,
  criterion: Criterion,
  value: string,
  threshold: string,
): number {
  // The same relative tolerance the engine judges on. Without it a ratio sitting
  // exactly on its threshold read BREACH here and Clears in the app, and the
  // breach count differed by one.
  const comparison = criterion.sense === 'min' ? '>=' : '<=';
  // Written as a plain decimal, not 1e-9: a formula string is parsed by whatever
  // opens the file, and exponent notation is not worth relying on there.
  const eps = COVENANT_EPSILON_RELATIVE.toFixed(12);
  const tolerant =
    criterion.sense === 'min'
      ? `${threshold}*(1-${eps})`
      : `${threshold}*(1+${eps})`;
  const shown: string =
    criterion.unit === '%'
      ? `${criterion.threshold.toFixed(1)}%`
      : criterion.unit === 'years'
        ? `${criterion.threshold.toFixed(1)} years`
        : `${criterion.threshold.toFixed(2)}x`;
  return sheet.scalar(
    // The threshold goes in the label, not only the note. Two rows called
    // "Gearing achieved" — one the measure, one the test — is a sheet a reader
    // has to work out rather than read.
    `${criterion.label} — ${criterion.sense === 'min' ? 'floor' : 'ceiling'} ${shown}`,
    criterion.unit,
    // Guarded on ISNUMBER, not on `=""`.
    //
    // The measure cells above return the text "n/a" when a figure does not
    // solve — an equity IRR on a series that never turns, for one. A text value
    // sorts above every number in a spreadsheet, so `"n/a">=15` is TRUE and the
    // row read **Clears** against its floor: a case with no computable return
    // showed as clearing its hurdle. ISNUMBER covers the empty string, the text
    // and an error value in one test.
    //
    // The threshold is guarded too, because `judge` treats a non-positive
    // threshold as no covenant at all, and without this the sheet tested against
    // zero and called a negative measure a breach.
    `IF(OR(NOT(ISNUMBER(${value})),${threshold}<=0),"n/a",` +
      `IF(${value}${comparison}${tolerant},"Clears","BREACH"))`,
    criterion.status === 'n/a' ? 'n/a' : criterion.status === 'fail' ? 'BREACH' : 'Clears',
    {
      fmt: FMT.text,
      // The threshold as a number, from the cell the test actually reads. The
      // address is in the formula for anyone auditing it; a reader wants the
      // figure.
      note: `${criterion.sense === 'min' ? 'Floor' : 'Ceiling'} ${shown}, from ${threshold.replace('Inputs!', 'Inputs ').replace(/\$/g, '')} · ${criterion.basis}`,
    },
  );
}

/** Column letter helper re-exported for the workbook writer. */
export { colLetter };
