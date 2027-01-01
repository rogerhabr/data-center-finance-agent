import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { programmeFromXer } from '../programme.js';
import { modelFinishDate, readProgramme } from '../pmo.js';
import { parseXer, rowsOf, xerDate } from '../xer.js';
import { xerFixture } from './fixture.js';

const snapshot = () => programmeFromXer(xerFixture());

describe('reading a P6 export', () => {
  it('indexes columns by their declared name, not their position', () => {
    // The fixture declares PROJECT columns in an order that does not match the
    // order the reducer reads them. A positional parser reads scd_end_date as
    // the project id and every date in the section is wrong.
    const file = parseXer(xerFixture());
    const project = rowsOf(file, 'PROJECT')[0];
    expect(project.proj_id).toBe('1000');
    expect(project.proj_short_name).toBe('TEST-DC');
    expect(project.scd_end_date).toContain('2028-09-30');
  });

  it('drops the clock time off a P6 date', () => {
    // '2026-09-01 00:00' parsed as a local timestamp lands on the previous day
    // west of UTC, which silently moves every milestone by one.
    expect(xerDate('2026-09-01 00:00')).toBe('2026-09-01');
    expect(xerDate('2026-09-01 17:30')).toBe('2026-09-01');
    expect(xerDate('')).toBeNull();
    expect(xerDate(undefined)).toBeNull();
  });

  it('reads the project, its dates and its own variance', () => {
    const p = snapshot();
    expect(p.projectName).toBe('Test Data Centre — Phase 1');
    expect(p.shortName).toBe('TEST-DC');
    expect(p.p6Version).toBe('24.12');
    expect(p.dataDate).toBe('2026-09-01');
    expect(p.plannedFinish).toBe('2028-06-30');
    expect(p.scheduledFinish).toBe('2028-09-30');
    expect(p.finishVarianceDays).toBe(92);
  });

  it('counts activities by status', () => {
    const p = snapshot();
    // 3 complete + 4 remaining + 3 milestones.
    expect(p.activityCount).toBe(10);
    expect(p.completeCount).toBe(4); // one milestone is actualised
    expect(p.percentComplete).toBeCloseTo(40, 5);
  });

  /**
   * The one that matters. P6 writes no total float against completed work, so
   * quoting the negative-float count over the whole programme divides by
   * activities that could never have contributed to it and understates how much
   * of the *remaining* work is already late.
   */
  it('measures negative float against the work that still carries a float', () => {
    const p = snapshot();
    // Four remaining activities carry a float, two of them negative. The two
    // open milestones carry a float of zero, which is a float.
    expect(p.floatedCount).toBe(6);
    expect(p.negativeFloatCount).toBe(2);
    expect(p.worstFloatDays).toBe(-15); // -120 hours over an 8-hour day
    expect(p.floatedCount).toBeLessThan(p.activityCount);
  });

  it('counts only what P6 flags as driving the longest path', () => {
    expect(snapshot().criticalCount).toBe(2);
  });

  it('reads milestones, and takes an actual finish over a forecast', () => {
    const p = snapshot();
    expect(p.milestones).toHaveLength(3);
    const closing = p.milestones.find((m) => m.code === 'MS010');
    expect(closing?.actual).toBe('2026-01-20');
    expect(closing?.forecast).toBe('2026-01-20');
    expect(closing?.slipDays).toBe(5);

    const cod = p.milestones.find((m) => m.code === 'MS030');
    expect(cod?.slipDays).toBe(92);
  });

  it('rolls the work breakdown up to its top-level branches', () => {
    const p = snapshot();
    expect(p.phases.map((x) => x.name)).toEqual(
      expect.arrayContaining(['ENGINEERING PHASE', 'PROCUREMENT PHASE', 'CONSTRUCTION PHASE']),
    );
    expect(p.phases.reduce((a, x) => a + x.activities, 0)).toBe(p.activityCount);
  });
});

describe('what the PMO makes of it', () => {
  const inputs = defaultInputs('dubai');
  const results = runModel(inputs);
  /*
   * The default case starts on the first of next year, so its finish moves every New Year's
   * Day. A programme "well beyond" or "well inside" it has to be placed relative to that
   * finish, not on a calendar date: on 2027-01-01 the finish rolled to 2032-02-01 and a late
   * date fixed at 2031-12-31 was suddenly 32 days early.
   */
  const modelFinish = modelFinishDate(inputs) ?? '';
  const shifted = (days: number): string => {
    const d = new Date(`${modelFinish}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  };
  const wellBeyond = shifted(400);
  const wellInside = shifted(-400);

  it('reports on the model’s own phasing with nothing imported', () => {
    const reading = readProgramme({ ...inputs, programme: null }, results);
    expect(reading.programme).toBeNull();
    expect(reading.modelFinish).toBe(modelFinishDate(inputs));
    expect(reading.findings.some((f) => f.id === 'pmo-no-baseline')).toBe(true);
    // A section that goes blank until someone exports from P6 is a section
    // nobody opens.
    expect(reading.summary).toContain(reading.modelFinish ?? '');
  });

  it('prices a slipped programme by re-running the case, not by a rate per day', () => {
    // A programme that lands well beyond the model's own COD.
    const late = programmeFromXer(xerFixture({ scheduledEnd: wellBeyond, planEnd: wellBeyond }));
    const reading = readProgramme({ ...inputs, programme: late }, results);
    expect(reading.againstModelDays).not.toBeNull();
    expect(reading.againstModelDays ?? 0).toBeGreaterThan(0);
    expect(reading.delayCostUsd ?? 0).toBeGreaterThan(0);
    expect(reading.verdict).toBe('blocked');
  });

  it('charges nothing when the programme lands inside the modelled phasing', () => {
    const early = programmeFromXer(xerFixture({ scheduledEnd: wellInside, planEnd: wellInside }));
    const reading = readProgramme({ ...inputs, programme: early }, results);
    expect(reading.againstModelDays ?? 0).toBeLessThan(0);
    expect(reading.delayCostUsd).toBeNull();
  });

  /** The crash that took the whole app down: a fractional month count. */
  it('survives a slip that is not a whole number of months', () => {
    for (const end of ['2029-01-08', '2029-01-19', '2029-02-02']) {
      const p = programmeFromXer(xerFixture({ scheduledEnd: end, planEnd: end }));
      expect(() => readProgramme({ ...inputs, programme: p }, results)).not.toThrow();
    }
  });

  it('calls out a stale import against the day it is read', () => {
    const p = programmeFromXer(xerFixture({ exportedOn: '2026-01-01' }));
    const reading = readProgramme({ ...inputs, programme: p }, results, '2026-09-18');
    expect(reading.exportAgeDays).toBe(260);
    const stale = reading.findings.find((f) => f.id === 'pmo-stale-export');
    expect(stale?.status).toBe('fail');
  });
});
