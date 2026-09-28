import { runModel } from './model';
import type { ModelInputs, ModelResults } from './types';

/**
 * The case as an infrastructure private equity analyst would underwrite it.
 *
 * Project finance asks whether the debt gets repaid. A sponsor asks a different
 * question — what the equity makes, where it comes from, and what has to go
 * wrong before it is gone — and answers it with a specific set of tools that
 * this model computed none of.
 *
 * Four of them matter more than the rest:
 *
 *   **The value bridge.** An IRR is a single number that hides its own causes. A
 *   sponsor decomposes it: how much came from building below market value, how
 *   much from earnings growth, how much from paying the debt down, how much from
 *   cash taken out along the way. Two cases can return the same IRR with
 *   completely different risk, and the bridge is what shows it.
 *
 *   **The promote.** Gross returns are not what the capital receives. A
 *   preferred return, a catch-up and a carry split sit between the asset and the
 *   limited partner, and a case underwritten on gross IRR is a case whose
 *   sponsor has not read their own LPA.
 *
 *   **The J-curve.** Peak capital at risk, when the first distribution lands and
 *   when the fund has its money back are the questions asked in every investment
 *   committee, and none of them is visible in an IRR.
 *
 *   **Downside break-evens.** Not what the case returns, but how far the rate can
 *   fall before the covenant breaks and before the equity is worth nothing.
 */

export interface BridgeLine {
  label: string;
  usd: number;
  /** Share of total value created, %. Negative for a line that destroys value. */
  sharePct: number;
  why: string;
}

export interface PrivateEquityAnalysis {
  /** True when there is no equity story to tell yet. */
  pending: boolean;

  // ------------------------------------------------------------- capital
  equityInvested: number;
  /** Deepest the equity is ever out of pocket — the real capital at risk. */
  peakEquityAtRisk: number;
  /** Model year the equity is deepest underwater. */
  jCurveTroughYear: number | null;

  // ------------------------------------------------------- distributions
  /** Cash taken out during the hold, before any sale. */
  operatingDistributions: number;
  exitProceeds: number;
  totalProceeds: number;
  /** First year equity receives anything. */
  firstDistributionYear: number | null;
  /** First year cumulative distributions cover the equity put in. */
  capitalReturnedYear: number | null;
  /** Average annual distribution over the hold, on equity invested, %. */
  cashOnCashPct: number | null;

  // --------------------------------------------------------------- gross
  grossMoic: number | null;
  grossIrrPct: number | null;
  holdYears: number;

  // ------------------------------------------------------- the promote
  preferredReturnPct: number;
  carriedInterestPct: number;
  /** What the preferred return accrues to over the hold. */
  preferredReturnDue: number;
  lpProceeds: number;
  gpPromote: number;
  netMoic: number | null;
  netIrrPct: number | null;
  /** Points of IRR the promote takes off the top. */
  promoteDragPts: number | null;
  /** True when the case never clears its own preferred return. */
  belowPreferred: boolean;

  // ------------------------------------------------------- the bridge
  valueCreated: number;
  bridge: BridgeLine[];

  // ------------------------------------------------- development spread
  /** Implied by the exit multiple: the inverse, as a yield. */
  exitCapRatePct: number | null;
  /** Yield on cost less the exit cap rate, in basis points. */
  developmentSpreadBps: number | null;

  // ------------------------------------------------------------ downside
  /** Fall in contracted rate that first breaches the DSCR covenant, %. */
  priceFallToCovenantPct: number | null;
  /** Fall in contracted rate that leaves the equity worth nothing at exit, %. */
  priceFallToZeroEquityPct: number | null;
  /** Fall that takes the levered return below the preferred, %. */
  priceFallToPreferredPct: number | null;
}

const finite = (v: number | null | undefined): v is number =>
  v !== null && v !== undefined && Number.isFinite(v);

/** IRR by bisection on the discount rate. Returns null when the sign never turns. */
export function irrOf(flows: readonly number[]): number | null {
  const npv = (rate: number): number =>
    flows.reduce((acc, f, i) => acc + f / Math.pow(1 + rate, i), 0);
  if (!flows.some((f) => f > 0) || !flows.some((f) => f < 0)) return null;
  let lo = -0.9499;
  let hi = 10;
  let fLo = npv(lo);
  let fHi = npv(hi);
  if (fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i += 1) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  const r = ((lo + hi) / 2) * 100;
  return Number.isFinite(r) ? r : null;
}

