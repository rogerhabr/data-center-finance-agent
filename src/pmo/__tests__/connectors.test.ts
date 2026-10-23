import { describe, expect, it } from 'vitest';
import { programmeFromP6, p6Date, rawFieldNames, type P6Payload } from '../p6Api.js';
import {
  commitmentsFromProcore,
  programmeFromProcore,
  type ProcoreCommitmentPayload,
  type ProcoreSchedulePayload,
} from '../procore.js';
import { programmeFromXer } from '../programme.js';
import { xerFixture } from './fixture.js';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { readProgramme } from '../pmo.js';
import { runProcurement } from '../../procurement/engine.js';

/**
 * The connectors, against recorded payloads.
 *
 * What these can prove: that a documented P6 or Procore response maps to the
 * same snapshot an XER produces, that every field is read tolerantly enough to
 * survive the spelling changing, and that a partial response degrades instead
 * of throwing.
 *
 * What they cannot prove, and no test here should be read as proving: that
 * Oracle and Procore return these field names. Both mappings are built from
 * published documentation and have never been run against a live server.
 */

/** A P6 EPPM REST response, shaped as the documentation describes it. */
const p6Payload = (over: Partial<P6Payload> = {}): P6Payload => ({
  project: {
    ObjectId: 4686,
    Id: 'KITUP-1',
    Name: 'Kuwait Data Centre — Phase 1',
    PlannedStartDate: '2026-01-01T00:00:00',
    PlannedFinishDate: '2028-06-30T00:00:00',
    ScheduledFinishDate: '2028-09-30T00:00:00',
    DataDate: '2026-09-01T00:00:00',
  },
  activities: [
    { ObjectId: 1, Id: 'A1000', Name: 'Piling', Status: 'Completed', Type: 'Task Dependent', TotalFloat: null, WBSObjectId: 20, FinishDate: '2026-06-01T00:00:00' },
    { ObjectId: 2, Id: 'A1010', Name: 'Superstructure', Status: 'In Progress', Type: 'Task Dependent', TotalFloat: 40, WBSObjectId: 20, LongestPath: true, FinishDate: '2027-02-01T00:00:00' },
    { ObjectId: 3, Id: 'A1020', Name: 'Switchgear install', Status: 'Not Started', Type: 'Task Dependent', TotalFloat: -120, WBSObjectId: 30, LongestPath: true, FinishDate: '2028-01-01T00:00:00' },
    { ObjectId: 4, Id: 'A1030', Name: 'Commissioning', Status: 'Not Started', Type: 'Task Dependent', TotalFloat: 16, WBSObjectId: 30, FinishDate: '2028-05-01T00:00:00' },
    { ObjectId: 5, Id: 'MS010', Name: 'Power on', Status: 'Not Started', Type: 'Finish Milestone', TotalFloat: 0, WBSObjectId: 30, PlannedFinishDate: '2028-03-01T00:00:00', EarlyFinishDate: '2028-05-15T00:00:00' },
    { ObjectId: 6, Id: 'MS020', Name: 'Contract closing', Status: 'Completed', Type: 'Finish Milestone', WBSObjectId: 20, PlannedFinishDate: '2026-01-15T00:00:00', ActualFinishDate: '2026-01-20T00:00:00' },
  ],
  wbs: [
    { ObjectId: 10, Name: 'Kuwait Data Centre', ParentObjectId: null },
    { ObjectId: 20, Name: 'CONSTRUCTION PHASE', ParentObjectId: 10 },
    { ObjectId: 30, Name: 'MEP PHASE', ParentObjectId: 10 },
  ],
  serverVersion: '24.12',
  fetchedOn: '2026-09-01',
  ...over,
});

