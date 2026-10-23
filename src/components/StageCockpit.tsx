import { num, pct, ratio, usd } from '../format.js';
import { flowState, type Cockpit, type CockpitMetric } from '../stages/cockpit.js';
import { STAGES, stageRef, type Stage } from '../state.js';

/**
 * The panel at the head of every stage: what this page decides, what it has produced, and
 * whether anything is stopping you.
 *
 * It replaces a bare heading above a form. The thing it is for is orientation — a reader
 * arriving at stage 06 of 12 could previously see eighty fields and nothing about why they
 * were being asked, what the page had already settled, or which pages they had finished.
 *
 * The one visual rule that matters: an unknown figure is rendered as the word *unknown*
 * with its reason beside it, never as a dash and never as zero. A dash reads as "nothing
 * here", and zero reads as a measurement. Neither is true of a tariff nobody has entered.
 */

interface StageCockpitProps {
  cockpit: Cockpit;
  onGo: (stage: Stage) => void;
  /** Applies one recommendation, for the flagged values listed here. */
  onApply: (section: string, key: string, value: number) => void;
}

/** Renders a metric's value, or says it is unknown. */
function Value({ metric }: { metric: CockpitMetric }) {
  if (metric.value === null) {
    return (
      <b className="cockpitUnknown" title={metric.unknownBecause}>
        unknown
      </b>
    );
  }
  const v = metric.value;
  switch (metric.format) {
    case 'usd':
      return <b>{usd(v)}</b>;
    case 'usdPerMw':
      return (
        <b>
          {usd(v)}
          <small>/MW</small>
        </b>
      );
    case 'pct':
      return <b>{pct(v)}</b>;
    case 'ratio':
      return <b>{ratio(v, 3)}</b>;
    case 'ratioX':
      return (
        <b>
          {ratio(v)}
          <small>×</small>
        </b>
      );
    case 'months':
      return (
        <b>
          {num(v)}
          <small>mo</small>
        </b>
      );
    default:
      return <b>{num(v)}</b>;
  }
}

export function StageCockpit({ cockpit, onGo, onApply }: StageCockpitProps) {
  const flow = flowState(cockpit);
  const nextLabel = cockpit.next ? stageRef(cockpit.next) : null;
  const previousLabel = cockpit.previous ? stageRef(cockpit.previous) : null;
  const phase = STAGES.find((s) => s.key === cockpit.stage)?.phase;

  return (
    <section className="cockpit" aria-label="What this stage decides">
      <div className="cockpitHead">
        <p className="cockpitDecides">{cockpit.decides}</p>
        {cockpit.needs ? (
          <p className="cockpitNeeds">
            <i>Reads from earlier stages.</i> {cockpit.needs}
          </p>
        ) : null}
      </div>

      {/* What the stage has produced. Every figure is the engine's; nothing here is
          recomputed, because a second implementation of a headline is how two numbers
          for one quantity get into a codebase. */}
      <ul className="cockpitMetrics">
        {cockpit.metrics.map((metric) => (
          <li key={metric.label} className={metric.value === null ? 'is-unknown' : undefined}>
            <span className="cockpitMetricLabel">{metric.label}</span>
            <Value metric={metric} />
            {metric.value === null ? (
              <small className="cockpitWhy">{metric.unknownBecause}</small>
            ) : metric.note ? (
              <small>{metric.note}</small>
            ) : null}
          </li>
        ))}
      </ul>

      <div className="cockpitFoot">
        <div className={`cockpitFlow is-${flow.tone}`}>
          <b>{flow.tone === 'stop' ? 'Will not produce output' : flow.tone === 'check' ? 'Worth a look' : 'Clear'}</b>
          <span>{flow.message}</span>
        </div>
        {/* A count, not a score. "14 of 23 set by hand" is a fact; "61% complete" is a
            claim that the other nine are wrong, and a field left at its default may be
            exactly right for the case. */}
        <p className="cockpitTouched">
          <b>
            {cockpit.touched.set} of {cockpit.touched.total}
          </b>{' '}
          values on this stage have been set by hand. The rest are at their defaults, which
          may be right — this is a count, not a score.
        </p>
      </div>

      {cockpit.open.length ? (
        <details className="cockpitOpen" open={cockpit.blocking.length > 0}>
          <summary>
            {cockpit.open.length} value{cockpit.open.length === 1 ? '' : 's'} flagged on this
            stage
            {cockpit.blocking.length
              ? ` — ${cockpit.blocking.length} of them will produce no usable output`
              : ''}
          </summary>
          <ul>
            {cockpit.open.map((item) => (
              <li key={`${item.section}.${item.key}`} className={`is-${item.level}`}>
                <span>
                  <i>{item.label}</i> {item.message}
                </span>
                {item.recommended === undefined ? null : (
                  <button
                    type="button"
                    onClick={() => onApply(item.section, item.key, item.recommended as number)}
                  >
                    Use {(item.recommended as number).toLocaleString('en-US')}
                  </button>
                )}
              </li>
            ))}
          </ul>
        </details>
      ) : null}

      {/* The flow, at the head of the page as well as the foot. A reader who has read the
          cockpit and decided this stage is somebody else's job should not have to scroll
          a four-thousand-pixel form to leave it. */}
      <nav className="cockpitFlowNav" aria-label="Stage flow">
        {previousLabel && cockpit.previous ? (
          <button type="button" className="outlineButton" onClick={() => onGo(cockpit.previous as Stage)}>
            ← {previousLabel}
          </button>
        ) : (
          <span />
        )}
        <span className="cockpitPhase">{phase ? phaseLabel(phase) : null}</span>
        {nextLabel && cockpit.next ? (
          <button
            type="button"
            className={flow.tone === 'stop' ? 'actionPrimary has-blocking' : 'actionPrimary'}
            onClick={() => onGo(cockpit.next as Stage)}
          >
            {nextLabel} →
          </button>
        ) : (
          <span />
        )}
      </nav>
    </section>
  );
}

const PHASE_LABEL: Record<string, string> = {
  build: 'Describing the building',
  commit: 'Committing to deliver and fund it',
  test: 'Trying to break it',
  argue: 'Defending it',
};

function phaseLabel(phase: string): string {
  return PHASE_LABEL[phase] ?? phase;
}
