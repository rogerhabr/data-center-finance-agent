import { useEffect, useState } from 'react';
import { auditRemoteModel, listAudits, triageFinding, type ModelAudit, type TriageVerdict } from '../remote.js';

/**
 * Independent review of the saved case: integrity identities proven to the
 * cent, then a Claude review under the audit-xls method. Reads the last save,
 * not the screen, so the report always names numbers that exist in history.
 *
 * Opens on the latest audit already on file — the nightly run audits every
 * saved case, so most of the time there is one without anyone clicking. Each
 * finding can be confirmed or dismissed: confirmed findings become regression
 * cases for the audit evaluation, and dismissals are the measured false-alarm
 * rate of the reviewer on real cases. A finding nobody triages is a finding
 * nobody acted on.
 */
export function AuditPanel({ modelId, dirty }: { modelId: string; dirty: boolean }) {
  const [audit, setAudit] = useState<ModelAudit | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** null until the server has said; the button only shows once it says yes. */
  const [configured, setConfigured] = useState<boolean | null>(null);

  useEffect(() => {
    let live = true;
    void listAudits(modelId).then((outcome) => {
      if (!live || !outcome.ok || !outcome.data) return;
      setConfigured(outcome.data.configured);
      if (outcome.data.audits.length) setAudit(outcome.data.audits[0]);
    });
    return () => {
      live = false;
    };
  }, [modelId]);

  const run = () => {
    setBusy(true);
    setError(null);
    void auditRemoteModel(modelId).then((outcome) => {
      setBusy(false);
      if (outcome.ok && outcome.data) setAudit({ ...outcome.data, source: 'manual', triage: {} });
      else setError(outcome.error ?? 'The audit did not complete.');
    });
  };

  const judge = (index: number, verdict: TriageVerdict | null) => {
    if (!audit) return;
    void triageFinding(modelId, audit.auditId, index, verdict).then((outcome) => {
      if (outcome.ok && outcome.data) setAudit({ ...audit, triage: outcome.data });
      else setError(outcome.error ?? 'The verdict was not saved.');
    });
  };

  const tone = (s: string) =>
    s === 'critical' || s === 'fail' ? 'red' : s === 'warning' || s === 'warn' ? 'amber' : '';

  /*
   * A check that could not be tested is neither green nor red. The ternary below used to
   * end in FAIL, so the fourth status would have read as a failure — the same false
   * statement as the pass it replaced, pointing the other way.
   */
  const verdict = (s: string) =>
    s === 'pass' ? 'PASS' : s === 'warn' ? 'REVIEW' : s === 'untestable' ? 'NOT TESTED' : 'FAIL';

  return (
    <section className="modelChecks">
      <h2>Independent audit</h2>
      <div>
        {configured === false ? (
          <span>
            In-app audits are off on this deployment. To audit this case, download its case file from the
            Excel model stage and ask Claude Code to "audit model {'<name>'}" — same rubric, run locally.
          </span>
        ) : (
          <span>
            Integrity identities on the saved case, then a model review by Claude against the audit-xls
            checklist. Every saved case is also audited overnight.{dirty ? ' Unsaved edits are not included — save first.' : ''}
          </span>
        )}
        <b>
          {configured ? (
            <button type="button" onClick={run} disabled={busy}>
              {busy ? 'Auditing…' : audit ? 'Run again' : 'Run audit'}
            </button>
          ) : null}
        </b>
        <small>
          {error ??
            (audit
              ? `${audit.source === 'nightly' ? 'Nightly' : 'Requested'} · ${new Date(audit.createdAt).toLocaleString()} · ${audit.model} · version ${audit.versionId}`
              : configured
                ? 'Takes up to a minute.'
                : '')}
        </small>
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
              <b className={tone(c.status)}>{verdict(c.status)}</b>
              <small>{c.detail}</small>
            </div>
          ))}
          {audit.report.findings.map((f, i) => {
            const t = audit.triage?.[String(i)];
            return (
              <div key={i}>
                <span>
                  {f.location} · {f.category}
                </span>
                <b className={tone(f.severity)}>{f.severity.toUpperCase()}</b>
                <small>
                  {f.issue} <em>Fix: {f.suggestedFix}</em>{' '}
                  {t ? (
                    <>
                      <em>
                        {t.verdict === 'confirmed' ? 'Confirmed' : 'Dismissed'} by {t.by}
                      </em>{' '}
                      <button type="button" onClick={() => judge(i, null)}>
                        Undo
                      </button>
                    </>
                  ) : (
                    <>
                      <button type="button" onClick={() => judge(i, 'confirmed')}>
                        Confirm
                      </button>{' '}
                      <button type="button" onClick={() => judge(i, 'dismissed')}>
                        Dismiss
                      </button>
                    </>
                  )}
                </small>
              </div>
            );
          })}
        </>
      ) : null}
    </section>
  );
}
