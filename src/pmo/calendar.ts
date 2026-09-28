/**
 * Working-day arithmetic, on the calendar P6 assumes when nobody says otherwise.
 *
 * P6's shipped default is "Standard 5 Day Workweek": Monday to Friday, eight
 * hours a day, no holidays. Durations in a `.xer` are hours against that
 * calendar, which is why `programme.ts` divides by eight to report days.
 *
 * Everything here works in **working-day indices** rather than dates: index 0 is
 * the project's first working day, index 1 the next, and a weekend consumes no
 * index at all. The CPM pass then adds integers instead of walking a calendar,
 * which is both faster and the only way lags stay unambiguous — "plus two weeks"
 * in a programme means ten working days, not fourteen.
 *
 * **The holiday list is empty, and that is a stated limitation, not an
 * oversight.** A real programme runs on the site calendar: Eid, Ramadan hours,
 * National Day, a Gulf Thursday–Friday weekend in some jurisdictions, a
 * contractor's own shutdown. None of those are knowable from a finance case, so
 * the baseline is honest that it assumes none of them and says so on the section.
 * Importing the contractor's `.xer` replaces this entirely.
 */

/** Monday to Friday. */
export const WORK_DAYS_PER_WEEK = 5;

/**
 * Hours in a P6 working day on the default calendar.
 *
 * Basis: `published` — it is the documented default of Primavera P6's "Standard
 * 5 Day Workweek" global calendar, and the reference `.xer` in this repository
 * carries its durations in hours against it. `programme.ts` already divides by
 * this number to report days; the constant lives here so the reader and the
 * writer cannot disagree about it.
 */
export const HOURS_PER_WORK_DAY = 8;

const MS_PER_DAY = 86_400_000;

/** Days are handled as UTC midnight throughout, so no timezone can shift one. */
const utc = (iso: string): number => Date.parse(`${iso}T00:00:00Z`);

const isoOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

/** 0 = Sunday, 6 = Saturday. */
const weekday = (ms: number): number => new Date(ms).getUTCDay();

export function isWorkDay(day: string): boolean {
  const w = weekday(utc(day));
  return w !== 0 && w !== 6;
}

/**
 * The first working day at or after `day`.
 *
 * A programme that starts on a Saturday starts on the Monday. Saying it starts
 * on the Saturday would put two days of float in the programme that the
 * calendar does not contain.
 */
export function firstWorkDayFrom(day: string): string {
  let ms = utc(day);
  if (Number.isNaN(ms)) throw new Error(`not a date: ${day}`);
  while (weekday(ms) === 0 || weekday(ms) === 6) ms += MS_PER_DAY;
  return isoOf(ms);
}

/**
 * A working-day calendar anchored on one project start.
 *
 * Built once per programme and then queried, because converting an index to a
 * date is a loop over weekends and a baseline asks for it thousands of times.
 * The cache grows on demand rather than being sized up front, so a short
 * programme does not pay for a long one.
 */
export class WorkCalendar {
  /** ISO day of working-day index 0. */
  readonly start: string;

  private readonly days: string[] = [];

  /**
   * Working days *before* index 0, nearest first: `before[0]` is index -1.
   *
   * A late date can legitimately fall before the project start. When the
   * programme is pinned to a deadline it cannot achieve, the backward pass says
   * the driving activity needed to begin earlier than the project did, and that
   * is the finding — reporting the project start instead would hide exactly the
   * overrun the deadline exists to reveal.
   */
  private readonly before: string[] = [];

  private readonly indexOfDay = new Map<string, number>();

  constructor(start: string) {
    this.start = firstWorkDayFrom(start);
    this.grow(64);
  }

  private grow(upTo: number): void {
    let ms = this.days.length === 0 ? utc(this.start) : utc(this.days[this.days.length - 1]!) + MS_PER_DAY;
    while (this.days.length <= upTo) {
      const w = weekday(ms);
      if (w !== 0 && w !== 6) {
        const day = isoOf(ms);
        this.indexOfDay.set(day, this.days.length);
        this.days.push(day);
      }
      ms += MS_PER_DAY;
    }
  }

  /** Working days before index 0, extending the cache backwards on demand. */
  private growBefore(count: number): void {
    let ms =
      this.before.length === 0
        ? utc(this.start) - MS_PER_DAY
        : utc(this.before[this.before.length - 1]!) - MS_PER_DAY;
    while (this.before.length < count) {
      const w = weekday(ms);
      if (w !== 0 && w !== 6) this.before.push(isoOf(ms));
      ms -= MS_PER_DAY;
    }
  }

  /**
   * ISO day of a working-day index. Index 0 is the project's first working day.
   *
   * Negative indices run backwards from it, because a late date before the
   * project start is a real date and the only honest way to report a programme
   * that cannot meet its deadline.
   */
  dayOf(index: number): string {
    if (index < 0) {
      const back = -index;
      if (back > 200_000) throw new Error(`working-day index ${index} is implausibly far back`);
      if (back > this.before.length) this.growBefore(back);
      return this.before[back - 1]!;
    }
    if (index >= this.days.length) this.grow(index);
    return this.days[index]!;
  }

  /**
   * Working-day index of a date, or the next working day's index when the date
   * falls on a weekend. Used for constraints, which are entered as calendar days.
   */
  indexOf(day: string): number {
    const workDay = firstWorkDayFrom(day);
    if (utc(workDay) < utc(this.start)) return 0;
    let known = this.indexOfDay.get(workDay);
    while (known === undefined) {
      this.grow(this.days.length * 2 + 64);
      known = this.indexOfDay.get(workDay);
      // A date beyond any reasonable programme: stop rather than grow forever.
      if (this.days.length > 200_000) {
        throw new Error(`${day} is more than 200,000 working days after ${this.start}`);
      }
    }
    return known;
  }

  /** Calendar days spanned by a working-day range, for reporting in months. */
  calendarDaysBetween(fromIndex: number, toIndex: number): number {
    return Math.round((utc(this.dayOf(toIndex)) - utc(this.dayOf(fromIndex))) / MS_PER_DAY);
  }
}

/**
 * Working days in a span of months, on a five-day week.
 *
 * Derived: 365.25 / 12 = 30.4375 calendar days per month, times 5/7 of them
 * being working days, is 21.7410714 working days per month. Rounded to the
 * nearest day at the point of use, because a programme is scheduled in whole
 * days: eighteen months is 391 working days.
 *
 * The 365.25 rather than 365 is the Julian year, so a four-year programme does
 * not drift by a day. It matters here only because the same helper sizes both
 * the construction window and the phase spacing, and those have to add up.
 */
export const WORK_DAYS_PER_MONTH = (365.25 / 12) * (WORK_DAYS_PER_WEEK / 7);

export function workDaysInMonths(months: number): number {
  return Math.max(0, Math.round(months * WORK_DAYS_PER_MONTH));
}
