import { coverShortfall, sizeDebt } from '../engine/debtSizing.js';
import { stageRef } from '../state.js';
import { runFinancing, type Criterion } from '../engine/financing.js';
import { runModel } from '../engine/model.js';
import { applyAxis, type SensitivityAxis } from '../engine/sensitivity.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';

/**
 * The help agent: how to resolve a value that failed its test.
 *
 * A failing criterion already says what it is and what it was measured against. What it
 * does not say is what to do about it, and the answer is never one input — cover is
 * revenue over debt service, so it moves with the price, the occupancy, the operating
 * cost, the margin, the tenor and the gearing, and which of those a reader should touch
 * first depends on which is a real lever on their deal and which is a number they
 * invented. So this returns an ordered list rather than a fix, and the order is the one
 * that resolves the value with the least violence to the rest of the case.
 *
 * Two rules keep it honest, and they are the reason it is a module rather than a block of
 * copy in the markup.
 *
 * **A target is only stated when the model can compute it.** "Reduce gearing to 45.6%"
 * is defensible because the cover test solves for it. "Raise the price to $210" is not,
 * because the price that clears a covenant depends on the whole case and this is not the
 * break-even solver. So a step either carries a figure the model derived, or it names a
 * direction and the field, and never a plausible-looking number in between.
 *
 * **A step is only offered as applicable when applying it resolves the test.** Anything
 * else is advice, shown without a button. Offering to apply a step that leaves the value
 * still failing teaches people that the buttons do not work.
 */

export interface ResolutionStep {
  /** What to do, in the imperative, naming the field as it appears on screen. */
  action: string;
  /** Which stage the field is on, so the reader can get there. */
  stage: string;
  /** Why this moves the failing value, in the model's own terms. */
  why: string;
  /**
   * The change to make, where the model solved for one. Null means the direction is known
   * and the magnitude is the reader's judgement — not that the step is vague.
   *
   * Expressed as a sensitivity axis rather than a field, because an axis is the model's
   * own vocabulary for "move this one thing" and it carries the couplings a field poke
   * misses. Setting `priceUsdPerKwMonth` on a case priced in yield mode changes nothing
   * at all: `applyAxis` switches the mode with it. Lease term drags the exit and the
   * horizon the same way. A field path would have let a step claim a change it did not
   * actually make, and the button would have appeared to do nothing.
   */
  apply: { axis: SensitivityAxis; value: number } | null;
}

export interface Resolution {
  /** The criterion this resolves, by id. */
  id: string;
  /** One line stating the gap, in the units the reader is looking at. */
  gap: string;
  steps: readonly ResolutionStep[];
  /**
   * Why there is nothing to offer, when there is nothing.
   *
   * Null when steps exist. A resolution with no steps and no reason is a shrug, and the
   * one case that produces it — a test that cannot be evaluated at all — has a specific
   * cause worth stating.
   */
  blocked: string | null;
}

/**
 * How far a solved figure may move an input before it stops being a fix.
 *
 * The solve is arithmetic and it does not know when its answer is absurd. On the reference
 * case loan life cover is cleared by a contract price of 627 against the 165 entered — a
 * rise of 280%, correct to the decimal and a different deal rather than a repair to this
 * one. A button there is a trap: it clears the test, which is the rule buttons are held
 * to, and leaves a case nobody would underwrite.
 *
 * So beyond this the figure is still reported, because "no sane price fixes loan life
 * cover" is exactly what a reader needs to know, and the button is withheld.
 *
 * Basis: `estimated`, and it is a judgement about deals rather than arithmetic. Half again
 * on a price, a multiple or a cost is where a reviewer stops asking whether the number is
 * right and starts asking whether it is the same scheme. A tighter or looser bound is
 * defensible; the round 1.5 is the confession that nothing published sets it.
 */
const PRACTICAL_LIFT_LIMIT = 1.5;

// Derived, like the others. This was the fourth hardcoded copy of the stage numbering in
// the codebase, and the one that survived three earlier passes at removing them.
const ASSUMPTIONS = stageRef('assumptions');
/*
 * Derived, and not a moment too soon: this file still said "07 Financing" after the bill
 * of quantities moved Financing to 08, and no test caught it — the guards cover the
 * resolutions and the lexicon, not these three. They are the last hardcoded copies of the
 * stage numbering in the codebase.
 */
const FINANCING = stageRef('financing');
const ARCHITECTURE = stageRef('architecture');
const COST = stageRef('cost');

