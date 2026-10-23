import { runModel } from '../engine/model.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import type { AgentFinding, Verdict } from '../agents/types.js';
import type { ProgrammeSnapshot } from './programme.js';
import { buildBaseline } from './baseline.js';

/**
 * What the PMO reads out of a programme, and what it costs.
 *
 * The model assumes a programme: so many phases, so many months of construction,
 * spaced so far apart. A P6 export is the programme somebody is actually
 * building to. The gap between the two is the finding — and because the model
 * can be re-run, the gap has a price rather than only a number of days.
 *
 * With no baseline loaded this still reports, on the model's own assumptions.
 * A section that goes blank until someone exports from P6 is a section nobody
 * opens.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DAYS_PER_MONTH = 30.44;

export interface PmoReading {
  /** Null when nothing has been imported; everything below still reports. */
  programme: ProgrammeSnapshot | null;
  /** Final COD the model's own phasing implies, as an ISO day. */
  modelFinish: string | null;
  /** Where the programme says it lands. */
  programmeFinish: string | null;
  /** Programme less model, in days. Positive means the model is optimistic. */
  againstModelDays: number | null;
  /** Programme's own slip: scheduled against its baseline. */
  slipDays: number | null;
  /** Share of the work still to do that is already on negative float, %. */
  negativeFloatPct: number | null;
  /** How stale the import is, in days from today. */
  exportAgeDays: number | null;
  /** Milestones whose forecast is later than their plan. */
  milestonesSlipped: number;
  worstMilestoneSlipDays: number | null;
  /**
   * What the programme's position costs against the model, in funded cost.
   *
   * Computed by re-running the model with the construction duration the
   * programme actually implies — so it carries the extra interest during
   * construction, not a rule of thumb.
   */
  delayCostUsd: number | null;
  findings: AgentFinding[];
  verdict: Verdict;
  summary: string;
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

function addDays(day: string, days: number): string {
  return iso(new Date(Date.parse(`${day}T00:00:00Z`) + days * MS_PER_DAY));
}

function daysFrom(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_PER_DAY);
}

/** The final COD the model's own phasing implies. */
export function modelFinishDate(inputs: ModelInputs): string | null {
  const t = inputs.technical;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(t.startDate)) return null;
  const months = t.constructionMonths + Math.max(0, Math.round(t.phases) - 1) * t.phaseSpacingMonths;
  return addDays(t.startDate, Math.round(months * DAYS_PER_MONTH));
}

