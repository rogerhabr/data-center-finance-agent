import { sizeDebt, type DebtSizing } from '../debtSizing.js';
import { COVENANT_EPSILON_RELATIVE } from '../financing.js';
import { runModel } from '../model.js';
import { checkInvariants, type Violation } from './invariants.js';
import type { ModelInputs, ModelResults } from '../types.js';

/**
 * What must be true of a debt the model sized itself.
 *
 * Sizing is the one part of the financing the main campaign cannot reach. It costs
 * sixteen runs of the model per case, so folding it into a 3.2M sweep would turn
 * forty-six minutes into twelve hours, and the campaign would be measuring the
 * bisection rather than the engine. So it gets a run of its own, bounded, with its own
 * denominator and its own bound — a few thousand cases is enough to say something
 * honest about a function that had no randomised coverage at all.
 *
 * These are invariants, not expected values. Nobody knows what gearing a case nobody
 * has looked at should carry; what is knowable is that whatever comes back clears the
 * covenant it was sized to, respects the ceiling it was given, and does not depend on
 * the gearing that happened to be on the case beforehand.
 */

/**
 * What a sizing check is given: the case, and the sizing on demand.
 *
 * Memoised per call and held in a closure rather than at module scope. The covenant
 * cache in the main invariants was keyed on its arguments at module level, and a
 * mutation breaking the invalidation made every case after the first reuse the first
 * one's answer — internally consistent, so nothing failed, while the corpus measured
 * one case several million times. No test could see it. A per-call closure makes that
 * unrepresentable, which is a better guarantee than a test.
 */
export interface SizingContext {
  inputs: ModelInputs;
  /** The sizing under the case's own ceiling. */
  sizing: () => DebtSizing;
  /** The same case funded at what the sizing returned. */
  sized: () => ModelInputs;
  sizedResults: () => ModelResults;
}

export interface SizingInvariant {
  family: string;
  run: (ctx: SizingContext) => Violation[];
}

function once<T>(make: () => T): () => T {
  let value: T | undefined;
  let made = false;
  return () => {
    if (!made) {
      value = make();
      made = true;
    }
    return value as T;
  };
}

/**
 * Exported so a campaign can prove these checks can fail.
 *
 * Sizing reads only inputs and computes the rest itself, so there is no result to
 * corrupt from outside the way the main sweep corrupts `effectivePue`: every valid
 * input produces a correct answer by definition. The corruption has to go into the
 * context — claim a sized case more geared than the sizing actually returned, and S1
 * must notice the breach. Without that, a clean sizing run would be unfalsifiable.
 */
export function sizingContextFor(inputs: ModelInputs): SizingContext {
  const sizing = once(() => sizeDebt(inputs));
  const sized = once(
    (): ModelInputs => ({
      ...inputs,
      finance: { ...inputs.finance, gearingPct: sizing().gearingPct },
    }),
  );
  return { inputs, sizing, sized, sizedResults: once(() => runModel(sized())) };
}

/**
 * S1 — the sized case clears the covenant it was sized to.
 *
 * The whole claim. Cover falls as gearing rises, and the search only ever moves its
 * lower bound to a gearing it has seen clear, then rounds that down — so the answer
 * clears by construction *if* cover really is monotone in gearing. Monotonicity is a
 * property of the model, not a guarantee about it, and this is the check that would
 * notice it failing.
 *
 * Null cover is not a breach. It means no debt service to cover, which happens at zero
 * gearing — the honest answer for a case whose cash flow supports no debt at all.
 */
function s1SizedCaseClears(ctx: SizingContext): Violation[] {
  const { covenant, bound } = ctx.sizing();
  const cover = ctx.sizedResults().minDscrStabilised;
  if (!(covenant > 0)) return [];
  /*
   * A case with no measurable cover is not a breach, and it is not a pass either. It
   * is reported as `untested`, and S8 is what holds that label honest. Asserting a
   * breach here was this check's first version and it fired on 28 of 191 cases — all
   * of them cases whose horizon ends before the debt amortises, none of them defects.
   */
  if (bound === 'untested') return [];
  if (cover === null) {
    return ctx.sizing().gearingPct > 0
      ? [
          {
            id: 'S1',
            detail: `sized to ${ctx.sizing().gearingPct}% gearing with no cover against a ${covenant} covenant, and did not report it as untested`,
          },
        ]
      : [];
  }
  // Relative, because covenants run from 1.0x to 2.0x and the margin from rounding
  // the gearing down a tenth of a point is far larger than this.
  const epsilon = Math.abs(covenant) * COVENANT_EPSILON_RELATIVE;
  return cover >= covenant - epsilon
    ? []
    : [
        {
          id: 'S1',
          detail: `sized to ${ctx.sizing().gearingPct}% gearing and still breaches: cover ${cover} against covenant ${covenant}`,
        },
      ];
}

