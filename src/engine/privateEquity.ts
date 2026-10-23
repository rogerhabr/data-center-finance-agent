import { exitModelYear } from './exit.js';
import { runModel } from './model.js';
import { leaseExpiryAt } from './leaseExpiry.js';
import type { ModelInputs, ModelResults } from './types.js';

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

  // ------------------------------------------------- the ILPA decomposition
  /**
   * Capital drawn. The denominator of all three ratios below.
   *
   * Same figure as `equityInvested`, named as the reporting templates name it,
   * because a monitoring team reading a ratio wants to know what it divided by
   * without having to map vocabularies.
   */
  paidIn: number;
  /**
   * Total value to paid-in: everything the equity gets back, over what it put in.
   *
   * The same number as `grossMoic`. It carries both names because a sponsor says
   * MOIC and an LP's monitoring template says TVPI, and a model that only speaks
   * one of them makes the reader do the translation.
   */
  tvpi: number | null;
  /**
   * Distributions to paid-in **from operations alone** — before any sale.
   *
   * The distinction the reporting templates exist to force, and the one this model
   * could not previously make. "2.1x" is not one number: it is cash a buyer has
   * already paid for, plus a mark on an asset nobody has bought. An LP who is told
   * only the total cannot tell a deal that has returned its capital in cash from
   * one that needs an exit to return anything, and those carry entirely different
   * risk.
   *
   * In a forecast nothing is realised yet, so the split that matters is not
   * realised against unrealised but **operations against sale**: this is what the
   * asset pays out while it is held, and `rvpi` is what depends on somebody buying
   * it.
   */
  dpi: number | null;
  /** Residual value to paid-in: the part of the return that is the exit. */
  rvpi: number | null;
  /**
   * Share of everything the equity receives that comes from the sale, %.
   *
   * The question a monitoring team asks of a development deal in one number: how
   * much of this return needs a buyer to show up. A stabilised asset on long leases
   * answers low; a merchant build answers high, and should say so.
   */
  exitDependencePct: number | null;

  // -------------------------------------------------------- covenant cushion
  /**
   * How far cash available for debt service can fall before the covenant binds, %.
   *
   * The standard credit cushion, and exact rather than solved: at the binding year
   * `1 - covenant / DSCR`. A DSCR of 1.45x against a 1.30x covenant is not "0.15x
   * of headroom" to anybody who has to act on it — it is a little over ten per cent
   * of cash flow, which is the number that gets compared against how wrong the
   * revenue assumption might be.
   *
   * Null when there is no debt service to cover, which is different from zero
   * cushion.
   */
  cfadsHeadroomPct: number | null;
  /**
   * The same measure against the lock-up level rather than the sizing covenant.
   *
   * On a case sized to its covenant the covenant cushion is zero by construction, so
   * this is the one that carries information: how far cash can fall before
   * distributions stop reaching equity. Null when there is no lock-up level set or no
   * debt service to cover — not zero, which would mean it is already there.
   */
  lockupHeadroomPct: number | null;
  /** The lock-up cushion in cash, at the binding year. */
  lockupHeadroomUsd: number | null;
  /** The lock-up level the cushion above is measured to, so the finding can name it. */
  lockupDscr: number;
  /** The same cushion in money, at the binding year. */
  cfadsHeadroomUsd: number | null;
  /** The year the cushion is thinnest, which is the year to argue about. */
  bindingCovenantYear: number | null;

  // ------------------------------------------------------- the promote
  preferredReturnPct: number;
  carriedInterestPct: number;
  /** What the preferred return accrues to over the hold. */
  preferredReturnDue: number;
  lpProceeds: number;
  gpPromote: number;
  /**
   * After the promote — and after the promote only.
   *
   * "Net" here means net of the preferred return and the carry. It is **not** a
   * limited partner's net return: a fund's management fee and its operating
   * expenses sit below the promote and are not modelled, because they are
   * properties of a fund rather than of an asset. Attributing them to one asset
   * needs the fee base across every other asset in the vehicle, the commitment
   * schedule and any fee offsets, none of which this model has or should invent.
   *
   * So an LP's own net return is lower again by the fee load, and the panel says so
   * where it reports this rather than leaving the reader to assume. Naming the
   * headline "Net to LP" — which it was — was a claim the model cannot support.
   */
  netMoic: number | null;
  netIrrPct: number | null;
  /** Points of IRR the promote takes off the top. */
  promoteDragPts: number | null;
  /** True when the case never clears its own preferred return. */
  belowPreferred: boolean;

  // ------------------------------------------------------- the bridge
  valueCreated: number;
  bridge: BridgeLine[];

  // ------------------------------------------------------- the lease book
  /**
   * Weighted average unexpired lease term at the exit, in years.
   *
   * What a buyer is actually paying for. An exit multiple capitalises contracted
   * income, so the length of that contract at the moment of sale is not a detail —
   * it is most of the argument. A ten-year lease sold in year ten has a WALE of
   * nothing: the buyer is acquiring an asset whose entire income is expiring, and
   * paying eighteen times earnings for it needs explaining.
   *
   * Weighted by contracted capacity across the phases, because each phase's lease
   * runs from its own COD and so they expire at different times. A phase whose lease
   * has already run out contributes no weight and no term.
   *
   * Null on a rolling book — `leaseTermYears` of zero — where capacity re-lets
   * indefinitely and there is no expiry to average. That is different from zero,
   * which means everything has expired.
   */
  waleYearsAtExit: number | null;
  /**
   * Share of capacity still under contract at the exit, %.
   *
   * The companion figure, because a WALE can look respectable while most of the book
   * has already gone: three phases expired and one with eight years left averages
   * eight years over the one that is left. This says how much of the asset that
   * average covers.
   */
  contractedAtExitPct: number | null;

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
  /**
   * The rate every factor is applied to, or null when there is none to apply one to.
   *
   * Null in price mode with no rate entered. A break-even solve on a hall with no contract
   * rate has nothing to scale: ten per cent off nothing is nothing, and reporting a
   * break-even found that way would be a figure about an absence.
   */
  readonly entered: number | null;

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
        // Null times a factor is still null, so an absent rate stays absent through the
        // sweep rather than becoming a zero the grid would price.
        priceUsdPerKwMonth: this.entered === null ? null : this.entered * factor,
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
  // Null reads as "no rate to scale", which is what the existing guard already concluded
  // for a zero: ten per cent off nothing is nothing, and a break-even found that way would
  // be a figure about an absence.
  if (ladder.entered === null || !(ladder.entered > 0)) {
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
  // A model-year index, derived from the exit year entered from first go-live (exit.ts).
  const exitYear = exitModelYear(inputs);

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
  const totalProceeds = flows.reduce((a, v) => a + Math.max(0, v), 0);

  /**
   * Cash the asset paid out while it was held, summed from the operating flows
   * directly rather than backed out of the total.
   *
   * It used to be `totalProceeds - exitProceeds`, clamped at zero, and that is wrong
   * whenever the exit year's own operating cash flow is negative. `flows` nets the
   * sale into that year, so the netted distribution is the sale *less* the
   * shortfall — while `exitProceeds` is the gross sale value. Subtracting the gross
   * from the netted total understated operating cash, and the clamp hid it at zero.
   *
   * On a four-year hold the two disagreed enough to make the residual value 1.06x
   * against a total value of 1.03x: a part larger than its whole. The identity test
   * that found it is the one that asserts TVPI is DPI plus RVPI on every case, which
   * is exactly the reconciliation a reporting template exists to force.
   *
   * Summed over the years actually held — `flows` is truncated at the exit, so the
   * periods after it are not distributions, they are a tail that never happens.
   */
  const heldYears = exitYear >= 1 && exitYear < periods.length + 1 ? exitYear : periods.length;
  const operatingDistributions = periods
    .slice(0, heldYears)
    .reduce((a, per) => a + Math.max(0, per.equityCashFlow), 0);

  /**
   * What the sale contributes, as the residual of the netted total — and it may be
   * negative.
   *
   * Taken as a residual so `dpi + rvpi === tvpi` holds by construction rather than
   * by two independent sums happening to agree. Where the exit year runs an
   * operating deficit this is a little less than the gross sale value, and that is
   * correct: part of the sale went to funding that year rather than to the equity.
   *
   * **Not clamped at zero.** Sell an asset for nothing while $219M of debt is
   * outstanding and the exit *costs* the equity the debt — a negative realisation,
   * which is the honest number and the one worth seeing. Clamping it produced a DPI
   * larger than the TVPI it is a part of, which the reconciliation test caught. A
   * residual value that can only be positive is not a residual, it is a floor.
   */
  const realisationProceeds = totalProceeds - operatingDistributions;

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

  /**
   * The ILPA trio, off the same flows everything else is struck on.
   *
   * `dpi` deliberately excludes the exit even though the exit is a distribution:
   * the split being reported is operations against sale, and folding the sale into
   * `dpi` would make it equal `tvpi` on every case and say nothing.
   */
  const tvpi = grossMoic;
  const dpi = equityInvested > 0 ? operatingDistributions / equityInvested : null;
  const rvpi = equityInvested > 0 ? realisationProceeds / equityInvested : null;
  const exitDependencePct =
    totalProceeds > 0 ? (realisationProceeds / totalProceeds) * 100 : null;

  /**
   * The covenant cushion, at the year it is thinnest.
   *
   * Measured over stabilised years with debt service, which is the same window the
   * covenant itself is tested on — including the ramp would report a cushion
   * against a year the covenant is not enforced in, and every sound case would look
   * tight.
   */
  const covenanted = periods.filter(
    (per) => per.year >= results.stabilisedYear && per.debtService > 0 && per.dscr !== null,
  );
  const binding = covenanted.reduce<(typeof covenanted)[number] | null>(
    (worst, per) => (worst === null || (per.dscr ?? Infinity) < (worst.dscr ?? Infinity) ? per : worst),
    null,
  );
  const covenantLevel = f.dscrCovenant;
  /*
   * How far cash can fall before a given cover level binds.
   *
   * Parameterised because one level is not enough. Debt sized to the covenant sits on
   * it by construction, so the cushion to the *sizing* covenant is zero on every
   * correctly sized case — definitional, not a discovery, and a finding that fires on
   * every correct case is worse than no finding at all. What a sponsor actually feels
   * is the lock-up: the level at which cash stops reaching equity. That one is a real
   * number on a sized deal and it is the one worth acting on.
   *
   * The binding year is the same for both, because the threshold does not change which
   * year has the lowest ratio — only how much room that year has.
   */
  const cushionAt = (level: number) =>
    binding === null || !(level > 0) || !finite(binding.dscr) || binding.dscr <= 0
      ? { pct: null, usd: null, year: null }
      : {
          // Negative when the level is already breached, which is information
          // rather than an error: it says how much cash flow is missing.
          pct: (1 - level / binding.dscr) * 100,
          usd: binding.cfads - level * binding.debtService,
          year: binding.year,
        };

  const cushion = cushionAt(covenantLevel);
  const lockupCushion = cushionAt(inputs.criteria.lockupDscr);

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
  // Distributions the lock-up held back and the sale released. Without the line
  // the bridge carried them as unattributed on any case that dipped below lock-up.
  const lockupReleased = exitIndex >= 0 && exitYear >= 1 ? (periods[exitIndex].lockupBalance ?? 0) : 0;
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
    ...(Math.abs(lockupReleased) > 1
      ? [['Lock-up released at exit', lockupReleased, 'Distributions the lender held back while cover sat below the lock-up, paid out when the sale repays the facility.'] as [string, number, string]]
      : []),
    ['Tax on the disposal', exitTax, 'Charged on the terminal value before the lender is repaid.'],
  ];

  /**
   * The line that used to be called "Unattributed", now that it has a name.
   *
   * The bridge carried a residual of 2.7% of value created and called it "timing,
   * working capital and the parts of the cash flow that do not resolve to a value
   * line". That is the sort of line an investment committee stops on, and rightly:
   * an attribution with an unexplained remainder has not attributed the thing.
   *
   * It turned out to be exactly one quantity. Every other line is struck against the
   * *capex* the equity funds — `developmentValue` subtracts `capex.total` — but
   * `valueCreated` is struck against what the equity actually *injected*, and on a
   * phased build those differ. Phases that reach COD while later phases are still
   * under construction earn cash inside the build, and that cash nets off the
   * injection: on the reference case the equity's share of capex is $202.4M and it
   * only ever had to find $176.3M. The missing $26.1M is the gap, to the cent.
   *
   * Signed, because it runs both ways. Positive is early revenue part-funding the
   * later build — a real source of equity efficiency in a phased scheme, and one a
   * sponsor should be able to point at. Negative is the equity putting in *more*
   * than its share of the capex, to fund a ramp deficit or the lender's reserve, and
   * that is worth seeing just as plainly.
   */
  const capexEquityShare = results.capex.total - results.debtFunded;
  const selfFunding = capexEquityShare - equityInvested;
  if (Math.abs(selfFunding) > 1) {
    raw.push([
      selfFunding > 0 ? 'Early revenue funding the later build' : 'Equity beyond its share of capex',
      selfFunding,
      selfFunding > 0
        ? `The equity's share of the funded cost is ${Math.round(capexEquityShare / 1e6)}M but it only had to inject ${Math.round(equityInvested / 1e6)}M, because phases that reach COD while later phases are still being built pay for part of them. Capital the sponsor never had to find.`
        : `The equity injected more than its share of the funded cost, to cover a shortfall inside the build or to fund the lender's reserve. It is capital at risk that the capex split does not show.`,
    ]);
  }

  const explained = raw.reduce((a, [, v]) => a + v, 0);
  const residual = valueCreated - explained;
  /**
   * A far tighter tolerance now that the bridge reconciles.
   *
   * It was half a per cent of value created, which was wide enough to hide the
   * $26.1M above. At five hundredths of a per cent anything genuinely unexplained
   * shows up as its own line again rather than being absorbed silently — which is
   * the point of having a residual at all.
   */
  if (Math.abs(residual) > Math.max(1, Math.abs(valueCreated) * 0.0005)) {
    raw.push([
      'Unattributed',
      residual,
      'What the bridge still does not account for. It should be near nothing; anything material here is a line nobody has identified yet.',
    ]);
  }
  const bridge: BridgeLine[] = raw.map(([label, usd, why]) => ({
    label,
    usd,
    sharePct: valueCreated !== 0 ? (usd / valueCreated) * 100 : 0,
    why,
  }));

  /**
   * The lease book at the exit date.
   *
   * Reconstructed from the same three inputs the COD dates come from rather than read
   * off the period series: the periods carry contracted capacity per year, which
   * cannot say *when* each tranche expires, and the expiry profile is the whole
   * question here.
   */
  /*
   * One definition, in `leaseExpiry.ts`, shared with the exit valuation in model.ts.
   *
   * This calculation used to live here and only here, which is why the exit was blind to
   * it: the panel reported the unexpired term while the valuation capitalised earnings at
   * a flat multiple that could not see it. Copying it into the model would have made it
   * two numbers for one quantity; it moved to a module both can import instead.
   */
  const leaseBook = leaseExpiryAt(inputs, exitYear);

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
    waleYearsAtExit: leaseBook.waleYears,
    contractedAtExitPct: leaseBook.contractedPct,
    exitCapRatePct,
    developmentSpreadBps,
    paidIn: equityInvested,
    tvpi,
    dpi,
    rvpi,
    exitDependencePct,
    cfadsHeadroomPct: cushion.pct,
    cfadsHeadroomUsd: cushion.usd,
    lockupHeadroomPct: lockupCushion.pct,
    lockupHeadroomUsd: lockupCushion.usd,
    lockupDscr: inputs.criteria.lockupDscr,
    bindingCovenantYear: cushion.year,
    priceFallToCovenantPct: downside.covenantPct,
    priceFallToZeroEquityPct: downside.zeroEquityPct,
    priceFallToPreferredPct: downside.preferredPct,
  };
}
