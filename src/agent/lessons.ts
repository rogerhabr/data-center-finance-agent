import { fieldsNamedBy, unnamedIn } from './named.js';
import { lintFragments } from './valueRef.js';

/**
 * What the agent carries from one run to the next.
 *
 * The measured problem, from the first complete harness eval on 2026-10-23: of 126 cases,
 * 72 concluded and every one of them cited the right figure, while 54 stopped at an approval
 * gate. The agent reached for a field the goal did not name, `authorise` refused it, and the
 * run ended with no answer — instead of finishing and saying what it would have changed,
 * which is what the prompt asks for. It made that mistake 54 times and nothing carried the
 * lesson forward, because a run starts blind to every run before it.
 *
 * TWO RULES SHAPE EVERYTHING HERE, and both are the house rules applied one level up.
 *
 * **The agent does not write its own memory.** It may not write a numeral because a figure
 * it composes is a figure nobody can check; a lesson it composes is a claim about itself
 * that nobody can check either, and it would be read by its future self as fact. So a lesson
 * is derived from the run's own record — which tool was called, which field, whether the
 * goal named it, how the run ended — and rendered into prose by the code below. The model
 * contributes the behaviour, never the description of it.
 *
 * **A lesson carries method, not measurements.** Figures already have a home with a basis
 * and a provenance trail in `knowledge_entries`. A remembered number would have neither, so
 * `recallBlock` is linted with the same rule that governs a conclusion: no digits, no
 * numbers as words. A lesson may say that a split was missing. It may not say what it was.
 */

/** Why a run ended somewhere other than an answer, in the terms the record already holds. */
export type LessonKind =
  /** Reached for a field the goal did not name, and stopped at the gate. */
  | 'reached-outside-the-goal'
  /** Finished, but the conclusion was refused at least once before it was accepted. */
  | 'conclusion-refused'
  /** Finished first time. */
  | 'clean-finish';

export interface Lesson {
  kind: LessonKind;
  /**
   * The field it reached for, dotted, when the kind is about a field. Null otherwise.
   *
   * Kept as the engine's own path rather than a description of it, so two runs that made
   * the same mistake fold into one lesson instead of two near-identical sentences.
   */
  field: string | null;
  /** How many runs have shown this. A lesson seen once is an anecdote. */
  seen: number;
}

/** The record a run leaves behind, in the shape the store already keeps it. */
export interface RunRecord {
  goal: string;
  status: string;
  entries: readonly { kind: string; payload?: unknown }[];
}

/**
 * The fields a parked set_inputs tried to write that the goal did not name, dotted.
 *
 * Read from the arguments the gate parked, which is where the attempt is recorded whether or
 * not it was ever applied — and tested with `unnamedIn`, which is the function `authorise`
 * itself calls. Reimplementing the comparison here would be two copies of one test, and the
 * copy in this file would be the one nobody runs against a real gate.
 */
function unnamedFieldsIn(payload: unknown, named: ReadonlySet<string>): string[] {
  const p = payload as { tool?: unknown; args?: { section?: unknown; values?: unknown } } | null;
  if (!p || p.tool !== 'set_inputs') return [];
  const section = typeof p.args?.section === 'string' ? p.args.section : '';
  const raw = p.args?.values;
  const values = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  return unnamedIn(section, values, named).map((key) => `${section}.${key}`);
}

/**
 * What one finished run teaches, or nothing.
 *
 * Deliberately narrow. A run that parked on a field the goal DID name is not a lesson — that
 * is supervised mode working as intended, and recording it would teach the agent to avoid
 * changes it is entitled to make. Only a reach outside the goal counts, which is the same
 * test `authorise` applies, run against the same parser so the two cannot disagree.
 */
export function lessonsFrom(run: RunRecord): Lesson[] {
  const named = fieldsNamedBy(run.goal);
  const out: Lesson[] = [];

  if (run.status === 'awaiting_approval') {
    const reached = run.entries
      .filter((e) => e.kind === 'approval_request')
      .flatMap((e) => unnamedFieldsIn(e.payload, named));
    for (const field of [...new Set(reached)]) {
      out.push({ kind: 'reached-outside-the-goal', field, seen: 1 });
    }
    return out;
  }

  if (run.status === 'done') {
    const refusals = run.entries.filter(
      (e) => e.kind === 'error' && (e.payload as { rejected?: unknown } | null)?.rejected === 'finish',
    ).length;
    out.push({ kind: refusals > 0 ? 'conclusion-refused' : 'clean-finish', field: null, seen: 1 });
  }
  return out;
}

/** Fold a new run's lessons into what is already known, counting rather than repeating. */
export function mergeLessons(known: readonly Lesson[], fresh: readonly Lesson[]): Lesson[] {
  const key = (l: Lesson) => `${l.kind}\u0000${l.field ?? ''}`;
  const by = new Map(known.map((l) => [key(l), { ...l }]));
  for (const l of fresh) {
    const at = by.get(key(l));
    if (at) at.seen += l.seen;
    else by.set(key(l), { ...l });
  }
  return [...by.values()].sort((a, b) => b.seen - a.seen || key(a).localeCompare(key(b)));
}

/**
 * How many lessons reach the prompt.
 *
 * Bounded because the prompt is resent every turn and an unbounded memory would grow until
 * it crowded out the task. The most-seen first, so what it gets wrong most often is what it
 * is reminded of.
 */
export const RECALL_LIMIT = 6;

/** A lesson seen once is an anecdote; twice is a habit worth naming. */
export const RECALL_THRESHOLD = 2;

const SENTENCE: Record<LessonKind, (field: string | null) => string> = {
  'reached-outside-the-goal': (field) =>
    `You have tried to set ${field} on a goal that did not name it, and the run stopped at the gate with no answer. ` +
    'Change only what the goal names. If something else needs changing, finish and say so.',
  'conclusion-refused': () =>
    'Your conclusions have been refused and rewritten. Every figure must be a ref, and a comparison must be a compare fragment.',
  'clean-finish': () => 'You have finished cleanly before. Keep doing what you did.',
};

/**
 * The block appended to the system prompt, or an empty string.
 *
 * Empty when nothing has been learnt yet, rather than a heading over nothing: a prompt that
 * announces a memory and then shows none teaches the model that the section is noise.
 *
 * Linted before it is returned. The sentences above carry no digits by construction, but a
 * field path reaches this from a run record, and the one rule that may never bend is that
 * nothing numeric reaches the model as prose. A lesson that cannot pass is dropped, not
 * mangled — see the test.
 */
export function recallBlock(lessons: readonly Lesson[]): string {
  const worth = lessons
    .filter((l) => l.seen >= RECALL_THRESHOLD)
    .slice(0, RECALL_LIMIT)
    .map((l) => SENTENCE[l.kind](l.field))
    .filter((text) => lintFragments([{ text }]).length === 0);
  if (!worth.length) return '';
  return `\n\nWHAT PREVIOUS RUNS SHOWED.\n${worth.map((t) => `- ${t}`).join('\n')}`;
}
