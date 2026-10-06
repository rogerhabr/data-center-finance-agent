/**
 * Model-integrity checks over a saved case's published results.
 *
 * The financial-analysis plugin's audit-xls skill runs, for any integrated
 * model, a fixed battery before anyone reads the narrative: sources equal uses,
 * cash ties out, the debt schedule rolls forward, tax is consistent with
 * taxable profit, terminal value is not the whole answer. These are the
 * project-finance versions of those tests, run on the engine's own published
 * numbers. They are identities, not re-derivations: each one should hold to
 * the cent whatever the inputs, so a failure means the engine (or a stale
 * save) is wrong, not that the case is aggressive.
 *
 * Self-contained on purpose. Serverless functions here are ESM and the engine's
 * extensionless imports do not resolve at runtime, so this reads the stored
 * JSON structurally rather than importing engine types.
 */

export type IntegrityStatus = 'pass' | 'warn' | 'fail';

export interface IntegrityResult {
  id: string;
  label: string;
  status: IntegrityStatus;
  /** Largest absolute gap found, in the check's own unit. */
  gap: number;
  detail: string;
}

interface Period {
  year: number;
  revenue: number;
  opexTotal: number;
  ebitda: number;
  ebt: number;
  tax: number;
  sustainingCapex: number;
  workingCapitalOutflow: number;
  cfads: number;
  capex: number;
  debtDrawn: number;
  debtBalance: number;
  principal: number;
  interest: number;
  debtService: number;
  financingFees: number;
  equityInjection: number;
  equityCashFlow: number;
  dsraBalance: number;
  dsraTarget: number;
  dsraMovement: number;
}

export interface StoredResults {
  periods: Period[];
  capex: { total: number };
  debtFunded: number;
  equityFunded: number;
  exitEquityValue: number;
  exitEnterpriseValuePostTax: number;
  equityIrrWithTvPct: number | null;
  projectIrrWithTvPct: number | null;
}

export interface StoredInputs {
  finance: { taxRatePct: number; exitYear: number; debtTenorYears: number; gearingPct: number };
}

const USD_TOL = 1;

function maxGap(values: number[]): number {
  return values.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
}

