import { exitModelYear } from '../../src/engine/exit.js';
import type { ModelInputs } from '../../src/engine/types.js';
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
  /** Absent on saves made before the lock-up trapped cash. */
  lockupMovement?: number;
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
  technical?: { constructionMonths: number; phases: number; phaseSpacingMonths: number; horizonYears?: number };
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

  // Sources and uses. Only an identity when the horizon contains the build: a
  // horizon that ends mid-construction never draws the rest, and that is a
  // condition of the case (found by fuzzing, 3 of 300 seeds), not broken maths.
  const t = inputs.technical;
  const finalCodMonth = t
    ? Math.max(0, t.constructionMonths) + (Math.max(1, t.phases) - 1) * Math.max(0, t.phaseSpacingMonths)
    : 0;
  const buildYears = Math.ceil(finalCodMonth / 12);
  const drawn = P.reduce((a, p) => a + p.capex, 0);
  if (buildYears > P.length) {
    out.push({
      id: 'horizon-covers-build',
      label: 'Model horizon contains the build',
      status: 'fail',
      gap: r.capex.total - drawn,
      detail:
        `The last phase completes in year ${buildYears} but the model stops at year ${P.length}: ` +
        `${fmtUsd(r.capex.total - drawn)} of funded cost is never drawn and no operating year follows completion, ` +
        `so every return and cover ratio describes an unfinished asset.`,
    });
  } else {
    identity('uses-drawn', 'Funded cost is drawn exactly once', [drawn - r.capex.total], 'Sum of capex drawn = total funded cost');
    identity(
      'sources-uses',
      'Sources equal uses',
      [r.debtFunded + r.equityFunded - r.capex.total],
      'Debt + equity = funded cost',
    );
  }
  identity(
    'debt-drawn',
    'Debt drawn is debt funded',
    [P.reduce((a, p) => a + p.debtDrawn, 0) - r.debtFunded],
    'Sum of debt drawn = debt funded',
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
  // A model-year index into the periods. The exit is entered from first go-live and placed
  // in model years by the engine's own derivation, so this cannot drift from the run.
  const exitYear = exitModelYear({
    finance: { exitYear: inputs.finance.exitYear } as ModelInputs['finance'],
    technical: { constructionMonths: inputs.technical?.constructionMonths ?? 0, horizonYears: P.length } as ModelInputs['technical'],
  });
  const last = P[P.length - 1];
  if (r.debtFunded > USD_TOL) {
    const settledBySale = exitYear >= 1 && exitYear <= P.length;
    const repaid = last.debtBalance <= USD_TOL;
    const repaidYear = P.find((_p, i) => i > 0 && P.slice(i).every((q) => q.debtBalance <= USD_TOL))?.year;
    // Held to a horizon shorter than the tenor, the equity return never pays
    // back what is still owed — so it is overstated by that balance. A real
    // condition of the case (fuzzing found it in about 2 seeds in 3), not an
    // arithmetic break, hence warn rather than fail.
    out.push({
      id: 'debt-repaid',
      label: 'Debt is repaid or settled',
      status: repaid || settledBySale ? 'pass' : 'warn',
      gap: repaid || settledBySale ? 0 : last.debtBalance,
      detail: repaid
        ? `Fully repaid by year ${repaidYear ?? last.year}.`
        : settledBySale
          ? `Balance outstanding at the year-${exitYear} exit is settled out of sale proceeds.`
          : `${fmtUsd(last.debtBalance)} is still owed when the model stops at year ${last.year}, with no exit to settle it — ` +
            `the equity return leaves that repayment out. Extend the horizon past the tenor or set an exit year.`,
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
        (-p.equityInjection + p.cfads - p.debtService - p.financingFees - p.dsraMovement - (p.lockupMovement ?? 0)),
    ),
    'Equity cash = −injection + CFADS − debt service − fees − reserve and lock-up movements',
  );

  // Tax, exactly: losses carried forward without limit and used against the
  // first profits, then the statutory rate on what is left. Recomputed from the
  // published profit before tax, year by year. Bounds alone (0 <= tax <= rate x
  // profit) let a carry-forward that was never applied, or applied twice, pass.
  const rate = inputs.finance.taxRatePct / 100;
  let lcf = 0;
  const taxGaps = P.map((p) => {
    let taxable = p.ebt;
    if (taxable < 0) {
      lcf += -taxable;
      taxable = 0;
    } else if (lcf > 0) {
      const used = Math.min(lcf, taxable);
      taxable -= used;
      lcf -= used;
    }
    return p.tax - taxable * rate;
  });
  identity('tax', 'Tax follows profit and carried-forward losses', taxGaps, 'Tax = rate x (profit before tax less losses brought forward)');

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
