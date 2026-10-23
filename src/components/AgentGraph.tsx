import { useEffect, useMemo, useState } from 'react';
import type { Discipline, Handoff, PanelReport } from '../agents/types.js';

/**
 * The working diagram: who hands what to whom, with the numbers on the edges.
 *
 * The resting state is the whole graph, because the dependencies are what the
 * diagram is for. The replay walks the hand-offs in order so the path from an IT
 * load to a levered IRR can be shown to someone rather than described — and
 * because several of those edges run backwards, which is the part that surprises
 * people and the part a static list of stages hides.
 */

interface Props {
  report: PanelReport;
  onClose: () => void;
}

type NodeKey = Discipline | 'brief' | 'result';

/**
 * Two bands. The design disciplines above, the delivery ones below, the brief
 * feeding both and the case coming out the right.
 *
 * Laid out so the edges that matter most do not cross: the engineering loop
 * stays in the top band, the delivery loop in the bottom one, and only the four
 * edges that reach the analyst span between them — which is the truth of it,
 * because the analyst is where the two halves of a project actually meet.
 */
const NODES: Array<{ key: NodeKey; label: string; sub: string; x: number; y: number }> = [
  { key: 'brief', label: 'The brief', sub: 'load · site · tier', x: 40, y: 240 },
  { key: 'electrical', label: 'Electrical', sub: 'power infrastructure', x: 300, y: 60 },
  { key: 'mechanical', label: 'Mechanical', sub: 'cooling infrastructure', x: 300, y: 230 },
  { key: 'pmo', label: 'Delivery / PMO', sub: 'programme controls', x: 300, y: 400 },
  { key: 'procurement', label: 'Procurement', sub: 'packages · vendors', x: 530, y: 400 },
  { key: 'financial', label: 'Financial', sub: 'project finance', x: 730, y: 200 },
  { key: 'result', label: 'The case', sub: 'cost · return · cover', x: 960, y: 240 },
];

const NODE_W = 150;
const NODE_H = 66;

const centre = (key: NodeKey) => {
  const n = NODES.find((x) => x.key === key)!;
  return { x: n.x + NODE_W / 2, y: n.y + NODE_H / 2 };
};

/** Clearance between a node's edge and the end of an arrow pointing at it. */
const NODE_GAP = 9;

/**
 * Walks back from a node's centre, towards `fromX/fromY`, until it leaves the
 * box.
 *
 * Without this an edge runs to the centre of its target and the arrowhead is
 * drawn *inside* the node, on top of the label — which is what the first version
 * did, and it sat squarely over "project finance" and "cost · return · cover".
 */
function onBoundary(
  centreX: number,
  centreY: number,
  fromX: number,
  fromY: number,
): { x: number; y: number } {
  const dx = centreX - fromX;
  const dy = centreY - fromY;
  if (dx === 0 && dy === 0) return { x: centreX, y: centreY };
  const halfW = NODE_W / 2 + NODE_GAP;
  const halfH = NODE_H / 2 + NODE_GAP;
  // How far back along the approach each axis would have to travel to clear the
  // box; the nearer of the two is where the boundary actually is.
  const scale = Math.min(
    dx !== 0 ? halfW / Math.abs(dx) : Number.POSITIVE_INFINITY,
    dy !== 0 ? halfH / Math.abs(dy) : Number.POSITIVE_INFINITY,
  );
  return { x: centreX - dx * scale, y: centreY - dy * scale };
}

/**
 * The geometry of one edge: bowed away from the straight line so the forward and
 * feedback edges between a pair never sit on top of one another, and clipped at
 * both ends so it runs between the boxes rather than under them.
 */
function edgeGeometry(from: NodeKey, to: NodeKey, feedback: boolean, fan = 0) {
  const a = centre(from);
  const b = centre(to);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  // Normal to the line, flipped for feedback so the pair reads as a round trip.
  const bow = (feedback ? -1 : 1) * Math.min(70, len * 0.22);
  const mx = (a.x + b.x) / 2 + (-dy / len) * bow;
  const my = (a.y + b.y) / 2 + (dx / len) * bow;
  // Each end is trimmed along its own approach — the control point, not the far
  // node — so a bowed edge leaves and arrives pointing the way it is curving.
  const start = onBoundary(a.x, a.y, mx, my);
  // Arrivals are spread along the normal so several edges landing on one node
  // from similar directions do not stack their arrowheads on the same pixel,
  // which made it impossible to tell which head belonged to which edge.
  const spread = fan * 11;
  const end = onBoundary(b.x + (-dy / len) * spread, b.y + (dx / len) * spread, mx, my);
  return { start, end, mx, my };
}