/**
 * The distribution waterfall, deal level.
 *
 * Return of capital, then the preferred return, then a full catch-up so the
 * general partner reaches its carry on the profit, then the residual split. It
 * is the standard shape, and the point of running it is that the number the
 * capital actually receives is never the number the asset produced.
 */
export function splitPromote(
  invested: number,
  proceeds: number,
  preferredReturnPct: number,
  carriedInterestPct: number,
  holdYears: number,
): { lp: number; gp: number; preferredDue: number; belowPreferred: boolean } {
  const carry = Math.min(0.9, Math.max(0, carriedInterestPct / 100));
  const pref = Math.max(0, preferredReturnPct) / 100;
  const years = Math.max(0, holdYears);
  const preferredDue = invested > 0 ? invested * (Math.pow(1 + pref, years) - 1) : 0;

  if (invested <= 0 || proceeds <= 0 || carry <= 0) {
    return { lp: Math.max(0, proceeds), gp: 0, preferredDue, belowPreferred: proceeds < invested };
  }

  let remaining = proceeds;
  // 1. Capital back. Nothing is a profit until the money put in is returned.
  const returnOfCapital = Math.min(remaining, invested);
  remaining -= returnOfCapital;

  // 2. The preferred return, entirely to the limited partner.
  const prefPaid = Math.min(remaining, preferredDue);
  remaining -= prefPaid;
  const belowPreferred = prefPaid < preferredDue - 1e-6;

  // 3. Catch-up: the general partner takes 100% until it holds `carry` of the
  //    profit distributed so far, which is the pref plus the catch-up itself.
  const catchUpTarget = carry > 0 && carry < 1 ? (prefPaid * carry) / (1 - carry) : 0;
  const catchUp = Math.min(remaining, catchUpTarget);
  remaining -= catchUp;

  // 4. Everything after that splits.
  const gpResidual = remaining * carry;
  const lpResidual = remaining - gpResidual;

  return {
    lp: returnOfCapital + prefPaid + lpResidual,
    gp: catchUp + gpResidual,
    preferredDue,
    belowPreferred,
  };
}

/**
 * How far the contracted rate can fall before something breaks.
 *
 * Bisection on the rate rather than an algebraic solve: every term downstream —
 * tax, the reserve, the exit — is path dependent, and the only honest way to ask
 * "when does this break" is to run the case until it does.
 */
/**
 * The case re-run at a fraction of its contracted rate, remembered.
 *
 * Three break-evens are solved per panel — the covenant, the equity value and the
 * preferred return — and each one bisects the *same* price axis. The cache used to
 * live inside each solve, so the three of them re-ran the model at 0, at 1 and at
 * 0.5 independently: identical work, three times over, and every solve's first
 * probes are always those same points.
 *
 * Hoisting the memo to the pass makes the three solves share every factor either
 * of them has already priced. It is a memo on a pure function of one number, so it
 * cannot change an answer — a test asserts the results are identical to the
 * unshared version.
 */
class PriceLadder {
  private readonly runs = new Map<number, ModelResults>();

  /** The rate every factor is a fraction of. */
  readonly entered: number;

  /** Model runs actually performed, which is the thing being reduced. */
  runCount = 0;

  constructor(private readonly inputs: ModelInputs) {
    /**
     * A yield-priced case has to be run once to discover the rate its target
     * implies, and that run is deliberately *not* cached as factor 1.
     *
     * Factor 1 means "the case at its entered rate, priced", and for a yield case
     * that is a price-mode run at the solved rate rather than the yield-mode run
     * that solved it. The two are the same case and should agree to the last bit,
     * but "should agree" is not a reason to substitute one for the other inside a
     * break-even solve — so every factor including 1 goes down the same path, and
     * the discovery run is an extra run for yield cases exactly as it was before.
     */
    if (inputs.commercial.pricingMode === 'yield') {
      this.runCount += 1;
      this.entered = runModel(inputs).effectivePriceUsdPerKwMonth;
    } else {
      this.entered = inputs.commercial.priceUsdPerKwMonth;
    }
  }