/**
 * Solve an axis for the value at which a criterion just clears its own threshold.
 *
 * The gap this closes. Every revenue step used to read "raise the contract price", with a
 * direction and no figure, on the stated grounds that the price which clears a covenant is
 * a break-even solve the agent did not perform. It is one, and the engine already performs
 * them — so not performing it here was a limitation of this module rather than of the
 * model, and the honest fix was to do the solve instead of explaining why there was no
 * number.
 *
 * Bisection on the criterion's own value rather than on a sensitivity metric, because the
 * metrics cover minimum DSCR, development yield and the four IRRs and stop there: loan
 * life cover, interest cover, leverage and the reserve tail have no metric, and inventing
 * one for each would put six new entries into a union the sensitivity grid and the
 * workbook both read. Reading the criterion back from `runFinancing` works for all eleven
 * with no new vocabulary.
 *
 * Returns null when no value inside the bracket clears it, which is a real answer and a
 * useful one: no price within four times the current one rescues a case whose problem is
 * its cost base. The step then stays advice and says so.
 *
 * The bracket must be ordered so that its high end is the clearing one. That is not a
 * convention, it is what the rounding depends on, and the precondition below checks it
 * rather than trusting the caller.
 */
function solveAxis(
  inputs: ModelInputs,
  axis: SensitivityAxis,
  criterion: Criterion,
  bracket: readonly [number, number],
): number | null {
  const valueAt = (v: number): number | null => {
    const next = applyAxis(inputs, axis, v);
    const found = runFinancing(next, runModel(next)).criteria.find((c) => c.id === criterion.id);
    return found?.value ?? null;
  };
  const clears = (v: number | null): boolean => {
    if (v === null) return false;
    return criterion.sense === 'min' ? v >= criterion.threshold : v <= criterion.threshold;
  };

  const [lo, hi] = bracket;
  /*
   * The far end has to clear, or there is nothing to bisect towards. Checked rather than
   * assumed: on a case whose cost base is the problem, no price clears at all.
   *
   * Recorded: this and the re-check on the rounded answer below protect each other, so
   * neither can be killed on its own — removing either leaves the other returning null for
   * an unreachable target, and mutation testing reports both as surviving. Both are kept
   * because they fail differently. Without this one an unreachable case does forty
   * pointless model runs before returning null; without the other, a target that clears at
   * the bracket end but not at the rounded answer would be offered as a figure that does
   * not clear.
   */
  if (!clears(valueAt(hi))) return null;
  if (clears(valueAt(lo))) return lo;

  let low = lo;
  let high = hi;
  /*
   * Forty halvings, which resolves a $150 price to about 1e-13 — far finer than needed,
   * and the loop is cheap next to the model run inside it. The answer is then rounded
   * *away* from the threshold, so the figure offered clears rather than lands exactly on
   * it: a covenant met to fifteen decimal places is a covenant that fails the moment
   * anything is rounded for display.
   */
  for (let i = 0; i < 40; i += 1) {
    const mid = (low + high) / 2;
    if (clears(valueAt(mid))) high = mid;
    else low = mid;
  }
  /*
   * Always rounded up, and the criterion's sense has nothing to do with it.
   *
   * The first version rounded up for a minimum and down for a maximum, which confused two
   * different directions: whether the criterion wants its value above or below a threshold,
   * and which way along *the axis* the value improves. On leverage — a maximum — a higher
   * price still clears, because it raises the earnings the debt is measured against. So the
   * clearing side was `high` and the code took `low`, landed below the break-even, and the
   * guard below turned the whole answer into null. Leverage silently got no figure at all.
   *
   * By construction `high` is always the clearing side: the precondition established that
   * `hi` clears, and `high` only ever moves to a midpoint that clears. Rounding it further
   * up therefore stays clearing for any monotone axis, whichever way the criterion reads.
   */
  const rounded = Math.ceil(high * 100) / 100;
  return clears(valueAt(rounded)) ? rounded : null;
}

