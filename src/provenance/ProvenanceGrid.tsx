import { useEffect, useMemo, useState } from 'react';
import type { Basis } from '../engine/provenance.js';
import { buildGrid, tallyColumn, type GridCell } from './grid.js';

interface Props {
  onClose: () => void;
}

/**
 * Every reference value, and what each one is standing on.
 *
 * An overlay rather than a stage, for the same reason Help is: this is read *while*
 * arguing about a figure, and a numbered flow with a non-stage in it stops reading as a
 * sequence.
 *
 * The grid shape is the argument. One field saying "estimate" tells a reader almost
 * nothing; a column where three of twenty-one are published and eighteen are estimates
 * tells them exactly where the model is weak, and lets them decide whether that is where
 * their deal lives. Nothing is hidden here — the count this project tracks is on screen
 * as the thing it is rather than buried in a build log.
 */
export function ProvenanceGrid({ onClose }: Props) {
  const model = useMemo(() => buildGrid(), []);
  const [selected, setSelected] = useState<GridCell | null>(null);
  const [only, setOnly] = useState<Basis | 'all'>('all');

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Escape closes the detail first, then the panel. Anything covering the screen
      // needs a way out that does not require finding a button.
      if (event.key !== 'Escape') return;
      if (selected) setSelected(null);
      else onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, selected]);

  const columns = useMemo(
    () => model.columns.map((c) => ({ ...c, tally: tallyColumn(model, c.field) })),
    [model],
  );

  const dim = (cell: GridCell): boolean => only !== 'all' && cell.entry?.basis !== only;

  return (
    <div className="provOverlay" role="dialog" aria-modal="true" aria-label="Provenance">
      <div className="provHead">
        <div>
          <h2>Where every number comes from</h2>
          <p className="provLede">
            {model.tally.total} reference values. {model.tally.published} read from a
            publication, {model.tally.derived} derived from those or from physics, and{' '}
            {model.tally.estimated} are estimates — labelled, counted, and shown here rather
            than left to be discovered.
          </p>
        </div>
        <button type="button" className="outlineButton" onClick={onClose}>
          Close
        </button>
      </div>

      <div className="provFilters">
        {(['all', 'published', 'derived', 'estimated'] as const).map((key) => (
          <button
            key={key}
            type="button"
            className={only === key ? 'provFilter is-on' : 'provFilter'}
            onClick={() => setOnly(key)}
          >
            {key === 'all' ? 'Everything' : key}
          </button>
        ))}
        {model.gaps.length > 0 ? (
          // Should never render. A cell with no provenance means the audit has a hole,
          // and that is worth shouting about rather than leaving as empty space.
          <span className="provGap">
            {model.gaps.length} cell(s) carry no provenance entry at all
          </span>
        ) : null}
      </div>

      <div className="provScroll">
        <table className="provTable">
          <thead>
            <tr>
              <th scope="col" className="provCorner">
                Region
              </th>
              {columns.map((column) => (
                <th key={column.field} scope="col">
                  <span className="provColLabel">{column.label}</span>
                  <span className="provColTally">
                    {column.tally.published > 0 ? `${column.tally.published} pub · ` : ''}
                    {column.tally.derived > 0 ? `${column.tally.derived} der · ` : ''}
                    {column.tally.estimated} est
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {model.rows.map((row) => (
              <tr key={row.regionKey}>
                <th scope="row" className="provRegion">
                  {row.regionLabel}
                  <span className="provCountry">{row.country}</span>
                </th>
                {row.cells.map((cell) => (
                  <td key={cell.id} className={dim(cell) ? 'provCell is-dim' : 'provCell'}>
                    <button
                      type="button"
                      className="provCellButton"
                      onClick={() => setSelected(cell)}
                      aria-label={`${row.regionLabel}, ${cell.field}, ${
                        cell.entry ? cell.entry.basis : 'no provenance'
                      }`}
                    >
                      {/*
                        An absent figure says so. Rendering it as a blank would read as a
                        zero to anyone scanning a column, which is the mistake this
                        project has already paid for in a tile showing 1,000,000 kW.
                      */}
                      <span className="provValue">{cell.display ?? 'unknown'}</span>
                      <BasisBadge basis={cell.entry?.basis ?? null} verified={cell.entry?.verified} />
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selected ? <CellDetail cell={selected} onBack={() => setSelected(null)} /> : null}

      <details className="provGlobals">
        <summary>
          {model.globals.length} values that belong to no region — thermal, finance,
          programme and vendor constants
        </summary>
        <ul>
          {model.globals.map((entry) => (
            <li key={entry.id}>
              <BasisBadge basis={entry.basis} verified={entry.verified} />{' '}
              <strong>{entry.label}</strong>
              <div className="provMethod">{entry.method}</div>
              <div className="provSource">
                {entry.source}
                {entry.url ? (
                  <>
                    {' · '}
                    <a href={entry.url} target="_blank" rel="noreferrer noopener">
                      {entry.url}
                    </a>
                  </>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

/**
 * The basis, as a word and a shape.
 *
 * Never colour alone. A reader who cannot distinguish the hues — or who prints the page,
 * or screenshots it into a deck — must still be able to tell a published figure from a
 * guess, so the badge carries its own text.
 */
function BasisBadge({ basis, verified }: { basis: Basis | null; verified?: boolean }) {
  if (!basis) return <span className="provBadge is-none">no entry</span>;
  const label = basis === 'estimated' ? 'estimate' : basis;
  return (
    <span className={`provBadge is-${basis}`}>
      {label}
      {basis === 'published' && !verified ? (
        // A published claim nobody has opened is the one state worse than an admitted
        // estimate, because it looks unfalsifiable. It is marked wherever it appears.
        <span className="provUnchecked" title="Claimed as published, not yet checked">
          {' '}
          unchecked
        </span>
      ) : null}
    </span>
  );
}

/** The whole entry for one cell: the figure, the basis, the method, and where to settle it. */
function CellDetail({ cell, onBack }: { cell: GridCell; onBack: () => void }) {
  const entry = cell.entry;
  return (
    <div className="provDetail">
      <div className="provDetailHead">
        <strong>{entry ? entry.label : cell.id}</strong>
        <button type="button" className="outlineButton" onClick={onBack}>
          Back to the grid
        </button>
      </div>

      <dl>
        <dt>Figure</dt>
        <dd>{cell.display ?? 'unknown — this region carries no value for it'}</dd>

        {entry ? (
          <>
            <dt>Basis</dt>
            <dd>
              <BasisBadge basis={entry.basis} verified={entry.verified} />
            </dd>

            <dt>How it was obtained</dt>
            <dd>{entry.method}</dd>

            <dt>Source</dt>
            <dd>
              {entry.source}
              {entry.url ? (
                <div>
                  <a href={entry.url} target="_blank" rel="noreferrer noopener">
                    {entry.url}
                  </a>
                </div>
              ) : null}
            </dd>

            <dt>Checked</dt>
            <dd>
              {entry.verified
                ? `Yes${entry.verifiedOn ? `, on ${entry.verifiedOn}` : ''} — somebody opened the source and saw this figure.`
                : 'No. Nobody has opened the source and seen this figure.'}
            </dd>

            {!entry.verified && entry.verifyAt ? (
              <>
                <dt>What would settle it</dt>
                <dd>{entry.verifyAt}</dd>
              </>
            ) : null}
          </>
        ) : (
          <>
            <dt>Basis</dt>
            <dd>
              No provenance entry exists for this value. That is a hole in the register, not
              a value without a source — every reference value is supposed to have one.
            </dd>
          </>
        )}

        <dt>Identifier</dt>
        <dd>
          <code>{cell.id}</code>
        </dd>
      </dl>
    </div>
  );
}
