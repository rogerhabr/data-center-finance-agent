import { useEffect, useRef, useState } from 'react';
import { agentProgress, panelProgress, type AgentProgress } from '../agents/progress';
import type { PanelReport } from '../agents/types';

/**
 * The panel at work, on every stage.
 *
 * Five bars, one per discipline, showing how much of what each specialist owns
 * is currently settled — and flashing when that specialist's answer moves.
 *
 * **On the flash.** It is a single soft pulse of about three quarters of a
 * second, not a repeating blink. Content that flashes more than three times a
 * second is a seizure risk and WCAG forbids it outright, so nothing here
 * repeats on a timer: a bar lights because that discipline's own output
 * genuinely changed, and then settles. Under `prefers-reduced-motion` the
 * change is still shown — the bar moves to its new width — but the pulse and
 * the width transition are dropped, because a reader who has asked for less
 * movement has asked for less movement.
 *
 * **On the colour.** Five hues at this size sit past the point where colour can
 * carry identity on its own: the best separable set available on this surface
 * reaches ΔE 9.4 under colour-vision deficiency, which clears the floor, but
 * only 14.0 at normal vision on the mechanical-financial pair. So every bar is
 * named. Colour is the supporting cue and the label is the identity, which is
 * the right way round for five series regardless.
 */

interface Props {
  report: PanelReport;
  /** Takes the reader to the panel itself. */
  onOpen: () => void;
}

/** How long a bar stays lit after its discipline's answer moves. */
const PULSE_MS = 750;

function Bar({ row, lit }: { row: AgentProgress; lit: boolean }) {
  const pct = Math.round(row.progress * 100);
  const state = row.pending
    ? 'pending'
    : row.failing > 0
      ? 'failing'
      : row.outstanding > 0
        ? 'working'
        : 'settled';

  return (
    <div
      className={`pulseBar is-${row.discipline} is-${state}${lit ? ' is-lit' : ''}`}
      title={
        row.pending
          ? `${row.label}: waiting for enough of the case to report on.`
          : `${row.label}: ${row.settled} of ${row.total} checks settled` +
            (row.failing > 0 ? `, ${row.failing} failing` : '') +
            '.'
      }
    >
      <span className="pulseLabel">
        {row.label}
        {/*
          A count, not a percentage. "0%" beside a discipline reads as one that
          is not working; "0/3" says it has three things to settle and has
          settled none of them, which is the actual state and explains itself.
          The bar carries the proportion.
        */}
        <em>{row.pending ? '—' : `${row.settled}/${row.total}`}</em>
      </span>
      <span className="pulseTrack">
        <i style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

export function AgentPulse({ report, onOpen }: Props) {
  const rows = agentProgress(report);
  const total = panelProgress(rows);

  /**
   * Which bars are lit.
   *
   * Held per discipline rather than as one flag, so two specialists whose
   * answers move a moment apart each get their own pulse instead of sharing
   * whichever one fired last.
   */
  const [lit, setLit] = useState<Record<string, number>>({});
  const seen = useRef<Record<string, string>>({});
  const timers = useRef<Record<string, number>>({});

  useEffect(() => {
    for (const row of rows) {
      const previous = seen.current[row.discipline];
      seen.current[row.discipline] = row.signature;
      // The first render establishes a baseline; it is not a change, and
      // lighting every bar on arrival would say the panel had just done five
      // things when it has done nothing.
      if (previous === undefined || previous === row.signature) continue;

      setLit((current) => ({ ...current, [row.discipline]: (current[row.discipline] ?? 0) + 1 }));
      window.clearTimeout(timers.current[row.discipline]);
      timers.current[row.discipline] = window.setTimeout(() => {
        setLit((current) => {
          const next = { ...current };
          delete next[row.discipline];
          return next;
        });
      }, PULSE_MS);
    }
  });

  useEffect(
    () => () => {
      for (const id of Object.values(timers.current)) window.clearTimeout(id);
    },
    [],
  );

  return (
    <section className="agentPulse" aria-label="What each specialist has settled">
      <div className="pulseHead">
        <span>THE PANEL</span>
        <b>
          {total.total === 0
            ? 'Waiting on the case'
            : `${total.settled} of ${total.total} checks settled`}
          {total.failing > 0 ? <em className="pulseFailing"> · {total.failing} failing</em> : null}
        </b>
      </div>

      <div className="pulseBars">
        {rows.map((row) => (
          <Bar key={row.discipline} row={row} lit={lit[row.discipline] !== undefined} />
        ))}
      </div>

      <button type="button" className="pulseOpen" onClick={onOpen}>
        Open the panel →
      </button>

      {/*
        The same figures as text, announced only when they change. The bars are
        decorative to a screen reader — a width is not a number — so the state
        is carried here instead.
      */}
      <p className="visuallyHidden" aria-live="polite">
        {rows
          .map((r) => `${r.label} ${r.pending ? 'waiting' : `${Math.round(r.progress * 100)} per cent settled`}`)
          .join('. ')}
      </p>
    </section>
  );
}
