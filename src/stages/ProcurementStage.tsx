import { useMemo, useState } from 'react';
import { InfoHint, NumberField } from '../components/fields.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { buildBaseline } from '../pmo/baseline.js';
import { runProcurement, packageBudget } from '../procurement/engine.js';
import type { PackagePosition } from '../procurement/engine.js';
import { procurementFindings } from '../procurement/agent.js';
import { newPackage, newQuote, standardBoq, INDICATIVE_LEAD_TIMES } from '../procurement/boq.js';
import {
  buildTarps,
  TARPS_MILESTONES,
  TARPS_MILESTONE_LABEL,
  TARPS_MILESTONE_SHORT,
  type TarpsRow,
} from '../procurement/tarps.js';
import {
  DISCIPLINES,
  DISCIPLINE_LABEL,
  PACKAGE_STATUS_LABEL,
  PACKAGE_STATUS_ORDER,
  type Discipline,
  type PackageStatus,
  type ProcurementPackage,
  type VendorQuote,
} from '../procurement/types.js';
import type { Patch } from './types.js';

interface Props {
  inputs: ModelInputs;
  results: ModelResults;
  patch: Patch;
}

/**
 * Procurement, in two halves, because a buyer does two jobs.
 *
 * **Commercial** is about money: what the BOQ said at design freeze, what has been
 * signed, what the out-turn looks like, and which vendor to take. It answers "is
 * this package going to cost what we said".
 *
 * **TARPS** — the tracking and reporting procurement schedule — is about time: one
 * row per package, the procurement cycle across the columns, and a date in every
 * cell. It answers "is this package late yet", and it answers it by dating the
 * requisition rather than the delivery, because a log that tells you a transformer
 * is late when it was due on site tells you nothing you can act on.
 *
 * They are tabs rather than two pages because they share one object. The same
 * package carries a price and a date, and a buyer moves between the two questions
 * constantly — a lead time is negotiable with money, and a price is negotiable with
 * time.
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

type Tab = 'commercial' | 'tarps';

export function ProcurementStage({ inputs, results, patch }: Props) {
  const [tab, setTab] = useState<Tab>('commercial');
  const [openPackage, setOpenPackage] = useState<string | null>(null);
  const [showLeadTimes, setShowLeadTimes] = useState(false);

  const programme = inputs.programme;
  const position = useMemo(
    () => runProcurement(inputs, results.capex, programme),
    [inputs, results.capex, programme],
  );
  const findings = useMemo(() => procurementFindings(position), [position]);

  /**
   * TARPS needs the programme, because every date in it is worked backwards from
   * one. The generated baseline is used rather than the imported snapshot: the
   * snapshot is a summary and carries no activity dates, so it cannot say when the
   * electrical installation starts. An imported programme still moves these dates,
   * through the phase COD the baseline is pinned to.
   */
  const baseline = useMemo(
    () => buildBaseline(inputs, inputs.technical.projectName || 'Baseline programme'),
    [inputs],
  );
  const tarps = useMemo(() => buildTarps(position.packages, baseline), [position.packages, baseline]);

  const setPackages = (next: ProcurementPackage[]) => patch('procurement', 'packages', next);
  const updatePackage = (id: string, change: Partial<ProcurementPackage>) => {
    setPackages(inputs.procurement.packages.map((p) => (p.id === id ? { ...p, ...change } : p)));
  };
  const removePackage = (id: string) => {
    setPackages(inputs.procurement.packages.filter((p) => p.id !== id));
  };

  const seedBoq = () => {
    setPackages(standardBoq(inputs, results.capex, results.architecture));
  };

  const overBudget = position.variance > 0;

  return (
    <>
      <section className="formSection procurementTabs">
        <h2>Procurement</h2>
        <div className="tabRow" role="tablist" aria-label="Procurement views">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'commercial'}
            className={tab === 'commercial' ? 'is-on' : ''}
            onClick={() => setTab('commercial')}
          >
            Commercial
            <small>budget, commitment and award</small>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'tarps'}
            className={tab === 'tarps' ? 'is-on' : ''}
            onClick={() => setTab('tarps')}
          >
            TARPS
            <small>
              tracking schedule
              {tarps.lateCount > 0 ? ` · ${tarps.lateCount} late` : tarps.empty ? '' : ' · on track'}
            </small>
          </button>
        </div>
      </section>

      {tab === 'tarps' ? (
        <TarpsPanel tarps={tarps} />
      ) : (
        <section className="formSection">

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
              cost basis from <em>04 Cost basis</em> as though it were a priced position, which it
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
      )}
    </>
  );
}

/**
 * The tracking schedule.
 *
 * A matrix, because that is what a procurement log is: rows of packages, columns of
 * the cycle, and the eye moving across a row to find the first cell that has gone
 * red. Sorted worst-float first, so the row that needs a phone call today is the
 * top one.
 */