/** The steps that raise cover, in the order that costs the case least. */
function coverSteps(inputs: ModelInputs, results: ModelResults, level: number, criterion: Criterion): ResolutionStep[] {
  const steps: ResolutionStep[] = [];
  const shortfall = coverShortfall(inputs, results.minDscrStabilised, false);

  /*
   * Resizing the debt comes first because it is the only step with a figure the model
   * solved, and because it is what a lender would do: debt is sized to the cover ratio,
   * so a structure that fails one is over-geared by definition rather than short of
   * revenue.
   */
  if (shortfall && shortfall.supported < inputs.finance.gearingPct) {
    steps.push({
      action: `Reduce Debt / equity to ${shortfall.supported.toFixed(1)}%`,
      stage: ASSUMPTIONS,
      why: `The most this cash flow carries at a ${level.toFixed(2)}× cover test. It is the figure a lender would size to, and it resolves the breach without assuming anything new about the deal.`,
      apply: { axis: 'gearing', value: shortfall.supported },
    });
  }

  if (inputs.finance.debtTenorYears < inputs.technical.horizonYears) {
    steps.push({
      action: 'Lengthen the Tenor',
      stage: ASSUMPTIONS,
      why: 'Spreading the same principal over more years lowers annual debt service, which raises cover without touching revenue. It costs more interest in total and it has to fit inside the reserve tail a lender wants.',
      apply: null,
    });
  }

  steps.push(priceStep(inputs, criterion));

  steps.push({
    action: 'Reduce the operating cost build-up',
    stage: ASSUMPTIONS,
    why: 'Every dollar off opex is a dollar of cash available for debt service. Fixed opex per MW and the management fee are the two largest lines on most cases.',
    apply: null,
  });

  if (inputs.finance.interestRatePct > 0) {
    steps.push({
      action: 'Reduce the Interest rate',
      stage: ASSUMPTIONS,
      why: 'Lower margin is lower debt service. Worth testing to see how much of the breach is the pricing of the debt rather than the deal, but it is a negotiation, not an input you own.',
      apply: null,
    });
  }

  return steps;
}

/**
 * The revenue step, with the price that clears the test where the solve finds one.
 *
 * Shared, because every failing criterion that revenue can move wants the same step and
 * the same caveat. The caveat is the point: a price the model solved for is a fact about
 * the arithmetic, not permission to use it. A covenant cleared by typing in a price the
 * market will not pay is a covenant cleared on paper, and the step says so whether or not
 * it carries a figure.
 */
function priceStep(inputs: ModelInputs, criterion: Criterion): ResolutionStep {
  /*
   * The entered rate, narrowed to "a rate that exists and is positive".
   *
   * This function already drew that distinction — it fell back to a search bracket and
   * dropped the percentage clause when there was no rate to be a percentage of. Null
   * joins zero on the same side of it: an absent rate and a rate of nothing both leave
   * nothing to measure a lift against.
   */
  const current = inputs.commercial.priceUsdPerKwMonth;
  const entered = current !== null && current > 0 ? current : null;
  const base = entered ?? 100;
  const solved = solveAxis(inputs, 'lease-price', criterion, [base, base * 4]);

  if (solved === null) {
    return {
      action: 'Raise Contract price or Stabilised occupancy',
      stage: ASSUMPTIONS,
      why:
        `No contract price up to four times the current ${base.toFixed(0)} clears ${criterion.label}, ` +
        'so revenue is not the lever here — the cost base, the structure or the covenant is. ' +
        'Raising the price still moves the value the right way; it will not resolve it on its own.',
      apply: null,
    };
  }

  const lift = entered === null ? null : ((solved - entered) / entered) * 100;
  const drastic = entered !== null && solved > entered * PRACTICAL_LIFT_LIMIT;
  return {
    action: `Raise Contract price to ${solved.toFixed(2)}`,
    stage: ASSUMPTIONS,
    why:
      `The price at which ${criterion.label} just reaches ${criterion.threshold.toFixed(2)}${criterion.unit}` +
      (lift === null || entered === null
        ? ''
        : `, which is ${lift > 0 ? 'up' : 'down'} ${Math.abs(lift).toFixed(0)}% on the ${entered.toFixed(2)} entered`) +
      '. ' +
      (drastic
        ? `That is more than half again on the price, which makes it a different scheme rather than a fix to this one — so it is offered as evidence that revenue is not the lever on ${criterion.label}, not as a change to make. The cost base or the structure is where this one is resolved.`
        : 'Solved against the covenant itself, so it is arithmetic rather than a target — only take it if the market actually pays it, because a covenant cleared by a price nobody will sign is cleared on paper.'),
    apply: drastic ? null : { axis: 'lease-price', value: solved },
  };
}

/**
 * The exit multiple, solved, for a return that depends on the sale.
 *
 * Only offered on the levered return. The multiple cannot move a cover ratio or a
 * development yield at all — the yield is struck before any exit assumption — so putting
 * it on those would be a step that provably does nothing.
 */