/**
 * S2 — the answer is a gearing: finite, not negative, not above the ceiling.
 *
 * Recorded, because one obvious mutation cannot reach it: raising the search's upper
 * bound from the ceiling to 95 changes no answer at all — 0 of 565 cases came back above
 * their ceiling — since the early return already covers a ceiling that clears, and once
 * inside the loop nothing above the ceiling clears either. That inertness depends on
 * cover falling as gearing rises. S2 is kept for the case where it does not: a
 * non-monotone cover curve plus a search bound above the ceiling is how an answer gets
 * out over the top, and it is caught by nothing else. A mutation returning the ceiling
 * scaled up does fire it, which is what shows it is not vacuous.
 */
function s2WithinCeiling(ctx: SizingContext): Violation[] {
  const { gearingPct, ceilingPct } = ctx.sizing();
  const bad: Violation[] = [];
  if (!Number.isFinite(gearingPct)) {
    bad.push({ id: 'S2', detail: `sized gearing is ${gearingPct}` });
    return bad;
  }
  if (gearingPct < 0) bad.push({ id: 'S2', detail: `sized gearing is negative: ${gearingPct}` });
  if (gearingPct > ceilingPct) {
    bad.push({ id: 'S2', detail: `sized gearing ${gearingPct} exceeds its ceiling ${ceilingPct}` });
  }
  return bad;
}

/**
 * S3 — which test bound the debt agrees with what came back.
 *
 * A lender's credit paper states this, and the model states it too, in the provenance
 * line the populate agent writes. If the label and the number disagree the case reads
 * as constrained by a policy it is not actually constrained by.
 */
function s3BoundAgrees(ctx: SizingContext): Violation[] {
  const { gearingPct, ceilingPct, bound } = ctx.sizing();
  const atCeiling = gearingPct >= ceilingPct;
  const wrong =
    bound === 'ceiling'
      ? !atCeiling
      : bound === 'covenant'
        ? atCeiling
        : // An untested covenant never constrained anything, so the answer is the
          // ceiling — but it is at the ceiling by default rather than because the
          // ceiling was the binding test, which is why it has its own label.
          !atCeiling;
  return wrong
    ? [
        {
          id: 'S3',
          detail: `reports ${bound} at ${gearingPct}% against a ${ceilingPct}% ceiling`,
        },
      ]
    : [];
}

/**
 * S4 — a tighter covenant cannot support more debt.
 *
 * The direction the whole exercise depends on. It is worth its own sizing because a
 * sign error here would not show up as a breach on any single case: every case would
 * clear its own covenant while the function answered the opposite question.
 */
function s4TighterCovenantSizesLower(ctx: SizingContext): Violation[] {
  const { covenant, gearingPct } = ctx.sizing();
  const tighter = covenant > 0 ? covenant * 1.25 : 1.3;
  const under = sizeDebt({
    ...ctx.inputs,
    finance: { ...ctx.inputs.finance, dscrCovenant: tighter },
  }).gearingPct;
  return under <= gearingPct
    ? []
    : [
        {
          id: 'S4',
          detail: `a ${tighter} covenant supports ${under}% where ${covenant} supports ${gearingPct}%`,
        },
      ];
}

/**
 * S5 — the answer does not depend on the gearing already on the case.
 *
 * Sizing asks what the cash flow supports, which is a fact about the cash flow. The
 * search overrides the gearing on every probe, so the incoming figure cannot matter —
 * but `coverShortfall` deliberately ceilings at the entered gearing, and the two
 * functions are one refactor away from each other. This is what would notice.
 */
function s5IgnoresIncomingGearing(ctx: SizingContext): Violation[] {
  const { gearingPct, ceilingPct } = ctx.sizing();
  const from = ctx.inputs.finance.gearingPct;
  // Somewhere else entirely, and inside the ceiling so the comparison is about the
  // starting point rather than about a ceiling the probe moved.
  const elsewhere = from > ceilingPct / 2 ? ceilingPct / 4 : (ceilingPct * 3) / 4;
  const again = sizeDebt({
    ...ctx.inputs,
    finance: { ...ctx.inputs.finance, gearingPct: elsewhere },
  }).gearingPct;
  return again === gearingPct
    ? []
    : [
        {
          id: 'S5',
          detail: `sized to ${gearingPct}% from ${from}% but ${again}% from ${elsewhere}%`,
        },
      ];
}

