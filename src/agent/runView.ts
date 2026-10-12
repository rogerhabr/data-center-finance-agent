// What a person sees while Rodge is working.
//
// Pure, and separate from the component, because the things worth getting right here are
// judgements rather than markup: whether a run is waiting on you or on itself, whether a
// step did anything, what a refusal should read as. A component that computed those
// inline would make them untestable and they are the parts a reviewer will argue with.
//
// The research found two display regions in every surveyed product and one honest status
// vocabulary. An append-only event stream is the history; a mutable panel is the state;
// and progress for work of unknown length is a fraction with a denominator, never a
// synthesised percentage. All three are here.
import type { ScenarioDiff } from './scenarioDiff';

/** Mirrors the server's run row. Kept narrow: the UI needs less than the store holds. */
export interface RunView {
  runId: string;
  goal: string;
  mode: 'supervised' | 'autonomous';
  status: 'queued' | 'running' | 'awaiting_approval' | 'done' | 'failed' | 'cancelled';
  stepCount: number;
  stepBudget: number;
  failure: string | null;
}

export interface RunEntryView {
  seq: number;
  uuid: string;
  kind: string;
  step: number;
  payload: unknown;
  createdAt: string;
}

/**
 * The four states a person can act on.
 *
 * Deliberately four and not six. A reader does not need to distinguish queued from
 * running — both mean "it is Rodge's turn" — and collapsing them removes a flicker
 * between two words that mean the same thing to the only person reading them.
 */
export type RunTone = 'working' | 'waiting-on-you' | 'done' | 'failed';

export interface RunStatusView {
  tone: RunTone;
  label: string;
  /** One sentence saying whose turn it is and why. */
  detail: string;
  canStep: boolean;
  canSteer: boolean;
  canDecide: boolean;
  canStop: boolean;
}

export function statusOf(run: RunView): RunStatusView {
  switch (run.status) {
    case 'awaiting_approval':
      return {
        tone: 'waiting-on-you',
        label: 'Waiting on you',
        detail: 'Rodge has proposed a change and stopped. Nothing is applied until you decide.',
        canStep: false,
        canSteer: true,
        canDecide: true,
        canStop: true,
      };
    case 'done':
      return {
        tone: 'done',
        label: 'Finished',
        detail: 'Rodge reached a conclusion every figure of which came from the engine.',
        canStep: false,
        canSteer: false,
        canDecide: false,
        canStop: false,
      };
    case 'failed':
      return {
        tone: 'failed',
        label: 'Stopped',
        detail: run.failure ?? 'The run failed and did not say why, which is itself a defect.',
        canStep: false,
        canSteer: false,
        canDecide: false,
        canStop: false,
      };
    case 'cancelled':
      return {
        tone: 'failed',
        label: 'Cancelled',
        detail: run.failure ?? 'Stopped before it finished.',
        canStep: false,
        canSteer: false,
        canDecide: false,
        canStop: false,
      };
    default:
      return {
        tone: 'working',
        label: 'Working',
        // "Working" with no end in sight is the state most products lie about. The
        // honest thing is to say what it is doing and let the step fraction carry the
        // progress, because nobody knows how many steps this will take.
        detail: `Step ${run.stepCount + 1}. Rodge is choosing what to compute next.`,
        canStep: true,
        canSteer: true,
        canDecide: false,
        canStop: true,
      };
  }
}

/**
 * Steps spent against the cap.
 *
 * A fraction with its denominator, never a percentage. Nobody knows how far through a run
 * is; what is knowable is how much of its budget it has spent, and that is a different
 * and honest thing to show.
 */
export interface SpendView {
  used: number;
  budget: number;
  text: string;
  /** Past this the run is closer to its cap than to its start. */
  pressing: boolean;
}

export function spendOf(run: RunView): SpendView {
  const used = Math.max(0, run.stepCount);
  const budget = Math.max(1, run.stepBudget);
  return {
    used,
    budget,
    text: `${used}/${budget} steps`,
    pressing: used >= budget * 0.75,
  };
}

export type TimelineTone = 'neutral' | 'engine' | 'refused' | 'gate' | 'good' | 'bad';

export interface TimelineItem {
  seq: number;
  step: number;
  kind: string;
  tone: TimelineTone;
  title: string;
  detail: string | null;
  /** Present on a gate: what the proposed change would do. */
  diff?: ScenarioDiff | null;
  at: string;
}

const str = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);

