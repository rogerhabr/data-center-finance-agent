import type { Milestone, ProgrammeSnapshot } from './programme.js';

/**
 * Procore, read for the two things it is the system of record for.
 *
 * **The schedule**, which is what the site is actually working to — often a
 * simplified import of the P6 programme, sometimes the only schedule that
 * exists. It carries dates and percent complete but no float, so a snapshot
 * built from it reports no critical path and says so rather than reporting
 * zero, which would read as a programme with nothing on the longest path.
 *
 * **The commitments** — purchase orders and subcontracts — which are what has
 * genuinely been signed. Procurement's committed column is otherwise only ever
 * as good as somebody remembering to mark a package awarded in this tool;
 * Procore is where the contract actually lives, and reconciling the two is the
 * point of connecting it at all.
 *
 * As with P6, **the field names come from Procore's published API and have not
 * been run against a live company.** Every read is tolerant and every miss
 * degrades rather than throws.
 */

export interface ProcoreTask {
  [key: string]: unknown;
}

export interface ProcoreCommitment {
  [key: string]: unknown;
}

export interface ProcoreSchedulePayload {
  projectName: string;
  projectNumber?: string;
  tasks: ProcoreTask[];
  fetchedOn?: string;
}

export interface ProcoreCommitmentPayload {
  projectName: string;
  commitments: ProcoreCommitment[];
  fetchedOn?: string;
}

function pick(row: Record<string, unknown>, ...names: string[]): unknown {
  for (const name of names) {
    if (row[name] !== undefined && row[name] !== null && row[name] !== '') return row[name];
  }
  const lowered = new Map(Object.keys(row).map((k) => [k.toLowerCase(), k]));
  for (const name of names) {
    const key = lowered.get(name.toLowerCase());
    if (key && row[key] !== undefined && row[key] !== null && row[key] !== '') return row[key];
  }
  return undefined;
}

const str = (v: unknown): string =>
  typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v);

const day = (v: unknown): string | null => {
  const raw = str(v).trim().slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : null;
};

