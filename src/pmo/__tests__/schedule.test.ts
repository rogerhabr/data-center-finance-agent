import { describe, expect, it } from 'vitest';
import {
  HOURS_PER_WORK_DAY,
  WORK_DAYS_PER_MONTH,
  WorkCalendar,
  firstWorkDayFrom,
  isWorkDay,
  workDaysInMonths,
} from '../calendar.js';
import { schedule, type ScheduleInput } from '../schedule.js';

/**
 * The calendar and the network pass, against figures worked out by hand.
 *
 * Every date below was counted off a 2026 calendar rather than read out of the
 * code. 2026-01-01 is a Thursday, so 2026-01-05 is the Monday the worked example
 * starts on, and the first ten working-day indices are Jan 5, 6, 7, 8, 9, then
 * Jan 12, 13, 14, 15, 16.
 */

describe('the working-day calendar', () => {
  it('knows a weekend from a weekday', () => {
    expect(isWorkDay('2026-01-05')).toBe(true); // Monday
    expect(isWorkDay('2026-01-09')).toBe(true); // Friday
    expect(isWorkDay('2026-01-10')).toBe(false); // Saturday
    expect(isWorkDay('2026-01-11')).toBe(false); // Sunday
  });

  it('starts a programme on the first working day, not on the Saturday it was asked for', () => {
    expect(firstWorkDayFrom('2026-01-10')).toBe('2026-01-12');
    expect(firstWorkDayFrom('2026-01-11')).toBe('2026-01-12');
    // A working day is left alone.
    expect(firstWorkDayFrom('2026-01-12')).toBe('2026-01-12');
  });

  it('maps indices to days, skipping weekends', () => {
    const cal = new WorkCalendar('2026-01-05');
    expect(cal.start).toBe('2026-01-05');
    expect(cal.dayOf(0)).toBe('2026-01-05');
    expect(cal.dayOf(4)).toBe('2026-01-09');
    // Index 5 is the Monday. A calendar that returned the Saturday here would
    // put two days of float in every programme that the week does not contain.
    expect(cal.dayOf(5)).toBe('2026-01-12');
    expect(cal.dayOf(9)).toBe('2026-01-16');
    expect(cal.dayOf(10)).toBe('2026-01-19');
  });

  it('round-trips a day through its index', () => {
    const cal = new WorkCalendar('2026-01-05');
    for (const index of [0, 1, 7, 23, 60, 251]) {
      expect(cal.indexOf(cal.dayOf(index))).toBe(index);
    }
  });

  it('grows past its initial cache without losing count', () => {
    const cal = new WorkCalendar('2026-01-05');
    // 260 working days is about a year; the cache starts at 64.
    expect(cal.dayOf(260)).toBe(new WorkCalendar('2026-01-05').dayOf(260));
    // Counted independently: 2027-01-04 is the Monday 261 working days on, with
    // no holidays, so index 260 is that day.
    expect(cal.dayOf(260)).toBe('2027-01-04');
  });

  it('reads a weekend constraint as the Monday', () => {
    const cal = new WorkCalendar('2026-01-05');
    expect(cal.dayOf(cal.indexOf('2026-01-10'))).toBe('2026-01-12');
  });

  it('converts months to working days on a five-day week', () => {
    // 365.25/12 = 30.4375 calendar days a month, five sevenths of them worked:
    // 152.1875/7 = 21.7410714 working days.
    expect(WORK_DAYS_PER_MONTH).toBeCloseTo(21.7410714, 6);
    expect(workDaysInMonths(1)).toBe(22);
    expect(workDaysInMonths(18)).toBe(391);
    expect(workDaysInMonths(0)).toBe(0);
    // A year of working days, within a day of the 261 a 2026 calendar has.
    expect(workDaysInMonths(12)).toBe(261);
  });

  it('carries P6’s default eight-hour day, which the .xer reader divides by', () => {
    expect(HOURS_PER_WORK_DAY).toBe(8);
  });
});

/**
 * The worked example, computed by hand in working-day indices:
 *
 *   A  5d               occupies 0..4
 *   B  3d  FS after A   starts 5, occupies 5..7
 *   C 10d  FS after A   starts 5, occupies 5..14
 *   D  2d  FS after B and C   starts 15 (C drives), occupies 15..16
 *
 * Project finish index 17 exclusive, so the last worked day is index 16.
 * Backward pass: D late start 15, C 5, B 12, A 0. So A, C and D drive and B
 * carries seven days of float.
 */
