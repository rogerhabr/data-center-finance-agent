import { changedFields } from '../autosave.js';
import { SECTION_STAGE, type Advice } from '../engine/advice.js';
import { blankInputs, withDerivedInputs } from '../engine/defaults.js';
import { FIELD_SECTIONS } from '../engine/ledger.js';
import { buildCaseGrid } from '../grid/model.js';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types.js';
import { STAGES, type Stage } from '../state.js';

/**
 * What each stage is for, what it has produced so far, and whether it is safe to move on.
 *
 * The problem this solves is the one a reviewer has on arrival at stage 06 of 12: the page
 * is a form. A form says what it wants and nothing about why, what it has already settled,
 * or what it is still missing. So somebody working a case for the first time reads eighty
 * fields in the order they happen to be laid out, and somebody returning to a case after a
 * week cannot tell which stages they had finished.
 *
 * Three rules this module holds to, each because breaking it would be worse than having no
 * cockpit at all:
 *
 *  1. **Every figure comes from the engine.** Nothing here computes a number. A cockpit
 *     that re-derived its own headline would be a second implementation of the model, and
 *     the two would diverge — which is the defect this repository has been bitten by most.
 *
 *  2. **An unknown is `null` and says why.** A stage with no programme loaded has an
 *     unknown completion date, not a date of zero. Every metric carries an
 *     `unknownBecause` for exactly that case, and the renderer prints the reason rather
 *     than a dash.
 *
 *  3. **It counts, it does not score.** There is no "72% complete" here, because
 *     completeness is not measurable: a field left at its default may be exactly right for
 *     the case, and a progress bar would assert otherwise. What is measurable is how many
 *     fields on a stage have been moved off the empty case by hand, and that is what is
 *     reported, in those words.
 */

/** One live figure a stage has produced, or has not. */
export interface CockpitMetric {
  label: string;
  /** Null means unknown. It never means zero. */
  value: number | null;
  /** How the renderer should format it. */
  format: 'usd' | 'usdPerMw' | 'number' | 'pct' | 'ratio' | 'ratioX' | 'months' | 'count';
  /** Why it is unknown, when it is. Shown instead of the value. */
  unknownBecause?: string;
  /** One line on what the figure means, for somebody who did not build the model. */
  note?: string;
}

export interface Cockpit {
  stage: Stage;
  /** The one sentence that says what this stage settles. */
  decides: string;
  /** What has to be true upstream before this stage means anything. */
  needs: string | null;
  metrics: CockpitMetric[];
  /** Advice raised against this stage's own sections. */
  open: Advice[];
  /** Of those, the ones that stop the stage producing usable output. */
  blocking: Advice[];
  /** How many of this stage's fields have been set by hand, and out of how many. */
  touched: { set: number; total: number; sections: string[] };
  /** The stage before and after, for the flow. */
  previous: Stage | null;
  next: Stage | null;
}

/* ------------------------------------------------------------------ what each decides */

/**
 * One line per stage, in the second person, saying what leaving it settles.
 *
 * Deliberately not a description of the fields — the fields are visible. The useful thing
 * is the decision, because that is what tells a reader whether they are the person who
 * should be filling this page in.
 */
const DECIDES: Record<Stage, string> = {
  populate:
    'Four answers here fill the eighty-odd fields the next three stages would otherwise ask for one at a time, each arriving with its basis attached.',
  grid:
    'The whole case at once — every input with its basis, its source, the document that would settle it and who wrote it — so the figures that will not survive a reviewer are found here rather than in the room.',
  architecture:
    'How much compute is being built, how it is cooled, and how much plant that needs. Every cost downstream is sized off this page.',
  cost: 'What a megawatt costs to build here, as a rate per MW — the honest instrument before there are drawings to measure.',
  boq: 'What the works cost line by line, once there are packages to price. It does not replace the rates; a case chooses which basis it is built on.',
  assumptions:
    'What the hall earns, what it costs to run, and on what terms it is funded. This is where the return comes from.',
  programme:
    'When it lands. Every procurement date behind this is worked backwards from the dates on this page.',
  procurement:
    'What has to be bought, from whom, and by when — measured against the programme rather than beside it.',
  financing:
    'The thresholds the funding is tested against. Policy, not assumption: nothing here can move a number in the case.',
  sensitivity:
    'What has to go wrong before this stops working, and by how much. The question a lender asks second.',
  review:
    'Whether the case holds together — the accounting identities, the physical bounds and the plausibility of every entered value.',
  panel:
    'What the specialists say, each reading the finished case from their own discipline, before it leaves the room.',
  export:
    'The workbook. Linked formulas rather than pasted values, so the recipient can take it apart.',
};

