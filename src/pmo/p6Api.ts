import type { Milestone, ProgrammePhase, ProgrammeSnapshot } from './programme.js';

/**
 * A P6 EPPM REST response, reduced to the same snapshot an XER import produces.
 *
 * The point of mapping to `ProgrammeSnapshot` rather than to something new is
 * that everything downstream — the PMO agent, every order-by date in
 * procurement, the delay cost — already reads that shape. A programme that
 * arrives over the API and one that arrives as a file are the same programme,
 * and nothing after this module should be able to tell which it was.
 *
 * **The field names here come from Oracle's published API documentation and
 * have not been run against a live P6 instance.** They are read tolerantly for
 * that reason: each value is looked for under every spelling the documentation
 * and the older SOAP interface use, and a field that is missing degrades the
 * snapshot rather than throwing. When a real server is available the way to
 * find out what it actually returns is `rawFieldNames`, which reports what came
 * back so the mapping can be corrected against fact instead of documentation.
 */

/** One object from `/p6ws/restapi/project`. */
export interface P6ProjectRow {
  [key: string]: unknown;
}

/** One object from `/p6ws/restapi/activity`. */
export interface P6ActivityRow {
  [key: string]: unknown;
}

/** One object from `/p6ws/restapi/wbs`. */
export interface P6WbsRow {
  [key: string]: unknown;
}

export interface P6Payload {
  project: P6ProjectRow;
  activities: P6ActivityRow[];
  wbs?: P6WbsRow[];
  /** Version string from the server, for the provenance line. */
  serverVersion?: string;
  /** When the fetch happened, ISO day. */
  fetchedOn?: string;
}

/**
 * Reads a field under any of the spellings it is known by.
 *
 * P6 has three generations of interface — the SOAP services, the REST API and
 * the XER export — and the same quantity is `TotalFloat`, `total_float_hr_cnt`
 * or `TotalFloatHourCount` depending which one answered. Guessing one and
 * getting it wrong produces a snapshot full of nulls that looks like an empty
 * programme rather than a failed mapping, which is the worst of both.
 */
function pick(row: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== null && row[name] !== '') return row[name];
  }
  // Case-insensitive second pass, because casing is the difference that moves
  // most often between versions.
  const lowered = new Map(Object.keys(row).map((k) => [k.toLowerCase(), k]));
  for (const name of names) {
    const key = lowered.get(name.toLowerCase());
    if (key && row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  }
  return undefined;
}

const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

/** An ISO day, with any clock time dropped. */
export function p6Date(value: unknown): string | null {
  const raw = str(value).trim();
  if (!raw) return null;
  // The API returns ISO-8601; the older interfaces return 'YYYY-MM-DD HH:mm'.
  // Taking the first ten characters keeps the day and drops the clock, which is
  // what matters: parsing the whole stamp as local time moves a milestone a day
  // west of UTC.
  const day = raw.slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : null;
}

const MS_PER_DAY = 24 * 60 * 60 * 1000;

function daysBetween(a: string | null, b: string | null): number | null {
  if (!a || !b) return null;
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_PER_DAY);
}

function num(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  const parsed = Number(str(value));
  return Number.isFinite(parsed) && str(value).trim() !== '' ? parsed : null;
}

/** P6 activity status, in every spelling the interfaces use. */
function statusOf(row: P6ActivityRow): 'complete' | 'active' | 'notStarted' {
  const raw = str(pick(row, 'Status', 'StatusCode', 'status_code')).toLowerCase();
  if (raw.includes('complete') || raw === 'tk_complete') return 'complete';
  if (raw.includes('progress') || raw.includes('active') || raw === 'tk_active') return 'active';
  return 'notStarted';
}

/** True when the activity is a milestone rather than work. */
function isMilestone(row: P6ActivityRow): boolean {
  const raw = str(pick(row, 'Type', 'TaskType', 'task_type')).toLowerCase();
  return raw.includes('milestone') || raw === 'tt_mile' || raw === 'tt_finmile';
}

