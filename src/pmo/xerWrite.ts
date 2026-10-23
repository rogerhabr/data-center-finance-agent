import { HOURS_PER_WORK_DAY } from './calendar.js';
import { WBS, type BaselineProgramme, type WbsKey } from './baseline.js';

/**
 * The baseline, written as a Primavera P6 XER so a planner can open it and work.
 *
 * The point of generating a baseline is that somebody changes it, and the tool
 * they change it in is P6. A programme that can only be read in this application
 * is a picture of a programme.
 *
 * ## What this is honest about
 *
 * The file is written to the structure `xer.ts` documents and parses: tab
 * delimited, `%T` table, `%F` fields, `%R` rows, `%E` end. Every table below
 * declares its own columns, so a reader that indexes by name — which is what P6
 * does and what this repository's parser does — finds what it needs.
 *
 * **It has not been opened in Primavera P6, because P6 is not available in this
 * environment.** What is verified is that the file round-trips through this
 * repository's own parser and summariser and reproduces the programme it was
 * written from, activity for activity, relation for relation, float for float.
 * That is a real check of internal consistency and it is not the same as an
 * import test. P6's importer is strict about columns it expects and silent about
 * ones it does not, so the first real import may want fields adding. The
 * round-trip test is what makes that a mechanical fix rather than a rewrite.
 *
 * Durations are written in hours against an eight-hour day, which is what P6
 * does and what `programme.ts` divides by on the way back in.
 */

const SEP = '\t';

/** P6 writes `YYYY-MM-DD HH:MM`, local to the project calendar and never zoned. */
const stamp = (day: string, time = '00:00'): string => `${day} ${time}`;

/**
 * Hours for a duration in working days.
 *
 * A milestone is zero, and it must be exactly zero rather than a short activity:
 * P6 decides a task is a milestone from `task_type`, but a milestone carrying a
 * duration is rejected on import.
 */
const hours = (days: number): string => String(days * HOURS_PER_WORK_DAY);

/** Relation type, in P6's spelling. */
const PRED_TYPE: Record<string, string> = {
  FS: 'PR_FS',
  SS: 'PR_SS',
  FF: 'PR_FF',
  SF: 'PR_SF',
};

interface Table {
  name: string;
  fields: string[];
  rows: Array<Array<string | number>>;
}

function render(tables: Table[], header: string[]): string {
  const lines: string[] = [header.join(SEP)];
  for (const table of tables) {
    lines.push(['%T', table.name].join(SEP));
    lines.push(['%F', ...table.fields].join(SEP));
    for (const row of table.rows) {
      if (row.length !== table.fields.length) {
        throw new Error(
          `${table.name} row has ${row.length} values for ${table.fields.length} fields`,
        );
      }
      lines.push(['%R', ...row.map((v) => String(v))].join(SEP));
    }
  }
  lines.push('%E');
  // P6 is a Windows application and writes CRLF. The parser accepts either, but
  // writing CRLF is what makes the file look like an export rather than like
  // something a script produced.
  return `${lines.join('\r\n')}\r\n`;
}

export interface XerWriteOptions {
  /** Goes in the export header, so a reader can see what produced the file. */
  exportedBy?: string;
  /** ISO day stamped on the export. Defaults to the programme start. */
  exportedOn?: string;
  currency?: string;
  /** Short project code, P6's `proj_short_name`. Uppercased, no spaces. */
  shortName?: string;
}

/**
 * Numeric ids, assigned densely from a base.
 *
 * XER is a relational dump and everything joins on integers, so the WBS nodes,
 * the activities and the relations all need stable ids within the file. They are
 * local to the file and P6 renumbers on import, which is why nothing outside this
 * module ever sees them.
 */
class Ids {
  private next: number;

  private readonly assigned = new Map<string, number>();

  constructor(base: number) {
    this.next = base;
  }

  of(key: string): number {
    const known = this.assigned.get(key);
    if (known !== undefined) return known;
    const id = this.next;
    this.next += 1;
    this.assigned.set(key, id);
    return id;
  }
}