  /** The model at `factor` times the entered rate, run once per distinct factor. */
  runAt(factor: number): ModelResults {
    const hit = this.runs.get(factor);
    if (hit !== undefined) return hit;
    this.runCount += 1;
    const out = runModel({
      ...this.inputs,
      commercial: {
        ...this.inputs.commercial,
        pricingMode: 'price' as const,
        priceUsdPerKwMonth: this.entered * factor,
      },
    });
    this.runs.set(factor, out);
    return out;
  }
}

/**
 * All three break-evens at once, off one set of model runs.
 *
 * The covenant, the equity value and the preferred return all break as the rate
 * falls, they are all monotone in it, and — the part that was being thrown away —
 * **all three are readable from the same `ModelResults`**. Three independent
 * bisections re-ran the model sixteen times each for answers that one run could
 * have given three of, at forty-eight runs and a fifth of a second per panel.
 *
 * So this bisects once, on three brackets together: probe the midpoint of whichever
 * bracket is still widest, run the model there, and narrow *every* bracket that
 * probe falls inside. A run bought for the covenant tightens the equity answer for
 * nothing.
 *
 * Resolution is a tenth of a percentage point. The panel prints these to a whole
 * per cent — `toFixed(0)` — so a tenth is already ten times finer than anything a
 * reader sees, and it makes the printed figure stable rather than merely precise.
 * The previous sixteen halvings resolved to a millionth of a per cent: precision
 * nobody asked for, paid for in latency everybody felt.
 */
const BREAK_EVEN_TOLERANCE = 1e-3;

interface BreakEven<K extends string> {
  key: K;
  broken: (r: ModelResults) => boolean;
}

function solveBreakEvens<K extends string>(
  ladder: PriceLadder,
  tests: ReadonlyArray<BreakEven<K>>,
): Record<K, number | null> {
  const out = {} as Record<K, number | null>;
  if (!(ladder.entered > 0)) {
    for (const t of tests) out[t.key] = null;
    return out;
  }

  // Two runs answer the two questions every bracket starts with: is it already
  // broken at the entered rate, and does it ever break at all.
  const atOne = ladder.runAt(1);
  const atZero = ladder.runAt(0);

  /** Brackets still being narrowed: broken somewhere in (gone, intact]. */
  const live: Array<{ key: K; broken: (r: ModelResults) => boolean; intact: number; gone: number }> = [];
  for (const t of tests) {
    if (t.broken(atOne)) {
      // Already broken with no fall at all.
      out[t.key] = 0;
    } else if (!t.broken(atZero)) {
      // Never breaks, even free. Null rather than 100: it is not a break-even.
      out[t.key] = null;
    } else {
      out[t.key] = null;
      live.push({ key: t.key, broken: t.broken, intact: 1, gone: 0 });
    }
  }

  while (live.length > 0) {
    // The widest remaining bracket is the one whose answer is least known, so it
    // chooses the probe. Every other live bracket gets the run for free.
    let widest = live[0]!;
    for (const b of live) if (b.intact - b.gone > widest.intact - widest.gone) widest = b;
    if (widest.intact - widest.gone <= BREAK_EVEN_TOLERANCE) break;

    const probe = (widest.intact + widest.gone) / 2;
    const at = ladder.runAt(probe);
    for (const b of live) {
      // A probe outside a bracket tells it nothing it does not already know —
      // monotonicity settled that when the bracket was last narrowed.
      if (probe <= b.gone || probe >= b.intact) continue;
      if (b.broken(at)) b.gone = probe;
      else b.intact = probe;
    }
  }

  for (const b of live) out[b.key] = (1 - (b.intact + b.gone) / 2) * 100;
  return out;
}