function exitMultipleStep(inputs: ModelInputs, criterion: Criterion): ResolutionStep {
  const current = inputs.finance.exitEbitdaMultiple;
  const base = current > 0 ? current : 10;
  const solved = solveAxis(inputs, 'exit-multiple', criterion, [base, base * 3]);

  if (solved === null) {
    return {
      action: 'Test the exit multiple',
      stage: ASSUMPTIONS,
      why:
        `No multiple up to three times the current ${base.toFixed(1)}× clears ${criterion.label}, so the ` +
        'shortfall is in operations rather than in the sale. That is the more honest place for it to be: a ' +
        'return rescued by a multiple is a return that depends on somebody else paying more than you did.',
      apply: null,
    };
  }
  const drastic = current > 0 && solved > current * PRACTICAL_LIFT_LIMIT;
  return {
    action: `Raise the Exit EBITDA multiple to ${solved.toFixed(1)}×`,
    stage: ASSUMPTIONS,
    why:
      `The multiple at which ${criterion.label} just reaches ${criterion.threshold.toFixed(2)}${criterion.unit}, ` +
      `against the ${current.toFixed(1)}× entered. ` +
      (drastic
        ? 'That is more than half again on the multiple, which is a bet on the buyer rather than a change to the asset — reported so the size of it is visible, not offered as a fix.'
        : 'Check it against the exit cap rate the panel reports before using it — a multiple chosen to clear a hurdle is the assumption a buyer is least likely to share.'),
    apply: drastic ? null : { axis: 'exit-multiple', value: solved },
  };
}

/**
 * What to do about a criterion that failed.
 *
 * Only called for a failing criterion. A passing one needs no resolution and a marginal
 * one is not a breach — offering to fix either would be the model inventing work.
 */
export function resolveCriterion(
  criterion: Criterion,
  inputs: ModelInputs,
  results: ModelResults,
): Resolution {
  const { id, label, value, threshold, unit, sense } = criterion;
  const shown = value === null ? 'n/a' : `${value.toFixed(2)}${unit}`;
  const gap =
    value === null
      ? `${label} cannot be computed, so it cannot be cleared.`
      : `${label} is ${shown} against a ${sense === 'min' ? 'minimum' : 'maximum'} of ${threshold.toFixed(2)}${unit}.`;

  if (value === null) {
    return {
      id,
      gap,
      steps: [],
      blocked:
        'The model has no figure for this test, so there is nothing to move towards the threshold. ' +
        'That is usually a case with no debt service in any stabilised year — a horizon that ends before ' +
        'the debt amortises — and the fix is the horizon or the tenor, not this covenant.',
    };
  }

  const steps: ResolutionStep[] = [];

  switch (id) {
    case 'dscr-covenant':
    case 'dscr-lockup':
    case 'icr':
    case 'llcr':
    case 'plcr':
      steps.push(...coverSteps(inputs, results, threshold, criterion));
      break;

    case 'gearing':
      /*
       * The one case with two genuinely different remedies, and the model must not choose.
       * Gearing above its ceiling is either too much debt or a ceiling set below what this
       * deal is underwritten at, and which of the two is true is a mandate question.
       */
      steps.push({
        action: `Reduce Debt / equity to ${threshold.toFixed(1)}%`,
        stage: ASSUMPTIONS,
        why: 'Brings the funded position inside the ceiling it is judged against. The gearing tested is struck on funded cost, so capitalised interest and the arrangement fee are inside it — which is why it can exceed the percentage you typed.',
        apply: { axis: 'gearing', value: threshold },
      });
      steps.push({
        action: 'Or raise Maximum gearing to what the mandate allows',
        stage: FINANCING,
        why: 'The ceiling is a policy, not a property of the deal. If the real mandate is higher, the honest change is here rather than to the structure — but it is also the ceiling the sizing respects, so raising it lets the cover test carry more debt.',
        apply: null,
      });
      break;

    case 'debt-to-ebitda':
      steps.push({
        action: 'Reduce Debt / equity',
        stage: ASSUMPTIONS,
        why: 'Leverage is peak debt over stabilised earnings, so less debt moves it directly. Cover and leverage usually fail together, and resizing the debt fixes both.',
        apply: null,
      });
      steps.push(priceStep(inputs, criterion));
      break;

    case 'reserve-tail':
      steps.push({
        action: 'Shorten the Tenor',
        stage: ASSUMPTIONS,
        why: 'The tail is the years the asset runs on after the debt is repaid. Repaying sooner lengthens it, at the cost of higher annual debt service and therefore lower cover.',
        apply: null,
      });
      steps.push({
        action: 'Extend the Model horizon',
        stage: ARCHITECTURE,
        why: 'The tail is measured to the end of the modelled life. If the asset genuinely runs longer than the horizon, the horizon is what is wrong — but do not lengthen it merely to pass this test.',
        apply: null,
      });
      break;

    case 'debt-life':
      steps.push({
        action: 'Shorten the Tenor',
        stage: ASSUMPTIONS,
        why: 'Weighted average life is principal-weighted, so a shorter facility amortises faster and reduces it. It raises annual debt service, so check cover afterwards.',
        apply: null,
      });
      break;

    case 'equity-irr':
      steps.push({
        action: 'Test the exit first',
        stage: ASSUMPTIONS,
        why: 'Exit year and exit multiple usually carry more of the levered return than anything in operations. Check how much of the shortfall is the sale rather than the asset — the panel reports the return with and without terminal value for exactly this.',
        apply: null,
      });
      steps.push(priceStep(inputs, criterion));
      steps.push(exitMultipleStep(inputs, criterion));
      steps.push({
        action: 'Or reduce the cost basis',
        stage: COST,
        why: 'Development yield is the return before any financing or exit assumption. If the yield is thin the return cannot be rescued by structuring, and the price or the cost is what has to move.',
        apply: null,
      });
      steps.push({
        action: 'Consider more debt, if cover allows it',
        stage: ASSUMPTIONS,
        why: 'Leverage raises the levered return while the asset earns more than the debt costs. Check what the cover test supports before reaching for it — on most cases here it is already the binding constraint.',
        apply: null,
      });
      break;

    case 'development-yield':
      steps.push(priceStep(inputs, criterion));
      steps.push({
        action: 'Reduce the cost basis',
        stage: COST,
        why: 'The four direct rates per MW and the indirect percentages. On a small hall the fixed elements — land, shell, incoming HV — dominate, and no price clears them.',
        apply: null,
      });
      break;

    default:
      break;
  }

  return {
    id,
    gap,
    steps: verified(steps, criterion, inputs),
    blocked:
      steps.length > 0
        ? null
        : `There is no guided resolution for ${label} yet. The value and its threshold are both on this row, and the inputs behind it are on ${ASSUMPTIONS}.`,
  };
}

