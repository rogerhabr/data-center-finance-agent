import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { buildBaseline, baselineSnapshot } from '../baseline.js';
import { baselineToXer } from '../xerWrite.js';
import { parseXer, rowsOf, xerNumber } from '../xer.js';
import { summarise } from '../programme.js';
import { HOURS_PER_WORK_DAY } from '../calendar.js';
import type { ModelInputs } from '../../engine/types.js';

const base = defaultInputs('dubai');
const inputsFor = (over: Partial<ModelInputs['technical']>): ModelInputs => ({
  ...base,
  technical: { ...base.technical, ...over },
});

const reference = () =>
  buildBaseline(
    inputsFor({ startDate: '2026-01-05', constructionMonths: 18, phases: 1, phaseSpacingMonths: 0 }),
    'Reference baseline',
  );

/**
 * The round trip.
 *
 * The baseline is written as XER so a planner can open it in P6 and change it.
 * P6 is not available here, so what is proved is that the file parses back
 * through this repository's own reader and reproduces the programme it was
 * written from — every activity, every relation, every float figure. That is a
 * real check of internal consistency and it is *not* an import test; P6's
 * importer is strict about columns it expects and silent about ones it does not.
 * If the first real import wants fields adding, these tests are what make that a
 * mechanical fix rather than a rewrite.
 */
