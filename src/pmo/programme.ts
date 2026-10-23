import { daysBetween, parseXer, rowsOf, xerDate, xerNumber, type XerFile } from './xer.js';

/**
 * A P6 export, reduced to the programme facts this model can act on.
 *
 * Deliberately a *snapshot* and not the file. A real export is megabytes — this
 * one is 2.4 MB for 1,553 activities — and it carries resource rates, user
 * names and activity codes that have nothing to do with a finance case and no
 * business being persisted with one. What is kept is what a PMO would report
 * from and what the procurement and finance agents can consume: the dates, the
 * milestones, the phase structure, and the float distribution that says whether
 * the programme is achievable.
 */

export type ActivityStatus = 'complete' | 'active' | 'notStarted';

export interface Milestone {
  code: string;
  name: string;
  /** Baseline finish, as planned. */
  planned: string | null;
  /** Where the current schedule puts it. */
  forecast: string | null;
  /** Actual finish, when it has happened. */
  actual: string | null;
  status: ActivityStatus;
  /** Forecast less planned, in days. Positive is late. */
  slipDays: number | null;
  /** Total float in working days; negative means it is driving a delay. */
  floatDays: number | null;
}

/** A top-level branch of the work breakdown — "CONSTRUCTION PHASE" and its kin. */
export interface ProgrammePhase {
  name: string;
  activities: number;
  complete: number;
  percentComplete: number;
  earliestStart: string | null;
  latestFinish: string | null;
}

export interface ProgrammeSnapshot {
  /**
   * Where the programme came from.
   *
   * `xer` is a real P6 export; `baseline` is the one this application generated
   * from the case so the user has something to change. They are the same shape on
   * purpose — every consumer downstream reads one type — but they must never be
   * confused in the UI, because one is a commitment somebody made and the other is
   * a starting point nobody has agreed to.
   */
  source: 'xer' | 'baseline';
  projectName: string;
  shortName: string;
  /** P6 version and export stamp, so a stale import can be recognised as one. */
  p6Version: string;
  exportedOn: string;
  /** The schedule's data date — everything before it is history. */
  dataDate: string | null;
  plannedStart: string | null;
  plannedFinish: string | null;
  /** Where the current schedule actually lands. */
  scheduledFinish: string | null;
  /** Scheduled less planned finish, in days. Positive is late. */
  finishVarianceDays: number | null;

  activityCount: number;
  completeCount: number;
  activeCount: number;
  notStartedCount: number;
  /** By activity count, not by value — P6 weights differ and this is honest about it. */
  percentComplete: number;

  /** Activities P6 marks as driving the longest path. */
  criticalCount: number;
  /** Activities with negative total float: work already late against its successor. */
  negativeFloatCount: number;
  /**
   * Activities that carry a float figure at all.
   *
   * P6 writes no total float for completed work — every one of the 434 finished
   * activities in the reference export is blank — so the negative-float count
   * has to be stated against the activities still to do. Quoting it against the
   * whole programme understates how much of the remaining work is already late.
   */
  floatedCount: number;
  /** Worst total float in working days. */
  worstFloatDays: number | null;

  milestones: Milestone[];
  phases: ProgrammePhase[];
}

/** A P6 working day. Durations in XER are hours against an 8-hour calendar. */
const HOURS_PER_DAY = 8;

const STATUS: Record<string, ActivityStatus> = {
  TK_Complete: 'complete',
  TK_Active: 'active',
  TK_NotStart: 'notStarted',
};

/** Both milestone kinds. P6 distinguishes start from finish; a report does not. */
const MILESTONE_TYPES = new Set(['TT_Mile', 'TT_FinMile']);

export function programmeFromXer(text: string): ProgrammeSnapshot {
  return summarise(parseXer(text));
}

