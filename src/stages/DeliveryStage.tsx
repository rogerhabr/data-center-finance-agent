import { useMemo, useRef, useState } from 'react';
import { NumberField } from '../components/fields';
import { InfoHint } from '../components/fields';
import type { ModelInputs, ModelResults } from '../engine/types';
import { programmeFromXer } from '../pmo/programme';
import type { ProgrammeSnapshot } from '../pmo/programme';
import { readProgramme } from '../pmo/pmo';
import { runProcurement, packageBudget } from '../procurement/engine';
import type { PackagePosition } from '../procurement/engine';
import { procurementFindings } from '../procurement/agent';
import { newPackage, newQuote, standardBoq, INDICATIVE_LEAD_TIMES } from '../procurement/boq';
import {
  DISCIPLINES,
  DISCIPLINE_LABEL,
  PACKAGE_STATUS_LABEL,
  PACKAGE_STATUS_ORDER,
  type Discipline,
  type PackageStatus,
  type ProcurementPackage,
  type VendorQuote,
} from '../procurement/types';
import type { Patch } from './types';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
  /** The programme is an imported file, not a typed field, so it sets its own way. */
  onProgramme: (programme: ProgrammeSnapshot | null) => void;
}

/**
 * Delivery and procurement: when it gets built, and what it costs to buy.
 *
 * The two halves are one section because they are one question. A lead time is
 * only a number until it is measured against a date somebody else owns, and the
 * date this model owns is the phase COD — assumed on Architecture until a real
 * programme is imported, and the real one after that. Import a P6 export and
 * every order-by date below moves with it.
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

export function DeliveryStage({ inputs, results, patch, onProgramme }: Props) {
  const [importError, setImportError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [openPackage, setOpenPackage] = useState<string | null>(null);
  const [showLeadTimes, setShowLeadTimes] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const programme = inputs.programme;
  const reading = useMemo(() => readProgramme(inputs, results), [inputs, results]);
  const position = useMemo(
    () => runProcurement(inputs, results.capex, programme),
    [inputs, results.capex, programme],
  );
  const findings = useMemo(() => procurementFindings(position), [position]);

  const setPackages = (next: ProcurementPackage[]) => patch('procurement', 'packages', next);
  const updatePackage = (id: string, change: Partial<ProcurementPackage>) => {
    setPackages(inputs.procurement.packages.map((p) => (p.id === id ? { ...p, ...change } : p)));
  };
  const removePackage = (id: string) => {
    setPackages(inputs.procurement.packages.filter((p) => p.id !== id));
  };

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

  const seedBoq = () => {
    setPackages(standardBoq(inputs, results.capex, results.architecture));
  };

  const overBudget = position.variance > 0;

  return (
    <>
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

        {/* The connectors the user asked for, honest about not being wired yet. */}
        <div className="connectorRows">
          <div>
            <b>Primavera P6 EPPM</b>
            <small>
              Reads the live schedule over the EPPM REST API instead of a file, so the section never
              goes stale. Needs the server URL and a service account.
            </small>
            <em>Not connected</em>
          </div>
          <div>
            <b>Procore</b>
            <small>
              Pulls committed contracts and change orders against each package, so the committed
              column is the one the project accountant sees. Needs a company and project ID.
            </small>
            <em>Not connected</em>
          </div>
        </div>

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

      {/* ========================================================== procurement */}
      <section className="formSection">
        <h2>Procurement</h2>

        <div className="outputGrid procurementTotals">
          <article>
            <span>BUDGET AT DESIGN FREEZE</span>
            <b>{money(position.budget)}</b>
            <small>{position.packages.length} packages</small>
          </article>
          <article>
            <span>COMMITTED</span>
            <b>{money(position.committed)}</b>
            <small>{position.committedPct.toFixed(0)}% of packages awarded</small>
          </article>
          <article>
            <span>FORECAST</span>
            <b>{money(position.forecast)}</b>
            <small>Signed, else quoted, else budgeted</small>
          </article>
          <article>
            <span>VARIANCE</span>
            <b className={overBudget ? 'is-over' : undefined}>{money(position.variance)}</b>
            <small>{overBudget ? 'To find' : 'Under budget'}</small>
          </article>
          <article>
            <span>CONTINGENCY ABSORBED</span>
            <b className={position.contingencyUsedPct > inputs.procurement.contingencyTolerancePct ? 'is-over' : undefined}>
              {position.contingency > 0 ? `${position.contingencyUsedPct.toFixed(0)}%` : 'n/a'}
            </b>
            <small>Of {money(position.contingency)} in the funded cost</small>
          </article>
          <article>
            <span>ALERTS</span>
            <b className={position.alerts.some((a) => a.level === 'critical') ? 'is-over' : undefined}>
              {position.alerts.length}
            </b>
            <small>
              {position.alerts.filter((a) => a.level === 'critical').length} need attention now
            </small>
          </article>
        </div>

        <div className="formGrid procurementControls">
          <NumberField
            label="Cover required before a package is at risk"
            value={inputs.procurement.bufferWeeks}
            unit="weeks"
            min={0}
            note="A buyer who needs eight weeks to run a tender cannot be told on the day."
            onChange={(v) => patch('procurement', 'bufferWeeks', v)}
          />
          <NumberField
            label="Contingency procurement may absorb"
            value={inputs.procurement.contingencyTolerancePct}
            unit="%"
            min={0}
            max={100}
            note="Past this, the position is escalated rather than absorbed quietly."
            onChange={(v) => patch('procurement', 'contingencyTolerancePct', v)}
          />
        </div>

        {position.empty ? (
          <div className="programmeImport">
            <b>No bill of quantities loaded</b>
            <p>
              Nothing is under control until the BOQ is in — until then the case is carrying the
              cost basis from <em>02 Cost basis</em> as though it were a priced position, which it
              is not. Start from the standard package list and the case&apos;s own capex lines, then
              replace each allowance as the real quantities and quotes arrive.
            </p>
            <div className="programmeActions">
              <button type="button" className="actionPrimary" onClick={seedBoq}>
                Start a BOQ from the cost basis
              </button>
              <button
                type="button"
                className="outlineButton"
                onClick={() => setPackages([newPackage()])}
              >
                Start empty
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="gridScroll">
              <table className="deliveryTable boqTable">
                <thead>
                  <tr>
                    <th>Package</th>
                    <th>Discipline</th>
                    <th>Ph</th>
                    <th>Qty</th>
                    <th>Unit</th>
                    <th>Rate</th>
                    <th>Budget</th>
                    <th>Status</th>
                    <th>Forecast</th>
                    <th>Var</th>
                    <th>
                      Lead
                      <InfoHint label="Lead time">
                        Weeks from order to delivery on site. The awarded vendor&apos;s figure once
                        a package is awarded; until then the longest still quoted, because that is
                        the exposure actually in play.
                      </InfoHint>
                    </th>
                    <th>
                      Order by
                      <InfoHint label="Order-by date">
                        The phase goes live, less the install weeks, less the lead time. Move the
                        phasing or import a programme and this whole column moves.
                      </InfoHint>
                    </th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {position.packages.map((p) => (
                    <PackageRow
                      key={p.pkg.id}
                      position={p}
                      phases={Math.max(1, Math.round(inputs.technical.phases))}
                      open={openPackage === p.pkg.id}
                      onToggle={() =>
                        setOpenPackage(openPackage === p.pkg.id ? null : p.pkg.id)
                      }
                      onChange={(change) => updatePackage(p.pkg.id, change)}
                      onRemove={() => removePackage(p.pkg.id)}
                    />
                  ))}
                </tbody>
              </table>
            </div>

            <div className="programmeActions boqActions">
              <button
                type="button"
                className="outlineButton"
                onClick={() => setPackages([...inputs.procurement.packages, newPackage()])}
              >
                Add a package
              </button>
              <button type="button" className="outlineButton" onClick={() => setShowLeadTimes(!showLeadTimes)}>
                {showLeadTimes ? 'Hide' : 'Show'} indicative lead times
              </button>
              <button type="button" className="outlineButton" onClick={() => setPackages([])}>
                Clear the BOQ
              </button>
            </div>

            {showLeadTimes ? (
              <div className="leadTimeRubric">
                <p>
                  Planning allowances, longest first — what these packages have been quoting at, not
                  a quote for this project. The moment a vendor states a real lead time below, that
                  is the one driving the order-by date.
                </p>
                <ul>
                  {INDICATIVE_LEAD_TIMES.map((t) => (
                    <li key={t.name}>
                      <b>{t.weeks}w</b>
                      <span>{t.name}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}

            {/* Reconciliation to the case: the question a cost controller is really asked. */}
            <div className="gridScroll">
              <table className="deliveryTable">
                <thead>
                  <tr>
                    <th>Against the cost basis</th>
                    <th>Packages</th>
                    <th>Budget</th>
                    <th>Committed</th>
                    <th>Forecast</th>
                    <th>Cost assumption</th>
                    <th>Difference</th>
                  </tr>
                </thead>
                <tbody>
                  {position.byDiscipline.map((d) => (
                    <tr key={d.discipline}>
                      <td>{d.label}</td>
                      <td>{d.packages}</td>
                      <td>{money(d.budget)}</td>
                      <td>{money(d.committed)}</td>
                      <td>{money(d.forecast)}</td>
                      <td>{money(d.assumption)}</td>
                      <td className={d.againstAssumption > 0 ? 'is-over' : undefined}>
                        {d.packages === 0 ? '—' : money(d.againstAssumption)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}

        {position.alerts.length > 0 ? (
          <div className="procurementAlerts">
            <h3>Alerts</h3>
            <ul>
              {position.alerts.map((a) => (
                <li key={a.id} className={`is-${a.level}`}>
                  <b>{a.headline}</b>
                  <em>{a.kind === 'leadTime' ? 'Lead time' : a.kind === 'commercial' ? 'Commercial' : 'Coverage'}</em>
                  <small>{a.detail}</small>
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <details className="agentFindings deliveryFindings">
          <summary>What the procurement agent reads from this · {findings.length} findings</summary>
          <ul>
            {findings.map((f) => (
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

/* -------------------------------------------------------------- package row */

interface RowProps {
  position: PackagePosition;
  phases: number;
  open: boolean;
  onToggle: () => void;
  onChange: (change: Partial<ProcurementPackage>) => void;
  onRemove: () => void;
}

/**
 * One package, editable in place, with its vendors underneath.
 *
 * The quotes are the reason this is a row that opens rather than a row that
 * links somewhere: comparing three vendors against one budget is the whole job,
 * and it should happen without losing sight of the twenty other packages.
 */
function PackageRow({ position: p, phases, open, onToggle, onChange, onRemove }: RowProps) {
  const pkg = p.pkg;
  const budget = packageBudget(pkg);
  const urgency =
    p.ordered || p.daysToOrderBy === null
      ? ''
      : p.daysToOrderBy < 0
        ? 'is-late'
        : p.daysToOrderBy < 56
          ? 'is-due'
          : '';

  const setQuotes = (quotes: VendorQuote[]) => onChange({ quotes });
  const updateQuote = (id: string, change: Partial<VendorQuote>) =>
    setQuotes(pkg.quotes.map((q) => (q.id === id ? { ...q, ...change } : q)));

  return (
    <>
      <tr className={`boqRow ${urgency}`}>
        {/* The disclosure control is its own button beside the name, not around
            it. An input inside a button is invalid markup, and it left the only
            clickable part of the cell a six-pixel triangle — every click aimed
            at the row landed in the text field instead of opening it. */}
        <td className="boqNameCell">
          <button
            type="button"
            className="boqToggle"
            onClick={onToggle}
            aria-expanded={open}
            aria-label={`${open ? 'Hide' : 'Show'} vendors for ${pkg.name || 'this package'}`}
          >
            {open ? '▾' : '▸'}
          </button>
          <input
            value={pkg.name}
            placeholder="Package name"
            onChange={(event) => onChange({ name: event.target.value })}
          />
        </td>
        <td>
          <select
            value={pkg.discipline}
            onChange={(event) => onChange({ discipline: event.target.value as Discipline })}
          >
            {DISCIPLINES.map((d) => (
              <option key={d} value={d}>
                {DISCIPLINE_LABEL[d]}
              </option>
            ))}
          </select>
        </td>
        <td>
          <select
            value={pkg.phase}
            onChange={(event) => onChange({ phase: Number(event.target.value) })}
          >
            {Array.from({ length: phases }, (_, i) => i + 1).map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
        </td>
        <td>
          <input
            type="number"
            className="boqNum"
            value={pkg.quantity}
            onFocus={(event) => event.target.select()}
            onChange={(event) => onChange({ quantity: Number(event.target.value) })}
          />
        </td>
        <td>
          <input
            className="boqUnit"
            value={pkg.unit}
            onChange={(event) => onChange({ unit: event.target.value })}
          />
        </td>
        <td>
          <input
            type="number"
            className="boqNum"
            value={Math.round(pkg.budgetRate)}
            onFocus={(event) => event.target.select()}
            onChange={(event) => onChange({ budgetRate: Number(event.target.value) })}
          />
        </td>
        <td>{money(budget)}</td>
        <td>
          <select
            value={pkg.status}
            onChange={(event) => onChange({ status: event.target.value as PackageStatus })}
          >
            {PACKAGE_STATUS_ORDER.map((s) => (
              <option key={s} value={s}>
                {PACKAGE_STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </td>
        <td>{money(p.forecast)}</td>
        <td className={p.variance > 0 ? 'is-over' : undefined}>
          {budget > 0 ? `${p.variancePct > 0 ? '+' : ''}${p.variancePct.toFixed(0)}%` : '—'}
        </td>
        <td className={p.leadTimeIsPlanning ? 'boqPlanning' : undefined}>
          {p.leadTimeWeeks > 0 ? `${p.leadTimeWeeks}w` : '—'}
          {p.leadTimeIsPlanning ? <small>allowance</small> : null}
        </td>
        <td>
          {p.ordered ? (
            <span className="boqOrdered">ordered</span>
          ) : (
            <>
              {day(p.orderBy)}
              {p.daysToOrderBy !== null ? (
                <small>
                  {p.daysToOrderBy < 0
                    ? `${Math.abs(p.daysToOrderBy)}d late`
                    : `in ${p.daysToOrderBy}d`}
                </small>
              ) : null}
            </>
          )}
        </td>
        <td>
          <button type="button" className="boqDelete" onClick={onRemove} aria-label={`Remove ${pkg.name || 'package'}`}>
            ×
          </button>
        </td>
      </tr>

      {open ? (
        <tr className="boqDetail">
          <td colSpan={13}>
            <div className="boqDetailInner">
              <div className="boqDates">
                <div>
                  <span>PHASE {pkg.phase} LIVE</span>
                  <b>{day(p.phaseLiveOn)}</b>
                </div>
                <div>
                  <span>REQUIRED ON SITE</span>
                  <b>{day(p.requiredOnSite)}</b>
                  <small>{pkg.installWeeks}w to install</small>
                </div>
                <div>
                  <span>ORDER BY</span>
                  <b>{day(p.orderBy)}</b>
                  <small>{p.leadTimeWeeks}w lead time</small>
                </div>
                <label className="boqInstall">
                  <span>Install weeks</span>
                  <input
                    type="number"
                    value={pkg.installWeeks}
                    min={0}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) => onChange({ installWeeks: Number(event.target.value) })}
                  />
                </label>
                <label className="boqInstall">
                  <span>Planning lead time</span>
                  <input
                    type="number"
                    value={pkg.budgetLeadTimeWeeks}
                    min={0}
                    onFocus={(event) => event.target.select()}
                    onChange={(event) =>
                      onChange({ budgetLeadTimeWeeks: Number(event.target.value) })
                    }
                  />
                  <small>
                    {p.leadTimeIsPlanning
                      ? 'In use: no vendor has stated one'
                      : 'Superseded by the quoted lead time'}
                  </small>
                </label>
              </div>

              {pkg.note ? <p className="boqNote">{pkg.note}</p> : null}

              <table className="deliveryTable quoteTable">
                <thead>
                  <tr>
                    <th>Vendor</th>
                    <th>Price</th>
                    <th>vs budget</th>
                    <th>Lead</th>
                    <th>Valid until</th>
                    <th>Awarded</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {pkg.quotes.map((q) => (
                    <tr
                      key={q.id}
                      className={q.id === pkg.awardedQuoteId ? 'is-awarded' : undefined}
                    >
                      <td>
                        <input
                          value={q.vendor}
                          placeholder="Vendor"
                          onChange={(event) => updateQuote(q.id, { vendor: event.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          type="number"
                          className="boqNum"
                          value={q.price}
                          onFocus={(event) => event.target.select()}
                          onChange={(event) => updateQuote(q.id, { price: Number(event.target.value) })}
                        />
                      </td>
                      <td className={budget > 0 && q.price > budget ? 'is-over' : undefined}>
                        {budget > 0 ? `${q.price > budget ? '+' : ''}${(((q.price - budget) / budget) * 100).toFixed(0)}%` : '—'}
                      </td>
                      <td>
                        <input
                          type="number"
                          className="boqNum boqNarrow"
                          value={q.leadTimeWeeks}
                          onFocus={(event) => event.target.select()}
                          onChange={(event) =>
                            updateQuote(q.id, { leadTimeWeeks: Number(event.target.value) })
                          }
                        />
                      </td>
                      <td>
                        <input
                          type="date"
                          value={q.validUntil}
                          onChange={(event) => updateQuote(q.id, { validUntil: event.target.value })}
                        />
                      </td>
                      <td>
                        <input
                          type="radio"
                          name={`award-${pkg.id}`}
                          checked={q.id === pkg.awardedQuoteId}
                          aria-label={`Award to ${q.vendor || 'this vendor'}`}
                          onChange={() =>
                            onChange({
                              awardedQuoteId: q.id,
                              // Awarding is what moves a package to awarded. Leaving
                              // the status behind is how a committed position ends up
                              // reported as still out to tender.
                              status:
                                pkg.status === 'delivered' ? 'delivered' : ('awarded' as PackageStatus),
                            })
                          }
                        />
                      </td>
                      <td>
                        <button
                          type="button"
                          className="boqDelete"
                          aria-label={`Remove ${q.vendor || 'quote'}`}
                          onClick={() =>
                            onChange({
                              quotes: pkg.quotes.filter((x) => x.id !== q.id),
                              awardedQuoteId:
                                pkg.awardedQuoteId === q.id ? '' : pkg.awardedQuoteId,
                            })
                          }
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  ))}
                  {pkg.quotes.length === 0 ? (
                    <tr>
                      <td colSpan={7} className="boqEmptyQuotes">
                        No quotes. This package is forecast at its design-freeze budget, which is an
                        assumption rather than a price.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>

              <button
                type="button"
                className="outlineButton"
                onClick={() => setQuotes([...pkg.quotes, newQuote()])}
              >
                Add a vendor
              </button>
            </div>
          </td>
        </tr>
      ) : null}
    </>
  );
}
