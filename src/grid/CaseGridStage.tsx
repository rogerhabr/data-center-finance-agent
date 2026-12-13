import { useDeferredValue, useMemo, useState } from 'react';
import { since } from '../collab.js';
import { recordEntry } from '../engine/ledger.js';
import type { Basis } from '../engine/provenance.js';
import type { LedgerAgent, LedgerEntry, ModelInputs, ModelResults } from '../engine/types.js';
import { num, pct, ratio, usd } from '../format.js';
import type { Patch } from '../stages/types.js';
import { buildCaseGrid, fieldPaths, type CellState, type GridRow } from './model.js';
import { PROBES, measureMoves, readProbes, type Move, type OutputProbe } from './moves.js';

interface Props {
  inputs: ModelInputs;
  /** The engine's run on `inputs`, so the strip at the top recomputes with every cell. */
  results: ModelResults;
  patch: Patch;
  /** Where the documents are listed and read; the document cell sends the reader there. */
  onOpenDocuments: () => void;
}

/**
 * The case as a grid: every input down the page, and beside each one what it is standing
 * on — its basis, its source, the document that would settle it and who wrote it.
 *
 * The forms stay. They are the right place to work one discipline through; this is the
 * place to see the whole case at once and find the figures that will not survive a
 * reviewer. A cell edits in place through the same `patch` a form uses, so a value typed
 * here is a hand edit like any other and the ledger says so. The basis and source are
 * edited here too, because they are the person's to state: a figure they typed from a
 * schedule on their desk is published to them, and the grid is where they say so.
 */
const STATE_COPY: Record<CellState, { label: string; blurb: string }> = {
  published: { label: 'Published', blurb: 'Read from a source, with the quote' },
  derived: { label: 'Derived', blurb: 'Computed from published values or physics' },
  estimated: { label: 'Estimated', blurb: 'Nobody has published it. Replace it' },
  unrecorded: { label: 'Unrecorded', blurb: 'No record of where it came from' },
};

const AGENT_COPY: Record<LedgerAgent, string> = {
  populate: 'the populator',
  extract: 'the extractor',
  dictated: 'dictated',
  hand: 'by hand',
  reference: 'the reference',
  knowledge: 'the knowledge base',
};

/**
 * Who wrote a figure, in words. Cases saved before an agent value was retired can still
 * carry it; the only one ever retired named figures dictated by voice, so any value outside
 * the list reads as dictated rather than as nothing.
 */
export function agentCopy(agent: string): string {
  return (AGENT_COPY as Record<string, string>)[agent] ?? AGENT_COPY.dictated;
}

/** A probe's reading, written for the strip and the moves cell. Null is the word, never a nought. */
function probeText(probe: OutputProbe, value: number | null): string {
  if (value === null || !Number.isFinite(value)) return 'unknown';
  switch (probe.format) {
    case 'usd': return usd(value);
    case 'usdPerMw': return `${usd(value)}/MW`;
    case 'mw': return `${num(value, 2)} MW`;
    case 'ratio': return ratio(value);
    case 'pct': return pct(value);
    case 'usdPerKwMonth': return `$${num(value, 0)}/kW·mo`;
    case 'litres': return `${num(value, 2)} L/kWh`;
    case 'tons': return `${num(value, 0)} tons`;
    case 'count': return num(value, 0);
  }
}

