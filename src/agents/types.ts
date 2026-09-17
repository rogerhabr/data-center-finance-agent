import type { CheckStatus } from '../engine/types';

/**
 * The three disciplines a data centre proposal is actually argued by.
 *
 * Not an arbitrary split: these are the three people in the room, they own
 * different numbers, and the interesting failures happen where their work meets
 * rather than inside any one of them. An electrical engineer sizing 2N plant, a
 * mechanical engineer raising a loop temperature and an analyst defending a DSCR
 * are all moving the same case in different directions.
 */
export type Discipline = 'electrical' | 'mechanical' | 'financial';

export const DISCIPLINES: Discipline[] = ['electrical', 'mechanical', 'financial'];

export interface AgentFinding {
  id: string;
  label: string;
  status: CheckStatus;
  value: string;
  detail: string;
}

/**
 * One quantity passing between two agents, with the number it carries for this
 * case.
 *
 * The point of the panel is that these are real dependencies, not a diagram. IT
 * load genuinely sets heat rejection; the cooling design's PUE genuinely lands
 * back on the electrical system as load it has to carry; both genuinely arrive
 * on the analyst's capex. An edge without its number is decoration.
 */
export interface Handoff {
  id: string;
  from: Discipline | 'brief';
  to: Discipline | 'result';
  /** What is being handed over. */
  label: string;
  /** Formatted for display, with its unit. */
  value: string;
  /** Why the receiving discipline cannot work without it. */
  why: string;
  /**
   * True when this edge runs against the main flow — the cooling design's draw
   * landing back on the electrical sizing, or the analyst pricing a design
   * choice. These are what make the panel a loop rather than a relay, and they
   * are the edges people forget.
   */
  feedback?: boolean;
}

export type Verdict = 'clear' | 'conditional' | 'blocked' | 'pending';

export interface AgentReport {
  discipline: Discipline;
  /** How the agent is introduced on the dashboard. */
  name: string;
  role: string;
  /** What this agent owns, in one line. */
  brief: string;
  /** The numbers this discipline is answerable for. */
  headline: Array<{ label: string; value: string; note?: string }>;
  findings: AgentFinding[];
  consumes: Handoff[];
  produces: Handoff[];
  verdict: Verdict;
  /** Computed, never written by a model. */
  summary: string;
  /**
   * Optional written commentary. The engine owns every number above; this is the
   * argument a specialist would make about them, and it is absent unless someone
   * asks for it and the deployment has a key configured.
   */
  narrative?: string;
}

export interface PanelReport {
  agents: AgentReport[];
  handoffs: Handoff[];
  /** The weakest of the three, because a case is only as good as its worst leg. */
  verdict: Verdict;
  summary: string;
}

/** Ordering used by the dashboard and by the replay in the working diagram. */
export const HANDOFF_ORDER: Array<Discipline | 'brief' | 'result'> = [
  'brief',
  'electrical',
  'mechanical',
  'financial',
  'result',
];