/**
 * Demote any step whose figure does not actually clear the test.
 *
 * Enforced here rather than left to the caller, because it was a rule in a comment and
 * duly went unenforced: resizing the debt to what the DSCR covenant supports clears the
 * DSCR tests and does *not* clear loan life or project life cover, and the button was
 * offered on all four. A button that leaves the value failing teaches people the buttons
 * do not work, which costs more than the button was worth.
 *
 * The step survives as advice rather than being dropped, because the direction is still
 * right — less debt does raise cover — and a reader who takes it has made progress. What
 * changes is that it stops claiming to be sufficient.
 *
 * Costs one run of the model per step carrying a figure, and only when a reader opens a
 * balloon, which is a click rather than a keystroke.
 */
function verified(
  steps: readonly ResolutionStep[],
  criterion: Criterion,
  inputs: ModelInputs,
): ResolutionStep[] {
  return steps.map((step) => {
    if (step.apply === null) return step;
    const clears = stepClears(step, criterion, inputs, runModel, (next, results) =>
      runFinancing(next, results).criteria,
    );
    if (clears) return step;
    return {
      ...step,
      apply: null,
      why:
        `${step.why} On this case it is not enough on its own: it moves ${criterion.label} the right way ` +
        `without reaching ${criterion.threshold.toFixed(2)}${criterion.unit}, so it has to be combined with ` +
        'one of the steps below.',
    };
  });
}

/**
 * Would applying this step actually clear the test?
 *
 * Run before a step is offered with a button, because a button that leaves the value
 * failing is worse than no button. It costs one run of the model per step, which is why
 * only steps carrying a derived target are checked — the rest are advice and say so.
 */
export function stepClears(
  step: ResolutionStep,
  criterion: Criterion,
  inputs: ModelInputs,
  run: (next: ModelInputs) => ModelResults,
  criteriaOf: (next: ModelInputs, results: ModelResults) => readonly Criterion[],
): boolean {
  if (step.apply === null) return false;
  const next = applyAxis(inputs, step.apply.axis, step.apply.value);
  const after = criteriaOf(next, run(next)).find((c) => c.id === criterion.id);
  return after !== undefined && after.status !== 'fail';
}

/** The sized gearing, for a reader who wants the figure without the balloon. */
export function supportedGearing(inputs: ModelInputs): number {
  return sizeDebt(inputs).gearingPct;
}