/**
 * The entry log, written for a person.
 *
 * Every entry becomes an item — nothing is filtered out. A timeline that hides the boring
 * steps is a timeline that can hide the one that mattered, and the whole value of an
 * append-only log is that it is complete.
 */
export function timelineOf(entries: readonly RunEntryView[]): TimelineItem[] {
  return entries.map((entry) => {
    const p = (entry.payload ?? {}) as Record<string, unknown>;
    const base = { seq: entry.seq, step: entry.step, kind: entry.kind, at: entry.createdAt };

    switch (entry.kind) {
      case 'tool_call': {
        const tool = str(p.tool) ?? 'a tool';
        const decision = str(p.decision);
        if (decision === 'deny') {
          return {
            ...base,
            tone: 'refused' as const,
            title: `Refused: ${tool}`,
            detail: str(p.why),
          };
        }
        return {
          ...base,
          tone: 'neutral' as const,
          title: `Called ${tool}`,
          detail: Object.keys((p.args as object) ?? {}).length
            ? JSON.stringify(p.args).slice(0, 300)
            : null,
        };
      }

      case 'tool_result': {
        const tool = str(p.tool) ?? 'a tool';
        const ok = p.ok !== false;
        return {
          ...base,
          tone: ok ? ('engine' as const) : ('bad' as const),
          title: ok ? `${tool} returned` : `${tool} refused the arguments`,
          detail: ok ? null : JSON.stringify(p.result).slice(0, 300),
        };
      }

      case 'approval_request':
        return {
          ...base,
          tone: 'gate' as const,
          title: 'Proposed a change and stopped',
          detail: str(p.why),
          diff: (p.diff as ScenarioDiff | null) ?? null,
        };

      case 'approval':
        return {
          ...base,
          tone: p.approved ? ('good' as const) : ('bad' as const),
          title: p.approved ? 'You approved it' : 'You rejected it',
          detail: str(p.note),
        };

      case 'steer':
        return {
          ...base,
          tone: 'neutral' as const,
          title: 'You said',
          detail: str(p.text),
        };

      case 'error': {
        // A rejected conclusion is the most informative thing in the log, because it is
        // the rule working. It reads as a refusal rather than as a failure.
        if (str(p.rejected)) {
          const why = Array.isArray(p.why) ? (p.why as string[]).join(' ') : str(p.why);
          return {
            ...base,
            tone: 'refused' as const,
            title: 'Conclusion refused — a figure was not sourced',
            detail: why,
          };
        }
        return { ...base, tone: 'bad' as const, title: 'Error', detail: JSON.stringify(p).slice(0, 300) };
      }

      case 'note': {
        const conclusion = str(p.conclusion);
        if (conclusion) {
          return { ...base, tone: 'good' as const, title: 'Concluded', detail: conclusion };
        }
        const steer = str(p.steerApplied);
        if (steer) {
          return { ...base, tone: 'neutral' as const, title: 'Took your steer', detail: steer };
        }
        return { ...base, tone: 'neutral' as const, title: 'Said', detail: str(p.said) };
      }

      default:
        return { ...base, tone: 'neutral' as const, title: entry.kind, detail: null };
    }
  });
}

/** The gate a decision would answer, if the run is parked on one. */
export function openGate(
  run: RunView,
  entries: readonly RunEntryView[],
): TimelineItem | null {
  if (run.status !== 'awaiting_approval') return null;
  const items = timelineOf(entries).filter((i) => i.kind === 'approval_request');
  return items.length ? items[items.length - 1] : null;
}

/**
 * The plan, as far as there is one.
 *
 * Rodge does not yet state a plan before acting, so this derives one backwards from what
 * it has done. That is honestly weaker than a stated plan and is labelled as such on
 * screen: it shows what happened, and cannot show a deviation from an intention nobody
 * recorded. Replacing it with a real plan is the next piece of work.
 */
export interface PlanStep {
  step: number;
  what: string;
  outcome: 'done' | 'refused' | 'waiting';
}

export function derivedPlan(entries: readonly RunEntryView[]): PlanStep[] {
  const byStep = new Map<number, PlanStep>();
  for (const item of timelineOf(entries)) {
    if (item.kind !== 'tool_call' && item.kind !== 'approval_request') continue;
    const outcome: PlanStep['outcome'] =
      item.tone === 'refused' ? 'refused' : item.kind === 'approval_request' ? 'waiting' : 'done';
    // Last write wins within a step, so a step that ended at a gate reads as waiting.
    byStep.set(item.step, { step: item.step, what: item.title, outcome });
  }
  return [...byStep.values()].sort((a, b) => a.step - b.step);
}