/**
 * How far along a node's edge each arrival is nudged.
 *
 * Counted per target so the fan is symmetric: one edge arrives dead centre, two
 * straddle it, three sit at -1, 0, +1.
 */
function fanOf(steps: readonly Handoff[], h: Handoff): number {
  const siblings = steps.filter((x) => x.to === h.to);
  if (siblings.length < 2) return 0;
  const index = siblings.findIndex((x) => x.id === h.id);
  return index - (siblings.length - 1) / 2;
}

function edgePath(from: NodeKey, to: NodeKey, feedback: boolean, fan = 0): string {
  const g = edgeGeometry(from, to, feedback, fan);
  return `M ${g.start.x} ${g.start.y} Q ${g.mx} ${g.my} ${g.end.x} ${g.end.y}`;
}

function midpoint(from: NodeKey, to: NodeKey, feedback: boolean, fan = 0) {
  const g = edgeGeometry(from, to, feedback, fan);
  // Quadratic midpoint, not the control point.
  return { x: (g.start.x + 2 * g.mx + g.end.x) / 4, y: (g.start.y + 2 * g.my + g.end.y) / 4 };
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

  // Counted rather than written: the last two times an edge was added, the prose
  // under the diagram went on claiming there were three of them.
  const feedbackCount = steps.filter((h) => h.feedback).length;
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
            <h2>How the {report.agents.length} disciplines feed each other</h2>
          </div>
          <button type="button" className="agentModalClose" onClick={onClose} aria-label="Close">
            ✕
          </button>
        </header>

        <svg viewBox="0 30 1160 470" className="agentSvg" role="img" aria-label="Agent dependency graph">
          <defs>
            <marker id="arw" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              {/* context-stroke makes each arrowhead take its own edge's colour, so
                  where two edges cross it is clear which head belongs to which. */}
              <path d="M 0 0 L 10 5 L 0 10 z" fill="context-stroke" />
            </marker>
          </defs>

          {steps.map((h) => {
            const isActive = active?.id === h.id;
            const isDone = doneKeys.has(h.id);
            const cls = `agentEdge${h.feedback ? ' is-feedback' : ''}${
              isActive ? ' is-active' : step < 0 || isDone ? ' is-done' : ' is-idle'
            }`;
            const fan = fanOf(steps, h);
            const m = midpoint(h.from, h.to, Boolean(h.feedback), fan);
            // The label needs a plate under it or the edge runs through the text.
            // SVG cannot measure a string before it is laid out, so the plate is
            // sized from the longer of the two lines at the ~5.6px per character
            // this weight and size actually sets at.
            const plateW = Math.max(h.label.length, h.value.length) * 5.6 + 18;
            return (
              <g key={h.id} className={cls}>
                <path d={edgePath(h.from, h.to, Boolean(h.feedback), fan)} markerEnd="url(#arw)" />
                {isActive ? (
                  <>
                    <rect
                      className="agentEdgePlate"
                      x={m.x - plateW / 2}
                      y={m.y - 20}
                      width={plateW}
                      height={34}
                      rx="4"
                    />
                    <text x={m.x} y={m.y - 6} textAnchor="middle" className="agentEdgeLabel">
                      <tspan x={m.x} dy="0">{h.label}</tspan>
                      <tspan x={m.x} dy="14" className="agentEdgeValue">{h.value}</tspan>
                    </text>
                  </>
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
          <button type="button" className="actionPrimary" onClick={play} disabled={playing}>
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
                Solid edges run with the work; the {feedbackCount} dashed ones run back against
                it — the cooling design&apos;s own draw landing on the electrical sizing, the
                analyst pricing each choice for the engineer who made it, and the long-lead package
                that comes back at the programme. Those are what make this a loop rather than a
                relay. Play the replay to walk them in order.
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
