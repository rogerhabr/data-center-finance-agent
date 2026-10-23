import { runModel } from './model.js';
import type { ModelInputs } from './types.js';

/**
 * Sizing the debt to the cover ratio, in a module of its own.
 *
 * It began inside the populate agent, which was its only caller. It is not an agent
 * concern — it answers "what debt do these terms support", which is a financing
 * question — and it now has two callers: the agent that writes a new case, and the
 * Financing section, which offers it to a user whose case does not clear its own
 * covenant. A user-facing stage reaching into an agent for it would be the wrong way
 * round.
 *
 * It does not live in `financing.ts` either, and that is deliberate. This needs
 * `runModel`, and `model.ts` already imports `financing.ts` — putting it there makes
 * a genuine import cycle. The cycle happens to work, because the call is deferred to
 * call time rather than module-init time, but "happens to work" is not a reason to
 * ship a cycle. A third module that imports both has no such problem.
 */
/**
 * The gearing the stated DSCR covenant actually supports.
 *
 * Debt on a project financing is sized *to* the cover ratio, not chosen and then
 * checked against it. Carrying the judgement default of 65% produced a Kuwait case
 * clearing 1.05x against its own 1.30x covenant — a case the application's checks
 * correctly refused, and one no lender would fund. An agent that shipped that would
 * be teaching the user to ignore the checks, which is worse than leaving the field
 * blank.
 *
 * A bisection narrows the range, and the answer is a gearing that has been *tested*
 * and found to clear. That distinction is the whole design, because cover is not
 * monotone in gearing and this function may not assume it is.
 *
 * It never exceeds the judgement default: a case that clears comfortably is not
 * levered up to the limit just because it could be.
 *
 * Null cover means no debt service to cover, which is infinite cover rather than
 * none — the distinction that matters at the bottom of the search.
 */
export function gearingForCovenant(base: ModelInputs, ceiling: number): number {
  const covenant = base.finance.dscrCovenant;
  const clears = (gearingPct: number): boolean => {
    const cover = runModel({ ...base, finance: { ...base.finance, gearingPct } }).minDscrStabilised;
    /**
     * Absent cover is not a breach — and this branch is live, which was news.
     *
     * It was documented here as unreachable, on the reasoning that
     * `minDscrStabilised` is null only at zero gearing and the search never probes
     * zero. That holds for a well-formed case and it is false in general: cover is
     * null whenever there is no *stabilised* period carrying debt service, which a
     * case whose horizon ends before amortisation begins manages at any gearing at
     * all. The bounded sizing run found it on its first 200 cases — seed v5/21 draws
     * $10bn of debt, `hasDebtService` false, 0 stabilised periods of 7 — and the arm
     * decides the answer on about 15% of generated cases rather than none.
     *
     * Returning true is still right: no measurable cover is not evidence of bad
     * cover, and reading it as zero would collapse every such case to all-equity.
     * But it means the search can hand back the ceiling because it never managed to
     * test the covenant, which is a different fact from a covenant that was tested
     * and cleared — so `sizeDebt` now reports which of the two happened rather than
     * letting them print alike.
     */
    if (cover === null) return true;
    return cover >= covenant;
  };
  if (clears(ceiling)) return ceiling;

  let lo = 0;
  let hi = ceiling;
  /**
   * Sixteen halvings, not forty.
   *
   * The answer is reported to a tenth of a point, so the search only has to
   * resolve half of that: sixty-five points halved sixteen times is 0.001, which
   * is fifty times finer than the rounding. Forty halvings resolved to 6e-11 and
   * cost twenty-four extra model runs per populate for nothing — enough that
   * populating twenty-one regions twice over timed out a test. The bound on the
   * answer is the rounding, not the search, and it was already the rounding at
   * sixteen.
   */
  for (let i = 0; i < 16; i += 1) {
    const mid = (lo + hi) / 2;
    if (clears(mid)) lo = mid;
    else hi = mid;
  }

  /**
   * The answer is a tenth that has been tested, not a tested answer rounded to a tenth.
   *
   * This used to be `Math.floor(lo * 10) / 10` and nothing else, on the reasoning that
   * cover falls as gearing rises: `lo` is a gearing the search has seen clear, so a
   * *lower* gearing carries less debt service and must clear by more. Rounding down was
   * therefore safe, and deliberately so — it lands the case on the compliant side of the
   * covenant rather than exactly on it.
   *
   * The premise is false. `minDscrStabilised` is a `Math.min` over the stabilised years,
   * and the years do not all respond to gearing with the same sign — more debt means more
   * interest, which shields more tax, which lifts CFADS in some years by more than it
   * lifts that year's service. So one year's DSCR rises with gearing while another's
   * falls, and the minimum of a rising and a falling branch has a local *maximum* where
   * they cross. The 3.2M sizing campaign found it: on generator v5 seed 1,089,098 the
   * search converged to lo = 2.685050, where cover is 1.3070771 and clears a covenant of
   * 1.3070741 — and flooring that to 2.6 gave cover 1.3070686, which breaches. Year 9 set
   * the minimum below 2.667 and rose with gearing; year 10 set it above and fell. Taking
   * debt *out* made the cover ratio worse.
   *
   * So the rounding is verified rather than assumed: walk down the tenths from the floor
   * and return the first one measured to clear. In the ordinary case that is the floor
   * itself and this costs one extra run of the model, which buys the difference between an
   * answer that clears and an answer that was rounded in a direction that ought to have
   * been safe.
   *
   * What this function no longer claims is maximality. Under non-monotonicity there can be
   * a higher clearing gearing than the one returned, and a bisection cannot rule that out.
   * A conservative sized position is a defensible answer; an unverified one is not.
   */
  const floored = Math.floor(lo * 10);
  for (let tenths = floored; tenths > floored - ROUNDING_REPAIR_STEPS && tenths > 0; tenths -= 1) {
    if (clears(tenths / 10)) return tenths / 10;
  }
  /*
   * Nothing on the grid within reach of the solved point was measured to clear, so the
   * honest sized position is none. Reachable only where the non-monotonicity is wide
   * enough to swallow the whole repair window, which no case in the campaign has done.
   */
  return 0;
}