export function baselineToXer(baseline: BaselineProgramme, options: XerWriteOptions = {}): string {
  const exportedOn = options.exportedOn ?? baseline.start;
  const shortName = (options.shortName ?? 'BASELINE').toUpperCase().replace(/\s+/g, '-').slice(0, 20);
  const currency = options.currency ?? 'USD';

  const PROJ_ID = 1;
  const CLNDR_ID = 1;
  const wbsIds = new Ids(100);
  const taskIds = new Ids(1000);

  // ------------------------------------------------------------------ header
  // ERMHDR is positional, unlike every table: version, date, user, ?, ?,
  // database, ?, currency. The parser reads 1, 2, 4, 6 and 8.
  const header = [
    'ERMHDR',
    '24.12',
    exportedOn,
    'Project',
    options.exportedBy ?? 'data-centre-finance-model',
    'Baseline',
    'generated',
    'Project Management',
    currency,
  ];

  // --------------------------------------------------------------- calendar
  /**
   * The five-day, eight-hour calendar the schedule was computed on.
   *
   * `clndr_data` is P6's own encoding of the working week. Writing it out means
   * the imported programme is scheduled on the same calendar it was built on; a
   * project with no calendar takes P6's default, and if that default differs the
   * dates move on the first reschedule and nobody knows why.
   *
   * Monday to Friday work 08:00-12:00 and 13:00-17:00; Saturday and Sunday are
   * empty. Day 1 is Sunday in P6's numbering.
   */
  /**
   * P6 encodes the working week in one packed string, and this is the shape of it:
   * a `DaysOfWeek` block with one entry per day, day 1 being Sunday, each holding
   * its work shifts. Monday to Friday work 08:00-12:00 and 13:00-17:00 for eight
   * hours; Saturday and Sunday carry no shifts.
   *
   * This encoding is the field most likely to need adjusting against a real P6
   * import, because it is the one part of the file whose grammar is not visible
   * from an export's own field names. The hour counts beside it — eight a day,
   * forty a week — are what P6 actually schedules on, so a calendar it cannot
   * parse degrades to the right durations rather than to nonsense.
   */
  const shifts = '(0||0(s|08:00|f|12:00)(s|13:00|f|17:00))';
  const day = (n: number, working: boolean): string =>
    working ? `(0||${n}()${shifts})` : `(0||${n}())`;
  const clndrData =
    `(0||CalendarData()(` +
    [1, 2, 3, 4, 5, 6, 7].map((n) => day(n, n >= 2 && n <= 6)).join('') +
    `)(0||VIEW(ShowTotal|Y)))`;

  const calendar: Table = {
    name: 'CALENDAR',
    fields: [
      'clndr_id',
      'default_flag',
      'clndr_name',
      'proj_id',
      'base_clndr_id',
      'last_chng_date',
      'clndr_type',
      'day_hr_cnt',
      'week_hr_cnt',
      'month_hr_cnt',
      'year_hr_cnt',
      'rsrc_private',
      'clndr_data',
    ],
    rows: [
      [
        CLNDR_ID,
        'Y',
        'Standard 5 Day Workweek',
        '',
        '',
        '',
        'CA_Base',
        HOURS_PER_WORK_DAY,
        HOURS_PER_WORK_DAY * 5,
        // P6's own defaults for a five-day week: 172 hours a month, 2,000 a year.
        172,
        2000,
        'N',
        clndrData,
      ],
    ],
  };

  // ---------------------------------------------------------------- project
  const project: Table = {
    name: 'PROJECT',
    fields: [
      'proj_id',
      'fy_start_month_num',
      'rsrc_self_add_flag',
      'allow_complete_flag',
      'rsrc_multi_assign_flag',
      'checkout_flag',
      'project_flag',
      'step_complete_flag',
      'cost_qty_recalc_flag',
      'batch_sum_flag',
      'name_sep_char',
      'def_complete_pct_type',
      'proj_short_name',
      'acct_id',
      'orig_proj_id',
      'source_proj_id',
      'base_type_id',
      'clndr_id',
      'sum_base_proj_id',
      'task_code_base',
      'task_code_step',
      'priority_num',
      'wbs_max_sum_level',
      'risk_level',
      'strgy_priority_num',
      'last_checksum',
      'critical_drtn_hr_cnt',
      'def_cost_per_qty',
      'last_recalc_date',
      'plan_start_date',
      'plan_end_date',
      'scd_end_date',
      'add_date',
      'last_tasksum_date',
      'fcst_start_date',
      'def_duration_type',
      'task_code_prefix',
      'guid',
      'def_qty_type',
      'add_by_name',
      'def_rate_type',
      'add_act_remain_flag',
      'act_this_per_link_flag',
      'def_task_type',
      'act_pct_link_flag',
      'critical_path_type',
      'task_code_prefix_flag',
      'def_rollup_dates_flag',
      'rem_target_link_flag',
      'reset_planned_flag',
      'allow_neg_act_flag',
    ],
    rows: [
      [
        PROJ_ID,
        1,
        'N',
        'Y',
        'N',
        'N',
        'Y',
        'N',
        'N',
        'N',
        '.',
        'CP_Drtn',
        shortName,
        '',
        '',
        '',
        '',
        CLNDR_ID,
        '',
        1000,
        10,
        10,
        // Roll the whole tree up, and treat zero total float as critical, which
        // is how the driving path was computed.
        4,
        'Medium',
        100,
        '',
        0,
        0,
        // The data date. A baseline has no history, so it is its own start —
        // stamping today would make the first months look complete.
        stamp(baseline.start),
        stamp(baseline.start),
        // Planned finish is the date the finance model commits to; the scheduled
        // finish is where the network actually lands. The gap is the headline,
        // and writing them as one number would delete it.
        stamp(baseline.requiredFinish),
        stamp(baseline.finish),
        stamp(exportedOn),
        '',
        stamp(baseline.start),
        'DT_FixedDrtn',
        '',
        '',
        'QT_Hour',
        'baseline generator',
        'COST_PER_QTY',
        'N',
        'N',
        'TT_Task',
        'N',
        'CT_TotFloat',
        'N',
        'N',
        'N',
        'N',
        'N',
      ],
    ],
  };

  // -------------------------------------------------------------------- WBS
  /**
   * The project node, then one node per branch of the breakdown.
   *
   * Flat under the project rather than nested, at the level of detail the
   * template carries. `summarisePhases` reads the branches that hang directly off
   * the project node, so this is also the shape the reader rolls up.
   */
  const wbsFields = [
    'wbs_id',
    'proj_id',
    'obs_id',
    'seq_num',
    'est_wt',
    'proj_node_flag',
    'sum_data_flag',
    'status_code',
    'wbs_short_name',
    'wbs_name',
    'phase_id',
    'parent_wbs_id',
    'ev_user_pct',
    'ev_etc_user_value',
    'orig_cost',
    'indep_remain_total_cost',
    'ann_dscnt_rate_pct',
    'dscnt_period_type',
    'indep_remain_work_qty',
    'anticip_start_date',
    'anticip_end_date',
    'ev_compute_type',
    'ev_etc_compute_type',
    'guid',
    'tmpl_guid',
    'original_qty',
    'rqmt_rem_qty',
    'intg_type',
    'status_reviewed_flag',
  ];

  const rootId = wbsIds.of('__root__');
  const wbsRow = (
    id: number,
    shortCode: string,
    name: string,
    parent: number | '',
    seq: number,
    isRoot: boolean,
  ): Array<string | number> => [
    id,
    PROJ_ID,
    '',
    seq,
    0,
    isRoot ? 'Y' : 'N',
    'Y',
    'WS_Open',
    shortCode,
    name,
    '',
    parent,
    0.06,
    0,
    0,
    0,
    0,
    'DP_Month',
    0,
    '',
    '',
    'EC_Cmp_pct',
    'EE_Rem_hr',
    '',
    '',
    0,
    0,
    '',
    'N',
  ];

  // Only the branches the programme actually used, in template order.
  const usedWbs: WbsKey[] = [];
  for (const activity of baseline.activities) {
    if (!usedWbs.includes(activity.wbsKey)) usedWbs.push(activity.wbsKey);
  }
  usedWbs.sort((a, b) => WBS[a]!.code.localeCompare(WBS[b]!.code));

  const projwbs: Table = {
    name: 'PROJWBS',
    fields: wbsFields,
    rows: [
      wbsRow(rootId, shortName, baseline.projectName, '', 1, true),
      ...usedWbs.map((key, i) =>
        wbsRow(wbsIds.of(key), WBS[key]!.code, WBS[key]!.name, rootId, i + 2, false),
      ),
    ],
  };

  // ------------------------------------------------------------- activities
  const task: Table = {
    name: 'TASK',
    fields: [
      'task_id',
      'proj_id',
      'wbs_id',
      'clndr_id',
      'phys_complete_pct',
      'rev_fdbk_flag',
      'est_wt',
      'lock_plan_flag',
      'auto_compute_act_flag',
      'complete_pct_type',
      'task_type',
      'duration_type',
      'status_code',
      'task_code',
      'task_name',
      'rsrc_id',
      'total_float_hr_cnt',
      'free_float_hr_cnt',
      'remain_drtn_hr_cnt',
      'act_work_qty',
      'remain_work_qty',
      'target_work_qty',
      'target_drtn_hr_cnt',
      'target_equip_qty',
      'act_equip_qty',
      'remain_equip_qty',
      'cstr_date',
      'act_start_date',
      'act_end_date',
      'late_start_date',
      'late_end_date',
      'expect_end_date',
      'early_start_date',
      'early_end_date',
      'restart_date',
      'reend_date',
      'target_start_date',
      'target_end_date',
      'rem_late_start_date',
      'rem_late_end_date',
      'cstr_type',
      'priority_type',
      'guid',
      'act_this_per_work_qty',
      'act_this_per_equip_qty',
      'external_early_start_date',
      'external_late_end_date',
      'cstr_date2',
      'cstr_type2',
      'driving_path_flag',
      'act_this_per_work_qty_source',
      'suspend_date',
      'resume_date',
      'float_path',
      'float_path_order',
      'rqmt_rem_qty',
    ],
    rows: baseline.activities.map((a) => {
      const isMilestone = a.milestone;
      return [
        taskIds.of(a.id),
        PROJ_ID,
        wbsIds.of(a.wbsKey),
        CLNDR_ID,
        0,
        'N',
        1,
        'N',
        'N',
        'CP_Drtn',
        // A zero-duration activity is a finish milestone. Writing it as a task
        // with a zero duration is what P6 rejects.
        isMilestone ? 'TT_FinMile' : 'TT_Task',
        'DT_FixedDrtn',
        // Nothing has started: this is a baseline, not a progress update.
        'TK_NotStart',
        a.id,
        a.name,
        '',
        a.totalFloatDays * HOURS_PER_WORK_DAY,
        a.freeFloatDays * HOURS_PER_WORK_DAY,
        hours(a.durationDays),
        0,
        0,
        0,
        hours(a.durationDays),
        0,
        0,
        0,
        '',
        '',
        '',
        stamp(a.lateStart),
        stamp(a.lateFinish, isMilestone ? '00:00' : '17:00'),
        '',
        stamp(a.earlyStart),
        stamp(a.earlyFinish, isMilestone ? '00:00' : '17:00'),
        '',
        '',
        // Target is the baseline, and for a baseline the target *is* the early
        // date. They diverge the moment anyone reschedules, which is the point.
        stamp(a.earlyStart),
        stamp(a.earlyFinish, isMilestone ? '00:00' : '17:00'),
        stamp(a.lateStart),
        stamp(a.lateFinish, isMilestone ? '00:00' : '17:00'),
        '',
        'PT_Normal',
        '',
        0,
        0,
        '',
        '',
        '',
        '',
        a.critical ? 'Y' : 'N',
        '',
        '',
        '',
        '',
        0,
        0,
      ];
    }),
  };

  // -------------------------------------------------------------- relations
  const rows: Array<Array<string | number>> = [];
  let predId = 5000;
  for (const a of baseline.activities) {
    for (const p of a.predecessors) {
      rows.push([
        predId,
        taskIds.of(a.id),
        taskIds.of(p.id),
        PROJ_ID,
        PROJ_ID,
        PRED_TYPE[p.type] ?? 'PR_FS',
        // Lag in hours, and it may be negative: an overlap is a negative lag,
        // which is how a fit-out follows a structure rather than waiting for it.
        p.lagDays * HOURS_PER_WORK_DAY,
        '',
        'N',
        '',
        '',
      ]);
      predId += 1;
    }
  }

  const taskpred: Table = {
    name: 'TASKPRED',
    fields: [
      'task_pred_id',
      'task_id',
      'pred_task_id',
      'proj_id',
      'pred_proj_id',
      'pred_type',
      'lag_hr_cnt',
      'comments',
      'float_path',
      'aref',
      'arls',
    ],
    rows,
  };

  const currtype: Table = {
    name: 'CURRTYPE',
    fields: [
      'curr_id',
      'decimal_digit_cnt',
      'curr_symbol',
      'decimal_symbol',
      'digit_group_symbol',
      'pos_curr_fmt_type',
      'neg_curr_fmt_type',
      'curr_type',
      'curr_short_name',
      'group_digit_cnt',
      'base_exch_rate',
    ],
    rows: [[1, 2, '$', '.', ',', '#1.1', '(#1.1)', currency, currency, 3, 1]],
  };

  // Order matters to P6's importer: a table may only reference rows in a table
  // already read. Currency, then calendar, then project, then its breakdown,
  // then the activities, then what joins them.
  return render([currtype, calendar, project, projwbs, task, taskpred], header);
}
