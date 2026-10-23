import { useState } from 'react';
import {
  connectorsEnabled,
  describeConnector,
  DISABLED_REASON,
  importFromP6,
  importFromProcore,
  p6Status,
  procoreStatus,
  type ConnectorProject,
  type ConnectorState,
  type ProcoreImport,
} from '../connectors.js';
import type { ProgrammeSnapshot } from '../pmo/programme.js';

/**
 * The P6 and Procore rows on the delivery section.
 *
 * Each one is idle until asked. Neither connects on mount: a status check is a
 * round trip to somebody else's enterprise server, and doing it every time this
 * section renders would put load on a system this tool does not own.
 *
 * What the panel will not do is imply a connection it does not have. Every state
 * it can be in comes from `describeConnector`, which is tested — a deployment
 * with no credentials names the variables it wants, a build with no sign-in says
 * that is why, and a connection that can see no projects does not get to read as
 * a working one.
 */

function money(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${Math.round(abs / 1e3).toLocaleString('en-US')}k`;
  return `${sign}$${Math.round(abs)}`;
}

function ProjectPicker({
  projects,
  value,
  onChange,
  onImport,
  busy,
  label,
}: {
  projects: ConnectorProject[];
  value: string;
  onChange: (v: string) => void;
  onImport: () => void;
  busy: boolean;
  label: string;
}) {
  if (projects.length === 0) return null;
  return (
    <div className="connectorPick">
      <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={`${label} project`}>
        <option value="">Choose a project…</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.code ? `${p.code} — ` : ''}
            {p.name}
          </option>
        ))}
      </select>
      <button type="button" className="outlineButton" disabled={!value || busy} onClick={onImport}>
        {busy ? 'Importing…' : 'Import'}
      </button>
    </div>
  );
}

/** One connector row: the blurb, the status, the control, the outcome. */
function ConnectorRow({
  title,
  blurb,
  state,
  busy,
  message,
  onConnect,
  control,
  outcome,
}: {
  title: string;
  blurb: string;
  state: ConnectorState | null;
  busy: boolean;
  message: string | null;
  onConnect: () => void;
  /** The project picker, directly under the button that produced it. */
  control?: React.ReactNode;
  /** Anything the import produced, below the line that reports it. */
  outcome?: React.ReactNode;
}) {
  const shown = describeConnector(connectorsEnabled ? state : { status: 'unavailable', reason: DISABLED_REASON }, busy);
  return (
    <div>
      <b>{title}</b>
      <small>{blurb}</small>
      <em className={`is-${shown.tone}`}>{shown.headline}</em>
      {shown.detail ? <small className="connectorNote">{shown.detail}</small> : null}
      {connectorsEnabled ? (
        <>
          <button type="button" className="outlineButton" disabled={busy} onClick={onConnect}>
            {state === null ? 'Connect' : 'Refresh'}
          </button>
          {control}
          {/* The outcome line goes above what the import produced, not below it,
              so a partial import is read before its own numbers are. */}
          {message ? <small className="connectorNote">{message}</small> : null}
          {outcome}
        </>
      ) : null}
    </div>
  );
}

interface Props {
  onProgramme: (programme: ProgrammeSnapshot) => void;
  /** What this model thinks is committed, for the Procore reconciliation. */
  modelCommitted: number;
}

export function ConnectorPanel({ onProgramme, modelCommitted }: Props) {
  const [p6, setP6] = useState<ConnectorState | null>(null);
  const [p6Busy, setP6Busy] = useState(false);
  const [p6Project, setP6Project] = useState('');
  const [p6Message, setP6Message] = useState<string | null>(null);

  const [procore, setProcore] = useState<ConnectorState | null>(null);
  const [procoreBusy, setProcoreBusy] = useState(false);
  const [procoreProject, setProcoreProject] = useState('');
  const [procoreMessage, setProcoreMessage] = useState<string | null>(null);
  const [imported, setImported] = useState<ProcoreImport | null>(null);

  const connectP6 = async () => {
    setP6Busy(true);
    setP6Message(null);
    setP6(await p6Status());
    setP6Busy(false);
  };

  const pullP6 = async () => {
    setP6Busy(true);
    setP6Message(null);
    const result = await importFromP6(p6Project);
    setP6Busy(false);
    if (!result.ok) {
      setP6Message(result.reason);
      return;
    }
    onProgramme(result.programme);
    setP6Message(
      `Imported ${result.programme.activityCount.toLocaleString('en-US')} activities from ${result.programme.projectName}. ` +
        'Every order-by date below now runs off this schedule.',
    );
  };

  const connectProcore = async () => {
    setProcoreBusy(true);
    setProcoreMessage(null);
    setProcore(await procoreStatus());
    setProcoreBusy(false);
  };

  const pullProcore = async () => {
    setProcoreBusy(true);
    setProcoreMessage(null);
    const name =
      (procore?.status === 'ready' ? procore.projects.find((p) => p.id === procoreProject)?.name : '') ||
      'Procore project';
    const result = await importFromProcore(procoreProject, name);
    setProcoreBusy(false);
    if (!result.ok) {
      setProcoreMessage(result.reason);
      return;
    }
    setImported(result.data);
    // The schedule is only adopted if one came back; the commitments stand on
    // their own as the reconciliation below.
    if (result.data.programme) onProgramme(result.data.programme);
    setProcoreMessage(result.data.summary);
  };

  const committed = imported?.committed ?? null;
  const gap = committed ? committed.committedUsd - modelCommitted : 0;

  return (
    <div className="connectorRows">
      <ConnectorRow
        title="Primavera P6 EPPM"
        blurb="Reads the live schedule over the EPPM REST API instead of a file, so this section never goes stale. The server holds the URL and the service account; the browser never sees either."
        state={p6}
        busy={p6Busy}
        message={p6Message}
        onConnect={connectP6}
        control={
          p6?.status === 'ready' ? (
            <ProjectPicker
              label="P6"
              projects={p6.projects}
              value={p6Project}
              onChange={setP6Project}
              onImport={pullP6}
              busy={p6Busy}
            />
          ) : null
        }
      />

      <ConnectorRow
        title="Procore"
        blurb="Pulls the site schedule and the committed contracts — purchase orders and subcontracts with their approved change orders — so the committed column is the one the project accountant sees rather than the one somebody remembered to tick here."
        state={procore}
        busy={procoreBusy}
        message={procoreMessage}
        onConnect={connectProcore}
        control={
          procore?.status === 'ready' ? (
            <ProjectPicker
              label="Procore"
              projects={procore.projects}
              value={procoreProject}
              onChange={setProcoreProject}
              onImport={pullProcore}
              busy={procoreBusy}
            />
          ) : null
        }
        outcome={
          committed ? (
            <div className="connectorReconcile">
              <div>
                <span>EXECUTED IN PROCORE</span>
                <b>{money(committed.committedUsd)}</b>
                <small>
                  {committed.contracts.filter((c) => c.executed).length}{' '}
                  {committed.contracts.filter((c) => c.executed).length === 1
                    ? 'contract'
                    : 'contracts'}
                  {committed.changeOrdersUsd > 0
                    ? `, including ${money(committed.changeOrdersUsd)} of approved changes`
                    : ''}
                </small>
              </div>
              <div>
                <span>COMMITTED IN THIS MODEL</span>
                <b>{money(modelCommitted)}</b>
                <small>Awarded packages on the BOQ below</small>
              </div>
              <div className={gap > 0 ? 'is-over' : gap < 0 ? 'is-under' : ''}>
                <span>UNRECONCILED</span>
                <b>{money(gap)}</b>
                <small>
                  {gap > 0
                    ? 'Procore holds signed contracts this model has not marked awarded.'
                    : gap < 0
                      ? 'This model shows packages awarded that Procore has no executed contract for.'
                      : 'The two agree.'}
                </small>
              </div>
              {committed.includingDraftUsd > committed.committedUsd ? (
                <div>
                  <span>DRAFT, NOT COUNTED</span>
                  <b>{money(committed.includingDraftUsd - committed.committedUsd)}</b>
                  <small>
                    Commitments in Procore that are not executed. A draft contract is a negotiation, so
                    it is kept out of the committed figure.
                  </small>
                </div>
              ) : null}
            </div>
          ) : null
        }
      />
    </div>
  );
}