export function summarise(file: XerFile): ProgrammeSnapshot {
  const projects = rowsOf(file, 'PROJECT');
  const project = projects[0] ?? {};
  const wbs = rowsOf(file, 'PROJWBS');
  const tasks = rowsOf(file, 'TASK');

  // The project node names the programme; every other WBS row is a branch of it.
  const projectNode = wbs.find((w) => w.proj_node_flag === 'Y');
  const projectName = (projectNode?.wbs_name ?? project.proj_short_name ?? 'Imported programme').trim();

  const plannedStart = xerDate(project.plan_start_date);
  const plannedFinish = xerDate(project.plan_end_date);
  // `scd_end_date` is where the schedule currently lands; `plan_end_date` is
  // what it was meant to be. The gap between them is the headline.
  const scheduledFinish = xerDate(project.scd_end_date) ?? plannedFinish;

  let complete = 0;
  let active = 0;
  let notStarted = 0;
  let critical = 0;
  let negativeFloat = 0;
  let floated = 0;
  let worstFloatHours: number | null = null;

  const milestones: Milestone[] = [];

  for (const task of tasks) {
    const status = STATUS[task.status_code] ?? 'notStarted';
    if (status === 'complete') complete += 1;
    else if (status === 'active') active += 1;
    else notStarted += 1;

    if (task.driving_path_flag === 'Y') critical += 1;

    const float = xerNumber(task.total_float_hr_cnt);
    if (float !== null) {
      floated += 1;
      if (float < 0) negativeFloat += 1;
      if (worstFloatHours === null || float < worstFloatHours) worstFloatHours = float;
    }

    if (MILESTONE_TYPES.has(task.task_type)) {
      const planned = xerDate(task.target_end_date);
      const actual = xerDate(task.act_end_date);
      // A completed milestone's forecast is simply when it happened; an open one
      // takes its early finish, which is where the schedule currently puts it.
      const forecast = actual ?? xerDate(task.early_end_date) ?? planned;
      milestones.push({
        code: task.task_code ?? '',
        name: (task.task_name ?? '').trim(),
        planned,
        forecast,
        actual,
        status,
        slipDays: daysBetween(planned, forecast),
        floatDays: float === null ? null : Math.round(float / HOURS_PER_DAY),
      });
    }
  }

  return {
    source: 'xer',
    projectName,
    shortName: (project.proj_short_name ?? '').trim(),
    p6Version: file.header?.version ?? '',
    exportedOn: file.header?.exportedOn ?? '',
    dataDate: xerDate(project.last_recalc_date),
    plannedStart,
    plannedFinish,
    scheduledFinish,
    finishVarianceDays: daysBetween(plannedFinish, scheduledFinish),
    activityCount: tasks.length,
    completeCount: complete,
    activeCount: active,
    notStartedCount: notStarted,
    percentComplete: tasks.length > 0 ? (complete / tasks.length) * 100 : 0,
    criticalCount: critical,
    negativeFloatCount: negativeFloat,
    floatedCount: floated,
    worstFloatDays: worstFloatHours === null ? null : Math.round(worstFloatHours / HOURS_PER_DAY),
    milestones: milestones.sort(byForecastThenPlanned),
    phases: summarisePhases(wbs, tasks),
  };
}

function byForecastThenPlanned(a: Milestone, b: Milestone): number {
  const left = a.forecast ?? a.planned ?? '';
  const right = b.forecast ?? b.planned ?? '';
  return left.localeCompare(right);
}

/**
 * The top-level WBS branches, with their activities rolled up.
 *
 * "ENGINEERING PHASE", "PROCUREMENT PHASE", "CONSTRUCTION PHASE" — the shape a
 * data centre programme is actually organised in, and the level a PMO reports
 * at. Deeper levels are rolled into whichever branch they hang from, so the
 * summary does not become the 380-node tree it came from.
 */
function summarisePhases(
  wbs: Array<Record<string, string>>,
  tasks: Array<Record<string, string>>,
): ProgrammePhase[] {
  const byId = new Map(wbs.map((w) => [w.wbs_id, w]));
  const projectNodeId = wbs.find((w) => w.proj_node_flag === 'Y')?.wbs_id;

  // Walk each WBS node up to the child of the project node: that is its branch.
  const branchOf = new Map<string, string>();
  const resolve = (id: string): string | null => {
    const seen = new Set<string>();
    let current = id;
    while (current && !seen.has(current)) {
      seen.add(current);
      const node = byId.get(current);
      if (!node) return null;
      if (node.parent_wbs_id === projectNodeId || !byId.has(node.parent_wbs_id)) return current;
      current = node.parent_wbs_id;
    }
    return null;
  };
  for (const node of wbs) {
    if (node.wbs_id === projectNodeId) continue;
    const branch = resolve(node.wbs_id);
    if (branch) branchOf.set(node.wbs_id, branch);
  }

  const acc = new Map<
    string,
    { activities: number; complete: number; start: string | null; finish: string | null }
  >();
  for (const task of tasks) {
    const branch = branchOf.get(task.wbs_id);
    if (!branch) continue;
    const entry = acc.get(branch) ?? { activities: 0, complete: 0, start: null, finish: null };
    entry.activities += 1;
    if (task.status_code === 'TK_Complete') entry.complete += 1;
    const start = xerDate(task.act_start_date) ?? xerDate(task.target_start_date);
    const finish = xerDate(task.act_end_date) ?? xerDate(task.early_end_date) ?? xerDate(task.target_end_date);
    if (start && (entry.start === null || start < entry.start)) entry.start = start;
    if (finish && (entry.finish === null || finish > entry.finish)) entry.finish = finish;
    acc.set(branch, entry);
  }

  return [...acc.entries()]
    .map(([id, v]) => ({
      name: (byId.get(id)?.wbs_name ?? '').trim() || (byId.get(id)?.wbs_short_name ?? '').trim(),
      activities: v.activities,
      complete: v.complete,
      percentComplete: v.activities > 0 ? (v.complete / v.activities) * 100 : 0,
      earliestStart: v.start,
      latestFinish: v.finish,
    }))
    .filter((p) => p.activities > 0 && p.name.length > 0)
    .sort((a, b) => (a.earliestStart ?? '').localeCompare(b.earliestStart ?? ''));
}