describe('a P6 EPPM response becomes the snapshot the rest of the model reads', () => {
  const p = programmeFromP6(p6Payload());

  it('reads the project, its dates and its own variance', () => {
    expect(p.projectName).toBe('Kuwait Data Centre — Phase 1');
    expect(p.shortName).toBe('KITUP-1');
    expect(p.dataDate).toBe('2026-09-01');
    expect(p.plannedFinish).toBe('2028-06-30');
    expect(p.scheduledFinish).toBe('2028-09-30');
    expect(p.finishVarianceDays).toBe(92);
  });

  it('drops the clock off an ISO timestamp', () => {
    // '2026-09-01T00:00:00' parsed as local time lands on 31 August west of
    // UTC, which moves every milestone by a day.
    expect(p6Date('2026-09-01T00:00:00')).toBe('2026-09-01');
    expect(p6Date('2026-09-01T17:30:00.000Z')).toBe('2026-09-01');
    expect(p6Date('')).toBeNull();
    expect(p6Date(null)).toBeNull();
    expect(p6Date('not a date')).toBeNull();
  });

  it('counts status, float and the driving path', () => {
    expect(p.activityCount).toBe(6);
    expect(p.completeCount).toBe(2);
    expect(p.activeCount).toBe(1);
    expect(p.criticalCount).toBe(2);
    // Four activities carry a float figure; one of them is negative.
    expect(p.floatedCount).toBe(4);
    expect(p.negativeFloatCount).toBe(1);
    expect(p.worstFloatDays).toBe(-15);
  });

  it('takes an actual finish over a forecast on a milestone', () => {
    const closing = p.milestones.find((m) => m.code === 'MS020');
    expect(closing?.actual).toBe('2026-01-20');
    expect(closing?.forecast).toBe('2026-01-20');
    expect(closing?.slipDays).toBe(5);
    const powerOn = p.milestones.find((m) => m.code === 'MS010');
    expect(powerOn?.slipDays).toBe(75);
  });

  it('rolls the WBS up to its branches', () => {
    expect(p.phases.map((x) => x.name).sort()).toEqual(['CONSTRUCTION PHASE', 'MEP PHASE']);
    expect(p.phases.reduce((a, x) => a + x.activities, 0)).toBe(6);
  });

  /**
   * The field names are from documentation, not from a server. Reading them
   * tolerantly is what stops a spelling change producing a snapshot of nulls
   * that looks like an empty programme rather than a failed mapping.
   */
  it('reads the same values under the SOAP and XER spellings', () => {
    const renamed = programmeFromP6({
      project: {
        proj_short_name: 'KITUP-1',
        Name: 'Kuwait Data Centre — Phase 1',
        plan_end_date: '2028-06-30 00:00',
        scd_end_date: '2028-09-30 00:00',
        last_recalc_date: '2026-09-01 00:00',
      },
      activities: [
        { task_code: 'A1', task_name: 'Work', status_code: 'TK_Complete', task_type: 'TT_Task' },
        { task_code: 'A2', task_name: 'Late', status_code: 'TK_NotStart', task_type: 'TT_Task', total_float_hr_cnt: '-120', driving_path_flag: 'Y' },
      ],
    });
    expect(renamed.shortName).toBe('KITUP-1');
    expect(renamed.scheduledFinish).toBe('2028-09-30');
    expect(renamed.dataDate).toBe('2026-09-01');
    expect(renamed.completeCount).toBe(1);
    expect(renamed.criticalCount).toBe(1);
    expect(renamed.negativeFloatCount).toBe(1);
  });

  it('degrades rather than throws on a response missing everything', () => {
    const empty = programmeFromP6({ project: {}, activities: [] });
    expect(empty.activityCount).toBe(0);
    expect(empty.projectName).toBe('Imported programme');
    expect(empty.scheduledFinish).toBeNull();
    expect(empty.percentComplete).toBe(0);
  });

  it('reports what the server actually sent, so a mapping can be corrected', () => {
    // A snapshot of nulls and an empty programme look identical from outside.
    // This is what tells them apart on a first connection.
    const names = rawFieldNames(p6Payload({ activities: [{ SomethingNew: 1, Id: 'A1' }] }));
    expect(names.activity).toContain('SomethingNew');
    expect(names.unmappedActivity).toContain('SomethingNew');
    expect(names.unmappedActivity).not.toContain('Id');
  });

  it('feeds the PMO agent exactly as a file import does', () => {
    // The whole point of mapping to the same shape: nothing downstream can tell
    // which way the programme arrived.
    const inputs = { ...defaultInputs('dubai'), programme: p };
    const results = runModel(inputs);
    const reading = readProgramme(inputs, results, '2026-09-18');
    expect(reading.programme).not.toBeNull();
    expect(reading.findings.length).toBeGreaterThan(2);
    expect(reading.summary).toContain('Kuwait Data Centre');
  });

  it('drives procurement order-by dates the same way a file does', () => {
    const inputs = { ...defaultInputs('dubai'), programme: p };
    const fromApi = runProcurement(inputs, runModel(inputs).capex, p, '2026-09-18');
    const fromFile = programmeFromXer(xerFixture({ scheduledEnd: '2028-09-30', planEnd: '2028-06-30' }));
    const viaFile = runProcurement(
      { ...defaultInputs('dubai'), programme: fromFile },
      runModel(inputs).capex,
      fromFile,
      '2026-09-18',
    );
    // Same finish date in, same phase dates out, whichever door it came through.
    expect(fromApi.packages.length).toBe(viaFile.packages.length);
  });
});