export function CaseGridStage({ inputs, results, patch, onOpenDocuments }: Props) {
  const grid = useMemo(() => buildCaseGrid(inputs), [inputs]);
  const readings = useMemo(() => readProbes(results), [results]);
  /*
   * What each field moves, measured by running the engine once per field. About half a
   * second for the whole case, so it runs on the deferred inputs: the cell the person
   * just edited paints first, and the moves column catches up a beat later.
   */
  const deferred = useDeferredValue(inputs);
  const moves = useMemo(() => measureMoves(deferred, fieldPaths(deferred)), [deferred]);
  const [only, setOnly] = useState<CellState | 'all'>('all');
  const [find, setFind] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  const needle = find.trim().toLowerCase();
  const shows = (row: GridRow) =>
    (only === 'all' || row.state === only) &&
    (needle === '' || row.label.toLowerCase().includes(needle) || row.path.toLowerCase().includes(needle));

  const writeValue = (row: GridRow, raw: string | boolean) => {
    let value: unknown = raw;
    if (row.kind === 'number') {
      const n = Number(raw);
      if (!Number.isFinite(n)) return;
      value = n;
    }
    if (value === row.value) return;
    patch(row.section as never, row.key as never, value as never);
  };

  /*
   * The person's own statement of basis and source. Recorded as a hand entry — it is
   * their claim, not a document's — and a basis of published without a source is
   * refused, because that is the unfalsifiable citation the rules forbid.
   */
  const writeStanding = (row: GridRow, basis: Basis, source: string) => {
    const prior = row.entry;
    const entry: LedgerEntry = {
      ...(prior ?? {}),
      basis,
      source: source.trim(),
      agent: 'hand',
      at: new Date().toISOString(),
    };
    patch('ledger', 'entries', recordEntry(inputs.ledger, row.path, entry).entries);
  };

  const recorded = grid.rows.length - grid.tally.unrecorded;

  return (
    <section className="formSection caseGrid">
      <h2>Case grid</h2>
      <div className="deliveryIntro">
        <p>
          Every input on the case, in the order a greenfield project decides them, with what each
          one is standing on beside it. {recorded} of {grid.rows.length} carry a record of where they
          came from. Edit a value here and it is a hand edit like any other; state a source and the
          basis is yours to raise.
        </p>
      </div>

      <ul className="caseGridStrip" aria-label="The case as it stands">
        {PROBES.map((p) => (
          <li key={p.key} data-probe={p.key}>
            <span>{p.label}</span>
            <b>{probeText(p, readings[p.key])}</b>
          </li>
        ))}
      </ul>

      <div className="caseGridBar">
        <div className="caseGridFilters" role="group" aria-label="Show only">
          <button type="button" className={only === 'all' ? 'caseGridFilter is-on' : 'caseGridFilter'} onClick={() => setOnly('all')}>
            All <em>{grid.rows.length}</em>
          </button>
          {(['published', 'derived', 'estimated', 'unrecorded'] as const).map((state) => (
            <button
              key={state}
              type="button"
              className={`caseGridFilter is-${state}${only === state ? ' is-on' : ''}`}
              title={STATE_COPY[state].blurb}
              onClick={() => setOnly(only === state ? 'all' : state)}
            >
              {STATE_COPY[state].label} <em>{grid.tally[state]}</em>
            </button>
          ))}
        </div>
        <label className="caseGridFind">
          <span>Find a field</span>
          <input type="search" value={find} placeholder="tariff, gearing, PUE…" onChange={(e) => setFind(e.target.value)} />
        </label>
      </div>

      {grid.unnamed.length > 0 ? (
        // Should never render: the test forbids an unnamed field. Shown rather than hidden.
        <p className="caseGridGap">{grid.unnamed.length} field(s) have no name in either registry: {grid.unnamed.join(', ')}</p>
      ) : null}

      <div className="caseGridScroll">
        <table className="caseGridTable">
          <thead>
            <tr>
              <th scope="col">Field</th>
              <th scope="col" className="num">Value</th>
              <th scope="col">Basis</th>
              <th scope="col">Source</th>
              <th scope="col">Document</th>
              <th scope="col">Written by</th>
              <th scope="col">Moves</th>
            </tr>
          </thead>
          {grid.groups.map((group) => {
            const rows = group.rows.filter(shows);
            if (rows.length === 0) return null;
            return (
              <tbody key={group.id}>
                <tr className="caseGridGroup">
                  <th scope="rowgroup" colSpan={7}>
                    {group.label} <em>{rows.length === group.rows.length ? group.rows.length : `${rows.length} of ${group.rows.length}`}</em>
                  </th>
                </tr>
                {rows.map((row) => (
                  <GridRowView
                    key={row.path}
                    row={row}
                    open={open === row.path}
                    onToggle={() => setOpen(open === row.path ? null : row.path)}
                    onValue={(v) => writeValue(row, v)}
                    onStanding={(basis, source) => writeStanding(row, basis, source)}
                    onOpenDocuments={onOpenDocuments}
                    move={moves[row.path]}
                  />
                ))}
              </tbody>
            );
          })}
        </table>
      </div>
    </section>
  );
}

interface RowProps {
  row: GridRow;
  open: boolean;
  onToggle: () => void;
  onValue: (raw: string | boolean) => void;
  onStanding: (basis: Basis, source: string) => void;
  onOpenDocuments: () => void;
  move: Move | undefined;
}