/**
 * S6 — a ceiling below what the covenant supports is the thing that binds.
 *
 * The other half of `min(ceiling, what cover allows)`. Without it the ceiling could be
 * ignored entirely on every case whose cover happens to bind first, which is every
 * case the shipped defaults produce.
 */
function s6CeilingBinds(ctx: SizingContext): Violation[] {
  const { gearingPct, bound } = ctx.sizing();
  // On an untested case every ceiling is returned unchanged, so this would be asserting
  // the tautology rather than that the ceiling binds against a live cover test.
  if (bound === 'untested') return [];
  if (!(gearingPct > 0.2)) return [];
  // Deliberately under the answer, so only the ceiling can decide.
  const low = Math.floor(gearingPct * 10) / 10 / 2;
  const sizing = sizeDebt(ctx.inputs, low);
  const bad: Violation[] = [];
  if (sizing.gearingPct !== low) {
    bad.push({ id: 'S6', detail: `a ${low}% ceiling returned ${sizing.gearingPct}%` });
  }
  if (sizing.bound !== 'ceiling') {
    bad.push({ id: 'S6', detail: `a ${low}% ceiling under a supported ${gearingPct}% reports ${sizing.bound}` });
  }
  return bad;
}

/**
 * S7 — the engine's own invariants hold on the sized case.
 *
 * Sizing produces a case no generator drew: the same inputs at a gearing chosen by a
 * bisection. The main campaign never sees it. Everything the engine must satisfy on a
 * generated case it must satisfy on this one, and running the existing register over it
 * costs one pass.
 */
function s7EngineHoldsOnSizedCase(ctx: SizingContext): Violation[] {
  return checkInvariants(ctx.sized(), ctx.sizedResults()).map((v) => ({
    id: 'S7',
    detail: `the sized case violates ${v.id}: ${v.detail}`,
  }));
}

/**
 * S8 — `untested` is claimed exactly when the covenant could not be tested.
 *
 * The label is the whole remedy for the arm that was documented as unreachable and is
 * not, so it has to mean what it says in both directions. Claimed when cover *is*
 * measurable, it excuses a case that was actually tested and failed; withheld when
 * cover is absent, it reports a ceiling as though a covenant had cleared.
 */
function s8UntestedIsHonest(ctx: SizingContext): Violation[] {
  const { covenant, bound, gearingPct } = ctx.sizing();
  const cover = ctx.sizedResults().minDscrStabilised;
  const unmeasurable = covenant > 0 && gearingPct > 0 && cover === null;
  if (bound === 'untested' && !unmeasurable) {
    return [
      {
        id: 'S8',
        detail: `claims untested at ${gearingPct}% though cover is ${cover} against a ${covenant} covenant`,
      },
    ];
  }
  if (bound !== 'untested' && unmeasurable) {
    return [
      {
        id: 'S8',
        detail: `reports ${bound} at ${gearingPct}% though there is no cover to test against a ${covenant} covenant`,
      },
    ];
  }
  return [];
}

export const SIZING_INVARIANTS: readonly SizingInvariant[] = [
  { family: 'S1', run: s1SizedCaseClears },
  { family: 'S2', run: s2WithinCeiling },
  { family: 'S3', run: s3BoundAgrees },
  { family: 'S4', run: s4TighterCovenantSizesLower },
  { family: 'S5', run: s5IgnoresIncomingGearing },
  { family: 'S6', run: s6CeilingBinds },
  { family: 'S7', run: s7EngineHoldsOnSizedCase },
  { family: 'S8', run: s8UntestedIsHonest },
];

/**
 * `register` is a seam, not a feature — the same one the main checker carries.
 *
 * Every check returns nothing on a sound case, so a test comparing this function's
 * output against the register's own sum cannot tell a full iteration from a truncated
 * one. Probes that record being called can.
 */
export function checkSizing(
  inputs: ModelInputs,
  register: readonly SizingInvariant[] = SIZING_INVARIANTS,
): Violation[] {
  return checkSizingContext(sizingContextFor(inputs), register);
}

/** The same, on a context the caller built — including a deliberately wrong one. */
export function checkSizingContext(
  ctx: SizingContext,
  register: readonly SizingInvariant[] = SIZING_INVARIANTS,
): Violation[] {
  return register.flatMap((check) => check.run(ctx));
}