export function runPrivateEquity(
  inputs: ModelInputs,
  results: ModelResults,
): PrivateEquityAnalysis {
  const f = inputs.finance;
  const periods = results.periods;
  const exitYear = Math.max(0, Math.round(f.exitYear));

  // The same series the engine strikes its own equity IRR on, built the same
  // way: a zero at close, then each year's equity cash flow, with the sale
  // added in the exit year and the tail cut off there.
  //
  // Getting this wrong is silent. The period flows already carry the equity
  // injections as negatives, so prepending the invested amount counts it twice
  // and the return comes out at minus seventeen per cent on a case the engine
  // scores at twenty-eight. And the periods do *not* carry the exit — that is
  // added here — so reading the last year's flow as the exit misses it.
  const flows = [0, ...periods.map((p) => p.equityCashFlow)];
  if (exitYear >= 1 && exitYear < flows.length) {
    flows[exitYear] += results.exitEquityValue;
    flows.length = exitYear + 1;
  }

  const equityInvested = Math.max(
    0,
    flows.reduce((a, v) => a + (v < 0 ? -v : 0), 0),
  );
  const pending = equityInvested <= 0 || results.capex.total <= 0;

  const exitProceeds = Math.max(0, results.exitEquityValue);
  // Everything paid out that is not the sale itself.
  const totalProceeds = flows.reduce((a, v) => a + Math.max(0, v), 0);
  const operatingDistributions = Math.max(0, totalProceeds - exitProceeds);

  // ------------------------------------------------------------- J-curve
  let cumulative = 0;
  let trough = 0;
  let troughYear: number | null = null;
  let firstDistributionYear: number | null = null;
  let capitalReturnedYear: number | null = null;
  let distributed = 0;
  let paidIn = 0;
  for (let i = 1; i < flows.length; i += 1) {
    const cash = flows[i];
    const year = i;
    if (cash > 0 && firstDistributionYear === null) firstDistributionYear = year;
    if (cash > 0) distributed += cash;
    if (cash < 0) paidIn += -cash;
    cumulative += cash;
    if (cumulative < trough) {
      trough = cumulative;
      troughYear = year;
    }
    if (capitalReturnedYear === null && paidIn > 0 && distributed >= paidIn) {
      capitalReturnedYear = year;
    }
  }
  const peakEquityAtRisk = Math.max(equityInvested, -trough);

  // --------------------------------------------------------------- gross
  const grossIrrPct = pending ? null : irrOf(flows);
  const grossMoic = equityInvested > 0 ? totalProceeds / equityInvested : null;
  const holdYears = Math.max(0, flows.length - 1);

  const distributionYears = flows.slice(1).filter((v) => v > 0).length;
  const cashOnCashPct =
    equityInvested > 0 && distributionYears > 0
      ? (operatingDistributions / distributionYears / equityInvested) * 100
      : null;

  // ------------------------------------------------------------- promote
  const promote = splitPromote(
    equityInvested,
    totalProceeds,
    f.preferredReturnPct,
    f.carriedInterestPct,
    holdYears,
  );
  const netMoic = equityInvested > 0 ? promote.lp / equityInvested : null;
  // The limited partner's flows are the gross ones less the promote, which is
  // paid out of the final distribution.
  const netFlows = flows.slice();
  if (netFlows.length > 1) netFlows[netFlows.length - 1] -= promote.gp;
  const netIrrPct = pending ? null : irrOf(netFlows);
  const promoteDragPts =
    finite(grossIrrPct) && finite(netIrrPct) ? grossIrrPct - netIrrPct : null;

  // -------------------------------------------------------------- bridge
  const exitMultiple = results.impliedExitMultiple;
  const stabilisedEbitda = results.stabilisedEbitda;
  const exitEbitda = results.terminalValueEbitda;
  const exitIndex = Math.min(Math.max(1, holdYears), periods.length) - 1;
  const debtAtExit = exitIndex >= 0 ? periods[exitIndex].debtBalance : 0;
  const deleveraging = Math.max(0, results.debtFunded - debtAtExit);

  const developmentValue =
    finite(exitMultiple) && exitYear >= 1
      ? stabilisedEbitda * exitMultiple - results.capex.total
      : 0;
  const growthValue =
    finite(exitMultiple) && exitYear >= 1 ? (exitEbitda - stabilisedEbitda) * exitMultiple : 0;
  const exitTax = exitYear >= 1 ? -results.exitTaxPaid : 0;
  const reserveReleased = exitIndex >= 0 ? periods[exitIndex].dsraBalance : 0;
  const cashYield = operatingDistributions;

  const valueCreated = totalProceeds - equityInvested;
  const raw: Array<[string, number, string]> = [
    [
      'Building below market value',
      developmentValue,
      'Stabilised earnings capitalised at the exit multiple, less what it cost to build. The development spread is the whole reason to build rather than buy.',
    ],
    [
      'Earnings growth to exit',
      growthValue,
      'What the asset earns at exit over what it earned at stabilisation, capitalised at the same multiple.',
    ],
    [
      'Debt repaid from operations',
      deleveraging,
      'Every dollar of principal the asset paid down is a dollar of enterprise value that became equity without anyone investing it.',
    ],
    ['Cash taken out during the hold', cashYield, 'Distributions received before any sale.'],
    ['Reserve released at exit', reserveReleased, 'Cash trapped for the lender, returned on repayment.'],
    ['Tax on the disposal', exitTax, 'Charged on the terminal value before the lender is repaid.'],
  ];
  const explained = raw.reduce((a, [, v]) => a + v, 0);
  const residual = valueCreated - explained;
  if (Math.abs(residual) > Math.max(1, Math.abs(valueCreated) * 0.005)) {
    raw.push([
      'Unattributed',
      residual,
      'What the bridge does not account for: timing, working capital and the parts of the cash flow that do not resolve to a value line.',
    ]);
  }
  const bridge: BridgeLine[] = raw.map(([label, usd, why]) => ({
    label,
    usd,
    sharePct: valueCreated !== 0 ? (usd / valueCreated) * 100 : 0,
    why,
  }));

  // -------------------------------------------------- development spread
  const exitCapRatePct = finite(exitMultiple) && exitMultiple > 0 ? 100 / exitMultiple : null;
  const developmentSpreadBps = finite(exitCapRatePct)
    ? (results.yieldOnCostPct - exitCapRatePct) * 100
    : null;

  // ------------------------------------------------------------ downside
  const covenant = f.dscrCovenant;
  /**
   * One solve for all three, off one ladder of model runs.
   *
   * The covenant test is only asked when there is debt service to cover; asking it
   * on an all-equity case would report a rate fall to a covenant that does not
   * apply. It is dropped from the solve rather than answered null afterwards, so it
   * does not spend runs narrowing a bracket nobody reads.
   */
  const downside = pending
    ? { covenantPct: null, zeroEquityPct: null, preferredPct: null }
    : (() => {
        const ladder = new PriceLadder(inputs);
        const tests: Array<BreakEven<'covenantPct' | 'zeroEquityPct' | 'preferredPct'>> = [
          { key: 'zeroEquityPct', broken: (r) => r.exitEquityValue <= 0 },
          {
            key: 'preferredPct',
            broken: (r) => (r.equityIrrWithTvPct ?? -Infinity) < f.preferredReturnPct,
          },
        ];
        if (covenant > 0 && results.hasDebtService) {
          tests.unshift({
            key: 'covenantPct',
            broken: (r) => (r.minDscrStabilised ?? Infinity) < covenant,
          });
        }
        const solved = solveBreakEvens(ladder, tests);
        return {
          covenantPct: solved.covenantPct ?? null,
          zeroEquityPct: solved.zeroEquityPct ?? null,
          preferredPct: solved.preferredPct ?? null,
        };
      })();

  return {
    pending,
    equityInvested,
    peakEquityAtRisk,
    jCurveTroughYear: troughYear,
    operatingDistributions,
    exitProceeds,
    totalProceeds,
    firstDistributionYear,
    capitalReturnedYear,
    cashOnCashPct,
    grossMoic,
    grossIrrPct,
    holdYears,
    preferredReturnPct: f.preferredReturnPct,
    carriedInterestPct: f.carriedInterestPct,
    preferredReturnDue: promote.preferredDue,
    lpProceeds: promote.lp,
    gpPromote: promote.gp,
    netMoic,
    netIrrPct,
    promoteDragPts,
    belowPreferred: promote.belowPreferred,
    valueCreated,
    bridge,
    exitCapRatePct,
    developmentSpreadBps,
    priceFallToCovenantPct: downside.covenantPct,
    priceFallToZeroEquityPct: downside.zeroEquityPct,
    priceFallToPreferredPct: downside.preferredPct,
  };
}