const worked: ScheduleInput[] = [
  { id: 'A', durationDays: 5, predecessors: [] },
  { id: 'B', durationDays: 3, predecessors: [{ id: 'A', type: 'FS', lagDays: 0 }] },
  { id: 'C', durationDays: 10, predecessors: [{ id: 'A', type: 'FS', lagDays: 0 }] },
  {
    id: 'D',
    durationDays: 2,
    predecessors: [
      { id: 'B', type: 'FS', lagDays: 0 },
      { id: 'C', type: 'FS', lagDays: 0 },
    ],
  },
];

describe('the critical path pass', () => {
  const result = schedule(worked, '2026-01-05');
  const at = (id: string) => {
    const a = result.byId.get(id);
    if (!a) throw new Error(`no activity ${id}`);
    return a;
  };

  it('places every activity on the day counted by hand', () => {
    expect([at('A').earlyStart, at('A').earlyFinish]).toEqual(['2026-01-05', '2026-01-09']);
    expect([at('B').earlyStart, at('B').earlyFinish]).toEqual(['2026-01-12', '2026-01-14']);
    expect([at('C').earlyStart, at('C').earlyFinish]).toEqual(['2026-01-12', '2026-01-23']);
    expect([at('D').earlyStart, at('D').earlyFinish]).toEqual(['2026-01-26', '2026-01-27']);
  });

  it('reports the programme its activities add up to', () => {
    expect(result.start).toBe('2026-01-05');
    expect(result.finish).toBe('2026-01-27');
    expect(result.durationWorkDays).toBe(17);
  });

  it('computes float rather than asserting it', () => {
    expect(at('A').totalFloatDays).toBe(0);
    expect(at('C').totalFloatDays).toBe(0);
    expect(at('D').totalFloatDays).toBe(0);
    // The one activity with slack, and the figure is the seven days the network
    // has: B finishes on index 7, D cannot start until 15, B needs 3 days.
    expect(at('B').totalFloatDays).toBe(7);
  });

  it('names the driving path in the order it runs', () => {
    expect(result.drivingPath).toEqual(['A', 'C', 'D']);
  });

  it('distinguishes free float from total float', () => {
    // B can slip seven days before D moves, so its free float is its total float.
    expect(at('B').freeFloatDays).toBe(7);
    // A cannot move at all without moving C.
    expect(at('A').freeFloatDays).toBe(0);
  });

  it('shortens the programme when the driving activity shortens', () => {
    // C has to drop below B's three days to stop driving. At 4 days it still
    // drives by one, which is worth stating: shortening the longest activity does
    // not hand the path over until it is actually shorter than the alternative.
    const nearly = schedule(
      worked.map((a) => (a.id === 'C' ? { ...a, durationDays: 4 } : a)),
      '2026-01-05',
    );
    expect(nearly.durationWorkDays).toBe(11);
    expect(nearly.drivingPath).toEqual(['A', 'C', 'D']);

    const after = schedule(
      worked.map((a) => (a.id === 'C' ? { ...a, durationDays: 2 } : a)),
      '2026-01-05',
    );
    // A 5, then B 3, then D 2, with C absorbed: 10 working days.
    expect(after.durationWorkDays).toBe(10);
    expect(after.drivingPath).toEqual(['A', 'B', 'D']);
    expect(after.byId.get('C')!.totalFloatDays).toBe(1);
  });

  it('does not shorten it when a non-driving activity shortens', () => {
    const faster = worked.map((a) => (a.id === 'B' ? { ...a, durationDays: 1 } : a));
    expect(schedule(faster, '2026-01-05').durationWorkDays).toBe(17);
  });
});

