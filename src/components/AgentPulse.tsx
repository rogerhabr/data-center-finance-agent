import { useEffect, useRef, useState } from 'react';
import { agentProgress, panelProgress, type AgentProgress } from '../agents/progress.js';
import type { PanelReport } from '../agents/types.js';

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
  /**
   * A pass is running and `report` is the previous answer.
   *
   * The strip says so rather than presenting a stale number as current. It is on
   * for exactly as long as the computation runs — nothing here fakes a delay to
   * look busy.
   */
  working?: boolean;
  /** How long the last completed pass took, so the strip can say what it cost. */
  lastPassMs?: number;
  /** Takes the reader to the panel itself. */
  onOpen: () => void;
}

/** How long a bar stays lit after its discipline's answer moves. */
const PULSE_MS = 750;

/** Matches the CSS width transition, so the count and the fill travel together. */
const TRAVEL_MS = 420;

/**
 * A number that travels to its target instead of jumping.
 *
 * The fill has always glided and the count beside it always snapped, which read as
 * a bar animating towards a number that had already changed. Both move together
 * now, on the same duration as the CSS transition.
 *
 * Under `prefers-reduced-motion` it goes straight there. A reader who has asked for
 * less movement has asked for less movement, and the number is the information —
 * the travel is only how it arrives.
 */
function useTravellingNumber(target: number): number {
  const reduced = usePrefersReducedMotion();
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  const raf = useRef(0);

  useEffect(() => {
    if (reduced) {
      from.current = target;
      setShown(target);
      return;
    }
    const start = performance.now();
    const origin = from.current;
    if (origin === target) return;

    const step = (now: number) => {
      const t = Math.min(1, (now - start) / TRAVEL_MS);
      // The same ease as the CSS transition on the fill.
      const eased = 1 - Math.pow(1 - t, 3);
      const value = origin + (target - origin) * eased;
      setShown(value);
      if (t < 1) raf.current = requestAnimationFrame(step);
      else from.current = target;
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [target, reduced]);

  return shown;
}

function usePrefersReducedMotion(): boolean {
  const [reduced, setReduced] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)').matches
      : false,
  );
  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const q = window.matchMedia('(prefers-reduced-motion: reduce)');
    const on = () => setReduced(q.matches);
    q.addEventListener('change', on);
    return () => q.removeEventListener('change', on);
  }, []);
  return reduced;
}

/**
 * True from the frame after mount, so a width can be transitioned into.
 *
 * A bar rendered straight at its final width does not animate — there is nothing
 * for the transition to travel from, so the strip simply appeared fully drawn and
 * the fill was never seen. Rendering at zero and moving on the next frame makes the
 * arrival the animation it was always meant to be.
 */
function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    const id = requestAnimationFrame(() => setMounted(true));
    return () => cancelAnimationFrame(id);
  }, []);
  return mounted;
}

function Bar({ row, lit, working }: { row: AgentProgress; lit: boolean; working: boolean }) {
  const mounted = useMounted();
  // Travels from zero on arrival, and from its last value on every change after.
  const pct = mounted ? Math.round(row.progress * 100) : 0;
  const settled = useTravellingNumber(row.settled);
  const state = row.pending
    ? 'pending'
    : row.failing > 0
      ? 'failing'
      : row.outstanding > 0
        ? 'working'
        : 'settled';

  return (
    <div
      className={`pulseBar is-${row.discipline} is-${state}${lit ? ' is-lit' : ''}${working ? ' is-busy' : ''}`}
      title={
        working
          ? `${row.label}: recomputing. Showing the previous answer, ${row.settled} of ${row.total} settled.`
          : row.pending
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

          The left-hand figure travels rather than snapping, so it arrives with the
          fill instead of ahead of it. It is rounded for display only — the number
          it is travelling towards is exact.
        */}
        <em>{row.pending ? '\u2014' : `${Math.round(settled)}/${row.total}`}</em>
      </span>
      <span className="pulseTrack">
        <i style={{ width: `${pct}%` }} />
      </span>
    </div>
  );
}

export function AgentPulse({ report, working = false, lastPassMs, onOpen }: Props) {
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
          {working
            ? 'The specialists are re-reading the case\u2026'
            : total.total === 0
              ? 'Waiting on the case'
              : `${total.settled} of ${total.total} checks settled`}
          {!working && total.failing > 0 ? (
            <em className="pulseFailing"> · {total.failing} failing</em>
          ) : null}
          {/* What the last pass cost, shown only when it was slow enough to have
              been felt. A reader who noticed the wait is owed the number. */}
          {!working && lastPassMs !== undefined && lastPassMs >= 100 ? (
            <em className="pulseCost"> · {Math.round(lastPassMs)} ms</em>
          ) : null}
        </b>
      </div>

      <div className="pulseBars">
        {rows.map((row) => (
          <Bar
            key={row.discipline}
            row={row}
            lit={lit[row.discipline] !== undefined}
            working={working}
          />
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
        {working ? 'Recomputing. ' : ''}
        {rows
          .map((r) => `${r.label} ${r.pending ? 'waiting' : `${Math.round(r.progress * 100)} per cent settled`}`)
          .join('. ')}
      </p>
    </section>
  );
}
