import { runChecks } from '../engine/checks.js';
import { runModel } from '../engine/model.js';
import type { CheckResult, ModelInputs } from '../engine/types.js';
import { resolveRef, type RecordedCall, type RefFormat } from './valueRef.js';

/**
 * The matrix: one row per case, one column per question, one cited answer per cell.
 *
 * The shape is Hebbia's Matrix — subjects down the side, questions across the top, every
 * cell an answer that links to its evidence — applied to a finance model rather than to a
 * pile of documents. The difference is what a cell can cite. Hebbia's cells cite a passage
 * somebody wrote; most of the questions worth asking about a data centre have no passage,
 * because nobody has written the answer down: the minimum DSCR, the design-day shortfall
 * and the levelised cost are COMPUTED, and the only honest citation for them is the
 * computation. So a cell here cites an engine result by path, and a reader following the
 * citation arrives at the arithmetic rather than at a sentence.
 *
 * What that buys, and it is the whole reason this shape fits here: **a cell cannot hold a
 * figure nobody computed.** Every value is resolved by `resolveRef` against that row's own
 * engine result — the same resolver the agent's conclusions go through — so there is no
 * path by which a number reaches a cell except by being computed for that case. A column
 * whose path the engine does not have comes back empty, with the reason, instead of blank
 * or zero.
 *
 * Deliberately not here: asking a model anything. The model's job is to decide WHICH
 * questions are worth a column and to read a document into one; filling the cells is
 * arithmetic and belongs to the engine. Keeping the fill deterministic is what lets a
 * whole grid be recomputed on a changed assumption without re-reasoning any of it.
 */

/** Where a column's answers come from. */
export type MatrixSource =
  /** A figure in the engine's result, by dotted path. */
  | 'model'
  /** A design check, by its id: the status and what it says. */
  | 'checks';

export interface MatrixColumn {
  id: string;
  /** The question, as a person would ask it. This is what the header says. */
  question: string;
  source: MatrixSource;
  /** For `model`, the dotted path. For `checks`, the check's id. */
  path: string;
  format?: RefFormat;
  /** Written after the figure, where the path alone does not say what it is in. */
  unit?: string;
}

export interface MatrixRow {
  id: string;
  /** What this row is: a case name, a scenario, a region. */
  label: string;
  inputs: ModelInputs;
}

export interface MatrixCell {
  row: string;
  column: string;
  /** The answer as it reads. Null when there is none — which is not the same as zero. */
  text: string | null;
  /**
   * What the answer is citing, so a reader can open it.
   *
   * Always present when `text` is: a cell with an answer and no citation is the thing this
   * design exists to make impossible.
   */
  cite: { call: string; path: string } | null;
  /** Why the cell is empty, when it is. Shown rather than left blank. */
  why: string | null;
  /** For a check column: how it came out, so the grid can colour it. */
  status?: CheckResult['status'];
}

export interface Matrix {
  columns: readonly MatrixColumn[];
  rows: readonly MatrixRow[];
  /** Row-major, one per row × column. */
  cells: readonly MatrixCell[];
}

/** The cell at a row and column, for a reader that wants one. */
export function cellAt(m: Matrix, row: string, column: string): MatrixCell | null {
  return m.cells.find((c) => c.row === row && c.column === column) ?? null;
}

/**
 * Run every row once and answer every column from that run.
 *
 * Once per row, not once per cell: the engine is deterministic, so a hundred questions
 * about one case are a hundred reads of one result. A grid that re-ran the model per cell
 * would be the same numbers computed a hundred times, and slow enough that nobody would
 * put a hundred questions on it.
 */
export function buildMatrix(rows: readonly MatrixRow[], columns: readonly MatrixColumn[]): Matrix {
  const cells: MatrixCell[] = [];

  for (const row of rows) {
    const results = runModel(row.inputs);
    const checks = runChecks(row.inputs, results);
    const calls: RecordedCall[] = [
      { id: 'model', tool: 'run_model', result: results },
      { id: 'checks', tool: 'run_checks', result: { checks } },
    ];

    for (const column of columns) {
      cells.push(
        column.source === 'checks'
          ? checkCell(row.id, column, checks)
          : figureCell(row.id, column, calls),
      );
    }
  }

  return { columns, rows, cells };
}

function figureCell(row: string, column: MatrixColumn, calls: readonly RecordedCall[]): MatrixCell {
  const resolved = resolveRef({ call: 'model', path: column.path, format: column.format, unit: column.unit }, calls);
  if (!resolved.ok) {
    return { row, column: column.id, text: null, cite: null, why: `The engine has no ${column.path} for this case.` };
  }
  /*
   * A null value is unknown, and says so. The engine returns null for a figure it could
   * not strike — a levelised cost with no tariff entered, an IRR on a case with no cash
   * flows — and rendering that as a dash or a zero is the mistake this repository has
   * made in three places and fixed in three places.
   */
  if (resolved.value === null) {
    return {
      row,
      column: column.id,
      text: null,
      cite: { call: 'model', path: column.path },
      why: 'Not computed for this case: the inputs it needs are not there.',
    };
  }
  return { row, column: column.id, text: resolved.rendered, cite: { call: 'model', path: column.path }, why: null };
}

function checkCell(row: string, column: MatrixColumn, checks: readonly CheckResult[]): MatrixCell {
  const check = checks.find((c) => c.id === column.path);
  if (!check) {
    /*
     * A check that is absent is not a check that passed. The engine withholds several on a
     * case they cannot speak about — a PUE band on loops nobody entered, a design-day
     * margin on a case with no plant — and a grid that printed those as a pass would be
     * stating the opposite of what the engine decided.
     */
    return {
      row,
      column: column.id,
      text: null,
      cite: null,
      why: 'Not assessed for this case: the engine withholds this check when the inputs it needs are absent.',
    };
  }
  return {
    row,
    column: column.id,
    text: `${check.status} — ${check.value}`,
    cite: { call: 'checks', path: `checks.${column.path}` },
    why: null,
    status: check.status,
  };
}

/**
 * A starting set of columns: what a lender asks on the first pass.
 *
 * Not a fixed menu — a column is three fields and the point of the grid is that anybody can
 * add one. These are here so an empty matrix is useful before anybody has, and because a
 * default that is somebody's real first five questions is worth more than a blank page.
 */
export const OPENING_COLUMNS: readonly MatrixColumn[] = Object.freeze([
  { id: 'irr', question: 'What does the project return?', source: 'model', path: 'projectIrrWithTvPct', format: 'percent' },
  { id: 'dscr', question: 'What is the tightest year on cover?', source: 'model', path: 'minDscr', format: 'ratio' },
  { id: 'npv', question: 'What is it worth today?', source: 'model', path: 'projectNpv', format: 'usd' },
  { id: 'cover', question: 'Does it clear its covenant?', source: 'checks', path: 'dscr-covenant' },
  { id: 'plant', question: 'Does the plant carry the design day?', source: 'checks', path: 'plant-carries-design-day' },
]);
