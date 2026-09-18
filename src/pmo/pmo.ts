import { runModel } from '../engine/model';
import type { ModelInputs, ModelResults } from '../engine/types';
import type { AgentFinding, Verdict } from '../agents/types';
import type { ProgrammeSnapshot } from './programme';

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
      verdict: pending ? 'pending' : 'conditional',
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