export function readProgramme(
  inputs: ModelInputs,
  results: ModelResults,
  today: string = iso(new Date()),
): PmoReading {
  const programme = inputs.programme;
  const modelFinish = modelFinishDate(inputs);
  const programmeFinish = programme?.scheduledFinish ?? null;
  const againstModelDays =
    modelFinish && programmeFinish ? daysFrom(modelFinish, programmeFinish) : null;

  const findings: AgentFinding[] = [];
  const pending = results.architecture.deployment.totalItKw <= 0;

  if (!programme) {
    findings.push({
      id: 'pmo-no-baseline',
      label: 'Delivery programme imported',
      status: 'warn',
      value: 'none',
      detail:
        'The case is running on its assumed phasing: ' +
        `${inputs.technical.phases} phase${inputs.technical.phases === 1 ? '' : 's'} of ` +
        `${inputs.technical.constructionMonths} month${inputs.technical.constructionMonths === 1 ? '' : 's'}` +
        `${inputs.technical.phases > 1 ? `, ${inputs.technical.phaseSpacingMonths} months apart` : ''}. ` +
        'Import a P6 export and every date in the delivery section — including every procurement ' +
        'order-by date — moves to the real one.',
    });
    // Everything below is true of the phasing the case is running on, with or
    // without an import. A section that says only "no programme loaded" until
    // someone exports from P6 has told a board nothing about a delivery plan
    // that already exists — the model has one, and it is being priced.
    findings.push(...assumedProgrammeFindings(inputs, results, modelFinish));
    // And what the generated baseline says about that phasing, which is more than
    // the three numbers it was built from.
    findings.push(...baselineFindings(inputs));
    return {
      programme: null,
      modelFinish,
      programmeFinish: null,
      againstModelDays: null,
      slipDays: null,
      negativeFloatPct: null,
      exportAgeDays: null,
      milestonesSlipped: 0,
      worstMilestoneSlipDays: null,
      delayCostUsd: null,
      findings,
      verdict: pending
        ? 'pending'
        : findings.some((f) => f.status === 'fail')
          ? 'blocked'
          : 'conditional',
      summary: modelFinish
        ? `No baseline loaded. On the model's own phasing the last phase reaches COD on ${modelFinish}.`
        : 'No baseline loaded, and no contract closing date to date the assumed phasing from.',
    };
  }

  const slipped = programme.milestones.filter((m) => (m.slipDays ?? 0) > 0);
  const worstSlip = slipped.reduce<number | null>(
    (w, m) => (m.slipDays !== null && (w === null || m.slipDays > w) ? m.slipDays : w),
    null,
  );
  const negativeFloatPct =
    programme.floatedCount > 0
      ? (programme.negativeFloatCount / programme.floatedCount) * 100
      : null;
  const exportAgeDays = programme.exportedOn ? daysFrom(programme.exportedOn, today) : null;

  // --------------------------------------------------------------- findings
  if (programme.finishVarianceDays !== null && programme.finishVarianceDays > 0) {
    findings.push({
      id: 'pmo-programme-slip',
      label: 'Programme against its own baseline',
      status: programme.finishVarianceDays > 60 ? 'fail' : 'warn',
      value: `${programme.finishVarianceDays} days late`,
      detail:
        `Baseline finish ${programme.plannedFinish}, currently scheduled ${programme.scheduledFinish}. ` +
        'That is the programme disagreeing with itself, before anyone compares it to the model.',
    });
  } else {
    findings.push({
      id: 'pmo-programme-slip',
      label: 'Programme against its own baseline',
      status: 'pass',
      value: programme.finishVarianceDays === null ? 'no baseline dates' : 'on or ahead',
      detail: `Scheduled finish ${programme.scheduledFinish} against a baseline of ${programme.plannedFinish}.`,
    });
  }

  if (againstModelDays !== null) {
    findings.push({
      id: 'pmo-vs-model',
      label: 'Programme against the modelled phasing',
      status: againstModelDays > 30 ? 'fail' : againstModelDays > 0 ? 'warn' : 'pass',
      value: againstModelDays > 0 ? `${againstModelDays} days beyond` : `${-againstModelDays} days inside`,
      detail:
        `The model reaches its last COD on ${modelFinish}; the programme finishes ${programmeFinish}. ` +
        (againstModelDays > 0
          ? 'Every month of that gap is another month of capitalised interest and a month of revenue not earned.'
          : 'The case is not assuming a date the programme cannot support.'),
    });
  }

  if (negativeFloatPct !== null) {
    findings.push({
      id: 'pmo-negative-float',
      label: 'Remaining work on negative float',
      status: negativeFloatPct > 50 ? 'fail' : negativeFloatPct > 15 ? 'warn' : 'pass',
      value: `${negativeFloatPct.toFixed(0)}% of ${programme.floatedCount.toLocaleString('en-US')}`,
      detail:
        `${programme.negativeFloatCount.toLocaleString('en-US')} of the ${programme.floatedCount.toLocaleString('en-US')} ` +
        `activities still to do are already late against their successors, the worst by ${Math.abs(programme.worstFloatDays ?? 0)} days. ` +
        'P6 writes no float for completed work, so this is measured against the work remaining, not the whole programme.',
    });
  }

  findings.push({
    id: 'pmo-critical-path',
    label: 'Activities on the driving path',
    status: 'note',
    value: `${programme.criticalCount.toLocaleString('en-US')} of ${programme.activityCount.toLocaleString('en-US')}`,
    detail: 'Every one of these moves the finish date if it moves.',
  });

  if (slipped.length > 0) {
    findings.push({
      id: 'pmo-milestones',
      label: 'Milestones behind plan',
      status: (worstSlip ?? 0) > 30 ? 'warn' : 'note',
      value: `${slipped.length} of ${programme.milestones.length}`,
      detail: `Worst is ${worstSlip} days. Milestones are what the contract is written against.`,
    });
  }

  if (exportAgeDays !== null && exportAgeDays > 30) {
    findings.push({
      id: 'pmo-stale-export',
      label: 'Age of the imported programme',
      status: exportAgeDays > 90 ? 'fail' : 'warn',
      value: `${exportAgeDays} days old`,
      detail:
        `Exported ${programme.exportedOn}, data date ${programme.dataDate}. Every date in the ` +
        'delivery section is being controlled against a schedule that old.',
    });
  }

  return {
    programme,
    modelFinish,
    programmeFinish,
    againstModelDays,
    slipDays: programme.finishVarianceDays,
    negativeFloatPct,
    exportAgeDays,
    milestonesSlipped: slipped.length,
    worstMilestoneSlipDays: worstSlip,
    delayCostUsd: againstModelDays !== null && againstModelDays > 0 ? costOfDelay(inputs, againstModelDays) : null,
    findings,
    verdict: pending
      ? 'pending'
      : findings.some((f) => f.status === 'fail')
        ? 'blocked'
        : findings.some((f) => f.status === 'warn')
          ? 'conditional'
          : 'clear',
    summary:
      `${programme.projectName} at data date ${programme.dataDate}: ` +
      `${programme.percentComplete.toFixed(0)}% of ${programme.activityCount.toLocaleString('en-US')} activities complete, ` +
      `scheduled to finish ${programme.scheduledFinish}` +
      (programme.finishVarianceDays && programme.finishVarianceDays > 0
        ? `, ${programme.finishVarianceDays} days behind its own baseline.`
        : '.'),
  };
}

