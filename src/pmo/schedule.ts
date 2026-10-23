import { WorkCalendar } from './calendar.js';

/**
 * Critical path method, over working-day indices.
 *
 * The baseline programme has to be *scheduled*, not laid out. A planner opening
 * it will look first at the driving path and the float distribution, and if
 * those were asserted rather than computed they would be wrong the moment a
 * duration changed — which is the whole point of shipping an editable baseline.
 * So this is a real forward and backward pass with the four relation types and
 * lags, and the float it reports is the float the network actually has.
 *
 * Work is done on integer indices from `WorkCalendar`, where an activity of
 * duration `d` starting at index `s` occupies the half-open span `[s, s + d)`.
 * A milestone is `d = 0` and occupies nothing, which is what makes a
 * finish-to-start successor of a milestone start on the milestone's own day
 * rather than the day after — the behaviour P6 has.
 */

/**
 * The four relation types. P6 writes them as `PR_FS`, `PR_SS`, `PR_FF`, `PR_SF`.
 *
 * A baseline that only uses finish-to-start is a baseline nobody believes: an
 * eighteen-month fit-out does not wait for the whole superstructure, it follows
 * it by floor, which is a start-to-start with a lag. Both are here because the
 * template needs both.
 */
export type RelationType = 'FS' | 'SS' | 'FF' | 'SF';

export interface Relation {
  /** The predecessor's activity id. */
  id: string;
  type: RelationType;
  /** Working days. Positive delays the successor; negative overlaps it. */
  lagDays: number;
}

export interface ScheduleInput {
  id: string;
  /** Working days of work. Zero is a milestone. */
  durationDays: number;
  predecessors: Relation[];
  /**
   * Start-no-earlier-than, as a calendar day.
   *
   * The only constraint type the baseline uses. Phase two cannot start before
   * its own funded start date however much float phase one leaves, and without
   * this every phase would collapse onto the first.
   */
  startNoEarlierThan?: string;
}

export interface ScheduledActivity {
  id: string;
  /** Working-day index of the early start. */
  earlyStartIndex: number;
  earlyStart: string;
  earlyFinish: string;
  lateStart: string;
  lateFinish: string;
  /** Late start less early start, in working days. Zero or less is driving. */
  totalFloatDays: number;
  /**
   * Float to the nearest successor rather than to the project end. A planner
   * reads this to know whether slipping an activity hits anything immediately or
   * is absorbed downstream.
   */
  freeFloatDays: number;
  critical: boolean;
  durationDays: number;
}

export interface ScheduleResult {
  activities: ScheduledActivity[];
  byId: Map<string, ScheduledActivity>;
  /** First working day of the programme. */
  start: string;
  /** Last working day of the programme. */
  finish: string;
  /** Working days from the first to the last, inclusive. */
  durationWorkDays: number;
  /** Ids on the driving path, in the order they run. */
  drivingPath: string[];
  /**
   * Working days between where the network lands and the date it was required to
   * land on. Negative means the sequence does not fit the window.
   *
   * Null when no deadline was given, which is different from zero: an unconstrained
   * programme has no slack figure, it simply finishes when it finishes.
   */
  slackToDeadlineDays: number | null;
  /** Worst total float in the programme, which is the deadline's real verdict. */
  worstFloatDays: number;
}

/**
 * Topological order, and a cycle is an error rather than a silent truncation.
 *
 * A network with a loop has no critical path — the forward pass would either
 * loop forever or, worse, stop early and report dates for a programme that
 * cannot be built. Kahn's algorithm finds the cycle by what it cannot place, and
 * the message names the activities so the template author can see which
 * relation to remove.
 */
