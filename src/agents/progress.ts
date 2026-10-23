import type { AgentReport, Discipline, PanelReport, Verdict } from './types.js';

/**
 * What each specialist has settled, as a number that moves.
 *
 * The strip this feeds sits at the top of every stage, so the measure behind it
 * has to mean something on all of them. It is deliberately not "how far through
 * the form you are": a form can be full of numbers that do not work. It is the
 * share of what this discipline is answerable for that is currently settled —
 * checks it owns that pass, out of the checks it owns that have a verdict.
 *
 * That gives a bar that genuinely moves in both directions. Fix a clash and it
 * fills; raise the redundancy and break the tier and it drops. A bar that only
 * ever advanced would be a progress indicator for the act of typing, which is
 * not information anybody needs.
 *
 * Notes are excluded from the denominator on purpose. A note is an observation
 * the agent volunteered — how many activities sit on the driving path, how many
 * packages carry no quote — and it was never a test, so counting it as
 * unsettled would leave a discipline permanently short of its own total for
 * having said something useful.
 */

export interface AgentProgress {
  discipline: Discipline;
  /** Short enough for a bar label. */
  label: string;
  /** Settled share, 0 to 1. */
  progress: number;
  settled: number;
  outstanding: number;
  /** Checks with a verdict. Notes are not in here. */
  total: number;
  /** How many of the outstanding ones are failures rather than warnings. */
  failing: number;
  verdict: Verdict;
  /** Nothing to judge yet — the case has not been given enough to work on. */
  pending: boolean;
  /**
   * Changes whenever this agent's own output changes.
   *
   * What drives the pulse. It covers the verdict, every headline figure and
   * every finding's standing, so the strip reacts to a discipline's answer
   * actually moving rather than to the model having been re-run — those are not
   * the same event, and a light that flashes on every keystroke regardless of
   * whether anything changed is decoration.
   */
  signature: string;
}

/** Short labels, because a bar is not a place for "Procurement and cost control". */
const LABEL: Record<Discipline, string> = {
  electrical: 'Electrical',
  mechanical: 'Mechanical',
  financial: 'Private equity',
  pmo: 'Delivery',
  procurement: 'Procurement',
};

function signatureOf(agent: AgentReport): string {
  const findings = agent.findings.map((f) => `${f.id}:${f.status}:${f.value}`).join('|');
  const headline = agent.headline.map((h) => `${h.label}=${h.value}`).join('|');
  return `${agent.verdict}~${headline}~${findings}`;
}

export function agentProgress(report: PanelReport): AgentProgress[] {
  return report.agents.map((agent) => {
    const scored = agent.findings.filter((f) => f.status !== 'note');
    const settled = scored.filter((f) => f.status === 'pass').length;
    const failing = scored.filter((f) => f.status === 'fail').length;
    const total = scored.length;
    const pending = agent.verdict === 'pending';

    return {
      discipline: agent.discipline,
      label: LABEL[agent.discipline],
      // A discipline with nothing to judge reads as empty, not as complete.
      // Dividing by zero would otherwise show a full bar for an agent that has
      // not looked at anything.
      progress: pending || total === 0 ? 0 : settled / total,
      settled,
      outstanding: total - settled,
      total,
      failing,
      verdict: agent.verdict,
      pending,
      signature: signatureOf(agent),
    };
  });
}

/** The panel as one number, for the strip's own summary. */
export function panelProgress(rows: AgentProgress[]): {
  settled: number;
  total: number;
  progress: number;
  failing: number;
  working: number;
} {
  /**
   * Waiting disciplines are left out of the total, exactly as they are left out
   * of their own bars.
   *
   * A pending agent still carries engine checks, and some of those pass
   * trivially on a case with nothing in it — so summing every row's raw counts
   * reported the panel as 58% settled on a blank model while all five bars
   * correctly read empty. The headline and the bars have to be the same claim.
   */
  const live = rows.filter((r) => !r.pending);
  const settled = live.reduce((a, r) => a + r.settled, 0);
  const total = live.reduce((a, r) => a + r.total, 0);
  return {
    settled,
    total,
    progress: total === 0 ? 0 : settled / total,
    failing: live.reduce((a, r) => a + r.failing, 0),
    // Disciplines with something to say. A pending agent is not working, it is
    // waiting, and counting it would overstate how much of the panel is live.
    working: live.length,
  };
}