const money = (v: unknown): number => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : 0;
  // Procore returns currency as a decimal string: "1234567.89".
  const parsed = Number(str(v).replace(/[^0-9.\-]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const between = (a: string | null, b: string | null): number | null =>
  a && b ? Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_PER_DAY) : null;

/**
 * A programme snapshot from a Procore schedule.
 *
 * The same shape an XER produces, so the PMO agent and every order-by date read
 * it without knowing where it came from — with one honest difference. Procore's
 * schedule carries no total float, so `floatedCount` is zero and the negative
 * float finding reports nothing rather than reporting a clean sheet. A
 * programme with no float data and a programme with no float problems are not
 * the same thing, and the agent must not be able to confuse them.
 */
export function programmeFromProcore(payload: ProcoreSchedulePayload): ProgrammeSnapshot {
  let complete = 0;
  let active = 0;
  let notStarted = 0;
  let earliestStart: string | null = null;
  let latestFinish: string | null = null;
  let latestPlanned: string | null = null;
  const milestones: Milestone[] = [];

  for (const t of payload.tasks) {
    const pct = Number(pick(t, 'percent_complete', 'percentComplete')) || 0;
    const finished = day(pick(t, 'actual_finish_date', 'actualFinishDate'));
    if (pct >= 100 || finished) complete += 1;
    else if (pct > 0) active += 1;
    else notStarted += 1;

    const start = day(pick(t, 'start_date', 'startDate', 'planned_start_date'));
    const finish = day(pick(t, 'finish_date', 'finishDate', 'estimated_finish_date'));
    const planned = day(pick(t, 'planned_finish_date', 'baseline_finish_date', 'plannedFinishDate'));
    if (start && (earliestStart === null || start < earliestStart)) earliestStart = start;
    if (finish && (latestFinish === null || finish > latestFinish)) latestFinish = finish;
    if (planned && (latestPlanned === null || planned > latestPlanned)) latestPlanned = planned;

    // Procore marks a milestone with a flag or a zero duration.
    const flagged = pick(t, 'milestone', 'is_milestone');
    const duration = Number(pick(t, 'duration')) || 0;
    if (flagged === true || str(flagged).toLowerCase() === 'true' || duration === 0) {
      const forecast = finished ?? finish ?? planned;
      milestones.push({
        code: str(pick(t, 'id', 'task_id')),
        name: str(pick(t, 'name', 'title')).trim(),
        planned,
        forecast,
        actual: finished,
        status: pct >= 100 || finished ? 'complete' : pct > 0 ? 'active' : 'notStarted',
        slipDays: between(planned, forecast),
        // Procore's schedule does not carry total float. Null, not zero: a
        // missing measurement is not a measurement of zero.
        floatDays: null,
      });
    }
  }

  const total = payload.tasks.length;

  return {
    source: 'xer',
    projectName: payload.projectName || 'Procore programme',
    shortName: payload.projectNumber ?? '',
    p6Version: 'Procore schedule',
    exportedOn: payload.fetchedOn ?? new Date().toISOString().slice(0, 10),
    // Procore has no data date in the P6 sense; the fetch is the closest honest
    // equivalent and is labelled as the fetch.
    dataDate: payload.fetchedOn ?? new Date().toISOString().slice(0, 10),
    plannedStart: earliestStart,
    plannedFinish: latestPlanned ?? latestFinish,
    scheduledFinish: latestFinish,
    finishVarianceDays: between(latestPlanned, latestFinish),
    activityCount: total,
    completeCount: complete,
    activeCount: active,
    notStartedCount: notStarted,
    percentComplete: total > 0 ? (complete / total) * 100 : 0,
    // Neither is available from a Procore schedule. Reported as none carried
    // rather than as none found.
    criticalCount: 0,
    negativeFloatCount: 0,
    floatedCount: 0,
    worstFloatDays: null,
    milestones: milestones.sort((a, b) =>
      (a.forecast ?? a.planned ?? '').localeCompare(b.forecast ?? b.planned ?? ''),
    ),
    phases: [],
  };
}

/** One signed contract, as procurement needs to see it. */
export interface CommittedContract {
  id: string;
  /** Contract number, as it appears in Procore. */
  number: string;
  title: string;
  vendor: string;
  /** Original contract sum. */
  originalUsd: number;
  /** Approved change orders against it. */
  changeOrdersUsd: number;
  /** Original plus approved changes: what is actually committed. */
  committedUsd: number;
  status: string;
  /** True when Procore considers the contract executed rather than draft. */
  executed: boolean;
}

export interface CommittedPosition {
  contracts: CommittedContract[];
  /** Executed contracts only. Draft commitments are not commitments. */
  committedUsd: number;
  /** Everything including drafts, for the gap between the two. */
  includingDraftUsd: number;
  changeOrdersUsd: number;
}

/**
 * What has actually been signed, from Procore's commitments.
 *
 * Draft and pending contracts are counted separately from executed ones. A
 * commitment that has not been executed is a negotiation, and rolling the two
 * together is how a committed position comes to include money nobody has
 * agreed to spend.
 */
export function commitmentsFromProcore(payload: ProcoreCommitmentPayload): CommittedPosition {
  const contracts: CommittedContract[] = payload.commitments.map((c) => {
    const status = str(pick(c, 'status', 'contract_status')).toLowerCase();
    const original = money(pick(c, 'original_contract_amount', 'grand_total', 'amount'));
    const changes = money(
      pick(c, 'approved_change_orders', 'approved_change_orders_amount', 'change_order_amount'),
    );
    return {
      id: str(pick(c, 'id')),
      number: str(pick(c, 'number', 'contract_number')),
      title: str(pick(c, 'title', 'name')).trim(),
      vendor: str(
        pick(c, 'vendor_name', 'vendor') instanceof Object
          ? (pick(c, 'vendor') as Record<string, unknown>).name
          : pick(c, 'vendor_name', 'vendor'),
      ).trim(),
      originalUsd: original,
      changeOrdersUsd: changes,
      committedUsd: original + changes,
      status,
      executed: status.includes('approved') || status.includes('executed') || status.includes('complete'),
    };
  });

  return {
    contracts,
    committedUsd: contracts.filter((c) => c.executed).reduce((a, c) => a + c.committedUsd, 0),
    includingDraftUsd: contracts.reduce((a, c) => a + c.committedUsd, 0),
    changeOrdersUsd: contracts.reduce((a, c) => a + c.changeOrdersUsd, 0),
  };
}