function topologicalOrder(activities: readonly ScheduleInput[]): ScheduleInput[] {
  const byId = new Map(activities.map((a) => [a.id, a]));
  const remaining = new Map<string, number>();
  const successors = new Map<string, string[]>();

  for (const a of activities) {
    let count = 0;
    for (const p of a.predecessors) {
      if (!byId.has(p.id)) {
        throw new Error(`activity ${a.id} depends on ${p.id}, which is not in the programme`);
      }
      count += 1;
      const list = successors.get(p.id);
      if (list) list.push(a.id);
      else successors.set(p.id, [a.id]);
    }
    remaining.set(a.id, count);
  }

  const ready = activities.filter((a) => remaining.get(a.id) === 0).map((a) => a.id);
  const order: ScheduleInput[] = [];
  while (ready.length > 0) {
    const id = ready.shift()!;
    order.push(byId.get(id)!);
    for (const s of successors.get(id) ?? []) {
      const left = remaining.get(s)! - 1;
      remaining.set(s, left);
      if (left === 0) ready.push(s);
    }
  }

  if (order.length !== activities.length) {
    const stuck = activities.filter((a) => !order.includes(a)).map((a) => a.id);
    throw new Error(
      `the programme contains a circular dependency among ${stuck.length} activities: ${stuck.slice(0, 8).join(', ')}`,
    );
  }
  return order;
}

/** Earliest start index a relation permits, given the predecessor's placement. */
function earliestStartFrom(
  relation: Relation,
  pred: { start: number; duration: number },
  ownDuration: number,
): number {
  const { type, lagDays: lag } = relation;
  const predStart = pred.start;
  const predFinish = pred.start + pred.duration;
  switch (type) {
    case 'FS':
      return predFinish + lag;
    case 'SS':
      return predStart + lag;
    // Finish-to-finish and start-to-finish constrain the successor's *finish*, so
    // they are turned into a start by subtracting its own duration.
    case 'FF':
      return predFinish + lag - ownDuration;
    case 'SF':
      return predStart + lag - ownDuration;
  }
}

/** Latest start index a relation permits the predecessor, given the successor's. */
function latestStartFor(
  relation: Relation,
  succ: { lateStart: number; duration: number },
  predDuration: number,
): number {
  const { type, lagDays: lag } = relation;
  const succStart = succ.lateStart;
  const succFinish = succ.lateStart + succ.duration;
  switch (type) {
    case 'FS':
      return succStart - lag - predDuration;
    case 'SS':
      return succStart - lag;
    case 'FF':
      return succFinish - lag - predDuration;
    case 'SF':
      return succFinish - lag;
  }
}

export interface ScheduleOptions {
  /**
   * A date the programme must finish by, as P6's project "Must Finish By".
   *
   * Without it the backward pass starts from wherever the forward pass landed,
   * so total float is never negative and the programme always "achieves" its own
   * dates — which makes the float column decoration. The baseline pins this to
   * the date the finance model already commits to, so a sequence that cannot be
   * built in the window says so, in the only language a planner reads: negative
   * float on the driving path.
   */
  mustFinishBy?: string;
}

