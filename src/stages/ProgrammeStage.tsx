import { useMemo, useRef, useState } from 'react';
import { InfoHint } from '../components/fields.js';
import { ConnectorPanel } from '../components/Connectors.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { programmeFromXer } from '../pmo/programme.js';
import type { ProgrammeSnapshot } from '../pmo/programme.js';
import { readProgramme } from '../pmo/pmo.js';
import { buildBaseline, type BaselineActivity } from '../pmo/baseline.js';
import { baselineToXer } from '../pmo/xerWrite.js';
import { runProcurement } from '../procurement/engine.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  /** The programme is an imported file, not a typed field, so it sets its own way. */
  onProgramme: (programme: ProgrammeSnapshot | null) => void;
}

/**
 * The programme: when it gets built, and whether the date is achievable.
 *
 * Its own section rather than half of a delivery page, because a programme is not
 * a supporting schedule — it is the thing every procurement date and every drawdown
 * hangs off, and it is argued over by somebody whose whole job it is.
 *
 * Two programmes can sit here and they must never be confused. The **baseline** is
 * generated from the case so there is something to interrogate on day one; it is
 * nobody's commitment. An **imported P6 export** is the contractor's programme and
 * it takes over the moment it arrives. The section says which one is in force in
 * every place it shows a date.
 */


function money(v: number): string {
  if (!Number.isFinite(v)) return 'n/a';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `${sign}$${Math.round(abs / 1e3).toLocaleString('en-US')}k`;
  return `${sign}$${Math.round(abs).toLocaleString('en-US')}`;
}

const day = (v: string | null): string => v ?? '—';

/** A float figure reads as a warning below this many working days. */
const TIGHT_FLOAT_DAYS = 10;