describe('the baseline survives a round trip through the XER format', () => {
  const baseline = reference();
  const text = baselineToXer(baseline, { shortName: 'DC-REF' });
  const file = parseXer(text);

  it('is a well-formed XER with the tables P6 reads, in dependency order', () => {
    expect(text.startsWith('ERMHDR\t')).toBe(true);
    expect(text.endsWith('%E\r\n')).toBe(true);
    // CRLF, as a Windows application writes.
    expect(text).toContain('\r\n');

    const order = [...text.matchAll(/%T\t(\w+)/g)].map((m) => m[1]);
    expect(order).toEqual(['CURRTYPE', 'CALENDAR', 'PROJECT', 'PROJWBS', 'TASK', 'TASKPRED']);
  });

  it('declares a value for every field it declares a name for', () => {
    // The writer throws on a mismatch, but a row silently short by one column
    // would shift every value after it into the wrong field, which is the single
    // most damaging thing a writer of this format can do.
    for (const table of ['CURRTYPE', 'CALENDAR', 'PROJECT', 'PROJWBS', 'TASK', 'TASKPRED']) {
      const section = text.slice(text.indexOf(`%T\t${table}`));
      const fields = section.slice(section.indexOf('%F\t')).split('\r\n')[0]!.split('\t').length - 1;
      for (const line of section.split('\r\n').slice(2)) {
        if (!line.startsWith('%R')) break;
        expect(line.split('\t').length - 1, `${table} row width`).toBe(fields);
      }
    }
  });

  it('carries every activity, with its duration in hours against an eight-hour day', () => {
    const tasks = rowsOf(file, 'TASK');
    expect(tasks).toHaveLength(baseline.activities.length);

    for (const a of baseline.activities) {
      const row = tasks.find((t) => t.task_code === a.id);
      expect(row, `${a.id} is missing from the export`).toBeDefined();
      expect(row!.task_name).toBe(a.name);
      expect(xerNumber(row!.target_drtn_hr_cnt)).toBe(a.durationDays * HOURS_PER_WORK_DAY);
      expect(xerNumber(row!.total_float_hr_cnt)).toBe(a.totalFloatDays * HOURS_PER_WORK_DAY);
      expect(row!.early_start_date.slice(0, 10)).toBe(a.earlyStart);
      expect(row!.early_end_date.slice(0, 10)).toBe(a.earlyFinish);
      expect(row!.status_code).toBe('TK_NotStart');
    }
  });

  it('writes a zero-duration activity as a milestone, never as a short task', () => {
    const tasks = rowsOf(file, 'TASK');
    for (const a of baseline.activities) {
      const row = tasks.find((t) => t.task_code === a.id)!;
      if (a.milestone) {
        // P6 rejects a milestone carrying a duration.
        expect(row.task_type).toBe('TT_FinMile');
        expect(xerNumber(row.target_drtn_hr_cnt)).toBe(0);
      } else {
        expect(row.task_type).toBe('TT_Task');
        expect(xerNumber(row.target_drtn_hr_cnt)).toBeGreaterThan(0);
      }
    }
  });

  it('carries every relation with its type and its lag, negative lags included', () => {
    const preds = rowsOf(file, 'TASKPRED');
    const tasks = rowsOf(file, 'TASK');
    const codeOf = new Map(tasks.map((t) => [t.task_id, t.task_code]));

    const expected = baseline.activities.flatMap((a) =>
      a.predecessors.map((p) => `${p.id} -${p.type}${p.lagDays}-> ${a.id}`),
    );
    const written = preds.map(
      (r) =>
        `${codeOf.get(r.pred_task_id)} -${r.pred_type.replace('PR_', '')}${
          xerNumber(r.lag_hr_cnt)! / HOURS_PER_WORK_DAY
        }-> ${codeOf.get(r.task_id)}`,
    );
    expect(written.slice().sort()).toEqual(expected.slice().sort());

    // The overlaps are the point: a programme of nothing but finish-to-start
    // relations is one nobody believes.
    expect(written.some((w) => w.includes('FS-'))).toBe(true);
    expect(written.some((w) => w.includes('SS'))).toBe(true);
  });

  it('puts every activity in a work-breakdown node under the project node', () => {
    const wbs = rowsOf(file, 'PROJWBS');
    const root = wbs.find((w) => w.proj_node_flag === 'Y');
    expect(root, 'no project node').toBeDefined();
    expect(root!.wbs_name).toBe('Reference baseline');

    const branches = wbs.filter((w) => w.proj_node_flag !== 'Y');
    expect(branches.length).toBeGreaterThan(4);
    for (const b of branches) expect(b.parent_wbs_id).toBe(root!.wbs_id);

    const nodeIds = new Set(wbs.map((w) => w.wbs_id));
    for (const t of rowsOf(file, 'TASK')) expect(nodeIds.has(t.wbs_id)).toBe(true);
  });

  it('separates the date the model commits to from the date the network reaches', () => {
    const project = rowsOf(file, 'PROJECT')[0]!;
    // Planned finish is the commitment; scheduled finish is where the work lands.
    // Writing them as one number would delete the only variance a reader wants.
    expect(project.plan_end_date.slice(0, 10)).toBe(baseline.requiredFinish);
    expect(project.scd_end_date.slice(0, 10)).toBe(baseline.finish);
    expect(project.plan_start_date.slice(0, 10)).toBe(baseline.start);
    // The data date is the start, because nothing has happened yet.
    expect(project.last_recalc_date.slice(0, 10)).toBe(baseline.start);
    expect(project.proj_short_name).toBe('DC-REF');
  });

  /**
   * Exporting the file later must not make the programme look started.
   *
   * The data date is what P6 treats as "everything before this is history", so a
   * baseline exported a year after it was built and stamped with today would
   * report a year of progress it has not made. The export date belongs in the
   * header and in `add_date`, and nowhere near `last_recalc_date`.
   *
   * This needs an explicit export date to test at all: it defaults to the
   * programme start, so a version that confused the two passed every assertion
   * above.
   */
  it('keeps the data date on the programme start however late it is exported', () => {
    const later = parseXer(baselineToXer(baseline, { exportedOn: '2030-06-14', shortName: 'DC-REF' }));
    const project = rowsOf(later, 'PROJECT')[0]!;
    expect(project.last_recalc_date.slice(0, 10)).toBe(baseline.start);
    expect(project.last_recalc_date.slice(0, 10)).not.toBe('2030-06-14');
    // The export date does appear, where an export date belongs.
    expect(project.add_date.slice(0, 10)).toBe('2030-06-14');
    expect(later.header?.exportedOn).toBe('2030-06-14');
    // And nothing is complete, whenever it was written.
    expect(summarise(later).percentComplete).toBe(0);
    expect(summarise(later).dataDate).toBe(baseline.start);
  });

  it('writes the calendar it was scheduled on rather than leaving P6 to guess', () => {
    const calendar = rowsOf(file, 'CALENDAR')[0]!;
    expect(xerNumber(calendar.day_hr_cnt)).toBe(HOURS_PER_WORK_DAY);
    expect(xerNumber(calendar.week_hr_cnt)).toBe(HOURS_PER_WORK_DAY * 5);
    expect(calendar.clndr_name).toContain('5 Day');
    // Sunday and Saturday carry no shifts; the five weekdays do.
    const shifts = (calendar.clndr_data.match(/s\|08:00/g) ?? []).length;
    expect(shifts).toBe(5);
  });
});

/**
 * And the summariser agrees with itself.
 *
 * `summarise` is what reads a real contractor export. Running it over the
 * generated file and comparing against the snapshot the generator produces
 * directly checks the two paths against each other — a figure that only appears
 * on one of them is a figure the section would show differently depending on
 * where the programme came from.
 */