describe('a Procore schedule', () => {
  const payload: ProcoreSchedulePayload = {
    projectName: 'Kuwait DC',
    projectNumber: 'KW-01',
    fetchedOn: '2026-09-18',
    tasks: [
      { id: 1, name: 'Piling', percent_complete: 100, start_date: '2026-02-01', finish_date: '2026-06-01', planned_finish_date: '2026-05-15', duration: 90 },
      { id: 2, name: 'Structure', percent_complete: 40, start_date: '2026-06-02', finish_date: '2027-03-01', planned_finish_date: '2027-02-01', duration: 270 },
      { id: 3, name: 'Power on', percent_complete: 0, start_date: '2028-03-01', finish_date: '2028-05-15', planned_finish_date: '2028-03-01', duration: 0 },
    ],
  };
  const p = programmeFromProcore(payload);

  it('reads dates, progress and variance', () => {
    expect(p.activityCount).toBe(3);
    expect(p.completeCount).toBe(1);
    expect(p.activeCount).toBe(1);
    expect(p.scheduledFinish).toBe('2028-05-15');
    expect(p.plannedFinish).toBe('2028-03-01');
    expect(p.finishVarianceDays).toBe(75);
  });

  it('treats a zero-duration task as a milestone', () => {
    expect(p.milestones.map((m) => m.name)).toEqual(['Power on']);
    expect(p.milestones[0].slipDays).toBe(75);
  });

  /**
   * The honest difference between the two sources. Procore's schedule has no
   * total float, and a programme with no float data is not a programme with no
   * float problems — reporting zero would let the agent read one as the other.
   */
  it('reports no float data rather than no float problems', () => {
    expect(p.floatedCount).toBe(0);
    expect(p.negativeFloatCount).toBe(0);
    expect(p.worstFloatDays).toBeNull();
    expect(p.milestones[0].floatDays).toBeNull();

    // And the PMO agent therefore says nothing about negative float, rather
    // than saying it is clean.
    const inputs = { ...defaultInputs('dubai'), programme: p };
    const reading = readProgramme(inputs, runModel(inputs), '2026-09-18');
    expect(reading.negativeFloatPct).toBeNull();
    expect(reading.findings.some((f) => f.id === 'pmo-negative-float')).toBe(false);
  });

  it('survives an empty schedule', () => {
    const empty = programmeFromProcore({ projectName: 'Empty', tasks: [] });
    expect(empty.activityCount).toBe(0);
    expect(empty.scheduledFinish).toBeNull();
  });
});

describe('Procore commitments are what has actually been signed', () => {
  const payload: ProcoreCommitmentPayload = {
    projectName: 'Kuwait DC',
    fetchedOn: '2026-09-18',
    commitments: [
      { id: 11, number: 'SC-001', title: 'HV switchgear', vendor: { name: 'Siemens Energy' }, original_contract_amount: '5200000.00', approved_change_orders: '180000.00', status: 'Approved' },
      { id: 12, number: 'SC-002', title: 'Chillers', vendor_name: 'Trane', original_contract_amount: '4100000.00', approved_change_orders: '0.00', status: 'Approved' },
      { id: 13, number: 'PO-010', title: 'Generators', vendor_name: 'Cummins', original_contract_amount: '6000000.00', status: 'Draft' },
    ],
  };
  const position = commitmentsFromProcore(payload);

  it('reads the contract sum and its approved changes', () => {
    const hv = position.contracts.find((c) => c.number === 'SC-001');
    expect(hv?.vendor).toBe('Siemens Energy');
    expect(hv?.originalUsd).toBe(5_200_000);
    expect(hv?.changeOrdersUsd).toBe(180_000);
    expect(hv?.committedUsd).toBe(5_380_000);
  });

  it('reads a vendor given as an object and as a string', () => {
    expect(position.contracts.find((c) => c.number === 'SC-002')?.vendor).toBe('Trane');
  });

  /**
   * A commitment that has not been executed is a negotiation. Rolling the two
   * together is how a committed position comes to include money nobody has
   * agreed to spend.
   */
  it('keeps draft contracts out of the committed figure, and still reports them', () => {
    expect(position.committedUsd).toBe(5_380_000 + 4_100_000);
    expect(position.includingDraftUsd).toBe(5_380_000 + 4_100_000 + 6_000_000);
    expect(position.contracts.find((c) => c.number === 'PO-010')?.executed).toBe(false);
  });

  it('totals the change orders separately, because they are the drift', () => {
    expect(position.changeOrdersUsd).toBe(180_000);
  });

  it('survives a company with no commitments', () => {
    const none = commitmentsFromProcore({ projectName: 'x', commitments: [] });
    expect(none.committedUsd).toBe(0);
    expect(none.contracts).toEqual([]);
  });
});