function fmtUsd(v: number): string {
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

export function isStoredResults(value: unknown): value is StoredResults {
  const r = value as StoredResults | null;
  return !!r && Array.isArray(r.periods) && r.periods.length > 0 && typeof r.capex?.total === 'number';
}

export function runIntegrity(inputs: StoredInputs, r: StoredResults): IntegrityResult[] {
  const out: IntegrityResult[] = [];
  const P = r.periods;
  const identity = (id: string, label: string, gaps: number[], what: string) => {
    const gap = maxGap(gaps);
    out.push({
      id,
      label,
      status: gap <= USD_TOL ? 'pass' : 'fail',
      gap,
      detail: gap <= USD_TOL ? `${what} holds in every year.` : `${what} breaks by up to ${fmtUsd(gap)}.`,
    });
  };

  // Sources and uses.
  const drawn = P.reduce((a, p) => a + p.capex, 0);
  identity('uses-drawn', 'Funded cost is drawn exactly once', [drawn - r.capex.total], 'Sum of capex drawn = total funded cost');
  identity(
    'sources-uses',
    'Sources equal uses',
    [r.debtFunded + r.equityFunded - r.capex.total, P.reduce((a, p) => a + p.debtDrawn, 0) - r.debtFunded],
    'Debt + equity = funded cost, and debt drawn = debt funded',
  );
  identity(
    'equity-injection',
    'Equity funds what debt does not',
    P.map((p) => p.equityInjection - (p.capex - p.debtDrawn)),
    'Equity injected = capex − debt drawn',
  );

  // Debt roll-forward.
  let prev = 0;
  const roll = P.map((p) => {
    const gap = prev + p.debtDrawn - p.principal - p.debtBalance;
    prev = p.debtBalance;
    return gap;
  });
  identity('debt-rollforward', 'Debt schedule rolls forward', roll, 'Opening + drawn − principal = closing');
  identity(
    'debt-service',
    'Debt service is interest plus principal',
    P.map((p) => p.debtService - p.interest - p.principal),
    'Debt service = interest + principal',
  );
  const tenorEnd = P.findIndex((p, i) => i > 0 && p.debtBalance <= USD_TOL && P[i - 1].debtBalance > USD_TOL);
  const exitYear = Math.round(inputs.finance.exitYear);
  const last = P[P.length - 1];
  if (r.debtFunded > USD_TOL) {
    const settledBySale = exitYear >= 1 && exitYear <= P.length;
    const repaid = tenorEnd >= 0 || last.debtBalance <= USD_TOL;
    out.push({
      id: 'debt-repaid',
      label: 'Debt is repaid or settled',
      status: repaid || settledBySale ? 'pass' : 'fail',
      gap: repaid ? 0 : last.debtBalance,
      detail: repaid
        ? `Fully repaid by year ${tenorEnd >= 0 ? P[tenorEnd].year : last.year}.`
        : settledBySale
          ? `Balance outstanding at the year-${exitYear} exit is settled out of sale proceeds.`
          : `${fmtUsd(last.debtBalance)} still outstanding at the horizon with no exit to settle it.`,
    });
  }

  // Cash waterfall.
  identity('ebitda', 'EBITDA ties to revenue less cost', P.map((p) => p.ebitda - (p.revenue - p.opexTotal)), 'EBITDA = revenue − operating cost');
  identity(
    'cfads',
    'CFADS ties to EBITDA',
    P.map((p) => p.cfads - (p.ebitda - p.tax - p.sustainingCapex - p.workingCapitalOutflow)),
    'CFADS = EBITDA − tax − sustaining capex − working capital',
  );
  identity(
    'equity-cash',
    'Equity cash flow ties to the waterfall',
    P.map(
      (p) =>
        p.equityCashFlow -
        (-p.equityInjection + p.cfads - p.debtService - p.financingFees - p.dsraMovement),
    ),
    'Equity cash = −injection + CFADS − debt service − fees − reserve movement',
  );

  // Tax: never negative, never above the statutory charge on profit before tax.
  const rate = inputs.finance.taxRatePct / 100;
  const taxGaps = P.map((p) => Math.max(0, -p.tax, p.tax - rate * Math.max(0, p.ebt)));
  identity('tax', 'Tax is consistent with profit', taxGaps, '0 ≤ tax ≤ rate × max(0, profit before tax)');

  // Reserve: never negative, never above target.
  const dsraGaps = P.map((p) => Math.max(0, -p.dsraBalance, p.dsraBalance - p.dsraTarget));
  identity('dsra', 'Debt service reserve stays within target', dsraGaps, '0 ≤ reserve ≤ required balance');

  // Terminal value dominance — the audit-xls yellow flag at 75%.
  if (exitYear >= 1 && r.exitEquityValue > 0) {
    const operating = P.slice(0, exitYear).reduce((a, p) => a + Math.max(0, p.equityCashFlow), 0);
    const share = r.exitEquityValue / (operating + r.exitEquityValue);
    out.push({
      id: 'tv-dominance',
      label: 'Return does not rest on the exit alone',
      status: share > 0.75 ? 'warn' : 'pass',
      gap: share,
      detail: `Exit proceeds are ${(share * 100).toFixed(1)}% of equity inflows to year ${exitYear}${share > 0.75 ? ' — the return is mostly a bet on the exit multiple' : ''}.`,
    });
  }

  // A return that cannot be computed is a finding, not a blank.
  if (r.equityIrrWithTvPct === null) {
    out.push({
      id: 'irr-defined',
      label: 'Equity return is defined',
      status: 'warn',
      gap: 0,
      detail: 'No equity IRR exists: equity never recovers its capital on these cash flows.',
    });
  }
  return out;
}
