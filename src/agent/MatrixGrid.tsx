import { useMemo, useState } from 'react';
import { buildMatrix, cellAt, OPENING_COLUMNS, type MatrixColumn, type MatrixRow } from './matrix.js';

/**
 * The grid, on screen: a row per case, a column per question, a cited answer per cell.
 *
 * Read across for one case, down for one question. That is the whole interaction, and the
 * layout exists to serve it: the row label and the header stay put while the body scrolls,
 * because a figure you cannot attribute to a row and a question is not an answer.
 *
 * **Every cell is a button.** Not decoration — the citation is the point of the format, and
 * a grid whose cells cannot be opened is a table. Selecting a cell shows what it cites: the
 * question as asked, the case it was asked of, the value, and the path it was read from, so
 * a reader lands on the arithmetic rather than on a sentence about it.
 *
 * An empty cell is a button too, and says which kind of empty it is — not computed, not
 * assessed, or no such figure. Those are three different facts and a grid that showed them
 * all as blank would let the format do the lying.
 */

export interface MatrixGridProps {
  rows: readonly MatrixRow[];
  columns?: readonly MatrixColumn[];
  onClose?: () => void;
}

export function MatrixGrid({ rows, columns = OPENING_COLUMNS, onClose }: MatrixGridProps) {
  // Rebuilt only when the cases or the questions change: the engine runs once per row and
  // a grid is re-rendered far more often than it is re-asked.
  const matrix = useMemo(() => buildMatrix(rows, columns), [rows, columns]);
  const [picked, setPicked] = useState<{ row: string; column: string } | null>(null);

  const cell = picked ? cellAt(matrix, picked.row, picked.column) : null;
  const column = picked ? columns.find((c) => c.id === picked.column) ?? null : null;
  const row = picked ? rows.find((r) => r.id === picked.row) ?? null : null;

  return (
    <div className="matrixOverlay" role="dialog" aria-modal="true" aria-label="The grid">
      <div className="matrixHead">
        <div>
          <h2>The grid</h2>
          <p className="matrixLede">
            A case to a row, a question to a column. Every answer points at the figure it
            came from — open a cell to see which, and nothing can be shown that was not
            computed for that case.
          </p>
        </div>
        {onClose ? (
          <button type="button" className="outlineButton" onClick={onClose}>
            Close
          </button>
        ) : null}
      </div>

      <div className="matrixScroll">
        <table className="matrixTable">
          <thead>
            <tr>
              <th scope="col" className="matrixCorner" />
              {columns.map((c) => (
                <th key={c.id} scope="col">
                  {c.question}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id}>
                <th scope="row">{r.label}</th>
                {columns.map((c) => {
                  const x = cellAt(matrix, r.id, c.id);
                  const on = picked?.row === r.id && picked?.column === c.id;
                  return (
                    <td key={c.id} className={x?.status ? `is-${x.status}` : undefined}>
                      <button
                        type="button"
                        className={on ? 'matrixCell is-on' : 'matrixCell'}
                        onClick={() => setPicked({ row: r.id, column: c.id })}
                        aria-label={`${c.question} — ${r.label}`}
                      >
                        {x?.text ?? <span className="matrixEmpty">not stated</span>}
                      </button>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/*
        The citation. Present whether or not the cell has an answer, because "why is this
        empty" is the question a reader asks first and the one a blank cell refuses to
        answer.
      */}
      <aside className="matrixCite" aria-live="polite">
        {cell && column && row ? (
          <>
            <b>{column.question}</b>
            <small>{row.label}</small>
            {cell.text ? <p className="matrixCiteValue">{cell.text}</p> : <p className="matrixCiteWhy">{cell.why}</p>}
            {cell.cite ? (
              <small className="matrixCitePath">
                Read from <code>{cell.cite.call}</code> at <code>{cell.cite.path}</code>
              </small>
            ) : (
              <small className="matrixCitePath">Nothing to cite: the engine has no such figure.</small>
            )}
          </>
        ) : (
          <small className="matrixCiteWhy">Open a cell to see what its answer is standing on.</small>
        )}
      </aside>
    </div>
  );
}
