import { describe, expect, it } from 'vitest';
import { PLATFORMS_CHECKED_ON, platformDataAgeDays } from '../platforms.js';
import { REFERENCE_CHECKED_ON } from '../reference.js';

/*
 * A TRIPWIRE ON THE TWO DATED TABLES, AND WHY IT HAD TO BE A TEST.
 *
 * `platformDataAgeDays` was exported, documented and unit-tested, and called by nothing - no
 * engine check, no component, no script. The one function in the codebase that measures how
 * stale the rack power table is had no consumer, so on 29 Dec 2026 that table was 147 days old
 * and nothing anywhere said so. It was found by reading the file. That is the same defect as
 * wiring a kill switch and never calling it: the capability exists, the signal never arrives.
 *
 * WHY NOT AN ENGINE CHECK. The engine is deterministic by contract - the fuzz fingerprint,
 * pass^3 goldens and the flex-parity workbook all depend on the same inputs giving the same
 * outputs forever. A check that reads the wall clock would change its verdict overnight with no
 * input changing, which breaks that contract for every case in the corpus. Staleness is a fact
 * about the REPOSITORY, not about a case, so it belongs to the build and not to the model.
 *
 * WHY IT FAILS RATHER THAN WARNS. A warning that prints and does not fail is how the 147 days
 * happened in the first place. This test will one day break a pull request about something else
 * entirely, and that is the design: a certificate expiring is not a bug in the request that
 * noticed it. The message says exactly what to do.
 *
 * THRESHOLDS. Warn past half a year, fail past a year. Both tables carry market and vendor data
 * whose own publishers revise on a roughly annual cycle, so a year-old figure is not a stale
 * copy of a true number - it is a figure about a different market.
 */
const WARN_DAYS = 180;
const FAIL_DAYS = 365;

function ageDays(iso: string): number {
  const checked = new Date(`${iso}T00:00:00Z`);
  return Math.max(0, Math.floor((Date.now() - checked.getTime()) / 86_400_000));
}

const TABLES = [
  {
    what: 'the AI platform table',
    file: 'src/engine/platforms.ts',
    constant: 'PLATFORMS_CHECKED_ON',
    checkedOn: PLATFORMS_CHECKED_ON,
    age: platformDataAgeDays(),
    fix: 'the platform-researcher agent in .claude/agents re-sources every row with a citation',
    cost: 'a rack power figure that is out by three kilowatts is a whole extra rack at 2 MW, and more above that',
  },
  {
    what: 'the market reference table',
    file: 'src/engine/reference.ts',
    constant: 'REFERENCE_CHECKED_ON',
    checkedOn: REFERENCE_CHECKED_ON,
    age: ageDays(REFERENCE_CHECKED_ON),
    fix: 'the benchmark-researcher agent in .claude/agents re-sources each value with a citation',
    cost: 'energy is the largest operating line in the model, so a tariff out by two US cents moves a 20 MW case by millions a year',
  },
] as const;

/** The warning line for a table past the warning threshold, or null while it is still fresh. */
function staleNote(t: {
  what: string;
  file: string;
  checkedOn: string;
  age: number;
  fix: string;
  cost: string;
}): string | null {
  if (t.age < WARN_DAYS) return null;
  const left = FAIL_DAYS - t.age;
  return (
    `\n  STALE DATA: ${t.what} (${t.file}) was checked ${t.checkedOn}, ${t.age} days ago.` +
    `\n              ${left} days until this fails the build. ${t.cost}.` +
    `\n              Fix: ${t.fix}.\n`
  );
}

describe('dated reference data', () => {
  for (const t of TABLES) {
    it(`${t.what} is not a year out of date`, () => {
      const message = [
        '',
        `${t.what} was last checked ${t.checkedOn}, which is ${t.age} days ago.`,
        `Past ${FAIL_DAYS} days it is not a stale copy of a true figure, it is a figure about a different market.`,
        '',
        `TO FIX: ${t.fix}.`,
        `Then set ${t.constant} in ${t.file} to the date you checked, and ONLY to a date you actually checked.`,
        'Moving the date without re-sourcing is worse than leaving it stale, because it removes the one signal that says so.',
        '',
      ].join('\n');
      expect(t.age, message).toBeLessThan(FAIL_DAYS);
    });
  }

  /*
   * The warning is not an assertion - it is a line in the test output, on purpose. Failing at
   * six months would make the tripwire fire twice as often as the data genuinely rots, and a
   * tripwire that cries early gets routed around, which is how the first one died.
   *
   * It is a pure function and not an `if` inside the test body because today both tables are
   * inside the warning threshold, so that branch would ship unexercised - which is precisely
   * how a sentence-splitter that broke every decimal reached production earlier this week.
   */
  it('writes a warning only once a table is past the warning threshold', () => {
    const table = { ...TABLES[1], checkedOn: '2026-01-01' };
    expect(staleNote({ ...table, age: WARN_DAYS - 1 })).toBeNull();
    expect(staleNote({ ...table, age: WARN_DAYS })).toContain('STALE DATA');

    const note = staleNote({ ...table, age: 300 });
    expect(note).toContain('65 days until this fails the build');
    expect(note).toContain(table.file);
    expect(note).toContain('benchmark-researcher');
  });

  it('says how fresh each table is, so the age is visible without reading the file', () => {
    for (const t of TABLES) {
      expect(t.age).toBeGreaterThanOrEqual(0);
      const note = staleNote(t);
      if (note !== null) process.stdout.write(note);
    }
  });

  /*
   * The dates have to parse, or every assertion above silently passes on NaN. `ageDays` clamps
   * at zero, so a date it cannot read becomes an age of 0 - permanently fresh, permanently
   * wrong, and invisible. This is the test that stops the tripwire from lying.
   */
  it('reads both dates as real dates, so a typo cannot read as permanently fresh', () => {
    for (const t of TABLES) {
      expect(t.checkedOn, `${t.constant} must be an ISO date`).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(Number.isNaN(new Date(`${t.checkedOn}T00:00:00Z`).getTime())).toBe(false);
    }
    expect(ageDays('2026-01-01')).toBeGreaterThan(ageDays('2026-06-01'));
    expect(ageDays('2999-01-01')).toBe(0);
  });
});