/**
 * What must already be true for a stage to mean anything, or null when nothing must.
 *
 * Only stated where the dependency is real and non-obvious. "Enter the load first" is
 * already said by the empty-case banner; what is worth saying here is the dependency a
 * reader would not guess, like the procurement dates being derived from the programme.
 */
const NEEDS: Partial<Record<Stage, string>> = {
  grid: 'A populated or opened case. On an empty case every row is unrecorded, which is correct and uninformative.',
  boq: 'Quantities come from the architecture, so the bill measures whatever is on stage 02. Rates are yours.',
  procurement:
    'Order-by dates are worked backwards from the programme on stage 06. Without a programme every package looks orderable today.',
  financing:
    'The covenants are tested against a finished debt schedule, so the gearing and tenor on stage 05 have to be set before anything here is meaningful.',
  sensitivity: 'Each axis moves an input and re-runs the whole model, so it reads every stage before it.',
  panel: 'The specialists read the finished case. Anything still unset is read as unset, not as a default.',
  export: 'The workbook is generated from the case as it stands, including everything still unpriced.',
};

/** Which input sections a stage owns, derived from the advice map so there is one copy. */
const SECTIONS_FOR: Record<Stage, string[]> = (() => {
  const map: Record<string, string[]> = {};
  for (const stage of STAGES) map[stage.key] = [];
  for (const [section, stage] of Object.entries(SECTION_STAGE)) {
    // `SECTION_STAGE` is the existing, tested mapping from an input section to the stage
    // that owns it. Deriving from it rather than writing a second list is the whole point:
    // two copies of this would drift, and the symptom would be a cockpit counting fields
    // on the wrong page.
    map[stage] = [...(map[stage] ?? []), section];
  }
  return map as Record<Stage, string[]>;
})();

/* --------------------------------------------------------------------------- metrics */

/** A metric that is known. */
const known = (
  label: string,
  value: number,
  format: CockpitMetric['format'],
  note?: string,
): CockpitMetric => ({ label, value, format, note });

/** A metric that is not, and the reason. */
const unknown = (
  label: string,
  format: CockpitMetric['format'],
  unknownBecause: string,
  note?: string,
): CockpitMetric => ({ label, value: null, format, unknownBecause, note });

/**
 * A figure the engine may report as null, carried through as unknown rather than as zero.
 *
 * This helper exists because the alternative — `value ?? 0` — is the single most common way
 * a model starts lying. A minimum DSCR of null means there is no debt service to cover;
 * printing 0.00 says the case fails its covenant.
 *
 * Exported for its own test. The `Number.isFinite` arm cannot be reached through any case
 * the engine will produce — a mutation deleting it survived every cockpit test — but it is
 * not dead code either: it is the guard against a division somewhere upstream surfacing as
 * NaN, which would render as text that looks like a defect rather than a measurement. A
 * guard that cannot be reached from outside is tested from inside instead of deleted.
 */
export const orUnknown = (
  label: string,
  value: number | null | undefined,
  format: CockpitMetric['format'],
  because: string,
  note?: string,
): CockpitMetric =>
  value === null || value === undefined || !Number.isFinite(value)
    ? unknown(label, format, because, note)
    : known(label, value, format, note);

