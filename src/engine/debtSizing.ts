import { runModel } from './model';
import type { ModelInputs } from './types';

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
 * Cover falls monotonically as gearing rises, so a bisection finds the ceiling.
 * The result is rounded *down* to a tenth of a point to stay on the compliant side
 * of the covenant rather than landing on it, and it never exceeds the judgement
 * default: a case that clears comfortably is not levered up to the limit just
 * because it could be.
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
  return Math.floor(lo * 10) / 10;
}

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
 * Costs about sixteen runs of the model — around 80ms on a full case. That is nothing
 * once, where a case is created, and far too much on every keystroke, which is why
 * this is called at case creation rather than inside `runModel`.
 */
export function sizeDebt(inputs: ModelInputs, ceilingPct?: number): DebtSizing {
  // The case's own maximum-gearing covenant is the ceiling, so a sized position can
  // never breach the very covenant the Financing section judges it against.
  const ceiling = ceilingPct ?? inputs.criteria.maxGearingPct;
  const gearingPct = gearingForCovenant(inputs, ceiling);
  const covenant = inputs.finance.dscrCovenant;
  /*
   * One extra run of the model, to find out whether the covenant was testable at the
   * answer. Six per cent on top of the search's sixteen, for the difference between
   * "the cover test allowed this" and "there was no cover test to run".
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
 * already clears. Computing the supported gearing costs about sixteen runs of the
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
   * It expresses the intent and it cannot actually bind, which is worth saying rather
   * than leaving to be discovered. Cover falls monotonically as gearing rises, so a
   * structure that breaches at 65% breaches worse at anything above it — the search
   * would come back below the entered figure whatever ceiling it was given. Raising
   * this to 95 changes no answer, as mutation testing showed.
   *
   * Kept because it is the honest bound on what is being offered, and because the
   * monotonicity it relies on is a property of the model rather than a guarantee: a
   * future change that broke it would make this the only thing preventing the section
   * from proposing more debt to fix too much debt.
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
