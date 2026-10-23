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
import type { ScenarioDiff } from './scenarioDiff.js';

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

/** One design check as the conclusion carries it. */
export interface AttachedCheck {
  id: string;
  label: string;
  value: string;
  detail: string;
}

/**
 * The checks the finish gate attached to a conclusion.
 *
 * The gate re-runs the design checks when Rodge finishes and writes every failing one onto
 * the conclusion, "so you cannot leave them out" — which was true of the record and not of
 * the screen: nothing read the field, so the timeline showed the prose alone and the reader
 * never saw what the engine had attached. A guarantee nobody can see is not a guarantee.
 */
export interface AttachedChecks {
  failing: AttachedCheck[];
  warning: AttachedCheck[];
  /** Ids Rodge claims to have dealt with. Not verified — a reader compares them. */
  acknowledged: string[];
  /** Ids it acknowledged that are not failing, which is worth seeing on its own. */
  acknowledgedNotFailing: string[];
}

export interface TimelineItem {
  seq: number;
  step: number;
  kind: string;
  tone: TimelineTone;
  title: string;
  detail: string | null;
  /** Present on a gate: what the proposed change would do. */
  diff?: ScenarioDiff | null;
  /** Present on a conclusion: the design checks the gate attached to it. */
  checks?: AttachedChecks | null;
  at: string;
}

const checkList = (v: unknown): AttachedCheck[] =>
  Array.isArray(v)
    ? v
        .filter((c): c is Record<string, unknown> => Boolean(c) && typeof c === 'object')
        .map((c) => ({
          id: String(c.id ?? ''),
          label: String(c.label ?? ''),
          value: String(c.value ?? ''),
          detail: String(c.detail ?? ''),
        }))
    : [];

const idList = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [];

function attachedChecks(p: Record<string, unknown>): AttachedChecks {
  return {
    failing: checkList(p.failingChecks),
    warning: checkList(p.warningChecks),
    acknowledged: idList(p.acknowledged),
    acknowledgedNotFailing: idList(p.acknowledgedNotFailing),
  };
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
        /*
         * A filed knowledge proposal is the one successful result worth spelling out in the
         * timeline. Every other tool returns a figure the reader will see again in the
         * conclusion; this one leaves something in the owner's review queue, and a run that
         * said only "propose_knowledge returned" would not tell them it is waiting.
         */
        if (ok && tool === 'propose_knowledge') {
          const r = (p.result ?? {}) as { filed?: unknown };
          return {
            ...base,
            tone: 'gate' as const,
            title: typeof r.filed === 'number' ? `Proposed knowledge entry #${r.filed} for your approval` : 'Proposed a knowledge entry for your approval',
            detail: 'Filed as a draft. Nothing uses it — not this run, not any case — until you approve it.',
          };
        }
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
          const checks = attachedChecks(p);
          return {
            ...base,
            // A conclusion the engine says is broken is not good news, whatever it says.
            tone: checks.failing.length ? ('bad' as const) : ('good' as const),
            title: checks.failing.length
              ? `Concluded, with ${checks.failing.length} failing check${checks.failing.length === 1 ? '' : 's'}`
              : 'Concluded',
            detail: conclusion,
            checks,
          };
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
 * The plan, stated and then compared with what happened.
 *
 * Rodge states its intent through the `plan` tool before acting. That is what makes a
 * deviation visible at all: without a stated plan a panel can only list what was done and
 * call it a plan, which is a route and not an intention.
 *
 * Four outcomes, because they are four different pieces of news:
 *   as-planned   it said it would and it did
 *   changed      it said it would, and did something else at that point
 *   skipped      it said it would and never did
 *   added        it did something it never said it would
 *
 * The research found no product that displays plan deviation. It is cheap here only
 * because the plan and the actions are both in the same append-only log.
 */
export type PlanOutcome = 'as-planned' | 'changed' | 'skipped' | 'added' | 'pending';

export interface PlanStep {
  /** Position in the stated plan, or in the run for an added step. */
  index: number;
  /** What Rodge said it would do, or null for a step it never announced. */
  stated: string | null;
  /** What it actually did at that point, or null for one it never reached. */
  actual: string | null;
  outcome: PlanOutcome;
}

/** The latest plan Rodge stated, or an empty list if it never stated one. */
export function statedPlan(entries: readonly RunEntryView[]): string[] {
  let steps: string[] = [];
  for (const e of entries) {
    if (e.kind !== 'tool_result') continue;
    const p = (e.payload ?? {}) as { tool?: unknown; result?: { steps?: unknown } };
    if (p.tool !== 'plan') continue;
    const found = p.result?.steps;
    if (Array.isArray(found)) steps = found.filter((x): x is string => typeof x === 'string');
  }
  return steps;
}

/** How many times Rodge re-planned. A route that keeps changing is worth seeing. */
export function replanCount(entries: readonly RunEntryView[]): number {
  return entries.filter((e) => {
    const p = (e.payload ?? {}) as { tool?: unknown };
    return e.kind === 'tool_result' && p.tool === 'plan';
  }).length;
}

/**
 * Line the stated plan up against the actions taken.
 *
 * Matched by position rather than by text, because a model restating its own step in
 * different words is the normal case and treating that as a deviation would make the
 * panel cry wolf. Position is crude and it is honest about being crude: a step done out
 * of order reads as changed, which it is.
 */
export function planProgress(entries: readonly RunEntryView[]): PlanStep[] {
  const stated = statedPlan(entries);
  const actions = timelineOf(entries)
    .filter((i) => i.kind === 'tool_call' || i.kind === 'approval_request')
    // The plan call itself is not a step of the plan.
    .filter((i) => !/Called plan$/.test(i.title));

  const rows: PlanStep[] = [];
  const longest = Math.max(stated.length, actions.length);

  for (let i = 0; i < longest; i += 1) {
    const said = stated[i] ?? null;
    const did = actions[i]?.title ?? null;

    if (said && did) {
      // Position matched: say it went to plan unless the action was refused, which is a
      // change whatever it was called.
      rows.push({
        index: i,
        stated: said,
        actual: did,
        outcome: actions[i].tone === 'refused' ? 'changed' : 'as-planned',
      });
      continue;
    }
    if (said && !did) {
      rows.push({ index: i, stated: said, actual: null, outcome: 'pending' });
      continue;
    }
    // Did something it never announced.
    rows.push({ index: i, stated: null, actual: did, outcome: 'added' });
  }

  return rows;
}

/**
 * Steps the run announced and then finished without doing.
 *
 * Only knowable once the run is over: a step not yet reached is pending, not skipped, and
 * calling it skipped while the run is still going would be wrong in the most misleading
 * direction.
 */
export function withSkipped(rows: readonly PlanStep[], terminal: boolean): PlanStep[] {
  if (!terminal) return [...rows];
  return rows.map((r) => (r.outcome === 'pending' ? { ...r, outcome: 'skipped' as const } : r));
}


/**
 * Should the panel take another step on its own?
 *
 * Extracted from the effect that calls it because the rule is the interesting part and an
 * effect cannot be tested without a browser and a backend. Four reasons to stop, and the
 * last two matter most: a gate means a person is needed, and an error means continuing
 * would pile failures on a run nobody is watching.
 */
export function shouldAutoAdvance(state: {
  autoRun: boolean;
  run: RunView | null;
  busy: boolean;
  hasProblem: boolean;
}): boolean {
  if (!state.autoRun) return false;
  if (!state.run) return false;
  if (state.busy) return false;
  if (state.hasProblem) return false;
  return statusOf(state.run).canStep;
}