function GridRowView({ row, open, onToggle, onValue, onStanding, onOpenDocuments, move }: RowProps) {
  const doc = row.documents[0];
  return (
    <>
      <tr className={`caseGridRow is-${row.state}${open ? ' is-open' : ''}`}>
        <th scope="row">
          <b>{row.label}</b>
          {row.unit ? <small>{row.unit}</small> : null}
        </th>
        <td className="num">
          <ValueCell row={row} onValue={onValue} />
        </td>
        <td>
          <button type="button" className={`basisChip is-${row.state} caseGridBasis`} onClick={onToggle} aria-expanded={open} aria-label={`${row.label}: ${STATE_COPY[row.state].label}. Edit the basis and source`}>
            {STATE_COPY[row.state].label}
          </button>
        </td>
        <td className="caseGridSource">
          <small title={row.standing}>{row.standing}</small>
        </td>
        <td>
          {doc ? (
            <button type="button" className="caseGridDoc" onClick={onOpenDocuments} title={`${doc.name} — ${doc.status}. Open the documents list.`}>
              <span className={`basisChip is-${doc.status === 'missing' ? 'estimated' : 'published'}`}>{doc.status}</span>
              <small>{doc.name}</small>
            </button>
          ) : (
            <small className="caseGridNone">No document settles this</small>
          )}
        </td>
        <td>
          {row.entry ? (
            <small>
              {agentCopy(row.entry.agent)}
              <br />
              {since(row.entry.at)}
            </small>
          ) : row.state === 'derived' ? (
            <small>the engine</small>
          ) : (
            <small className="caseGridNone">nobody recorded</small>
          )}
        </td>
        <td className="caseGridMoves">
          <MovesCell move={move} />
        </td>
      </tr>
      {open ? (
        <tr className="caseGridEdit">
          <td colSpan={7}>
            <StandingEditor row={row} onSave={onStanding} onClose={onToggle} />
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * What the field moves, as measured: the outputs that changed when the engine was run
 * with the field nudged. "Nothing" is a measurement; "not measured" says why.
 */
function MovesCell({ move }: { move: Move | undefined }) {
  if (!move) return <small className="caseGridNone">measuring…</small>;
  if (!move.measured) return <small className="caseGridNone" title={move.why}>not measured</small>;
  if (move.moved.length === 0) return <small className="caseGridNone" title={`Nudged ${String(move.step?.from)} → ${String(move.step?.to)}: none of the watched outputs changed.`}>nothing watched</small>;
  const detail = move.moved
    .map((m) => `${m.label}: ${probeText(PROBES.find((p) => p.key === m.key)!, m.from)} → ${probeText(PROBES.find((p) => p.key === m.key)!, m.to)}`)
    .join('\n');
  return (
    <small title={`Nudged ${String(move.step?.from)} → ${String(move.step?.to)}.\n${detail}`}>
      {move.moved.map((m) => m.label).join(', ')}
    </small>
  );
}

/**
 * The value, editable in place by its kind. A number or text commits on blur or Enter so
 * one edit is one ledger entry rather than one per keystroke; a choice commits at once.
 */
function ValueCell({ row, onValue }: { row: GridRow; onValue: (raw: string | boolean) => void }) {
  const id = `cell-${row.path.replace('.', '-')}`;
  if (row.kind === 'option' && row.options) {
    return (
      <select id={id} aria-label={row.label} value={String(row.value ?? '')} onChange={(e) => onValue(e.target.value)}>
        {row.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  if (row.kind === 'flag') {
    return (
      <label className="caseGridFlag">
        <input type="checkbox" checked={Boolean(row.value)} aria-label={row.label} onChange={(e) => onValue(e.target.checked)} />
        <span>{row.display}</span>
      </label>
    );
  }
  if (row.kind === 'number' || row.kind === 'text') {
    return (
      <input
        id={id}
        key={`${row.path}:${String(row.value)}`}
        type={row.kind === 'number' ? 'number' : 'text'}
        step="any"
        aria-label={row.label}
        defaultValue={row.kind === 'number' ? String(row.value) : String(row.value ?? '')}
        onBlur={(e) => onValue(e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') e.currentTarget.blur();
        }}
      />
    );
  }
  return <span>{row.display ?? 'unknown'}</span>;
}

function StandingEditor({ row, onSave, onClose }: { row: GridRow; onSave: (basis: Basis, source: string) => void; onClose: () => void }) {
  const [basis, setBasis] = useState<Basis>(row.entry?.basis ?? 'estimated');
  const [source, setSource] = useState(row.entry?.source ?? '');
  const needsSource = basis !== 'estimated' && source.trim() === '';
  return (
    <div className="caseGridStanding">
      <p>
        <b>{row.label}</b> — {STATE_COPY[row.state].blurb}.
        {row.entry?.quote ? (
          <>
            {' '}
            Quoted: “{row.entry.quote}”{row.entry.page !== undefined ? `, page ${row.entry.page}` : ''}.
          </>
        ) : null}
      </p>
      <label className="field">
        <span>Basis</span>
        <select value={basis} onChange={(e) => setBasis(e.target.value as Basis)}>
          <option value="published">Published — read from a source</option>
          <option value="derived">Derived — computed from published values or physics</option>
          <option value="estimated">Estimated — nobody publishes it</option>
        </select>
      </label>
      <label className="field">
        <span>Source</span>
        <input type="text" value={source} placeholder="The publication, document and page, or the derivation" onChange={(e) => setSource(e.target.value)} />
        {needsSource ? <small>A basis above an estimate needs a source a reviewer can open. Without one it stays an estimate.</small> : null}
      </label>
      <div className="caseGridStandingActions">
        <button type="button" className="populateApply" disabled={needsSource} onClick={() => { onSave(basis, source); onClose(); }}>
          Record
        </button>
        <button type="button" className="outlineButton" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}