describe('relation types', () => {
  const two = (type: 'FS' | 'SS' | 'FF' | 'SF', lagDays: number): ScheduleInput[] => [
    { id: 'P', durationDays: 10, predecessors: [] },
    { id: 'S', durationDays: 4, predecessors: [{ id: 'P', type, lagDays }] },
  ];
  const startOf = (type: 'FS' | 'SS' | 'FF' | 'SF', lag: number) =>
    schedule(two(type, lag), '2026-01-05').byId.get('S')!.earlyStartIndex;

  it('finish-to-start puts the successor after the predecessor', () => {
    expect(startOf('FS', 0)).toBe(10);
    expect(startOf('FS', 5)).toBe(15);
    // A negative lag overlaps them, which is how a fit-out follows a structure.
    expect(startOf('FS', -3)).toBe(7);
  });

  it('start-to-start runs them together, offset by the lag', () => {
    expect(startOf('SS', 0)).toBe(0);
    expect(startOf('SS', 4)).toBe(4);
  });

  it('finish-to-finish lands the finishes together', () => {
    // P finishes at 10 exclusive; S is 4 long, so it starts at 6.
    expect(startOf('FF', 0)).toBe(6);
    expect(startOf('FF', 2)).toBe(8);
  });

  it('start-to-finish finishes the successor when the predecessor starts', () => {
    // Constrains S's finish to P's start, so with a 4-day duration it would start
    // before the project does and is held at zero.
    expect(startOf('SF', 0)).toBe(0);
    expect(startOf('SF', 10)).toBe(6);
  });

  it('never starts an activity before the programme does', () => {
    // The floor comes from the forward pass opening at index zero and only ever
    // taking a later candidate, not from a clamp. A 50-day negative lag on a
    // 10-day predecessor would reach index -40 if the relation were applied
    // unconditionally.
    expect(startOf('FS', -50)).toBe(0);
  });
});

describe('milestones', () => {
  it('occupy no time and hand straight on to their successor', () => {
    const result = schedule(
      [
        { id: 'work', durationDays: 5, predecessors: [] },
        { id: 'gate', durationDays: 0, predecessors: [{ id: 'work', type: 'FS', lagDays: 0 }] },
        { id: 'next', durationDays: 2, predecessors: [{ id: 'gate', type: 'FS', lagDays: 0 }] },
      ],
      '2026-01-05',
    );
    const gate = result.byId.get('gate')!;
    // A zero-duration activity reports one day, not a day either side of itself.
    expect(gate.earlyStart).toBe(gate.earlyFinish);
    expect(gate.earlyStart).toBe('2026-01-12');
    // And it costs the programme nothing: `next` starts the same day.
    expect(result.byId.get('next')!.earlyStart).toBe('2026-01-12');
    expect(result.durationWorkDays).toBe(7);
  });
});

describe('constraints', () => {
  it('holds an activity to its start-no-earlier-than', () => {
    const result = schedule(
      [
        { id: 'early', durationDays: 2, predecessors: [] },
        {
          id: 'phase2',
          durationDays: 3,
          predecessors: [{ id: 'early', type: 'FS', lagDays: 0 }],
          startNoEarlierThan: '2026-03-02',
        },
      ],
      '2026-01-05',
    );
    // Without the constraint phase2 would start on index 2. 2026-03-02 is a
    // Monday, 40 working days after 2026-01-05 with no holidays.
    expect(result.byId.get('phase2')!.earlyStart).toBe('2026-03-02');
  });

  it('lets the predecessor drive when it is later than the constraint', () => {
    const result = schedule(
      [
        { id: 'long', durationDays: 80, predecessors: [] },
        {
          id: 'phase2',
          durationDays: 3,
          predecessors: [{ id: 'long', type: 'FS', lagDays: 0 }],
          startNoEarlierThan: '2026-03-02',
        },
      ],
      '2026-01-05',
    );
    expect(result.byId.get('phase2')!.earlyStartIndex).toBe(80);
  });
});

