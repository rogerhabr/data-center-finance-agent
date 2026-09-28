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
     * Absent cover is infinite cover, and this branch never runs.
     *
     * `minDscrStabilised` is null only when there is no debt service to cover,
     * which happens only at zero gearing — and the search never probes zero: its
     * first call is the ceiling and every later one a midpoint. So the null arm is
     * a type requirement rather than a live branch, and a mutation turning it into
     * `?? 0` changes no result. It is written the long way round so a reader can
     * see which of the two it is, and `records that the absent-cover arm is
     * unreachable` in the tests pins it as a finding.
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
