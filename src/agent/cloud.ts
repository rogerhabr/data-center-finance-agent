/**
 * The shape of the voice: a cloud that never stops moving.
 *
 * Four states, told apart by colour in the stylesheet and by temperament here: listening is
 * alert and quick, thinking rolls slowly, speaking breathes with a steadier pulse, idle is
 * nearly still. The outline is a circle whose radius is bent by three slow waves of different
 * periods, so it never repeats and never looks like a gear. Pure, so it can be measured: the
 * path is a function of the state and the time, nothing else.
 */

export type CloudMode = 'idle' | 'listening' | 'thinking' | 'speaking';

interface Temperament {
  /** How far the outline strays from the circle, as a fraction of the radius. */
  sway: number;
  /** How fast the waves travel. */
  pace: number;
}

export const TEMPERAMENT: Record<CloudMode, Temperament> = {
  idle: { sway: 0.05, pace: 0.35 },
  listening: { sway: 0.16, pace: 1.6 },
  thinking: { sway: 0.12, pace: 0.8 },
  speaking: { sway: 0.1, pace: 1.1 },
};

export const POINTS = 96;

/** Radius at angle θ and time t (seconds), in units of the base radius. */
export function radiusAt(theta: number, t: number, mode: CloudMode, phase = 0): number {
  const { sway, pace } = TEMPERAMENT[mode];
  const s = t * pace + phase;
  const wave =
    0.5 * Math.sin(3 * theta + s * 0.9) +
    0.3 * Math.sin(5 * theta - s * 1.3 + 1.7) +
    0.2 * Math.sin(2 * theta + s * 0.5 + 0.4);
  return 1 + sway * wave;
}

/** An SVG path for the outline, centred at (cx, cy), base radius r. Closed, in absolute coordinates. */
export function cloudPath(t: number, mode: CloudMode, cx: number, cy: number, r: number, phase = 0): string {
  const parts: string[] = [];
  for (let i = 0; i < POINTS; i += 1) {
    const theta = (i / POINTS) * 2 * Math.PI;
    const rr = r * radiusAt(theta, t, mode, phase);
    const x = cx + rr * Math.cos(theta);
    const y = cy + rr * Math.sin(theta);
    parts.push(`${i === 0 ? 'M' : 'L'}${x.toFixed(2)} ${y.toFixed(2)}`);
  }
  return `${parts.join(' ')} Z`;
}

/**
 * The one line under the face, in the words of what is happening. Replaces four controls
 * that said overlapping things ("Microphone open", "Hearing you", "Speaking", "Stop
 * speaking"): the reader could not tell when it was their turn. Every state says whose turn
 * it is and what a tap on the face will do.
 */
export interface FaceContext {
  /** Words have started arriving. */
  hearing: boolean;
  /** The run is at a gate: the agent is waiting on the person. */
  waiting: boolean;
  /** The microphone is not open because something went wrong, and this is what. */
  trouble: string | null;
  /** Whether the reader can cut a line short by talking over it. */
  bargeIn: boolean;
}

export function faceWords(mode: CloudMode, ctx: FaceContext): string {
  switch (mode) {
    case 'speaking':
      return ctx.bargeIn ? 'Speaking. Talk over it, or tap to interrupt.' : 'Speaking. Tap to interrupt.';
    case 'thinking':
      return 'Working it out…';
    case 'listening':
      if (ctx.hearing) return 'Hearing you…';
      return ctx.waiting ? 'Listening for your answer. Tap to stop.' : 'Listening. Tap to stop.';
    default:
      return ctx.trouble ? 'Microphone off. Tap to try again.' : 'Tap to talk.';
  }
}

/**
 * The diagnostics as one line a person can read out over the phone. Counts, not adjectives.
 */
export interface SpokenCounts {
  /** Sentences played through the natural voice's audio element. */
  natural: number;
  /** Sentences given to the browser's own synthesiser, which an iPhone mutes in silent mode. */
  browser: number;
  /** The natural voice's state in a word or two: "warming", "ready 0.7s", "resting (timed out)". */
  naturalState: string;
  /** The composer's fortunes this page, where known. */
  composer?: { composed: number; failed: number; lastFailure: string | null };
}

export interface DiagnosticsView {
  asked: number; started: number; audio: number; sound: number; speech: number; results: number; finals: number;
  lastError: string | null; captureHeld: boolean; duplex: string; running: boolean; sinceAskS: number | null;
  /** Sessions that held the microphone and heard nothing; absent in older views. */
  deaf?: number;
  synth?: { speaking: boolean; pending: boolean; paused: boolean } | null;
  player?: { paused: boolean; at: number; length: number } | null;
  trail?: string[];
}

/** The synthesiser's and the player's flags this instant, as words; empty where there are none. */
export function outputLine(d: DiagnosticsView): string {
  const parts: string[] = [];
  if (d.synth) {
    const flags = [d.synth.speaking ? 'speaking' : '', d.synth.pending ? 'pending' : '', d.synth.paused ? 'paused' : ''].filter(Boolean);
    parts.push(`synth ${flags.length ? flags.join('+') : 'idle'}`);
  }
  if (d.player) parts.push(`player ${d.player.paused ? 'paused' : 'playing'} ${d.player.at.toFixed(1)}/${d.player.length.toFixed(1)}s`);
  return parts.join(' · ');
}

/** The trail as one line, oldest first. */
export function trailLine(d: DiagnosticsView): string {
  return (d.trail ?? []).join(' › ');
}

export function diagnosticsLine(d: DiagnosticsView, out?: SpokenCounts): string {
  const parts = [
    `engine ${d.running ? 'running' : 'stopped'}`,
    `asked ${d.asked}`,
    `started ${d.started}`,
    `audio ${d.audio}`,
    `sound ${d.sound}`,
    `speech ${d.speech}`,
    `results ${d.results}/${d.finals} final`,
    `capture ${d.captureHeld ? 'held' : 'none'}`,
    `duplex ${d.duplex}`,
  ];
  if (d.deaf) parts.push(`deaf ${d.deaf}`);
  if (d.sinceAskS !== null) parts.push(`${d.sinceAskS}s since ask`);
  if (d.lastError) parts.push(`last error ${d.lastError}`);
  if (out) parts.push(`said by natural ${out.natural} / browser ${out.browser}`, `natural voice ${out.naturalState}`);
  if (out?.composer) {
    const c = out.composer;
    parts.push(`composed ${c.composed} / raw ${c.failed}${c.lastFailure ? ` (${c.lastFailure})` : ''}`);
  }
  return parts.join(' · ');
}
