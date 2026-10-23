import { describe, expect, it, vi } from 'vitest';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import { runChecks } from '../../engine/checks.js';
import { runModel } from '../../engine/model.js';
import { buildMatrix, cellAt, OPENING_COLUMNS, type MatrixColumn, type MatrixRow } from '../matrix.js';

/**
 * The grid: one row per case, one column per question, one cited answer per cell.
 *
 * The property worth testing is not that the numbers are right — the engine's own suite
 * does that — but that a cell cannot hold a figure nobody computed, and that an absence
 * reads as an absence. A grid is read fast, across cases, by somebody comparing: a blank
 * that means "not computed" and a blank that means "nothing" have to look different, or
 * the format itself does the lying.
 */

const rows: MatrixRow[] = [
  { id: 'dubai', label: 'Dubai, as designed', inputs: defaultInputs('dubai') },
  { id: 'dublin', label: 'Dublin, as designed', inputs: defaultInputs('dublin') },
];

describe('every answer carries its citation', () => {
  const m = buildMatrix(rows, OPENING_COLUMNS);

  it('fills every row against every column', () => {
    expect(m.cells).toHaveLength(rows.length * OPENING_COLUMNS.length);
  });

  it('cites each answer by the path it was read from', () => {
    for (const cell of m.cells) {
      if (cell.text === null) continue;
      expect(cell.cite, `${cell.row}/${cell.column}`).not.toBeNull();
      const column = OPENING_COLUMNS.find((c) => c.id === cell.column)!;
      expect(cell.cite!.path).toContain(column.path);
    }
  });

  /*
   * The claim the whole shape rests on. A cell holds what the engine computed for THAT
   * row, resolved by the same resolver the agent's conclusions go through — so the way to
   * check it is to compute the row independently and compare.
   */
  it('holds what the engine computed for that row, and not for another', () => {
    const dubai = runModel(defaultInputs('dubai'));
    const dublin = runModel(defaultInputs('dublin'));
    expect(dubai.projectIrrWithTvPct).not.toBeCloseTo(dublin.projectIrrWithTvPct ?? 0, 6);

    const shown = (row: string) => cellAt(buildMatrix(rows, OPENING_COLUMNS), row, 'irr')!.text;
    expect(shown('dubai')).toContain((dubai.projectIrrWithTvPct ?? 0).toFixed(2));
    expect(shown('dublin')).toContain((dublin.projectIrrWithTvPct ?? 0).toFixed(2));
  });

  it('answers a check column with the engine\'s own verdict', () => {
    const checks = runChecks(defaultInputs('dubai'), runModel(defaultInputs('dubai')));
    const cover = checks.find((c) => c.id === 'dscr-covenant')!;
    const cell = cellAt(m, 'dubai', 'cover')!;
    expect(cell.status).toBe(cover.status);
    expect(cell.text).toContain(cover.value);
    expect(cell.cite!.call).toBe('checks');
  });
});

describe('an absence reads as an absence', () => {
  const blank: MatrixRow = { id: 'blank', label: 'Nothing entered', inputs: blankInputs('dubai') };
  const m = buildMatrix([blank], OPENING_COLUMNS);

  it('says a figure was not computed rather than printing a number', () => {
    const irr = cellAt(m, 'blank', 'irr')!;
    expect(irr.text).toBeNull();
    expect(irr.why).toMatch(/Not computed/);
    // The control: the same column on a real case does have a figure.
    expect(cellAt(buildMatrix(rows, OPENING_COLUMNS), 'dubai', 'irr')!.text).not.toBeNull();
  });

  /*
   * The engine withholds several checks on a case they cannot speak about — a design-day
   * margin where there is no plant. Printing those as a pass would state the opposite of
   * what the engine decided, which is the defect the blank-case gating was written for.
   */
  it('says a check was not assessed rather than showing it as passed', () => {
    const plant = cellAt(m, 'blank', 'plant')!;
    expect(plant.text).toBeNull();
    expect(plant.status).toBeUndefined();
    expect(plant.why).toMatch(/Not assessed/);
  });

  it('says so when the engine has no such figure at all', () => {
    const made: MatrixColumn = { id: 'x', question: 'What is the unicorn count?', source: 'model', path: 'unicorns' };
    const cell = cellAt(buildMatrix(rows, [made]), 'dubai', 'x')!;
    expect(cell.text).toBeNull();
    expect(cell.cite).toBeNull();
    expect(cell.why).toMatch(/no unicorns/);
  });

  // A cell with an answer and no citation is the thing this design exists to make
  // impossible, so it is asserted across every row and column rather than trusted.
  it('never shows an answer it cannot point at', () => {
    const all = [...buildMatrix(rows, OPENING_COLUMNS).cells, ...m.cells];
    for (const c of all) expect(Boolean(c.text) && !c.cite, `${c.row}/${c.column}`).toBe(false);
  });
});

describe('the grid is cheap enough to ask many questions of', () => {
  /*
   * Once per row, not once per cell. The engine is deterministic, so a hundred questions
   * about one case are a hundred reads of one result, and a grid that re-ran the model per
   * cell would be the same numbers computed a hundred times.
   *
   * Counted, not timed. The first version of this test asserted the wall clock and a
   * mutant that re-ran the engine for every cell SURVIVED it: eighty model runs still
   * finish inside a generous threshold on an idle machine, so the assertion could not fail
   * for the reason it was written. Counting the calls measures the property itself.
   */
  it('runs the engine once per row however many columns there are', async () => {
    const ran = { count: 0 };
    vi.resetModules();
    vi.doMock('../../engine/model', async () => {
      const actual = await vi.importActual<typeof import('../../engine/model.js')>('../../engine/model');
      return {
        ...actual,
        runModel: (...args: Parameters<typeof actual.runModel>) => {
          ran.count += 1;
          return actual.runModel(...args);
        },
      };
    });
    const { buildMatrix: counted } = await import('../matrix.js');

    const many: MatrixColumn[] = Array.from({ length: 40 }, (_, i) => ({
      id: `c${i}`,
      question: `Question ${i}`,
      source: 'model' as const,
      path: 'projectIrrWithTvPct',
      format: 'percent' as const,
    }));
    const m = counted(rows, many);

    expect(m.cells).toHaveLength(rows.length * many.length);
    expect(ran.count).toBe(rows.length);
    expect(new Set(m.cells.map((c) => c.text)).size).toBe(rows.length);
    vi.doUnmock('../../engine/model');
    vi.resetModules();
  });
});