export function ProgrammeStage({ inputs, results, onProgramme }: Props) {
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const programme = inputs.programme;
  const reading = useMemo(() => readProgramme(inputs, results), [inputs, results]);
  const position = useMemo(
    () => runProcurement(inputs, results.capex, programme),
    [inputs, results.capex, programme],
  );

  /**
   * The generated baseline, rebuilt whenever the three timing inputs move.
   *
   * Cheap enough to recompute on every change — it is a few hundred activities
   * through two passes — and recomputing is what makes the section responsive to
   * the case rather than a snapshot somebody has to remember to refresh.
   */
  const baseline = useMemo(
    () => buildBaseline(inputs, inputs.technical.projectName || 'Baseline programme'),
    [inputs],
  );

  // -------------------------------------------------------------- XER import
  const importXer = async (file: File) => {
    setImporting(true);
    setImportError(null);
    try {
      // P6 writes XER in the Windows code page, not UTF-8. Reading it as UTF-8
      // turns every accented character in a contractor's name into a
      // replacement glyph, and on a malformed byte can throw outright.
      const bytes = await file.arrayBuffer();
      const text = new TextDecoder('windows-1252').decode(bytes);
      const snapshot = programmeFromXer(text);
      if (snapshot.activityCount === 0) {
        setImportError('That file parsed, but it carries no activities. Export the TASK table with it.');
      } else {
        onProgramme(snapshot);
      }
    } catch (error) {
      setImportError(
        error instanceof Error
          ? `That file could not be read as a P6 export: ${error.message}`
          : 'That file could not be read as a P6 export.',
      );
    } finally {
      setImporting(false);
      if (fileInput.current) fileInput.current.value = '';
    }
  };

  /**
   * Download the baseline as an XER so it can be opened in P6 and changed.
   *
   * Written as Windows-1252 to match what P6 writes and what the importer above
   * expects: a file this application round-trips through itself is the least a
   * generated programme should manage.
   */
  const downloadXer = () => {
    const text = baselineToXer(baseline, {
      shortName: (inputs.technical.projectName || 'BASELINE').slice(0, 20),
      exportedOn: baseline.start,
    });
    // TextEncoder only does UTF-8, and the ASCII range is identical in both, so
    // non-ASCII is stripped rather than mis-encoded. A project name with an en
    // dash in it should not produce a file P6 rejects.
    const ascii = text.replace(/[^\x00-\x7F]/g, '-');
    const blob = new Blob([ascii], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${(inputs.technical.projectName || 'baseline').replace(/[^\w-]+/g, '-')}-baseline.xer`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const worst = baseline.phaseCod.reduce(
    (a, row) => (Math.abs(row.varianceDays) > Math.abs(a.varianceDays) ? row : a),
    baseline.phaseCod[0]!,
  );
  const shown: BaselineActivity[] = showAll
    ? baseline.activities
    : baseline.activities.filter((a) => a.phase === 1);

  return (
    <>
      {/* ====================================================== the baseline */}
      <section className="formSection">
        <h2>Baseline programme</h2>
        <div className="deliveryIntro">
          <p>
            Built from the case so there is a programme to argue with before the contractor&apos;s
            arrives. {baseline.activities.length} activities across{' '}
            {baseline.phases} phase{baseline.phases === 1 ? '' : 's'}, scheduled with a forward and
            backward pass, so the driving path and the float below are computed rather than asserted.
          </p>
          <p className="programmeBasis">{baseline.basis}</p>
        </div>

        <div className="outputGrid programmeTotals">
          <article>
            <span>PROGRAMME START</span>
            <b>{day(baseline.start)}</b>
            <small>first working day</small>
          </article>
          <article>
            <span>READY FOR SERVICE</span>
            <b>{day(baseline.requiredFinish)}</b>
            <small>
              phase {baseline.phases} COD, {baseline.constructionMonths}-month build
            </small>
          </article>
          <article className={baseline.worstFloatDays < 0 ? 'is-late' : baseline.worstFloatDays < TIGHT_FLOAT_DAYS ? 'is-due' : ''}>
            <span>WORST TOTAL FLOAT</span>
            <b>{baseline.worstFloatDays} d</b>
            <small>
              {baseline.worstFloatDays < 0
                ? 'the sequence does not fit the window'
                : 'against the date the model commits to'}
            </small>
          </article>
          <article>
            <span>DRIVING PATH</span>
            <b>{baseline.drivingPath.length}</b>
            <small>of {baseline.activities.length} activities</small>
          </article>
          <article className={Math.abs(worst.varianceDays) > 3 ? 'is-due' : ''}>
            <span>COD AGAINST THE MODEL</span>
            <b>
              {worst.varianceDays === 0 ? 'exact' : `${worst.varianceDays > 0 ? '+' : ''}${worst.varianceDays} d`}
            </b>
            <small>
              {worst.varianceDays === 0
                ? 'programme and model agree'
                : worst.modelIsWorkDay
                  ? `worst phase, ${worst.phase}`
                  : `phase ${worst.phase} COD falls on a non-working day`}
            </small>
          </article>
          <article>
            <span>TEMPLATE SCALE</span>
            <b>{baseline.scale.toFixed(3)}x</b>
            <small>from an 18-month template</small>
          </article>
        </div>

        <div className="programmeActions">
          <button type="button" onClick={downloadXer}>
            Download as P6 XER
          </button>
          <InfoHint label="What this file is">
            A Primavera P6 interchange file carrying the work breakdown, the activities, their
            durations in hours against an eight-hour day, and every relation with its lag. Open it in
            P6, change it, and import it back here. It has not been verified against a real P6 import,
            because P6 is not available in this environment — but it round-trips through this
            application&apos;s own reader, so anything P6 wants adding is a small fix rather than a
            rewrite.
          </InfoHint>
          {baseline.phases > 1 ? (
            <label className="programmeToggle">
              <input type="checkbox" checked={showAll} onChange={(e) => setShowAll(e.target.checked)} />
              Show all {baseline.phases} phases
            </label>
          ) : null}
        </div>

        {/* Seven columns of dates and durations will not fit a phone, and
            squeezing them makes every date unreadable. Scrolls sideways, exactly
            as the TARPS matrix does, rather than overflowing the section — which
            is what the layout audit caught it doing. */}
        <div className="baselineScroll">
        <table className="baselineTable">
          <thead>
            <tr>
              <th>WBS</th>
              <th>Activity</th>
              <th className="num">Days</th>
              <th>Start</th>
              <th>Finish</th>
              <th className="num">Float</th>
              <th>Drives</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => (
              <tr
                key={a.id}
                className={`baselineRow${a.critical ? ' is-critical' : ''}${a.totalFloatDays < 0 ? ' is-late' : ''}`}
              >
                <td className="wbs">{a.wbs.code}</td>
                <td>
                  <b>{a.name}</b>
                  <small>{a.rationale}</small>
                </td>
                <td className="num">{a.milestone ? '—' : a.durationDays}</td>
                <td>{day(a.earlyStart)}</td>
                <td>{a.milestone ? '—' : day(a.earlyFinish)}</td>
                <td className="num">{a.totalFloatDays}</td>
                <td>{a.critical ? 'yes' : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>

        <details className="agentFindings deliveryFindings">
          <summary>
            The driving path · {baseline.drivingPath.length} activities, and nothing else can slip
            without moving the date
          </summary>
          <ol className="drivingPath">
            {baseline.drivingPath.map((a) => (
              <li key={a.id}>
                <b>{a.name}</b>
                <em>
                  {day(a.earlyStart)} → {day(a.earlyFinish)}
                  {a.milestone ? '' : ` · ${a.durationDays} d`}
                </em>
                <small>{a.rationale}</small>
              </li>
            ))}
          </ol>
        </details>
      </section>

      {/* ============================================================ programme */}
      <section className="formSection">
        <h2>Delivery programme</h2>
        <div className="deliveryIntro">
          <p>
            Every date in this section hangs off one thing: when each phase goes live. Until a
            programme is imported that is the model&apos;s own phasing — {inputs.technical.phases}{' '}
            phase{inputs.technical.phases === 1 ? '' : 's'} of{' '}
            {inputs.technical.constructionMonths} month
            {inputs.technical.constructionMonths === 1 ? '' : 's'}
            {inputs.technical.phases > 1
              ? `, ${inputs.technical.phaseSpacingMonths} months apart`
              : ''}
            . Import a P6 export and the real dates take over, including every order-by date in the
            bill of quantities below.
          </p>
        </div>

        {programme ? (
          <div className="programmeCard">
            <header>
              <div>
                <b>{programme.projectName}</b>
                <small>
                  {programme.shortName} · {programme.p6Version} · exported {programme.exportedOn}
                  {reading.exportAgeDays !== null ? ` (${reading.exportAgeDays} days ago)` : ''}
                </small>
              </div>
              <div className="programmeActions">
                <button type="button" className="outlineButton" onClick={() => fileInput.current?.click()}>
                  Replace
                </button>
                <button type="button" className="outlineButton" onClick={() => onProgramme(null)}>
                  Remove
                </button>
              </div>
            </header>

            <div className="programmeFacts">
              <article>
                <span>DATA DATE</span>
                <b>{day(programme.dataDate)}</b>
                <small>Everything before it is history</small>
              </article>
              <article>
                <span>SCHEDULED FINISH</span>
                <b>{day(programme.scheduledFinish)}</b>
                <small>
                  {programme.finishVarianceDays === null
                    ? 'No baseline finish to compare'
                    : programme.finishVarianceDays > 0
                      ? `${programme.finishVarianceDays} days behind baseline`
                      : `${Math.abs(programme.finishVarianceDays)} days inside baseline`}
                </small>
              </article>
              <article>
                <span>AGAINST THE MODEL</span>
                <b>
                  {reading.againstModelDays === null
                    ? '—'
                    : reading.againstModelDays > 0
                      ? `${reading.againstModelDays} days late`
                      : `${Math.abs(reading.againstModelDays)} days inside`}
                </b>
                <small>Model COD {day(reading.modelFinish)}</small>
              </article>
              <article>
                <span>COMPLETE</span>
                <b>{programme.percentComplete.toFixed(0)}%</b>
                <small>
                  {programme.completeCount.toLocaleString('en-US')} of{' '}
                  {programme.activityCount.toLocaleString('en-US')} activities
                </small>
              </article>
              <article>
                <span>ON THE DRIVING PATH</span>
                <b>{programme.criticalCount.toLocaleString('en-US')}</b>
                <small>Each one moves the finish if it moves</small>
              </article>
              <article>
                <span>NEGATIVE FLOAT</span>
                <b>
                  {reading.negativeFloatPct === null
                    ? '—'
                    : `${reading.negativeFloatPct.toFixed(0)}%`}
                </b>
                <small>
                  Of the {programme.floatedCount.toLocaleString('en-US')} activities still to do
                </small>
              </article>
            </div>

            {reading.delayCostUsd !== null && reading.delayCostUsd > 0 ? (
              <p className="programmeCost">
                <b>{money(reading.delayCostUsd)}</b> of extra funded cost, from re-running the case
                on the duration this programme implies. Capitalised interest, not a rate per day.
              </p>
            ) : null}

            {programme.phases.length > 0 ? (
              <details className="programmeBreakdown">
                <summary>Work breakdown · {programme.phases.length} branches</summary>
                <div className="gridScroll">
                  <table className="deliveryTable">
                    <thead>
                      <tr>
                        <th>Branch</th>
                        <th>Activities</th>
                        <th>Complete</th>
                        <th>Earliest start</th>
                        <th>Latest finish</th>
                      </tr>
                    </thead>
                    <tbody>
                      {programme.phases.map((p) => (
                        <tr key={p.name}>
                          <td>{p.name}</td>
                          <td>{p.activities.toLocaleString('en-US')}</td>
                          <td>{p.percentComplete.toFixed(0)}%</td>
                          <td>{day(p.earliestStart)}</td>
                          <td>{day(p.latestFinish)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ) : null}

            {programme.milestones.length > 0 ? (
              <details className="programmeBreakdown">
                <summary>
                  Milestones · {reading.milestonesSlipped} of {programme.milestones.length} behind
                  plan
                </summary>
                <div className="gridScroll">
                  <table className="deliveryTable">
                    <thead>
                      <tr>
                        <th>Milestone</th>
                        <th>Planned</th>
                        <th>Forecast</th>
                        <th>Slip</th>
                        <th>Float</th>
                      </tr>
                    </thead>
                    <tbody>
                      {programme.milestones.map((m) => (
                        <tr key={m.code} className={(m.slipDays ?? 0) > 0 ? 'is-late' : undefined}>
                          <td>{m.name}</td>
                          <td>{day(m.planned)}</td>
                          <td>{day(m.actual ?? m.forecast)}</td>
                          <td>{m.slipDays === null ? '—' : `${m.slipDays}d`}</td>
                          <td>{m.floatDays === null ? '—' : `${m.floatDays}d`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            ) : null}
          </div>
        ) : (
          <div className="programmeImport">
            <b>No programme imported</b>
            <p>
              Drop a Primavera P6 <code>.xer</code> export here, or browse for one. Nothing leaves
              the browser: the file is parsed in the page and only the dates, milestones and float
              distribution are kept — never the resource rates, user names or activity codes a real
              export carries.
            </p>
            <button
              type="button"
              className="actionPrimary"
              disabled={importing}
              onClick={() => fileInput.current?.click()}
            >
              {importing ? 'Reading…' : 'Import a P6 export'}
            </button>
          </div>
        )}

        <input
          ref={fileInput}
          type="file"
          accept=".xer,text/plain"
          hidden
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void importXer(file);
          }}
        />

        {importError ? <p className="deliveryError">{importError}</p> : null}

        {/* The same programme, over the wire instead of as a file. */}
        <ConnectorPanel onProgramme={onProgramme} modelCommitted={position.committed} />

        <details className="agentFindings deliveryFindings">
          <summary>What the PMO agent reads from this · {reading.findings.length} findings</summary>
          <ul>
            {reading.findings.map((f) => (
              <li key={f.id} className={`is-${f.status}`}>
                <b>{f.label}</b>
                <em>{f.value}</em>
                <small>{f.detail}</small>
              </li>
            ))}
          </ul>
        </details>
      </section>
    </>
  );
}
