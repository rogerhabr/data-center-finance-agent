import { coverShortfall, sizeDebt } from '../engine/debtSizing';
import { runFinancing, type Criterion } from '../engine/financing';
import { runModel } from '../engine/model';
import type { ModelInputs, ModelResults } from '../engine/types';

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
   * The value to set, where the model derived one. Null means the direction is known and
   * the magnitude is the reader's judgement — not that the step is vague.
   *
   * Typed to the exact field rather than to a string path, so the patch call is checked
   * rather than cast. Every derived target today is a gearing, because gearing is the one
   * input a covenant solves for; a step targeting anything else has to widen this union
   * deliberately, which is the point — a loose `[section, field]` pair would let a step
   * claim a target the compiler cannot verify exists.
   */
  apply: { section: 'finance'; field: 'gearingPct'; value: number } | null;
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

const ASSUMPTIONS = '04 Assumptions';
const FINANCING = '07 Financing';
const ARCHITECTURE = '02 Architecture';
const COST = '03 Cost basis';

/** The steps that raise cover, in the order that costs the case least. */
function coverSteps(inputs: ModelInputs, results: ModelResults, level: number): ResolutionStep[] {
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
      apply: { section: 'finance', field: 'gearingPct', value: shortfall.supported },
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

  steps.push({
    action: 'Raise Contract price or Stabilised occupancy',
    stage: ASSUMPTIONS,
    why: 'Cover is cash over debt service, so revenue is the other half of it. Only move these if the market supports it — a price typed in to clear a covenant is a covenant cleared on paper.',
    apply: null,
  });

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
      steps.push(...coverSteps(inputs, results, threshold));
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
        apply: { section: 'finance', field: 'gearingPct', value: threshold },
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
      steps.push({
        action: 'Raise stabilised earnings',
        stage: ASSUMPTIONS,
        why: 'The other half of the ratio: contract price, stabilised occupancy, or the operating cost build-up. A change here moves cover as well.',
        apply: null,
      });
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
      steps.push({
        action: 'Raise Contract price or reduce the cost basis',
        stage: `${ASSUMPTIONS} / ${COST}`,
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
      steps.push({
        action: 'Raise Contract price or Stabilised occupancy',
        stage: ASSUMPTIONS,
        why: 'Yield is stabilised earnings over funded cost and carries no financing assumption, so only the revenue or the cost can move it. This is the cleanest test of whether the scheme works at all.',
        apply: null,
      });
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
  const next: ModelInputs = {
    ...inputs,
    [step.apply.section]: { ...inputs[step.apply.section], [step.apply.field]: step.apply.value },
  };
  const after = criteriaOf(next, run(next)).find((c) => c.id === criterion.id);
  return after !== undefined && after.status !== 'fail';
}

/** The sized gearing, for a reader who wants the figure without the balloon. */
export function supportedGearing(inputs: ModelInputs): number {
  return sizeDebt(inputs).gearingPct;
}