/** A P6 working day. Float is reported in hours against an 8-hour calendar. */
const HOURS_PER_DAY = 8;

/**
 * Every field name the payload actually carried.
 *
 * Exported so a first connection to a real server can report what it received
 * rather than silently mapping nothing. A snapshot full of nulls and an empty
 * programme look identical from the outside; this is what tells them apart.
 */
export function rawFieldNames(payload: P6Payload): {
  project: string[];
  activity: string[];
  unmappedActivity: string[];
} {
  const known = new Set(
    [
      'Status', 'StatusCode', 'status_code', 'Type', 'TaskType', 'task_type',
      'TotalFloat', 'TotalFloatHourCount', 'total_float_hr_cnt',
      'Id', 'ActivityId', 'task_code', 'Name', 'ActivityName', 'task_name',
      'PlannedFinishDate', 'FinishDate', 'EarlyFinishDate', 'ActualFinishDate',
      'target_end_date', 'early_end_date', 'act_end_date',
      'WBSObjectId', 'WBSCode', 'wbs_id',
      'LongestPath', 'IsLongestPath', 'driving_path_flag',
    ].map((s) => s.toLowerCase()),
  );
  const activityKeys = new Set<string>();
  for (const a of payload.activities) for (const k of Object.keys(a)) activityKeys.add(k);
  return {
    project: Object.keys(payload.project),
    activity: [...activityKeys].sort(),
    unmappedActivity: [...activityKeys].filter((k) => !known.has(k.toLowerCase())).sort(),
  };
}

/**
 * The same snapshot `programmeFromXer` produces, from an EPPM REST payload.
 *
 * Deliberately the same reduction: dates, milestones, the phase structure and
 * the float distribution. Everything else a P6 project carries — resources,
 * codes, user fields — is left on the server, where it belongs.
 */
export function programmeFromP6(payload: P6Payload): ProgrammeSnapshot {
  const p = payload.project;

  const plannedStart = p6Date(pick(p, 'PlannedStartDate', 'plan_start_date', 'StartDate'));
  const plannedFinish = p6Date(pick(p, 'PlannedFinishDate', 'plan_end_date', 'MustFinishByDate'));
  const scheduledFinish =
    p6Date(pick(p, 'ScheduledFinishDate', 'scd_end_date', 'FinishDate')) ?? plannedFinish;
  const dataDate = p6Date(pick(p, 'DataDate', 'CurrentDataDate', 'last_recalc_date'));

  let complete = 0;
  let active = 0;
  let notStarted = 0;
  let critical = 0;
  let negativeFloat = 0;
  let floated = 0;
  let worstFloatHours: number | null = null;
  const milestones: Milestone[] = [];

  for (const row of payload.activities) {
    const status = statusOf(row);
    if (status === 'complete') complete += 1;
    else if (status === 'active') active += 1;
    else notStarted += 1;

    const driving = pick(row, 'LongestPath', 'IsLongestPath', 'driving_path_flag');
    if (driving === true || str(driving).toUpperCase() === 'Y' || str(driving) === 'true') {
      critical += 1;
    }

    const float = num(pick(row, 'TotalFloat', 'TotalFloatHourCount', 'total_float_hr_cnt'));
    if (float !== null) {
      floated += 1;
      if (float < 0) negativeFloat += 1;
      if (worstFloatHours === null || float < worstFloatHours) worstFloatHours = float;
    }

    if (isMilestone(row)) {
      const planned = p6Date(pick(row, 'PlannedFinishDate', 'target_end_date'));
      const actual = p6Date(pick(row, 'ActualFinishDate', 'act_end_date'));
      const forecast =
        actual ?? p6Date(pick(row, 'EarlyFinishDate', 'FinishDate', 'early_end_date')) ?? planned;
      milestones.push({
        code: str(pick(row, 'Id', 'ActivityId', 'task_code')),
        name: str(pick(row, 'Name', 'ActivityName', 'task_name')).trim(),
        planned,
        forecast,
        actual,
        status,
        slipDays: daysBetween(planned, forecast),
        floatDays: float === null ? null : Math.round(float / HOURS_PER_DAY),
      });
    }
  }

  const total = payload.activities.length;

  return {
    source: 'xer',
    projectName: str(pick(p, 'Name', 'ProjectName', 'proj_short_name')).trim() || 'Imported programme',
    shortName: str(pick(p, 'Id', 'ProjectId', 'proj_short_name')).trim(),
    p6Version: payload.serverVersion ?? 'EPPM REST',
    exportedOn: payload.fetchedOn ?? new Date().toISOString().slice(0, 10),
    dataDate,
    plannedStart,
    plannedFinish,
    scheduledFinish,
    finishVarianceDays: daysBetween(plannedFinish, scheduledFinish),
    activityCount: total,
    completeCount: complete,
    activeCount: active,
    notStartedCount: notStarted,
    percentComplete: total > 0 ? (complete / total) * 100 : 0,
    criticalCount: critical,
    negativeFloatCount: negativeFloat,
    floatedCount: floated,
    worstFloatDays: worstFloatHours === null ? null : Math.round(worstFloatHours / HOURS_PER_DAY),
    milestones: milestones.sort((a, b) =>
      (a.forecast ?? a.planned ?? '').localeCompare(b.forecast ?? b.planned ?? ''),
    ),
    phases: phasesFrom(payload),
  };
}

