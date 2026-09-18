/**
 * A synthetic P6 export.
 *
 * Deliberately synthetic. A real XER is somebody's live commercial programme —
 * contractor names, resource rates, the lot — and has no business in a public
 * repository, so the fixture is built here instead and shaped after a real one:
 * CRLF line endings, tab delimiters, the genuine P6 field names, and columns
 * declared in an order that deliberately does not match the order the reducer
 * reads them in, so a parser that indexed by position would fail these tests.
 */

const ROW = '\r\n';

function table(name: string, fields: string[], rows: Array<Record<string, string>>): string {
  const out = [`%T\t${name}`, `%F\t${fields.join('\t')}`];
  for (const row of rows) out.push(`%R\t${fields.map((f) => row[f] ?? '').join('\t')}`);
  return out.join(ROW);
}

export interface FixtureOptions {
  /** Baseline finish. */
  planEnd?: string;
  /** Where the schedule currently lands. */
  scheduledEnd?: string;
  dataDate?: string;
  exportedOn?: string;
  /** Activities to generate that are still to do, each with a float in hours. */
  remainingFloatHours?: number[];
  /** Activities marked complete. P6 writes no float against these. */
  completeCount?: number;
  /** Activities flagged as driving the longest path. */
  drivingCount?: number;
  milestones?: Array<{ code: string; name: string; planned: string; forecast?: string; actual?: string }>;
}

/** A P6 date, which carries a clock time the reducer has to drop. */
const stamp = (day: string): string => `${day} 00:00`;

export function xerFixture(options: FixtureOptions = {}): string {
  const {
    planEnd = '2028-06-30',
    scheduledEnd = '2028-09-30',
    dataDate = '2026-09-01',
    exportedOn = '2026-09-01',
    remainingFloatHours = [80, 40, -16, -120],
    completeCount = 3,
    drivingCount = 2,
    milestones = [
      { code: 'MS010', name: 'Contract closing', planned: '2026-01-15', actual: '2026-01-20' },
      { code: 'MS020', name: 'Power on', planned: '2028-03-01', forecast: '2028-05-15' },
      { code: 'MS030', name: 'Phase 1 COD', planned: '2028-06-30', forecast: '2028-09-30' },
    ],
  } = options;

  const header = [
    'ERMHDR',
    '24.12',
    exportedOn,
    'Project',
    'ADMIN',
    'TESTHOST',
    'dbxDatabaseNoName',
    'Project Management',
    'USD',
  ].join('\t');

  // Field order here is intentionally not the order the reducer reads.
  const projectFields = [
    'proj_id',
    'scd_end_date',
    'proj_short_name',
    'last_recalc_date',
    'plan_start_date',
    'plan_end_date',
    'export_flag',
  ];
  const project = table('PROJECT', projectFields, [
    {
      proj_id: '1000',
      scd_end_date: stamp(scheduledEnd),
      proj_short_name: 'TEST-DC',
      last_recalc_date: stamp(dataDate),
      plan_start_date: stamp('2026-01-01'),
      plan_end_date: stamp(planEnd),
      export_flag: 'Y',
    },
  ]);

  const wbsFields = ['wbs_id', 'wbs_name', 'proj_id', 'proj_node_flag', 'parent_wbs_id', 'wbs_short_name'];
  const wbs = table('PROJWBS', wbsFields, [
    {
      wbs_id: '1',
      wbs_name: 'Test Data Centre — Phase 1',
      proj_id: '1000',
      proj_node_flag: 'Y',
      parent_wbs_id: '',
      wbs_short_name: 'TEST-DC',
    },
    { wbs_id: '2', wbs_name: 'ENGINEERING PHASE', proj_id: '1000', proj_node_flag: 'N', parent_wbs_id: '1', wbs_short_name: 'ENG' },
    { wbs_id: '3', wbs_name: 'PROCUREMENT PHASE', proj_id: '1000', proj_node_flag: 'N', parent_wbs_id: '1', wbs_short_name: 'PRC' },
    { wbs_id: '4', wbs_name: 'CONSTRUCTION PHASE', proj_id: '1000', proj_node_flag: 'N', parent_wbs_id: '1', wbs_short_name: 'CON' },
  ]);

  const taskFields = [
    'task_id',
    'task_name',
    'status_code',
    'total_float_hr_cnt',
    'task_type',
    'wbs_id',
    'proj_id',
    'task_code',
    'driving_path_flag',
    'target_end_date',
    'early_end_date',
    'act_end_date',
  ];

  const tasks: Array<Record<string, string>> = [];
  let id = 1;

  for (let i = 0; i < completeCount; i += 1) {
    tasks.push({
      task_id: String(id),
      task_name: `Completed activity ${i + 1}`,
      status_code: 'TK_Complete',
      // Blank on purpose: P6 writes no total float against finished work, which
      // is exactly why the negative-float share is quoted against the remainder.
      total_float_hr_cnt: '',
      task_type: 'TT_Task',
      wbs_id: '2',
      proj_id: '1000',
      task_code: `A${1000 + id}`,
      driving_path_flag: 'N',
      target_end_date: stamp('2026-06-01'),
      act_end_date: stamp('2026-06-01'),
    });
    id += 1;
  }

  remainingFloatHours.forEach((float, i) => {
    tasks.push({
      task_id: String(id),
      task_name: `Remaining activity ${i + 1}`,
      status_code: i === 0 ? 'TK_Active' : 'TK_NotStart',
      total_float_hr_cnt: String(float),
      task_type: 'TT_Task',
      wbs_id: i % 2 === 0 ? '3' : '4',
      proj_id: '1000',
      task_code: `B${1000 + id}`,
      driving_path_flag: i < drivingCount ? 'Y' : 'N',
      target_end_date: stamp('2028-01-01'),
      early_end_date: stamp('2028-02-01'),
    });
    id += 1;
  });

  for (const m of milestones) {
    tasks.push({
      task_id: String(id),
      task_name: m.name,
      status_code: m.actual ? 'TK_Complete' : 'TK_NotStart',
      total_float_hr_cnt: m.actual ? '' : '0',
      task_type: 'TT_FinMile',
      wbs_id: '4',
      proj_id: '1000',
      task_code: m.code,
      driving_path_flag: 'N',
      target_end_date: stamp(m.planned),
      early_end_date: m.forecast ? stamp(m.forecast) : '',
      act_end_date: m.actual ? stamp(m.actual) : '',
    });
    id += 1;
  }

  return [header, project, wbs, table('TASK', taskFields, tasks), '%E'].join(ROW) + ROW;
}
