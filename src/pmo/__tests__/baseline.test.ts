import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { workDaysInMonths } from '../calendar.js';
import {
  TEMPLATE_CRITICAL_PATH_DAYS,
  TEMPLATE_WINDOW_MONTHS,
  baselineSnapshot,
  buildBaseline,
  modelCodDate,
} from '../baseline.js';
import type { ModelInputs } from '../../engine/types.js';

const base = defaultInputs('dubai');

const withTechnical = (over: Partial<ModelInputs['technical']>): ModelInputs => ({
  ...base,
  technical: { ...base.technical, ...over },
});

/** A single-phase, eighteen-month build starting on a Monday. */
const reference = (): ModelInputs =>
  withTechnical({
    startDate: '2026-01-05',
    constructionMonths: 18,
    phases: 1,
    phaseSpacingMonths: 0,
  });

describe('the template is calibrated to eighteen months', () => {
  /**
   * The load-bearing test.
   *
   * The template's durations and lags were chosen so its driving path is exactly
   * the working days in an eighteen-month window. That is what makes the scale
   * factor one for the case the template was authored for, and it is the thing
   * that silently breaks if anyone edits a duration. If this goes red, the
   * template was changed and `TEMPLATE_CRITICAL_PATH_DAYS` has to be recomputed —
   * not the other way round.
   */
  it('has a driving path of exactly the working days its own window contains', () => {
    // An eighteen-month span from a working day holds 391 working days counted
    // inclusively, and the last of them is ready-for-service itself. So the work
    // is 390 days and the milestone is the 391st.
    expect(workDaysInMonths(TEMPLATE_WINDOW_MONTHS)).toBe(TEMPLATE_CRITICAL_PATH_DAYS + 1);

    const baseline = buildBaseline(reference());
    // Scale is exactly one for the window the template was authored against.
    expect(baseline.scale).toBe(1);
    // So every duration is the template's own, unrounded and unstretched.
    expect(baseline.activities.find((a) => a.id === 'P1-ELE')!.durationDays).toBe(120);
    expect(baseline.activities.find((a) => a.id === 'P1-CX5')!.durationDays).toBe(14);
  });

  it('lands ready-for-service on the date the finance model commits to', () => {
    const inputs = reference();
    const baseline = buildBaseline(inputs);
    const cod = baseline.activities.find((a) => a.id === 'P1-COD')!;

    // The model's COD is 2026-01-05 plus eighteen months.
    expect(baseline.requiredFinish).toBe('2027-07-05');
    expect(modelCodDate(inputs, 1)).toBe('2027-07-05');
    // Exactly, not to within a day or two. The programme is calibrated to the
    // working-day index of this date, so there is one date and not two.
    expect(cod.earlyStart).toBe('2027-07-05');
    expect(baseline.phaseCod[0]!.varianceDays).toBe(0);
    expect(baseline.slackToRequiredDays).toBe(0);
    // And the last day worked is the working day before service begins.
    expect(baseline.finish).toBe('2027-07-02');
  });

  /**
   * The calibration holds whatever weekday the case starts on.
   *
   * It did not when the scale came from an average 21.74 working days a month:
   * the programme landed one to two days either side of the model's date
   * depending on where the weekends fell. This scans four start days in every
   * month of a year and states how many it checked, because a scan that silently
   * checked nothing passes identically.
   */
  it('lands on the model date from any start day, not just the reference one', () => {
    let checked = 0;
    const off: string[] = [];
    for (let month = 1; month <= 12; month += 1) {
      for (const day of [1, 8, 15, 22]) {
        const start = `2026-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        const b = buildBaseline(withTechnical({ startDate: start, constructionMonths: 18, phases: 1, phaseSpacingMonths: 0 }));
        checked += 1;
        const row = b.phaseCod[0]!;
        // A model COD on a weekend is reported as the following working day,
        // which is not an overrun. Anything else is.
        if (row.modelIsWorkDay && row.varianceDays !== 0) {
          off.push(`${start} -> programme ${row.programme} against model ${row.model}`);
        }
      }
    }
    expect(checked, 'the scan checked no start dates').toBe(48);
    expect(off).toEqual([]);
  });

  it('scales a shorter window down and a longer one up', () => {
    const short = buildBaseline(withTechnical({ startDate: '2026-01-05', constructionMonths: 9, phases: 1, phaseSpacingMonths: 0 }));
    const long = buildBaseline(withTechnical({ startDate: '2026-01-05', constructionMonths: 36, phases: 1, phaseSpacingMonths: 0 }));

    expect(short.scale).toBeLessThan(1);
    expect(long.scale).toBeGreaterThan(1);
    // Nine months is half of eighteen, so the scale is about a half and every
    // duration roughly halves with it.
    expect(short.scale).toBeCloseTo(0.5, 2);
    expect(long.scale).toBeCloseTo(2, 1);

    const eleOf = (b: ReturnType<typeof buildBaseline>) =>
      b.activities.find((a) => a.id === 'P1-ELE')!.durationDays;
    expect(eleOf(short)).toBeLessThan(120);
    expect(eleOf(long)).toBeGreaterThan(120);
  });

  it('never rounds a summary activity away to nothing, however short the window', () => {
    const tiny = buildBaseline(withTechnical({ startDate: '2026-01-05', constructionMonths: 1, phases: 1, phaseSpacingMonths: 0 }));
    for (const a of tiny.activities) {
      if (a.milestone) expect(a.durationDays).toBe(0);
      else expect(a.durationDays).toBeGreaterThanOrEqual(1);
    }
  });

  /**
   * The floor on a scaled duration is currently unreachable, and this records it.
   *
   * `buildBaseline` floors a non-milestone at one day so a summary activity can
   * never round away into a milestone. Mutation testing showed the floor cannot
   * fire: the shortest activity in the template is fourteen days, the shortest
   * window the generator accepts is one month, and fourteen days at that scale
   * still rounds to one. So the guard is inert — belt-and-braces against a future
   * template edit rather than something the code relies on today.
   *
   * It is kept rather than deleted because a three-day activity added later
   * *would* round to zero and silently become a milestone. This test is what tells
   * whoever adds it that the floor has become load-bearing and needs a test of its
   * own: it goes red as soon as the shortest activity is short enough to be at
   * risk.
   */
  it('records that the one-day floor is inert for the template as it stands', () => {
    const atScaleOne = buildBaseline(reference());
    const shortest = Math.min(
      ...atScaleOne.activities.filter((a) => !a.milestone).map((a) => a.durationDays),
    );
    expect(shortest).toBe(14);

    // The smallest scale the generator can produce, over every start weekday at
    // the one-month minimum window.
    let smallestScale = Infinity;
    for (let day = 1; day <= 28; day += 1) {
      const b = buildBaseline(
        withTechnical({
          startDate: `2026-06-${String(day).padStart(2, '0')}`,
          constructionMonths: 1,
          phases: 1,
          phaseSpacingMonths: 0,
        }),
      );
      smallestScale = Math.min(smallestScale, b.scale);
    }
    expect(smallestScale).toBeGreaterThan(0);

    // If this drops to zero the floor is live, and the case above stops being a
    // statement about rounding and becomes the only thing preventing a defect.
    expect(
      Math.round(shortest * smallestScale),
      'the shortest template activity can now round to zero — the one-day floor is load-bearing, give it its own test',
    ).toBeGreaterThanOrEqual(1);
  });
});

describe('the network is a network, not a bar chart', () => {
  const baseline = buildBaseline(reference());
  const at = (key: string) => baseline.activities.find((a) => a.id === `P1-${key}`)!;

  it('gates the electrical installation on plant delivery, not on the envelope', () => {
    // The finding the baseline exists to teach: long-lead procurement drives a
    // data centre, not the structure. The envelope finishes before the plant
    // lands, so the superstructure carries float and manufacture does not.
    expect(at('PRM_MFG').critical).toBe(true);
    expect(at('SUP').critical).toBe(false);
    expect(at('SUP').totalFloatDays).toBeGreaterThan(0);
    // And the electrical start is the manufacture finish, not the envelope's.
    expect(at('ELE').earlyStart > at('SUP').earlyFinish).toBe(true);
  });

  it('runs the commissioning tail on the driving path', () => {
    for (const key of ['CX3', 'CX4', 'CX5', 'COD']) {
      expect(at(key).critical, `${key} should be driving`).toBe(true);
    }
    // L1 witness testing happens during manufacture and must not drive.
    expect(at('CX1').critical).toBe(false);
  });

  it('overlaps the trades the way they are actually sequenced', () => {
    // Pile caps start behind the rig: substructure begins before enabling ends.
    expect(at('SUB').earlyStart < at('ENB').earlyFinish).toBe(true);
    // Frame follows the slab bay by bay.
    expect(at('SUP').earlyStart < at('SUB').earlyFinish).toBe(true);
    // Mechanical runs alongside electrical, not after it.
    expect(at('MEC').earlyStart).toBe(at('ELE').earlyStart);
  });

  it('names the driving path in the order it runs', () => {
    expect(baseline.drivingPath.map((a) => a.id)).toEqual([
      'P1-NTP',
      'P1-DES',
      'P1-PRM_AWD',
      'P1-PRM_MFG',
      'P1-ELE',
      'P1-MEC',
      'P1-CX3',
      'P1-CX4',
      'P1-CX5',
      'P1-COD',
    ]);
  });

  it('gives every activity a reason a planner can argue with', () => {
    for (const a of baseline.activities) {
      expect(a.rationale.length, `${a.id} has no rationale`).toBeGreaterThan(30);
      expect(a.wbs.code).toMatch(/^\d{4}$/);
    }
  });
});

describe('phasing', () => {
  const inputs = withTechnical({
    startDate: '2026-01-05',
    constructionMonths: 18,
    phases: 3,
    phaseSpacingMonths: 9,
  });
  const baseline = buildBaseline(inputs);

  it('gives every phase the whole block', () => {
    expect(baseline.phases).toBe(3);
    // Seventeen template activities per phase.
    expect(baseline.activities.length).toBe(17 * 3);
    for (const p of [1, 2, 3]) {
      expect(baseline.activities.filter((a) => a.phase === p)).toHaveLength(17);
    }
  });

  it('holds each phase to its own funded start rather than collapsing them', () => {
    const ntp = (p: number) => baseline.activities.find((a) => a.id === `P${p}-NTP`)!.earlyStart;
    expect(ntp(1)).toBe('2026-01-05');
    // Nine months on, and on the first working day of it.
    expect(ntp(2)).toBe('2026-10-05');
    expect(ntp(3)).toBe('2027-07-05');
  });

  it('lands every phase COD on the model date, not just the last', () => {
    for (const row of baseline.phaseCod) {
      expect(row.model).toBe(modelCodDate(inputs, row.phase));
      // Later phases start on their own funded date, so their calendars differ
      // from phase one's by where the weekends fall. A day or two, reported.
      expect(
        Math.abs(row.varianceDays),
        `phase ${row.phase} programme ${row.programme} against model ${row.model}`,
      ).toBeLessThanOrEqual(3);
    }
  });

  it('names each activity with its phase when there is more than one', () => {
    expect(baseline.activities.find((a) => a.id === 'P2-ELE')!.name).toContain('phase 2');
    // And does not when there is only one, because "phase 1" on every row of a
    // single-phase programme is noise.
    expect(buildBaseline(reference()).activities.find((a) => a.id === 'P1-ELE')!.name).not.toContain('phase');
  });
});

describe('an overrun is reported, never absorbed', () => {
  /**
   * Because the template scales to its window, it very nearly always fits, and
   * the overruns that remain are a single day of rounding: seventeen durations
   * each rounded to a whole day do not always sum back to the window. That is
   * small, but how it is *reported* is the thing worth pinning — a programme that
   * quietly moved ready-for-service to suit itself would be useless.
   *
   * This sweeps every window from one month to forty-eight and states how many
   * overran, so the assertions below cannot pass on an empty sample.
   */
  it('gives an overrunning window negative float and leaves the date alone', () => {
    let checked = 0;
    let overran = 0;
    const wrong: string[] = [];

    for (let months = 1; months <= 48; months += 1) {
      const inputs = withTechnical({
        startDate: '2026-01-05',
        constructionMonths: months,
        phases: 1,
        phaseSpacingMonths: 0,
      });
      const b = buildBaseline(inputs);
      checked += 1;
      // The required date is the model's, whatever happened.
      if (b.requiredFinish !== modelCodDate(inputs, 1)) {
        wrong.push(`${months}mo moved its required finish to ${b.requiredFinish}`);
      }
      if (b.slackToRequiredDays < 0) {
        overran += 1;
        // An overrun must show as negative float on the driving path. Slack
        // without negative float would mean the float column is decoration.
        if (b.worstFloatDays >= 0) wrong.push(`${months}mo overran by ${-b.slackToRequiredDays} with float ${b.worstFloatDays}`);
        if (b.drivingPath.length === 0) wrong.push(`${months}mo overran with no driving path`);
      } else {
        // And a window that fits must never report negative float.
        if (b.worstFloatDays < 0) wrong.push(`${months}mo fits but reports float ${b.worstFloatDays}`);
      }
    }

    expect(checked).toBe(48);
    expect(overran, 'no window overran, so this test proved nothing about overruns').toBeGreaterThan(0);
    expect(wrong).toEqual([]);
  });

  it('never pulls ready-for-service earlier than the work allows', () => {
    // The residue is only ever taken up as slack. A negative lag on the COD
    // milestone would date it before the integrated systems test finishes.
    for (const months of [1, 3, 6, 9, 12, 18, 24, 36]) {
      const b = buildBaseline(
        withTechnical({ startDate: '2026-01-05', constructionMonths: months, phases: 1, phaseSpacingMonths: 0 }),
      );
      const cod = b.activities.find((a) => a.id === 'P1-COD')!;
      const cx5 = b.activities.find((a) => a.id === 'P1-CX5')!;
      expect(cod.earlyStart > cx5.earlyFinish, `${months}mo dates COD on or before the IST finish`).toBe(true);
      expect(cod.predecessors[0]!.lagDays).toBeGreaterThanOrEqual(0);
    }
  });

  it('distinguishes a model COD on a weekend from a sequence that does not fit', () => {
    // Three months from 2026-01-05 lands on Sunday 2026-04-05. The programme
    // reports the Monday, which is a calendar day of variance and no overrun.
    const weekend = buildBaseline(
      withTechnical({ startDate: '2026-01-05', constructionMonths: 3, phases: 1, phaseSpacingMonths: 0 }),
    );
    const row = weekend.phaseCod[0]!;
    expect(row.model).toBe('2026-04-05');
    expect(row.modelIsWorkDay).toBe(false);
    expect(row.programme).toBe('2026-04-06');
    expect(weekend.slackToRequiredDays).toBe(0);
    expect(weekend.worstFloatDays).toBe(0);
  });
});

describe('the baseline reduces to the same snapshot an import does', () => {
  const baseline = buildBaseline(reference());
  const snapshot = baselineSnapshot(baseline);

  it('is labelled as generated, never as an export', () => {
    expect(snapshot.source).toBe('baseline');
    // No P6 version and no export stamp, because there was no export.
    expect(snapshot.p6Version).toBe('');
    expect(snapshot.exportedOn).toBe('');
  });

  it('reports nothing as complete, because nothing has happened', () => {
    expect(snapshot.completeCount).toBe(0);
    expect(snapshot.activeCount).toBe(0);
    expect(snapshot.percentComplete).toBe(0);
    expect(snapshot.notStartedCount).toBe(snapshot.activityCount);
    // The data date is the programme start, not today: a baseline opened in 2030
    // must not report four years of progress it has not made.
    expect(snapshot.dataDate).toBe(baseline.start);
  });

  it('carries the float distribution the network computed', () => {
    expect(snapshot.criticalCount).toBe(baseline.activities.filter((a) => a.critical).length);
    expect(snapshot.criticalCount).toBeGreaterThan(0);
    expect(snapshot.worstFloatDays).toBe(baseline.worstFloatDays);
    // Every activity carries a float figure, unlike a real export where completed
    // work carries none.
    expect(snapshot.floatedCount).toBe(snapshot.activityCount);
  });

  it('rolls the work breakdown up into phases', () => {
    const names = snapshot.phases.map((p) => p.name);
    expect(names).toContain('LONG-LEAD PROCUREMENT');
    expect(names).toContain('COMMISSIONING');
    // Every activity lands in exactly one branch.
    expect(snapshot.phases.reduce((a, p) => a + p.activities, 0)).toBe(snapshot.activityCount);
  });

  it('publishes the milestones a reader looks for', () => {
    const codes = snapshot.milestones.map((m) => m.code);
    expect(codes).toContain('P1-NTP');
    expect(codes).toContain('P1-COD');
  });
});

describe('the basis is stated, not implied', () => {
  it('says the durations are estimates and names the scale applied', () => {
    const baseline = buildBaseline(reference());
    expect(baseline.basis).toContain('estimated');
    expect(baseline.basis).toContain('18-month template');
    // And the calendar limitation a real programme would not have.
    expect(baseline.basis).toContain('no site holidays');
  });
});