/** Top-level WBS branches with their activities rolled up. */
function phasesFrom(payload: P6Payload): ProgrammePhase[] {
  const wbs = payload.wbs ?? [];
  if (wbs.length === 0) return [];

  // The project node is the one with no parent; everything hanging off it is a
  // branch, and every deeper level rolls into whichever branch it descends from.
  const byId = new Map<string, P6WbsRow>();
  for (const w of wbs) byId.set(str(pick(w, 'ObjectId', 'wbs_id')), w);

  const parentOf = (w: P6WbsRow): string => str(pick(w, 'ParentObjectId', 'parent_wbs_id'));
  const rootIds = new Set(
    wbs.filter((w) => !byId.has(parentOf(w))).map((w) => str(pick(w, 'ObjectId', 'wbs_id'))),
  );

  /** Walks up to the branch this node belongs to. */
  const branchOf = (id: string): string => {
    let current = id;
    for (let hops = 0; hops < 64; hops += 1) {
      const node = byId.get(current);
      if (!node) return current;
      const parent = parentOf(node);
      if (!byId.has(parent) || rootIds.has(parent)) return current;
      current = parent;
    }
    return current;
  };

  const branches = new Map<string, { name: string; activities: number; complete: number; start: string | null; finish: string | null }>();
  for (const a of payload.activities) {
    const wbsId = str(pick(a, 'WBSObjectId', 'wbs_id'));
    if (!wbsId) continue;
    const id = branchOf(wbsId);
    const node = byId.get(id);
    if (!node) continue;
    const name = str(pick(node, 'Name', 'wbs_name')).trim();
    const entry = branches.get(id) ?? { name, activities: 0, complete: 0, start: null, finish: null };
    entry.activities += 1;
    if (statusOf(a) === 'complete') entry.complete += 1;
    const start = p6Date(pick(a, 'StartDate', 'EarlyStartDate', 'target_start_date'));
    const finish = p6Date(pick(a, 'FinishDate', 'EarlyFinishDate', 'target_end_date'));
    if (start && (entry.start === null || start < entry.start)) entry.start = start;
    if (finish && (entry.finish === null || finish > entry.finish)) entry.finish = finish;
    branches.set(id, entry);
  }

  return [...branches.values()]
    .filter((b) => b.name)
    .map((b) => ({
      name: b.name,
      activities: b.activities,
      complete: b.complete,
      percentComplete: b.activities > 0 ? (b.complete / b.activities) * 100 : 0,
      earliestStart: b.start,
      latestFinish: b.finish,
    }))
    .sort((a, b) => b.activities - a.activities);
}