/**
 * How far below the floored answer the repair will look for a tenth that clears.
 *
 * Basis: `derived`. Each step costs one run of the model, and the kink that makes the
 * repair necessary is local — it spans the gap between two years' DSCR curves crossing,
 * which on the case that exposed it was 0.085 points of gearing, or one step. Twelve is
 * an order of magnitude of headroom over the only instance measured, at a cost of twelve
 * model runs in a case that would otherwise return a breaching answer. It is a bound on
 * the search, not a statement about the model.
 */
const ROUNDING_REPAIR_STEPS = 12;

export interface DebtSizing {
  /** What the case is funded at: the lower of the ceiling and what the cover test allows. */
  gearingPct: number;
  /** The ceiling the answer was not allowed to exceed: the case's maximum-gearing covenant. */
  ceilingPct: number;
  /**
   * Which test set the answer.
   *
   * A lender's credit paper states this, because they mean different things. Bound by
   * the covenant is a cash flow that cannot carry more debt. Bound by the ceiling is a
   * cash flow that could, and a policy that declined to.
   *
   * `untested` is the third, and it is not a constraint at all: the case has no
   * stabilised period carrying debt service, so the cover ratio could not be computed
   * and the covenant was never actually applied. The answer is the ceiling by default
   * rather than by argument. It was previously indistinguishable from a covenant that
   * had been tested and cleared, which let a case be sized to 92% gearing on the
   * strength of a measurement nobody could take. A missing measurement is not a pass.
   */
  bound: 'ceiling' | 'covenant' | 'untested';
  /** The covenant sized against. Zero means there was no cover test to size to. */
  covenant: number;
}

/**
 * Size the debt to the cover ratio, and say which test bound it.
 *
 * This is the step whose absence made the shipped starter case open in breach of its
 * own covenant. The populate agent already did it; nothing else did, so a case built
 * from the regional defaults carried a 65% ceiling as though it were a funded
 * position, and the panel correctly reported a breach the user had not caused and
 * could not be expected to arbitrate.
 *
 * Costs about nineteen runs of the model — around 95ms on a full case: sixteen halvings,
 * one probe at the ceiling, at least one to verify the rounded answer clears, and one here
 * to find out whether the covenant was testable at all. That is nothing once, where a case
 * is created, and far too much on every keystroke, which is why this is called at case
 * creation rather than inside `runModel`.
 */
