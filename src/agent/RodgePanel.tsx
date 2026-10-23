import { useCallback, useEffect, useRef, useState } from 'react';
import { VoiceConsole } from './VoiceConsole.js';
import type { Conversation } from './useConversation.js';
import { httpClient, RodgeUnavailable, type RodgeClient } from './client.js';
import {
  planProgress,
  shouldAutoAdvance,
  replanCount,
  withSkipped,
  openGate,
  spendOf,
  statusOf,
  timelineOf,
  type RunEntryView,
  type RunView,
  type AttachedChecks,
  type TimelineItem,
} from './runView.js';
import type { MetricDelta, ScenarioDiff } from './scenarioDiff.js';

interface Props {
  onClose: () => void;
  /** A question Rodge's grammar and the workbook could not answer, handed over as the goal to start from. */
  initialGoal?: string | null;
  /** Injectable so the panel can be driven without a server. */
  client?: RodgeClient;
  /**
   * The voice conversation, owned by `App`.
   *
   * Passed in rather than started here, because the corner mark has to turn red while the
   * microphone is live and that mark is in `App`. A session owned by this panel would
   * leave the mark unable to show the one state a person most needs to see — and closing
   * the panel would end a conversation mid-sentence.
   */
  conversation?: Conversation;
}

type Mode = RunView['mode'];

/**
 * Rodge.
 *
 * Both modes are on the first screen, before a goal is typed, because the choice is about
 * what the agent may do without asking and a reader should make it knowingly rather than
 * discover it in a setting. The one product in the research that shipped high autonomy
 * with no selector had to retrofit one after complaints.
 *
 * Two regions, which is the shape every surveyed product converged on: an append-only
 * stream of what happened, and a mutable panel of where things stand. The plan panel is
 * honest about being derived rather than stated — Rodge does not yet declare intent before
 * acting, so this shows what it did and says so.
 */