/**
 * What a slipped programme costs, by running the model again on it.
 *
 * Not a rate per day. Extending construction capitalises more interest, pushes
 * every phase's COD back and delays the revenue behind it, and the funded cost
 * that comes out the other side already carries all of that. The difference
 * between the two runs is the number.
 */
function costOfDelay(inputs: ModelInputs, days: number): number | null {
  // Whole months, rounded up. The model draws down on a monthly grid, so a slip
  // has to land on it; rounding up rather than to nearest means a three-week
  // overrun is priced as the month of interest it will actually cost, instead of
  // disappearing into a rounding that reports it as free.
  const months = Math.ceil(days / DAYS_PER_MONTH);
  if (!(months > 0)) return null;
  const base = runModel(inputs);
  const slipped = runModel({
    ...inputs,
    technical: {
      ...inputs.technical,
      constructionMonths: inputs.technical.constructionMonths + months,
      // The horizon has to stretch with the build or the delay is measured
      // against a case that simply ends earlier.
      horizonYears: inputs.technical.horizonYears + Math.ceil(months / 12),
    },
  });
  return Math.max(0, slipped.capex.total - base.capex.total);
}


/**
 * What can be said about the delivery plan before anybody exports a programme.
 *
 * The model already carries one: a number of phases, a duration each, a spacing
 * between them and a contract closing date to run it from. Those four numbers
 * decide when revenue starts, how long the equity is out, and what has to be
 * ordered when. Reporting none of it until a P6 file arrives was the section
 * declining to read its own inputs.
 */
/**
 * What the generated baseline says, when no contractor programme has arrived.
 *
 * The case used to report only its own three timing numbers here, because that was
 * all it had. It now has a scheduled network — a work breakdown, predecessors, a
 * forward and backward pass — so the PMO discipline can say which chain drives the
 * date, how much float there is, and whether the sequence fits the window at all.
 * Those are the three things a planner is asked in a meeting, and answering them
 * from a generated baseline is honest as long as it is labelled generated, which
 * every finding below does.
 */
