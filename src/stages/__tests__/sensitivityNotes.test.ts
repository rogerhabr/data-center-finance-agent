import { describe, expect, it } from 'vitest';
import { populateProject } from '../../agents/populate.js';
import {
  METRIC_LABELS,
  defaultColumns,
  runSensitivity,
  type SensitivityMetric,
} from '../../engine/sensitivity.js';
import { STAGES } from '../../state.js';
import { stageRef, termAxisNote } from '../sensitivityNotes.js';

const ROWS = [5, 7, 10, 12, 15, 20];

/**
 * A real populated case rather than a hand-built one, because the figures the user
 * reported came off the populate agent and the collapse depends on the exit year it
 * writes. Kuwait City at 10 MW reproduces the reported grid exactly — a lease price
 * ladder of 144.5 to 221 around a base of 170.
 */
const inputs = populateProject({
  projectName: 'note test',
  region: 'kuwait-city',
  itLoadMw: 10,
  liquidSharePct: 80,
  targetTierLevel: 3,
}).inputs;

const columns = defaultColumns(inputs, 'lease-price');

/** The grid as the page prints it — one decimal place, which is what a user compares. */
const printedRows = (metric: SensitivityMetric): string[] =>
  runSensitivity(inputs, {
    metric,
    columnAxis: 'lease-price',
    columns,
    rowAxis: 'lease-term',
    rows: ROWS,
  }).rows.map((r) => r.cells.map((c) => (c === null ? 'n/a' : c.toFixed(1))).join(' '));

const note = (metric: SensitivityMetric) =>
  termAxisNote(inputs, metric, 'lease-term', ROWS, 'lease-price', columns);

describe('the lease-term note, against what the grid actually prints', () => {
  it('reproduces the reported case, so the rest of this file is testing the right grid', () => {
    expect(inputs.commercial.priceUsdPerKwMonth).toBe(170);
    expect(inputs.finance.exitYear).toBe(10);
    expect(columns).toEqual([144.5, 161.5, 170, 178.5, 187, 195.5, 204, 221]);
  });

  /*
   * The wiring assertion, and the reason this file exists. Testing the note's wording
   * against a fixed string would pass while the engine changed underneath it — which
   * is exactly how the previous note came to assert the opposite of what the grid
   * showed. So the expectation is derived from the grid on every run: every metric
   * whose rows past the exit print identically must carry an explanation, and no
   * metric may claim they are identical when they are not.
   */
  it('explains every metric whose rows past the exit print identically', () => {
    const silentlyFlat: string[] = [];
    const wronglyExcused: string[] = [];
    let flat = 0;
    for (const metric of Object.keys(METRIC_LABELS) as SensitivityMetric[]) {
      const rows = printedRows(metric);
      // Terms strictly beyond the exit year: 12, 15, 20 against exit year 10. The term equal
      // to it is not one of them. The exit counts from first go-live and the model steps in
      // whole years, so the sale sits at the end of model year 12 (month 144) while the first
      // phase's ten-year lease ends at month 142: a ten-year term genuinely differs.
      const pastExit = rows.slice(3);
      const collapsed = pastExit.every((r) => r === pastExit[0]);
      const text = note(metric);
      if (collapsed) {
        flat += 1;
        if (text === null) silentlyFlat.push(METRIC_LABELS[metric]);
      } else if (text !== null && /returns the same number|identical by construction/.test(text)) {
        wronglyExcused.push(METRIC_LABELS[metric]);
      }
    }
    // Check the denominator: an assertion over no flat metrics proves nothing, and
    // this file would pass vacuously if the grid ever stopped producing any.
    expect(flat).toBeGreaterThan(0);
    expect(silentlyFlat).toEqual([]);
    expect(wronglyExcused).toEqual([]);
  });

  it('blames the exit for the metrics that exclude the sale, and says where to change it', () => {
    for (const metric of ['unlevered-no-tv', 'levered-no-tv'] as SensitivityMetric[]) {
      const text = note(metric);
      expect(text).toContain('excludes the sale');
      expect(text).toContain('exit is year 10');
      expect(text).toContain(stageRef('assumptions'));
    }
  });

  it('blames the measure, not the exit, for development yield — which is flat on every row', () => {
    const rows = printedRows('development-yield');
    // Flat throughout, including the terms inside the exit year, so an exit-year
    // explanation would be the wrong one however plausible it reads.
    expect(new Set(rows).size).toBe(1);
    const text = note('development-yield');
    expect(text).toContain('no exit and no financing assumption');
    expect(text).not.toContain('exit is year');
  });

  it('warns that the with-TV metrics move only a little past the exit, rather than not at all', () => {
    for (const metric of ['unlevered-with-tv', 'levered-with-tv'] as SensitivityMetric[]) {
      const rows = printedRows(metric).slice(2);
      // These do respond — that is the fix this note accompanies.
      expect(new Set(rows).size).toBeGreaterThan(1);
      const text = note(metric);
      expect(text).toContain('unexpired lease a buyer inherits');
      expect(text).not.toContain('returns the same number');
    }
  });

  it('excuses minimum DSCR past the exit, because the cover is struck over the years held', () => {
    // Flat past the exit now: the engine's headline minimum stops at the sale, as the
    // financing criteria always did, so a lease that runs out after it moves nothing.
    expect(new Set(printedRows('min-dscr').slice(3)).size).toBe(1);
    expect(note('min-dscr')).toMatch(/struck over the years held/);
    expect(note('min-dscr')).toMatch(/returns the same number/);
  });

  it('says nothing when lease term is on neither axis', () => {
    expect(
      termAxisNote(inputs, 'levered-with-tv', 'gearing', [50, 60], 'lease-price', columns),
    ).toBeNull();
  });

  it('says nothing about an exit cap when every term is inside the exit year', () => {
    const text = termAxisNote(inputs, 'levered-no-tv', 'lease-term', [5, 7, 10], 'lease-price', columns);
    expect(text).toBeNull();
  });

  it('names the axis it is describing when lease term is on the columns', () => {
    const text = termAxisNote(inputs, 'development-yield', 'gearing', [50, 60], 'lease-term', ROWS);
    expect(text).toContain('every column here is identical');
  });
});

describe('the stage references the notes send people to', () => {
  it('match the left rail, so a named field is on the stage named', () => {
    // 05 since the bill of quantities took 04. The point of the assertion is that the
    // helper tracks STAGES, which the loop below checks for every stage; this pins one
    // known label so a silently-empty STAGES could not pass it.
    expect(stageRef('assumptions')).toBe('06 Assumptions');
    expect(stageRef('cost')).toBe('04 Cost basis');
    // And they are derived, not written out: moving a stage must move the note.
    for (const stage of STAGES) {
      expect(stageRef(stage.key)).toBe(`${stage.index} ${stage.label}`);
    }
  });

  it('never leaks an uninterpolated placeholder into a note', () => {
    // Two of these strings were single-quoted, so a substitution into them would have
    // printed the expression itself on the page. Cheap to check, and it caught it.
    const all = [
      note('unlevered-no-tv'),
      note('levered-no-tv'),
      note('development-yield'),
      note('levered-with-tv'),
    ];
    for (const text of all) expect(text ?? '').not.toContain('${');
  });
});