function TarpsPanel({ tarps }: { tarps: ReturnType<typeof buildTarps> }) {
  if (tarps.empty) {
    return (
      <section className="formSection">
        <p className="deliveryEmpty">
          No packages yet, so there is nothing to track. Seed the bill of quantities on the
          Commercial tab and every date here is worked out from the programme.
        </p>
      </section>
    );
  }

  return (
    <section className="formSection">
      <div className="deliveryIntro">
        <p>
          One row per package, the procurement cycle across the columns. Every date is worked
          backwards from the day the programme needs the plant on site, so the float below is the
          space between today and the day the <b>requisition</b> has to be raised — not the delivery
          date, which is too late to be useful.
        </p>
        <p className="programmeBasis">{tarps.basis}</p>
      </div>

      <div className="outputGrid procurementTotals">
        <article className={tarps.lateCount > 0 ? 'is-late' : ''}>
          <span>LATE TO START</span>
          <b>{tarps.lateCount}</b>
          <small>of {tarps.rows.length} packages</small>
        </article>
        <article className={tarps.tightCount > 0 ? 'is-due' : ''}>
          <span>TIGHT</span>
          <b>{tarps.tightCount}</b>
          <small>cover under one tender period</small>
        </article>
        <article className={tarps.worstFloatDays < 0 ? 'is-late' : ''}>
          <span>WORST FLOAT</span>
          <b>{tarps.worstFloatDays} d</b>
          <small>to the requisition date</small>
        </article>
        <article className={tarps.planningLeadTimeCount > 0 ? 'is-due' : ''}>
          <span>ON A PLANNING LEAD TIME</span>
          <b>{tarps.planningLeadTimeCount}</b>
          <small>no vendor has quoted one</small>
        </article>
        {tarps.unscheduled > 0 ? (
          <article className="is-late">
            <span>UNSCHEDULED</span>
            <b>{tarps.unscheduled}</b>
            <small>no gating activity in the programme</small>
          </article>
        ) : null}
      </div>

      <div className="tarpsScroll">
        <table className="tarpsTable">
          <thead>
            <tr>
              <th className="sticky">Package</th>
              <th className="num">Lead</th>
              {TARPS_MILESTONES.map((m) => (
                <th key={m} className="num" title={TARPS_MILESTONE_LABEL[m]}>
                  {TARPS_MILESTONE_SHORT[m]}
                </th>
              ))}
              <th className="num">Float</th>
            </tr>
          </thead>
          <tbody>
            {tarps.rows.map((row) => (
              <TarpsRowView key={row.packageId} row={row} />
            ))}
          </tbody>
        </table>
      </div>

      <details className="agentFindings deliveryFindings" open={tarps.lateCount > 0}>
        <summary>
          What the buyer has to do about it · {tarps.rows.filter((r) => r.risk !== 'onTrack').length}{' '}
          packages need a decision
        </summary>
        <ul>
          {tarps.rows
            .filter((r) => r.risk !== 'onTrack')
            .map((r) => (
              <li key={r.packageId} className={`is-${r.risk === 'late' ? 'fail' : 'warn'}`}>
                <b>{r.name}</b>
                <em>
                  {r.risk === 'unscheduled' ? 'no date' : `requisition by ${day(r.startBy)}`} ·{' '}
                  {r.gatingActivityName || r.gatingActivityId}
                </em>
                <small>{r.note}</small>
              </li>
            ))}
        </ul>
      </details>
    </section>
  );
}

function TarpsRowView({ row }: { row: TarpsRow }) {
  if (row.risk === 'unscheduled') {
    return (
      <tr className="tarpsRow is-late">
        <td className="sticky">
          <b>{row.name}</b>
          <small>{row.statusLabel}</small>
        </td>
        <td className="num">—</td>
        <td className="num tarpsNote" colSpan={TARPS_MILESTONES.length + 1}>
          {row.note}
        </td>
      </tr>
    );
  }
  return (
    <tr className={`tarpsRow is-${row.risk}`}>
      <td className="sticky">
        <b>{row.name}</b>
        <small>
          {DISCIPLINE_LABEL[row.discipline]} · phase {row.phase} · {row.statusLabel}
        </small>
      </td>
      <td className="num" title={row.leadTimeIsPlanning ? 'A planning allowance, not a vendor figure' : 'Quoted'}>
        {row.leadTimeWeeks}w{row.leadTimeIsPlanning ? '*' : ''}
      </td>
      {row.cells.map((c) => (
        <td key={c.milestone} className={`num tarpsCell is-${c.state}`} title={`${TARPS_MILESTONE_LABEL[c.milestone]}: ${c.plannedOn}`}>
          {c.plannedOn.slice(2, 7)}
        </td>
      ))}
      <td className={`num${row.floatDays < 0 ? ' is-late' : ''}`}>{row.floatDays}</td>
    </tr>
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