function baselineFindings(inputs: ModelInputs): AgentFinding[] {
  const baseline = buildBaseline(inputs, inputs.technical.projectName || 'Baseline programme');
  const out: AgentFinding[] = [];

  out.push({
    id: 'pmo-baseline-generated',
    label: 'Generated baseline programme',
    status: 'note',
    value: `${baseline.activities.length} activities`,
    detail:
      `Built from the case: ${baseline.phases} phase${baseline.phases === 1 ? '' : 's'}, ` +
      `${baseline.start} to ${baseline.requiredFinish}, scheduled with a forward and backward pass. ` +
      `Durations are estimated shares of the ${baseline.constructionMonths}-month window, scaled ` +
      `${baseline.scale.toFixed(3)}x from an 18-month template. Nobody has agreed to it — it exists so ` +
      'there is a programme to interrogate before the contractor\u2019s arrives.',
  });

  /**
   * Whether the sequence fits the window, which is the only pass/fail here.
   *
   * Negative float on the driving path means the standard sequence cannot reach the
   * date the finance model is already earning from. That is a finding about the
   * case, not about the template.
   */
  out.push({
    id: 'pmo-baseline-float',
    label: 'Float against the committed COD',
    /**
     * Negative fails; zero passes, and there is deliberately no band between.
     *
     * The programme is pinned to the model's COD, so the driving path carries
     * *exactly* zero float whenever the calibration lands — which is the normal,
     * correct state. A first version warned below ten days and therefore warned on
     * every well-calibrated programme, which is an alarm that means nothing. The
     * signal worth having is negative float: the sequence not fitting the window.
     */
    status: baseline.worstFloatDays < 0 ? 'fail' : 'pass',
    value: `${baseline.worstFloatDays} d`,
    detail:
      baseline.worstFloatDays < 0
        ? `The driving path is ${-baseline.worstFloatDays} working days late against ` +
          `${baseline.requiredFinish}. The window does not contain the sequence: either the date moves ` +
          'or work has to come out of the critical chain.'
        : `Worst total float in the programme, against the ${baseline.requiredFinish} the model commits ` +
          `to. ${baseline.drivingPath.length} of ${baseline.activities.length} activities are driving. ` +
          'Zero is expected rather than alarming: the programme is pinned to that date, so the driving ' +
          'path has no slack by construction. The figure to watch is whether it goes negative.',
  });

  /**
   * Which chain drives, named by where the time actually goes.
   *
   * The *first* driving activity is detailed design, on every programme, because
   * design starts at notice to proceed — so reporting the first one tells a reader
   * nothing they did not know. The *longest* one is where the date is really spent,
   * and on a data centre that is long-lead manufacture. A PMO who does not know
   * that manages the wrong path.
   */
  const driver = baseline.drivingPath
    .filter((a) => !a.milestone)
    .reduce<(typeof baseline.drivingPath)[number] | undefined>(
      (best, a) => (best === undefined || a.durationDays > best.durationDays ? a : best),
      undefined,
    );
  if (driver) {
    out.push({
      id: 'pmo-baseline-driver',
      label: 'What drives the date',
      status: 'note',
      value: driver.wbs.name,
      detail:
        `The longest activity on the driving path is "${driver.name}" at ${driver.durationDays} working ` +
        `days (${driver.earlyStart} to ${driver.earlyFinish}). ${driver.rationale}`,
    });
  }

  // Each phase's COD against the model's own, which is the join between the two.
  const worst = baseline.phaseCod.reduce(
    (a, row) => (Math.abs(row.varianceDays) > Math.abs(a.varianceDays) ? row : a),
    baseline.phaseCod[0]!,
  );
  out.push({
    id: 'pmo-baseline-cod',
    label: 'Programme COD against the model',
    status: worst.varianceDays === 0 || !worst.modelIsWorkDay ? 'pass' : 'warn',
    value: worst.varianceDays === 0 ? 'exact' : `${worst.varianceDays > 0 ? '+' : ''}${worst.varianceDays} d`,
    detail:
      worst.varianceDays === 0
        ? 'Every phase reaches ready-for-service on the day the finance model starts earning from it. ' +
          'The programme is calibrated to that date rather than carrying its own.'
        : worst.modelIsWorkDay
          ? `Phase ${worst.phase} lands ${worst.varianceDays} days off the model's ${worst.model}, which is ` +
            'rounding in the activity durations rather than a real overrun.'
          : `Phase ${worst.phase}'s COD of ${worst.model} falls on a non-working day, so the programme ` +
            `reports the following working day, ${worst.programme}. Not an overrun.`,
  });

  return out;
}