export function schedule(
  activities: readonly ScheduleInput[],
  startDay: string,
  options: ScheduleOptions = {},
): ScheduleResult {
  if (activities.length === 0) throw new Error('cannot schedule an empty programme');
  const calendar = new WorkCalendar(startDay);
  const order = topologicalOrder(activities);

  const duration = new Map<string, number>();
  for (const a of activities) {
    if (!Number.isFinite(a.durationDays) || a.durationDays < 0) {
      throw new Error(`activity ${a.id} has a duration of ${a.durationDays}`);
    }
    duration.set(a.id, Math.round(a.durationDays));
  }

  // ---------------------------------------------------------- forward pass
  const early = new Map<string, number>();
  for (const a of order) {
    const own = duration.get(a.id)!;
    let start = a.startNoEarlierThan ? calendar.indexOf(a.startNoEarlierThan) : 0;
    for (const rel of a.predecessors) {
      const predStart = early.get(rel.id)!;
      const candidate = earliestStartFrom(rel, { start: predStart, duration: duration.get(rel.id)! }, own);
      if (candidate > start) start = candidate;
    }
    // No floor is needed here and one used to stand here uselessly. `start`
    // opens at zero — or at a constraint's index, which is never negative — and
    // every candidate only replaces it when larger, so a negative lag is simply
    // never taken. A `Math.max(0, start)` was unkillable by mutation for exactly
    // that reason, which is how it was found. `WorkCalendar.dayOf` still refuses
    // a negative index, so a future change that breaks the invariant is loud.
    early.set(a.id, start);
  }

  const projectFinish = Math.max(...order.map((a) => early.get(a.id)! + duration.get(a.id)!));

  /**
   * Where the backward pass starts.
   *
   * `mustFinishBy` is a calendar day and the network works in exclusive finish
   * indices, so the day itself is the last worked day and the index is one past
   * it. A deadline earlier than the forward pass reaches is not an error — it is
   * the finding, and it surfaces as negative float.
   */
  const deadline = options.mustFinishBy ? calendar.indexOf(options.mustFinishBy) + 1 : projectFinish;

  // --------------------------------------------------------- backward pass
  const successorsOf = new Map<string, Array<{ relation: Relation; id: string }>>();
  for (const a of activities) {
    for (const rel of a.predecessors) {
      const list = successorsOf.get(rel.id);
      if (list) list.push({ relation: rel, id: a.id });
      else successorsOf.set(rel.id, [{ relation: rel, id: a.id }]);
    }
  }

  const late = new Map<string, number>();
  for (const a of [...order].reverse()) {
    const own = duration.get(a.id)!;
    let lateStart = deadline - own;
    for (const { relation, id } of successorsOf.get(a.id) ?? []) {
      const candidate = latestStartFor(relation, { lateStart: late.get(id)!, duration: duration.get(id)! }, own);
      if (candidate < lateStart) lateStart = candidate;
    }
    late.set(a.id, lateStart);
  }

  // ------------------------------------------------------------- reporting
  const dayOfFinish = (start: number, own: number): string =>
    // A milestone reports its own day. Work reports the last day it is worked,
    // not the day after, which is how P6 prints a finish.
    calendar.dayOf(own === 0 ? start : start + own - 1);

  const out: ScheduledActivity[] = order.map((a) => {
    const own = duration.get(a.id)!;
    const es = early.get(a.id)!;
    const ls = late.get(a.id)!;
    const successors = successorsOf.get(a.id) ?? [];
    // Free float: how far this can move before the *earliest* successor moves.
    // With no successors it is float to the project end, same as total float.
    const free =
      successors.length === 0
        ? ls - es
        : Math.min(
            ...successors.map(({ relation, id }) =>
              latestStartFor(relation, { lateStart: early.get(id)!, duration: duration.get(id)! }, own) - es,
            ),
          );
    return {
      id: a.id,
      earlyStartIndex: es,
      earlyStart: calendar.dayOf(es),
      earlyFinish: dayOfFinish(es, own),
      lateStart: calendar.dayOf(ls),
      lateFinish: dayOfFinish(ls, own),
      totalFloatDays: ls - es,
      freeFloatDays: Math.max(0, free),
      critical: ls - es <= 0,
      durationDays: own,
    };
  });

  const byId = new Map(out.map((a) => [a.id, a]));
  // Ordered as a planner reads a path: by date, then the gate before the work
  // that starts on it, then by id so the order is stable. Sorting by id alone at
  // an equal start put "detailed design" before the notice to proceed it follows.
  const drivingPath = out
    .filter((a) => a.critical)
    .sort(
      (a, b) =>
        a.earlyStartIndex - b.earlyStartIndex ||
        a.durationDays - b.durationDays ||
        a.id.localeCompare(b.id),
    )
    .map((a) => a.id);

  return {
    activities: out,
    byId,
    start: calendar.dayOf(0),
    finish: calendar.dayOf(Math.max(0, projectFinish - 1)),
    durationWorkDays: projectFinish,
    drivingPath,
    slackToDeadlineDays: options.mustFinishBy ? deadline - projectFinish : null,
    worstFloatDays: Math.min(...out.map((a) => a.totalFloatDays)),
  };
}
