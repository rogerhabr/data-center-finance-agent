import { useEffect, useMemo, useState } from 'react';
import type { Discipline, Handoff, PanelReport } from '../agents/types';

/**
 * The working diagram: who hands what to whom, with the numbers on the edges.
 *
 * The resting state is the whole graph, because the dependencies are what the
 * diagram is for. The replay walks the hand-offs in order so the path from an IT
 * load to a levered IRR can be shown to someone rather than described — and
 * because two of those edges run backwards, which is the part that surprises
 * people and the part a static list of stages hides.
 */

interface Props {
  report: PanelReport;
  onClose: () => void;
}

type NodeKey = Discipline | 'brief' | 'result';

const NODES: Array<{ key: NodeKey; label: string; sub: string; x: number; y: number }> = [
  { key: 'brief', label: 'The brief', sub: 'load · site · tier', x: 90, y: 250 },
  { key: 'electrical', label: 'Electrical', sub: 'power infrastructure', x: 330, y: 120 },
  { key: 'mechanical', label: 'Mechanical', sub: 'cooling infrastructure', x: 330, y: 380 },
  { key: 'financial', label: 'Financial', sub: 'project finance', x: 620, y: 250 },
  { key: 'result', label: 'The case', sub: 'cost · return · cover', x: 870, y: 250 },
];

const NODE_W = 150;
const NODE_H = 66;

const centre = (key: NodeKey) => {
  const n = NODES.find((x) => x.key === key)!;
  return { x: n.x + NODE_W / 2, y: n.y + NODE_H / 2 };
};

/**
 * A curved edge between two nodes, bowed away from the straight line so the
 * forward and feedback edges between the same pair never sit on top of oneanother.
 */