function assumedProgrammeFindings(
  inputs: ModelInputs,
  results: ModelResults,
  modelFinish: string | null,
): AgentFinding[] {
  const t = inputs.technical;
  const phases = Math.max(1, Math.round(t.phases));
  const out: AgentFinding[] = [];
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

  // Duration against what these builds actually run at. A shell-and-core data
  // centre is eighteen to thirty months; well under that is a programme nobody
  // has costed the acceleration of.
  out.push({
    id: 'pmo-duration',
    label: 'Construction duration per phase',
    status: t.constructionMonths <= 0 ? 'fail' : t.constructionMonths < 14 ? 'warn' : t.constructionMonths > 40 ? 'warn' : 'pass',
    value: plural(t.constructionMonths, 'month'),
    detail:
      t.constructionMonths <= 0
        ? 'No construction duration, so every phase reaches COD on the day the contract closes and the whole revenue profile is a year early.'
        : t.constructionMonths < 14
          ? 'Under fourteen months for a shell, fit-out and full commissioning is an acceleration, not a programme. It is achievable, and it is bought with parallel working and premium time that the cost basis has to carry.'
          : t.constructionMonths > 40
            ? 'Over forty months a phase, the first capacity earns nothing for three and a half years while interest capitalises against it.'
            : 'Inside the eighteen to thirty months these builds run at, on a shell, fit-out and full commissioning.',
  });

  // The gap between phases is what decides whether this is one project or a
  // rolling programme, and the two are financed completely differently.
  if (phases > 1) {
    out.push({
      id: 'pmo-phase-spacing',
      label: 'Spacing between phase starts',
      status: t.phaseSpacingMonths <= 0 ? 'warn' : t.phaseSpacingMonths >= t.constructionMonths ? 'note' : 'pass',
      value: `${plural(t.phaseSpacingMonths, 'month')} apart, ${plural(phases, 'phase')}`,
      detail:
        t.phaseSpacingMonths <= 0
          ? `All ${phases} phases start together, so this is one build of ${phases}× the size rather than a phased programme — the peak site headcount, the peak drawdown and the peak procurement exposure are all simultaneous.`
          : t.phaseSpacingMonths >= t.constructionMonths
            ? 'Each phase finishes before the next begins, so the site never runs two builds at once. Simplest to manage, slowest to fill, and the longest that interest capitalises.'
            : `Phases overlap by ${plural(t.constructionMonths - t.phaseSpacingMonths, 'month')}. Two live fronts on one site: shared craneage, shared access and a commissioning team that has to be in two places.`,
    });
  }

  // When the money starts coming back, which is the question the equity asks.
  const firstCod = t.constructionMonths;
  out.push({
    id: 'pmo-first-revenue',
    label: 'Contract closing to first capacity online',
    status: 'note',
    value: plural(firstCod, 'month'),
    detail:
      `The first phase reaches COD ${plural(firstCod, 'month')} after closing; the last reaches it ` +
      `${plural(firstCod + (phases - 1) * t.phaseSpacingMonths, 'month')} after` +
      (modelFinish ? `, on ${modelFinish}` : '') +
      '. Every month of that is interest capitalised against capacity earning nothing, which is why the delay cost below is a funded-cost figure and not a revenue one.',
  });

  // The ramp, which is what procurement and the lender both plan against.
  const mwPerPhase = results.architecture.deployment.totalItKw / 1000 / phases;
  out.push({
    id: 'pmo-delivery-rate',
    label: 'Capacity delivered per phase',
    status: 'note',
    value: `${mwPerPhase.toFixed(2)} MW × ${phases}`,
    detail:
      `${(results.architecture.deployment.totalItKw / 1000).toFixed(2)} MW of critical load split across ` +
      `${plural(phases, 'phase')}. This is the rate every long-lead order is sized and timed against, and ` +
      'the rate the lease-up has to keep pace with or the capacity stands idle.',
  });

  return out;
}