function metricsFor(stage: Stage, inputs: ModelInputs, results: ModelResults, checks: readonly CheckResult[]): CockpitMetric[] {
  const a = results.architecture;

  switch (stage) {
    case 'populate':
      return [
        known('Regions available', 21, 'count', 'Each carries a climate, a tariff and a cost index.'),
        orUnknown(
          'Critical IT load',
          inputs.technical.itLoadMw > 0 ? inputs.technical.itLoadMw : null,
          'number',
          'Nothing has been entered yet — that is what this stage is for.',
          'Derived from the liquid and air totals, never typed directly.',
        ),
      ];

    case 'grid': {
      const grid = buildCaseGrid(inputs);
      const recorded = grid.rows.length - grid.tally.unrecorded;
      return [
        known('Fields with a recorded source', recorded, 'count', `Of ${grid.rows.length} inputs on the case. The rest have no record of where they came from.`),
        known('Published', grid.tally.published, 'count', 'Read from a source, with the quote or the citation beside the figure.'),
        known('Estimates', grid.tally.estimated, 'count', 'Labelled, and the number to drive down — each names the document that would replace it.'),
      ];
    }

    case 'architecture':
      return [
        known('Facility load', a.facilityLoadMw, 'number', 'MW at the meter, including cooling and losses.'),
        orUnknown(
          'Indicative PUE',
          a.thermal.indicativePue,
          'ratio',
          'The loop temperatures have not been set, so there is no thermal model to run.',
          'From the loop temperatures and the design day, not an assumption.',
        ),
        known('Racks', a.deployment.totalRacks, 'count', 'Liquid and air, at the densities entered.'),
        // Installed tons rather than the tier, because `tierEquivalent` is a string —
        // 'Tier III' — and forcing a label through a numeric metric would either print a
        // number that is not one or need a text variant for a single case. The tier is
        // already on the Architecture page beside the redundancy that earns it.
        orUnknown(
          'Installed cooling',
          a.installedCoolingTons,
          'count',
          'The delivery capacities do not cover the load, so there is no installed figure to report — the capacity check on this page says which side is short.',
          'Tons installed including redundancy, against the load it has to reject.',
        ),
      ];

    case 'cost':
      return [
        known('Capex', results.capex.total, 'usd', 'Everything: land, shell, plant, fit-out, soft cost, contingency and interest.'),
        known('Per MW of IT', results.capex.usdPerMwIt, 'usdPerMw', 'The figure a reviewer will compare against the market.'),
        known('Interest during construction', results.capex.interestDuringConstruction, 'usd', 'Capitalised, and funded from the facility rather than grossed up twice.'),
      ];

    case 'boq':
      return [
        known('Lines priced', results.boq.pricedCount, 'count', `Of ${results.boq.lineCount} in the bill.`),
        /*
         * Both of these read the engine's own null rather than re-deciding it here.
         *
         * They did re-decide it — `pricedCount > 0 ? pricedTotal : null` and
         * `complete ? impliedUsdPerMw : null` — and both guards were redundant:
         * `src/boq/engine.ts` already returns null for an unpriced total and for a
         * per-MW rate off an incomplete bill. Mutation testing found them by removing
         * them and nothing failing, which is the correct report. Two copies of one
         * decision, and if the engine's rule ever moved the copy here would silently
         * disagree with it. The messages stay; the second opinion goes.
         */
        orUnknown(
          'Priced total',
          results.boq.pricedTotal,
          'usd',
          'Nothing in the bill has a rate yet, so the works are unpriced — which is not the same as free.',
        ),
        orUnknown(
          'Implied per MW',
          results.boq.impliedUsdPerMw,
          'usdPerMw',
          'The bill is not fully priced, so a per-MW figure from it would be a part of the works presented as all of them.',
        ),
      ];

    case 'assumptions':
      return [
        orUnknown(
          'Stabilised revenue',
          results.stabilisedRevenue > 0 ? results.stabilisedRevenue : null,
          'usd',
          'No year reaches run-rate inside the horizon.',
          'The first year the hall is let and billing at target occupancy.',
        ),
        orUnknown('EBITDA margin', results.stabilisedEbitdaMarginPct, 'pct', 'There is no stabilised year to measure.'),
        /*
         * Reads the engine's own statement of what is unpriced.
         *
         * This used to test `inputs.energy.tariffUsdPerKwh > 0` here, and the voice
         * console tested it separately — two copies of one decision, which is the defect
         * this repository keeps finding and which I wrote twice in one week. The engine
         * now derives `results.unpriced` in one place and both read it, so the question
         * "is this case priced" has a single answer and the workbook gives the same one.
         */
        results.unpriced.some((u) => u.input === 'energy.tariffUsdPerKwh')
          ? unknown(
              'Blended energy cost',
              'ratio',
              'No tariff has been entered, so the energy cost is unknown — not zero.',
              'USD per kWh across the horizon, after escalation.',
            )
          : orUnknown(
              'Blended energy cost',
              results.blendedEnergyCostUsdPerKwh,
              'ratio',
              'The energy model produced no cost for this case.',
              'USD per kWh across the horizon, after escalation.',
            ),
        orUnknown('Effective PUE', results.effectivePue, 'ratio', 'The energy basis has not been set.'),
      ];

    case 'programme':
      return inputs.programme === null
        ? [
            unknown(
              'Final handover',
              'months',
              'No programme has been imported, so the model is using the construction duration entered on stage 02.',
            ),
            orUnknown(
              'Months to handover',
              a.finalCodMonth,
              'months',
              'The construction duration has not been set.',
              'From the entered duration, not from a contractor programme.',
            ),
          ]
        : [
            known('Months to handover', a.finalCodMonth, 'months', 'From the imported programme.'),
            known('Activities imported', inputs.programme.activityCount, 'count'),
            orUnknown(
              'Finish variance',
              inputs.programme.finishVarianceDays,
              'count',
              'The programme carries no scheduled finish to compare against its planned one.',
              'Days late against the planned finish. Positive is late.',
            ),
          ];

    case 'procurement':
      return [
        known('Packages', inputs.procurement.packages.length, 'count', 'Each with a lead time and an order-by date worked back from the programme.'),
        orUnknown(
          'Packages with a lead time',
          inputs.procurement.packages.length > 0
            ? inputs.procurement.packages.filter((p) => (p.budgetLeadTimeWeeks ?? 0) > 0).length
            : null,
          'count',
          'No packages have been added.',
          'A package with no lead time is schedulable the week it is needed, which no package is.',
        ),
      ];

    case 'financing':
      return [
        known('Gearing', inputs.finance.gearingPct, 'pct', 'Debt as a share of total funding.'),
        orUnknown(
          'Minimum DSCR',
          results.minDscr,
          'ratioX',
          'There is no debt service in this case, so there is no cover ratio to report.',
          'The worst year, against the covenant on this page.',
        ),
        orUnknown('Equity IRR', results.equityIrrWithTvPct, 'pct', 'The equity flows never change sign, so no return exists in a meaningful range.'),
        known('WACC', results.waccPct, 'pct', 'The rate that belongs against unlevered cash.'),
      ];

    case 'sensitivity':
      return [
        orUnknown('Equity IRR, base case', results.equityIrrWithTvPct, 'pct', 'The base case has no return to move.'),
        orUnknown('Minimum DSCR, base case', results.minDscr, 'ratioX', 'The base case carries no debt service.'),
      ];

    case 'review':
      return [
        known('Checks failing', checks.filter((c) => c.status === 'fail').length, 'count', 'An identity or a bound that does not hold.'),
        known('Checks warning', checks.filter((c) => c.status === 'warn').length, 'count', 'Worth a look rather than a stop.'),
        known('Checks passing', checks.filter((c) => c.status === 'pass').length, 'count'),
        /*
         * Counted beside the other three, so they add up to the number of checks. Without
         * it a case where nothing could be assessed reads as "0 failing, 0 warning" with
         * the passing count silently short, which is the most reassuring way to say
         * nothing was checked.
         */
        known(
          'Checks not testable',
          checks.filter((c) => c.status === 'untestable').length,
          'count',
          'The case does not carry what the check is an opinion about.',
        ),
      ];

    case 'panel':
      return [
        orUnknown(
          'Equity IRR the panel is reading',
          results.equityIrrWithTvPct,
          'pct',
          'There is no return for them to argue about yet.',
        ),
        known('Capex the panel is reading', results.capex.total, 'usd'),
      ];

    case 'export':
      return [
        known('Capex in the workbook', results.capex.total, 'usd'),
        orUnknown('Equity IRR in the workbook', results.equityIrrWithTvPct, 'pct', 'The case has no return to export.'),
        known('Bill lines carried across', results.boq.lineCount, 'count', 'Priced and unpriced alike, so the gaps travel with the file.'),
      ];
  }
}