function edgePath(from: NodeKey, to: NodeKey, feedback: boolean): string {
  const a = centre(from);
  const b = centre(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  // Normal to the line, flipped for feedback so the pair reads as a round trip.
  const bow = (feedback ? -1 : 1) * Math.min(70, len * 0.22);
  const mx = (a.x + b.x) / 2 + (-dy / len) * bow;
  const my = (a.y + b.y) / 2 + (dx / len) * bow;
  return `M ${a.x} ${a.y} Q ${mx} ${my} ${b.x} ${b.y}`;
}

function midpoint(from: NodeKey, to: NodeKey, feedback: boolean) {
  const a = centre(from);
  const b = centre(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const bow = (feedback ? -1 : 1) * Math.min(70, len * 0.22);
  const mx = (a.x + b.x) / 2 + (-dy / len) * bow;
  const my = (a.y + b.y) / 2 + (dx / len) * bow;
  // Quadratic midpoint, not the control point.
  return { x: (a.x + 2 * mx + b.x) / 4, y: (a.y + 2 * my + b.y) / 4 };
}

export function AgentGraph({ report, onClose }: Props) {
  const steps = report.handoffs;
  // -1 is the resting state: everything visible, nothing highlighted.
  const [step, setStep] = useState(-1);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    if (!playing) return;
    const id = window.setTimeout(() => {
      setStep((s) => {
        if (s >= steps.length - 1) {
          setPlaying(false);
          return s;
        }
        return s + 1;
      });
    }, 1400);
    return () => window.clearTimeout(id);
  }, [playing, step, steps.length]);

  // Escape closes, which is what every reader tries first.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const active = step >= 0 ? steps[step] : undefined;
  const doneKeys = useMemo(
    () => new Set(steps.slice(0, Math.max(0, step + 1)).map((h) => h.id)),
    [steps, step],
  );

  const nodeState = (key: NodeKey): 'idle' | 'working' | 'done' => {
    if (step < 0) return 'done';
    if (!active) return 'idle';
    if (active.to === key) return 'working';
    const reached = steps.slice(0, step + 1).some((h) => h.from === key || h.to === key);
    return reached ? 'done' : 'idle';
  };

  const play = () => {
    setStep(-1);
    setPlaying(true);
    // Start on the first hand-off rather than waiting a beat on nothing.
    window.setTimeout(() => setStep(0), 60);
  };

  return (
    <div className="agentModalScrim" role="dialog" aria-modal="true" aria-label="How the panel works">
      <div className="agentModal">
        <header>
          <div>
            <span>THE PANEL AT WORK</span>
            <h2>How the three disciplines feed each other</h2>
          </div>
          <button type="button" className="agentModalClose" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <svg viewBox="0 0 1040 520" className="agentSvg" role="img" aria-label="Agent dependency graph">
          <defs>
            <marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 10 5 L 0 10 z" fill="currentColor" />
            </marker>
          </defs>

          {steps.map((h) => {
            const isActive = active?.id === h.id;
            const isDone = doneKeys.has(h.id);
            const cls = `agentEdge${h.feedback ? ' is-feedback' : ''}${
              isActive ? ' is-active' : step < 0 || isDone ? ' is-done' : ' is-idle'
            }`;
            const m = midpoint(h.from, h.to, Boolean(h.feedback));
            return (
              <g key={h.id} className={cls}>
                <path d={edgePath(h.from, h.to, Boolean(h.feedback))} markerEnd="url(#arw)" />
                {isActive ? (
                  <text x={m.x} y={m.y - 6} textAnchor="middle" className="agentEdgeLabel">
                    <tspan x={m.x} dy="0">{h.label}</tspan>
                    <tspan x={m.x} dy="14" className="agentEdgeValue">{h.value}</tspan>
                  </text>
                ) : null}
              </g>
            );
          })}

          {NODES.map((n) => {
            const state = nodeState(n.key);
            return (
              <g key={n.key} className={`agentNode is-${n.key} is-${state}`}>
                <rect x={n.x} y={n.y} width={NODE_W} height={NODE_H} rx="8" />
                <text x={n.x + NODE_W / 2} y={n.y + 27} textAnchor="middle" className="agentNodeLabel">
                  {n.label}
                </text>
                <text x={n.x + NODE_W / 2} y={n.y + 46} textAnchor="middle" className="agentNodeSub">
                  {n.sub}
                </text>
              </g>
            );
          })}
        </svg>

        <div className="agentReplay">
          <button type="button" className="primaryButton" onClick={play} disabled={playing}>
            {playing ? 'Playing…' : '▶ Replay the hand-offs'}
          </button>
          <button
            type="button"
            className="outlineButton"
            onClick={() => {
              setPlaying(false);
              setStep(-1);
            }}
          >
            Show the whole graph
          </button>
          <div className="agentReplayTrack" role="group" aria-label="Hand-off steps">
            {steps.map((h, i) => (
              <button
                key={h.id}
                type="button"
                className={`agentReplayDot${i === step ? ' is-active' : ''}${h.feedback ? ' is-feedback' : ''}`}
                aria-label={h.label}
                onClick={() => {
                  setPlaying(false);
                  setStep(i);
                }}
              />
            ))}
          </div>
        </div>

        <div className="agentStepCard">
          {active ? (
            <>
              <span>
                {labelOf(active.from)} → {labelOf(active.to)}
                {active.feedback ? <em className="agentFeedbackTag">feedback</em> : null}
              </span>
              <b>
                {active.label}: {active.value}
              </b>
              <p>{active.why}</p>
            </>
          ) : (
            <>
              <span>RESTING STATE</span>
              <b>{report.summary}</b>
              <p>
                Solid edges run with the work; the two dashed ones run back against it — the
                cooling design&apos;s own draw landing on the electrical sizing, and the analyst
                pricing a design choice for the engineer who made it. Those are what make this a
                loop rather than a relay. Play the replay to walk them in order.
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function labelOf(key: Handoff['from'] | Handoff['to']): string {
  return NODES.find((n) => n.key === key)?.label ?? String(key);
}