export function sizeDebt(inputs: ModelInputs, ceilingPct?: number): DebtSizing {
  // The case's own maximum-gearing covenant is the ceiling, so a sized position can
  // never breach the very covenant the Financing section judges it against.
  const ceiling = ceilingPct ?? inputs.criteria.maxGearingPct;
  const gearingPct = gearingForCovenant(inputs, ceiling);
  const covenant = inputs.finance.dscrCovenant;
  /*
   * One extra run of the model, to find out whether the covenant was testable at the
   * answer. A few per cent on top of the search, for the difference between "the cover
   * test allowed this" and "there was no cover test to run".
   */
  const cover = runModel({ ...inputs, finance: { ...inputs.finance, gearingPct } })
    .minDscrStabilised;
  const untested = covenant > 0 && gearingPct > 0 && cover === null;
  return {
    gearingPct,
    ceilingPct: ceiling,
    // `gearingForCovenant` returns the ceiling unchanged exactly when the ceiling
    // clears, so equality is the covenant conceding rather than a near miss.
    bound: untested ? 'untested' : gearingPct >= ceiling ? 'ceiling' : 'covenant',
    covenant,
  };
}

/** The same case, funded at what its cover ratio supports. */
export function withSizedDebt(inputs: ModelInputs, ceilingPct?: number): ModelInputs {
  return {
    ...inputs,
    finance: { ...inputs.finance, gearingPct: sizeDebt(inputs, ceilingPct).gearingPct },
  };
}

/**
 * A DSCR covenant below this is not a covenant, it is an insolvent structure.
 *
 * At 1.00x the cash flow exactly covers the debt service; below it the asset cannot
 * pay its own debt out of operations, and no lender writes that. It matters because
 * one of the two remedies offered for a breach is "judge the structure against what
 * it actually achieves" — and where what it achieves is 0.95x, offering that is
 * offering to relabel an unfundable structure as a compliant one.
 *
 * Basis: `derived`, and from the arithmetic rather than from practice. One is the
 * point where cover stops covering. A lender's own floor is well above it — the 1.30x
 * this model ships is ordinary for contracted infrastructure — but 1.00 is the point
 * below which the remedy stops being a judgement call at all.
 */
export const MIN_DEFENSIBLE_DSCR_COVENANT = 1;

export interface CoverShortfall {
  /** The covenant in force. */
  covenant: number;
  /** The minimum stabilised cover the structure actually reaches. */
  cover: number;
  /** Gearing as entered. */
  current: number;
  /** The most gearing this cash flow carries at the covenant in force. */
  supported: number;
  /**
   * A covenant the structure as it stands would clear, rounded down to a hundredth
   * so it is a figure somebody would write in a term sheet.
   *
   * Null when what the structure achieves is below 1.00x, because then there is no
   * defensible covenant to move to and the only honest remedy is less debt.
   */
  achievable: number | null;
}

/**
 * Is the debt larger than the cash flow supports, and by how much?
 *
 * Returned as data rather than rendered, so the decision can be tested without a
 * browser and so the two remedies are computed in one place instead of in the markup
 * that offers them.
 *
 * Null when there is nothing to offer: no debt, no covenant, or a structure that
 * already clears. Computing the supported gearing costs about eighteen runs of the
 * model, so the early return matters.
 */
export function coverShortfall(
  inputs: ModelInputs,
  minDscrStabilised: number | null,
  ungeared: boolean,
): CoverShortfall | null {
  const covenant = inputs.finance.dscrCovenant;
  const cover = minDscrStabilised;
  if (ungeared || !(covenant > 0) || cover === null || cover >= covenant) return null;

  /**
   * Ceiling at the gearing already entered: the offer is to take debt out, never to
   * put more in on the strength of a breach.
   *
   * This was documented as expressing an intent that could not actually bind: cover was
   * held to fall monotonically as gearing rises, so a structure breaching at 65% would
   * breach worse above it and the search would come back below the entered figure
   * whatever ceiling it was given. Raising the ceiling to 95 changed no answer under
   * mutation testing, which is consistent with that and does not establish it.
   *
   * It is not true. Cover is a `Math.min` over the stabilised years and is non-monotone
   * in gearing where the year setting the minimum changes — see the rounding note in
   * `gearingForCovenant`, and generator v5 seed 1,089,098, where cover rises with gearing
   * across an interval. A structure that breaches at its entered gearing can therefore
   * clear slightly above it, which means this ceiling does real work: without it the
   * Financing section could answer too much debt by proposing more of it. The mutation
   * that raised it to 95 survived because no reference case sits on such an interval, not
   * because the ceiling is inert.
   */
  const supported = gearingForCovenant(inputs, inputs.finance.gearingPct);
  const rounded = Math.floor(cover * 100) / 100;
  return {
    covenant,
    cover,
    current: inputs.finance.gearingPct,
    supported,
    achievable: rounded >= MIN_DEFENSIBLE_DSCR_COVENANT ? rounded : null,
  };
}