/* ----------------------------------------------------------------------- the cockpit */

/**
 * How many of a stage's fields have been moved off the empty case.
 *
 * Measured against `blankInputs()` with the same field diff the draft recovery uses, so
 * there is one definition of "this field has been set" in the codebase rather than two.
 *
 * Reported as a count and labelled as a count. It is deliberately NOT a completeness
 * score: a field left at its default may be exactly right, and a percentage would assert
 * that it is not.
 */
export function touchedOn(stage: Stage, inputs: ModelInputs): Cockpit['touched'] {
  // The grid is the whole case, so its count is the whole case's: the ledger it owns in
  // the section map records writes rather than being one.
  const sections = stage === 'grid' ? [...FIELD_SECTIONS] : SECTIONS_FOR[stage] ?? [];
  const blank = withDerivedInputs(blankInputs());
  const moved = changedFields(blank, inputs).filter((c) => sections.includes(c.path.split('.')[0]));
  const total = sections.reduce((n, section) => {
    const value = (inputs as unknown as Record<string, unknown>)[section];
    return n + (value && typeof value === 'object' && !Array.isArray(value) ? Object.keys(value).length : 1);
  }, 0);
  return { set: moved.length, total, sections };
}

export function cockpitFor(
  stage: Stage,
  inputs: ModelInputs,
  results: ModelResults,
  checks: readonly CheckResult[],
  advice: readonly Advice[],
): Cockpit {
  const at = STAGES.findIndex((s) => s.key === stage);
  const open = advice.filter((item) => SECTION_STAGE[item.section] === stage);
  return {
    stage,
    decides: DECIDES[stage],
    needs: NEEDS[stage] ?? null,
    metrics: metricsFor(stage, inputs, results, checks),
    open: [...open],
    blocking: open.filter((item) => item.level === 'stop'),
    touched: touchedOn(stage, inputs),
    previous: at > 0 ? STAGES[at - 1].key : null,
    next: at >= 0 && at < STAGES.length - 1 ? STAGES[at + 1].key : null,
  };
}