describe('a network that cannot be built is an error, not a short programme', () => {
  it('refuses a circular dependency and names the activities', () => {
    expect(() =>
      schedule(
        [
          { id: 'A', durationDays: 1, predecessors: [{ id: 'C', type: 'FS', lagDays: 0 }] },
          { id: 'B', durationDays: 1, predecessors: [{ id: 'A', type: 'FS', lagDays: 0 }] },
          { id: 'C', durationDays: 1, predecessors: [{ id: 'B', type: 'FS', lagDays: 0 }] },
        ],
        '2026-01-05',
      ),
    ).toThrow(/circular dependency among 3 activities: A, B, C/);
  });

  it('refuses a predecessor that is not in the programme', () => {
    expect(() =>
      schedule([{ id: 'A', durationDays: 1, predecessors: [{ id: 'ghost', type: 'FS', lagDays: 0 }] }], '2026-01-05'),
    ).toThrow(/depends on ghost, which is not in the programme/);
  });

  it('refuses a negative duration', () => {
    expect(() => schedule([{ id: 'A', durationDays: -2, predecessors: [] }], '2026-01-05')).toThrow(
      /duration of -2/,
    );
  });

  it('refuses an empty programme rather than returning an empty one', () => {
    expect(() => schedule([], '2026-01-05')).toThrow(/empty programme/);
  });
});

/**
 * A deadline, and the negative float that is the whole reason to have one.
 *
 * Without a must-finish-by the backward pass starts wherever the forward pass
 * landed, so every activity has float of zero or more and the programme always
 * "achieves" its own dates. That makes the float column decoration. The baseline
 * pins the deadline to the date the finance model already commits to, so a
 * sequence that does not fit says so.
 */
describe('a must-finish-by date', () => {
  // A 17-working-day network, same as the worked example above.
  const deadlineAt = (day: string) => schedule(worked, '2026-01-05', { mustFinishBy: day });

  it('reports slack when the network finishes inside the date', () => {
    // Index 16 is 2026-01-27, so index 21 (2026-02-03) is five days later.
    const result = deadlineAt('2026-02-03');
    expect(result.slackToDeadlineDays).toBe(5);
    // The finish does not move: a deadline is not a target to expand into.
    expect(result.finish).toBe('2026-01-27');
    // And every activity now carries that slack as float.
    expect(result.byId.get('D')!.totalFloatDays).toBe(5);
    expect(result.worstFloatDays).toBe(5);
    expect(result.drivingPath).toEqual([]);
  });

  it('reports negative float when it does not fit, rather than moving the date', () => {
    // Index 11 is 2026-01-20, four days short of the 17 the network needs.
    const result = deadlineAt('2026-01-20');
    expect(result.slackToDeadlineDays).toBe(-5);
    expect(result.finish).toBe('2026-01-27');
    expect(result.worstFloatDays).toBe(-5);
    // The driving path is still the driving path; it is simply late.
    expect(result.drivingPath).toEqual(['A', 'C', 'D']);
    expect(result.byId.get('A')!.totalFloatDays).toBe(-5);
    // The activity with slack keeps its slack, less the overrun.
    expect(result.byId.get('B')!.totalFloatDays).toBe(2);
  });

  it('lands on exactly zero float when the date is the finish', () => {
    const result = deadlineAt('2026-01-27');
    expect(result.slackToDeadlineDays).toBe(0);
    expect(result.worstFloatDays).toBe(0);
    expect(result.drivingPath).toEqual(['A', 'C', 'D']);
  });

  it('says null rather than zero when no date was given', () => {
    // A measurement that was not taken is not a measurement of zero.
    expect(schedule(worked, '2026-01-05').slackToDeadlineDays).toBeNull();
  });
});

describe('working days before the project start', () => {
  it('runs backwards from index zero, skipping weekends', () => {
    const cal = new WorkCalendar('2026-01-05'); // a Monday
    // The Friday, Thursday, Wednesday before it.
    expect(cal.dayOf(-1)).toBe('2026-01-02');
    expect(cal.dayOf(-2)).toBe('2026-01-01');
    expect(cal.dayOf(-3)).toBe('2025-12-31');
    expect(cal.dayOf(-4)).toBe('2025-12-30');
    expect(cal.dayOf(-5)).toBe('2025-12-29');
    // And across the weekend: index -6 is the Friday, not the Sunday.
    expect(cal.dayOf(-6)).toBe('2025-12-26');
  });

  it('gives the overrunning activity a late start before the project began', () => {
    const result = schedule(worked, '2026-01-05', { mustFinishBy: '2026-01-20' });
    // A is five days late against the deadline, so it needed to start five
    // working days before 2026-01-05, which is 2025-12-29.
    expect(result.byId.get('A')!.lateStart).toBe('2025-12-29');
  });
});
