import { useState } from 'react';
import { auditRemoteModel, type ModelAudit } from '../remote';

/**
 * Independent review of the saved case: integrity identities proven to the
 * cent, then a Claude review under the audit-xls method. Reads the last save,
 * not the screen, so the report always names numbers that exist in history.
 */
export function AuditPanel({ modelId, dirty }: { modelId: string; dirty: boolean }) {
  const [audit, setAudit] = useState<ModelAudit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = () => {
    setBusy(true);
    setError(null);
    void auditRemoteModel(modelId).then((outcome) => {
      setBusy(false);
      if (outcome.ok && outcome.data) setAudit(outcome.data);
      else setError(outcome.error ?? 'The audit did not complete.');
    });
  };

  const tone = (s: string) =>
    s === 'critical' || s === 'fail' ? 'red' : s === 'warning' || s === 'warn' ? 'amber' : '';

  return (
    <section className="modelChecks">
      <h2>Independent audit</h2>
      <div>
        <span>
          Integrity identities on the saved case, then a model review by Claude against the audit-xls
          checklist.{dirty ? ' Unsaved edits are not included — save first.' : ''}
        </span>
        <b>
          <button type="button" onClick={run} disabled={busy}>
            {busy ? 'Auditing…' : audit ? 'Run again' : 'Run audit'}
          </button>
        </b>
        <small>{error ?? (audit ? `${audit.model} · version ${audit.versionId}` : 'Takes up to a minute.')}</small>
      </div>
      {audit ? (
        <>
          <div>
            <span>Overall</span>
            <b className={audit.report.overall === 'major issues' ? 'red' : audit.report.overall === 'minor issues' ? 'amber' : ''}>
              {audit.report.overall.toUpperCase()}
            </b>
            <small>{audit.report.summary}</small>
          </div>
          {audit.integrity.map((c) => (
            <div key={c.id}>
              <span>{c.label}</span>
              <b className={tone(c.status)}>{c.status === 'pass' ? 'PASS' : c.status === 'warn' ? 'REVIEW' : 'FAIL'}</b>
              <small>{c.detail}</small>
            </div>
          ))}
          {audit.report.findings.map((f, i) => (
            <div key={i}>
              <span>
                {f.location} · {f.category}
              </span>
              <b className={tone(f.severity)}>{f.severity.toUpperCase()}</b>
              <small>
                {f.issue} <em>Fix: {f.suggestedFix}</em>
              </small>
            </div>
          ))}
        </>
      ) : null}
    </section>
  );
}