/**
 * What the Continue button should say about moving on.
 *
 * Three states, and the middle one is the reason this is a function rather than a boolean.
 * A stage with values worth a second look is not blocked — overriding a recommendation is a
 * design decision and the model must never refuse one — but it is also not silent. A stage
 * that will produce no usable output is named as such, and still does not prevent leaving,
 * because the reader may be filling the pages out of order on purpose.
 */
export function flowState(cockpit: Cockpit): {
  tone: 'clear' | 'check' | 'stop';
  message: string;
} {
  if (cockpit.blocking.length > 0) {
    return {
      tone: 'stop',
      message: `${cockpit.blocking.length} input${cockpit.blocking.length === 1 ? '' : 's'} here will produce no usable output. You can move on; the figures downstream will be unknown rather than wrong.`,
    };
  }
  if (cockpit.open.length > 0) {
    return {
      tone: 'check',
      message: `${cockpit.open.length} value${cockpit.open.length === 1 ? '' : 's'} on this stage are worth a second look. Overriding any of them is a design decision, not an error.`,
    };
  }
  const unknowns = cockpit.metrics.filter((m) => m.value === null).length;
  if (unknowns > 0) {
    return {
      tone: 'check',
      message: `${unknowns} of the ${cockpit.metrics.length} figures this stage produces ${unknowns === 1 ? 'is' : 'are'} still unknown. Each says why.`,
    };
  }
  return { tone: 'clear', message: 'Nothing on this stage is flagged, and every figure it produces is known.' };
}