export function RodgePanel({ onClose, client = httpClient, conversation, initialGoal = null }: Props) {
  const [mode, setMode] = useState<Mode>('supervised');
  const [goal, setGoal] = useState(initialGoal ?? '');
  // A later hand-off replaces the goal only while nothing has been started from it.
  useEffect(() => {
    if (initialGoal) setGoal(initialGoal);
  }, [initialGoal]);
  const [run, setRun] = useState<RunView | null>(null);
  const [entries, setEntries] = useState<RunEntryView[]>([]);
  const [problem, setProblem] = useState<{ message: string; unconfigured: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [steer, setSteer] = useState('');
  const [autoRun, setAutoRun] = useState(false);
  const streamEnd = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  useEffect(() => {
    streamEnd.current?.scrollIntoView({ block: 'end' });
  }, [entries.length]);

  const guard = useCallback(async (work: () => Promise<void>) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
    } catch (error) {
      // Never swallowed. A panel that quietly does nothing is indistinguishable from an
      // agent with nothing to say, and this product cannot afford that confusion.
      setProblem(
        error instanceof RodgeUnavailable
          ? { message: error.message, unconfigured: error.unconfigured }
          : { message: error instanceof Error ? error.message : 'Something failed.', unconfigured: false },
      );
    } finally {
      setBusy(false);
    }
  }, []);

  const start = () =>
    guard(async () => {
      const created = await client.create(goal.trim(), mode);
      setRun(created);
      setEntries([]);
    });

  const advance = () =>
    guard(async () => {
      if (!run) return;
      const next = await client.step(run.runId);
      setRun(next.run);
      setEntries(next.entries);
    });

  const decide = (approved: boolean) =>
    guard(async () => {
      if (!run) return;
      setRun(await client.decide(run.runId, approved, null));
      const refreshed = await client.read(run.runId);
      setEntries(refreshed.entries);
    });

  const send = () =>
    guard(async () => {
      if (!run || !steer.trim()) return;
      await client.steer(run.runId, steer.trim());
      setSteer('');
      const refreshed = await client.read(run.runId);
      setEntries(refreshed.entries);
    });

  const stop = () =>
    guard(async () => {
      if (!run) return;
      setRun(await client.cancel(run.runId));
    });

  /*
   * Drive the run without twenty clicks.
   *
   * Each tick takes exactly one step and then re-renders, so the stream fills in front of
   * a reader rather than appearing at the end — which is the whole point of showing it.
   * It stops of its own accord at a gate, at a terminal state, and on any failure, so the
   * only way it runs away is if the server lets it, and the server has a step budget.
   *
   * Autonomous does not imply unattended: the switch is separate from the mode, because
   * "Rodge may change things without asking" and "nobody is watching" are different
   * decisions and conflating them is how a run surprises somebody.
   */
  useEffect(() => {
    if (!autoRun) return;
    if (!shouldAutoAdvance({ autoRun, run, busy, hasProblem: Boolean(problem) })) {
      // Switch itself off rather than sitting on, so the control shows the truth: this
      // run is not continuing, and nobody has to work out why it stopped moving.
      if (!busy) setAutoRun(false);
      return;
    }
    const timer = setTimeout(() => void advance(), 350);
    return () => clearTimeout(timer);
    // `advance` is recreated each render; depending on it would retrigger every tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoRun, run, busy, problem]);

  const status = run ? statusOf(run) : null;
  const spend = run ? spendOf(run) : null;
  const gate = run ? openGate(run, entries) : null;
  const terminal = Boolean(run && ['done', 'failed', 'cancelled'].includes(run.status));
  const plan = withSkipped(planProgress(entries), terminal);
  const replans = replanCount(entries);
  const items = timelineOf(entries);

  return (
    <div className="rodgeOverlay" role="dialog" aria-modal="true" aria-label="Rodge">
      <div className="rodgeHead">
        <div>
          <h2>Rodge</h2>
          <p className="rodgeLede">
            Rodge sizes and defends a case. Every figure it states comes from the engine —
            it cannot write a number of its own, and a conclusion citing one it did not
            compute is refused rather than shown.
          </p>
        </div>
        <button type="button" className="outlineButton" onClick={onClose}>
          Close
        </button>
      </div>

      {/*
        Talking to Rodge, first.

        Above the mode selector on purpose: a person who opened this panel to ask a
        question should not have to make an autonomy decision first. The questions the
        console answers are read straight off the engine and change nothing, so they need
        no mode — and the modes below govern what the agent may do, which is a different
        question from what it may say.
      */}
      {conversation ? (
        <VoiceConsole
          conversation={conversation}
          agentConfigured={!problem?.unconfigured}
        />
      ) : null}

      {/* The mode choice is first among the things that change the case, and is never
          hidden behind a setting. */}
      <div className="rodgeModes" role="radiogroup" aria-label="How much Rodge may do without asking">
        {(['supervised', 'autonomous'] as const).map((m) => (
          <button
            key={m}
            type="button"
            role="radio"
            aria-checked={mode === m}
            disabled={Boolean(run)}
            className={mode === m ? 'rodgeMode is-on' : 'rodgeMode'}
            onClick={() => setMode(m)}
          >
            <b>{m === 'supervised' ? 'Supervised' : 'Autonomous'}</b>
            <span>
              {m === 'supervised'
                ? 'Rodge proposes a change and waits. You see what it would do before it does it.'
                : 'Rodge changes the scratch scenario and reports. It still cannot touch a saved model or claim a source.'}
            </span>
          </button>
        ))}
      </div>

      {!run ? (
        <div className="rodgeStart">
          <label htmlFor="rodge-goal">What should Rodge work out?</label>
          <textarea
            id="rodge-goal"
            value={goal}
            rows={3}
            placeholder="Size the Dubai case at 120 kW racks and tell me whether it clears a 1.3 minimum DSCR"
            onChange={(e) => setGoal(e.target.value)}
          />
          <button
            type="button"
            className="actionPrimary"
            disabled={!goal.trim() || busy}
            onClick={start}
          >
            Start
          </button>
        </div>
      ) : null}

      {problem ? (
        <div className={problem.unconfigured ? 'rodgeProblem is-unconfigured' : 'rodgeProblem'}>
          <b>{problem.unconfigured ? 'Rodge is not available here' : 'That did not work'}</b>
          <span>{problem.message}</span>
        </div>
      ) : null}

      {run && status && spend ? (
        <>
          <div className="rodgeStatus">
            <span className={`rodgeTone is-${status.tone}`}>{status.label}</span>
            <span className="rodgeDetail">{status.detail}</span>
            <span className={spend.pressing ? 'rodgeSpend is-pressing' : 'rodgeSpend'}>
              {spend.text}
            </span>
          </div>

          <div className="rodgeControls">
            <button type="button" disabled={!status.canStep || busy} onClick={advance}>
              {busy ? 'Working…' : 'Take the next step'}
            </button>
            <button type="button" disabled={!status.canStop || busy} onClick={stop}>
              Stop
            </button>
            <label className="rodgeAuto">
              <input
                type="checkbox"
                checked={autoRun}
                disabled={!status.canStep && !autoRun}
                onChange={(e) => setAutoRun(e.target.checked)}
              />
              Keep going on its own
              <span>stops at a gate, at the end, and on any error</span>
            </label>
          </div>

          {gate ? <Gate item={gate} busy={busy} onDecide={decide} /> : null}

          <div className="rodgeBody">
            <section className="rodgeStream" aria-label="What Rodge has done">
              <h3>What happened</h3>
              {items.length === 0 ? (
                <p className="rodgeEmpty">Nothing yet. Take the first step.</p>
              ) : (
                <ol>
                  {items.map((item) => (
                    <li key={item.seq} className={`rodgeItem is-${item.tone}`}>
                      <span className="rodgeStep">{item.step}</span>
                      <div>
                        <b>{item.title}</b>
                        {item.detail ? <div className="rodgeItemDetail">{item.detail}</div> : null}
                        <AttachedChecksList checks={item.checks ?? null} />
                      </div>
                    </li>
                  ))}
                </ol>
              )}
              <div ref={streamEnd} />
            </section>

            <aside className="rodgePlan" aria-label="Where things stand">
              <h3>Plan{replans > 1 ? ` · re-planned ${replans - 1}×` : ''}</h3>
              {plan.length === 0 ? (
                <p className="rodgeEmpty">
                  Rodge states its plan before acting. Nothing stated yet.
                </p>
              ) : (
                <ol>
                  {plan.map((p) => (
                    <li key={p.index} className={`rodgePlanStep is-${p.outcome}`}>
                      <b>{p.stated ?? p.actual}</b>
                      {/* The word, not the colour. A deviation that reads only as a hue
                          is a deviation nobody notices. */}
                      <span>{p.outcome}</span>
                      {p.outcome === 'changed' && p.actual ? (
                        <em className="rodgePlanActual">did: {p.actual}</em>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </aside>
          </div>

          {status.canSteer ? (
            <div className="rodgeSteer">
              <input
                type="text"
                value={steer}
                placeholder="Tell Rodge something — it arrives at the next step, not mid-thought"
                onChange={(e) => setSteer(e.target.value)}
              />
              <button type="button" disabled={!steer.trim() || busy} onClick={send}>
                Queue it
              </button>
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  );
}

/** The approval gate: what it wants, and what that would do. */
/**
 * The design checks the finish gate attached to a conclusion.
 *
 * Rendered beside the prose rather than folded into it, because these are the engine's
 * words and the prose is Rodge's. The gate's promise is that a failing check reaches the
 * reader whether or not the agent chose to mention it; until this existed that promise held
 * only in the entry log, which nobody reads. Failures first, warnings after, and what Rodge
 * claims to have dealt with last — labelled as a claim, because acknowledging a failure
 * does not clear it.
 */
function AttachedChecksList({ checks }: { checks: AttachedChecks | null }) {
  if (!checks) return null;
  const { failing, warning, acknowledged, acknowledgedNotFailing } = checks;
  if (!failing.length && !warning.length) return null;
  return (
    <div className="rodgeAttached">
      {failing.length ? (
        <>
          <b className="rodgeAttachedHead">
            The engine says this case fails {failing.length} check{failing.length === 1 ? '' : 's'}
          </b>
          <ul>
            {failing.map((c) => (
              <li key={c.id} className="is-fail">
                <b>{c.label}</b> <span>{c.value}</span>
                {c.detail ? <small>{c.detail}</small> : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {warning.length ? (
        <>
          <b className="rodgeAttachedHead">And warns on {warning.length}</b>
          <ul>
            {warning.map((c) => (
              <li key={c.id} className="is-warn">
                <b>{c.label}</b> <span>{c.value}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {acknowledged.length ? (
        <small className="rodgeAttachedClaim">
          Rodge says it dealt with {acknowledged.join(', ')} — its claim, not a check.
          {acknowledgedNotFailing.length
            ? ` Of those, ${acknowledgedNotFailing.join(', ')} ${acknowledgedNotFailing.length === 1 ? 'is' : 'are'} not failing.`
            : ''}
        </small>
      ) : null}
    </div>
  );
}

function Gate({
  item,
  busy,
  onDecide,
}: {
  item: TimelineItem;
  busy: boolean;
  onDecide: (approved: boolean) => void;
}) {
  const diff = item.diff ?? null;
  return (
    <div className="rodgeGate">
      <b>Rodge proposed a change and stopped</b>
      {item.detail ? <p>{item.detail}</p> : null}
      {diff ? <DiffTable diff={diff} /> : <p className="rodgeEmpty">No preview was computed.</p>}
      <div className="rodgeGateActions">
        <button type="button" className="actionPrimary" disabled={busy} onClick={() => onDecide(true)}>
          Apply it
        </button>
        <button type="button" className="outlineButton" disabled={busy} onClick={() => onDecide(false)}>
          Reject
        </button>
      </div>
    </div>
  );
}

/** Before and after, on the headlines a lender argues about. */
function DiffTable({ diff }: { diff: ScenarioDiff }) {
  if (diff.error) {
    return (
      <p className="rodgeBroken">
        This change cannot be computed, so there is nothing to approve: {diff.error}
      </p>
    );
  }
  const moved = diff.metrics.filter((m) => m.direction !== 'flat');
  return (
    <>
      <ul className="rodgeChanges">
        {diff.changes.map((c) => (
          <li key={`${c.section}.${c.field}`}>
            <code>
              {c.section}.{c.field}
            </code>{' '}
            {String(c.before)} → <b>{String(c.after)}</b>
          </li>
        ))}
      </ul>
      {moved.length === 0 ? (
        <p className="rodgeEmpty">Nothing on the headlines moves.</p>
      ) : (
        <table className="rodgeDiff">
          <tbody>
            {moved.map((m) => (
              <MetricRow key={m.key} metric={m} />
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

function MetricRow({ metric }: { metric: MetricDelta }) {
  const unknown = metric.direction === 'unknown';
  // Direction is not good news: a rising cost and a rising return are both "up".
  const good = !unknown && (metric.direction === 'up') !== metric.lowerIsBetter;
  const fmt = (v: number | null) => (v === null ? 'unknown' : v.toLocaleString('en-US', { maximumFractionDigits: 2 }));
  return (
    <tr className={unknown ? 'is-unknown' : good ? 'is-good' : 'is-bad'}>
      <th scope="row">{metric.label}</th>
      <td>{fmt(metric.before)}</td>
      <td aria-hidden="true">→</td>
      <td>
        <b>{fmt(metric.after)}</b>
      </td>
      {/* The word, not only the colour. */}
      <td className="rodgeVerdict">{unknown ? 'unknown' : good ? 'better' : 'worse'}</td>
    </tr>
  );
}