describe('the written file summarises to the programme it came from', () => {
  const baseline = reference();
  const direct = baselineSnapshot(baseline);
  const viaXer = summarise(parseXer(baselineToXer(baseline, { shortName: 'DC-REF' })));

  it('agrees on the counts', () => {
    expect(viaXer.activityCount).toBe(direct.activityCount);
    expect(viaXer.completeCount).toBe(0);
    expect(viaXer.notStartedCount).toBe(direct.notStartedCount);
    expect(viaXer.percentComplete).toBe(0);
  });

  it('agrees on the float distribution, which is the part that is easy to lose', () => {
    expect(viaXer.criticalCount).toBe(direct.criticalCount);
    expect(viaXer.worstFloatDays).toBe(direct.worstFloatDays);
    // Every activity carries a float figure in a baseline, unlike a real export
    // where P6 writes none for completed work.
    expect(viaXer.floatedCount).toBe(direct.activityCount);
    expect(viaXer.negativeFloatCount).toBe(direct.negativeFloatCount);
  });

  it('agrees on the dates', () => {
    expect(viaXer.plannedStart).toBe(direct.plannedStart);
    expect(viaXer.plannedFinish).toBe(direct.plannedFinish);
    expect(viaXer.scheduledFinish).toBe(direct.scheduledFinish);
    expect(viaXer.finishVarianceDays).toBe(direct.finishVarianceDays);
  });

  it('agrees on the milestones', () => {
    expect(viaXer.milestones.map((m) => m.code).sort()).toEqual(
      direct.milestones.map((m) => m.code).sort(),
    );
    for (const m of viaXer.milestones) {
      const mine = direct.milestones.find((x) => x.code === m.code)!;
      expect(m.planned).toBe(mine.planned);
      expect(m.floatDays).toBe(mine.floatDays);
    }
  });

  it('rolls up the same work breakdown', () => {
    expect(viaXer.phases.map((p) => p.name).sort()).toEqual(direct.phases.map((p) => p.name).sort());
    expect(viaXer.phases.reduce((a, p) => a + p.activities, 0)).toBe(viaXer.activityCount);
  });

  /**
   * The one thing it must *not* agree on.
   *
   * A file that came out of this generator and a file that came out of a
   * contractor's P6 are the same shape deliberately, so every consumer reads one
   * type. But they are not the same thing, and the UI must never present a
   * generated starting point as a commitment somebody made.
   */
  it('reads as an export once written, and as generated when it is not', () => {
    expect(direct.source).toBe('baseline');
    expect(viaXer.source).toBe('xer');
    expect(viaXer.p6Version).toBe('24.12');
  });
});

describe('phased and awkward cases', () => {
  it('writes every phase of a multi-phase programme', () => {
    const baseline = buildBaseline(
      inputsFor({ startDate: '2026-03-02', constructionMonths: 18, phases: 3, phaseSpacingMonths: 9 }),
    );
    const file = parseXer(baselineToXer(baseline));
    expect(rowsOf(file, 'TASK')).toHaveLength(baseline.activities.length);
    for (const p of [1, 2, 3]) {
      expect(rowsOf(file, 'TASK').filter((t) => t.task_code.startsWith(`P${p}-`))).toHaveLength(17);
    }
    // And the relations stay inside their own phase.
    const codeOf = new Map(rowsOf(file, 'TASK').map((t) => [t.task_id, t.task_code]));
    for (const r of rowsOf(file, 'TASKPRED')) {
      const from = codeOf.get(r.pred_task_id)!;
      const to = codeOf.get(r.task_id)!;
      expect(from.slice(0, 3)).toBe(to.slice(0, 3));
    }
  });

  it('keeps a project short name P6 will accept', () => {
    const baseline = reference();
    const file = parseXer(baselineToXer(baseline, { shortName: 'a name with spaces and far too many characters' }));
    const short = rowsOf(file, 'PROJECT')[0]!.proj_short_name;
    expect(short).toBe('A-NAME-WITH-SPACES-A');
    expect(short.length).toBeLessThanOrEqual(20);
    expect(short).not.toContain(' ');
  });

  it('writes a programme with negative float without mangling the sign', () => {
    // Nine months from this start overruns by a day, so some float is negative.
    const baseline = buildBaseline(
      inputsFor({ startDate: '2026-01-05', constructionMonths: 9, phases: 1, phaseSpacingMonths: 0 }),
    );
    expect(baseline.worstFloatDays).toBeLessThan(0);
    const file = parseXer(baselineToXer(baseline));
    const floats = rowsOf(file, 'TASK').map((t) => xerNumber(t.total_float_hr_cnt)!);
    expect(Math.min(...floats)).toBe(baseline.worstFloatDays * HOURS_PER_WORK_DAY);
    expect(summarise(file).negativeFloatCount).toBeGreaterThan(0);
  });
});
