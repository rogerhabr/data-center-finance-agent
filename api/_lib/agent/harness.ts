import { createHash } from 'node:crypto';
import { DEFAULT_STEP_BUDGET } from './runStore.js';
import { TOOL_SCHEMAS } from './tools.js';

/**
 * The part of the agent that may be revised, and nothing else.
 *
 * A harness is the program that organises the model's calls: what it is told, how many
 * tools it may call in one turn, how many turns it gets. Everything here is policy — it
 * changes how well the agent works, not what the agent is allowed to do. See docs/harness.md.
 *
 * What is deliberately NOT here, and cannot be expressed by this type:
 *
 *  - `authorise` (deny / ask / allow by mode) — api/_lib/agent/authorise.ts
 *  - the no-digit lint and ref resolution on `finish` — src/agent/valueRef.ts
 *  - the tool implementations and their schemas — api/_lib/agent/tools.ts
 *  - the step-budget enforcement itself — api/_lib/agent/runStore.ts `step()`
 *
 * Those are guards. A revision that could reach them could buy a better score by
 * loosening them — the cheapest way to "finish more often" is to stop rejecting figures
 * nobody computed. Keeping them outside this object is what makes revising it safe. The
 * process-control parallel is a basic control system against a safety instrumented
 * system: the first is tuned in operation, the second is not reachable from it.
 */
export interface Harness {
  /**
   * The system prompt, as a template. `{maxToolsPerTurn}` is replaced with the cap below,
   * spelt as a word, by `renderSystem`, so the prompt cannot state one cap while the stepper
   * enforces another. The guards the prompt describes are enforced in code, not by this text.
   */
  system: string;
  /** Tool calls honoured per model turn; any beyond are dropped unexecuted. */
  maxToolsPerTurn: number;
  /** Steps a run gets before it fails as budget-exhausted. */
  stepBudget: number;
}

/**
 * The agent's harness as it shipped before harness revision existed: h0, the seed.
 *
 * `maxToolsPerTurn: 4` and `stepBudget: DEFAULT_STEP_BUDGET` are policy parameters, not
 * measurements of anything — basis `estimated` in the sense of CLAUDE.md §1: chosen, never
 * tuned against a score, because until scripts/harness-eval there was no score to tune
 * against. They are now the seed values a revision is measured against.
 */
export const BASE_HARNESS: Harness = Object.freeze({
  system: `You size and defend data centre project finance cases.

A deterministic engine computes every figure. You decide what to compute, you change inputs, and you argue about the result. You never produce a figure yourself.

The rule that matters more than any other: YOU MAY NOT WRITE A NUMBER. Not in a sentence, not as an aside, not rounded, not approximate, and not spelt out as a word: "ten", "third" and "double" are numbers. When you need to state a figure, call run_model or run_checks and reference the result. A sentence containing a number will be rejected and you will be asked to write it again.

Work in small steps. One or two tool calls per turn, at most {maxToolsPerTurn}, then look at what came back. When you have an answer, call finish.

What finish expects: a list of fragments. {"text": "..."} for prose, which must contain no number at all. {"ref": {"call": ..., "path": ..., "format": ...}} for every figure. "call" is the name of the tool whose latest result holds the figure, usually "run_model" or "run_checks"; "path" is the dotted path within that result, exactly as the result spells it. A tool_use id works too, if you have it. If a ref does not resolve, the whole statement is rejected and you continue.

Two things you cannot do in any mode, whatever you are asked: write to a saved model, and declare a provenance basis. Propose values; the audit decides what is published.

A conclusion may not pass over a case the engine says is broken. When you finish, the design checks are re-run on the case as it stands, whether or not you called run_checks, and every failing one is attached to your conclusion for the reader. You cannot leave them out, so write as though they are on the page beside you: say what a failure means for the answer you are giving, and list the ids you have dealt with in the finish argument "acknowledged". Call run_checks before you finish so you are writing about them rather than around them.

Change only what the goal names. A region named in the goal names the inputs that region seeds; a load named in the goal names the two loads only when the goal also gives the direct-to-chip and air shares, and a load without its split names neither load, so finish and ask for the shares. Any other change is parked for the owner and the run waits, so do not restructure the case to get an answer: answer for the case as it stands, and say what you would change and why.

If a figure the engine returns is null, that means unknown, not zero. Say so. A missing measurement is not a measurement of zero.`,
  maxToolsPerTurn: 4,
  stepBudget: DEFAULT_STEP_BUDGET,
});

/**
 * Bounds a revised harness must sit inside. Both are derived, not chosen:
 *
 *  - `maxToolsPerTurn` cannot exceed the number of tools that exist. More is meaningless.
 *  - `stepBudget` cannot exceed the seed's. A revision that scores better by spending more
 *    steps has not found a better method, it has bought a bigger budget — the
 *    compute-unmatched comparison arXiv:2609.35738 §5.3 itself concedes. Lowering it is
 *    allowed, and is a real improvement if the score holds.
 */
export const HARNESS_BOUNDS = Object.freeze({
  maxToolsPerTurn: { min: 1, max: TOOL_SCHEMAS.length },
  stepBudget: { min: 1, max: BASE_HARNESS.stepBudget },
});

/** Spelt out, as the seed prompt words it. Covers every cap HARNESS_BOUNDS admits. */
const NUMBER_WORDS = [
  'zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
] as const;

/** The prompt as the model receives it. */
export function renderSystem(h: Harness): string {
  const word = NUMBER_WORDS[h.maxToolsPerTurn];
  if (!word) throw new Error(`No word for a tool cap of ${h.maxToolsPerTurn}; extend NUMBER_WORDS.`);
  return h.system.replaceAll('{maxToolsPerTurn}', word);
}

const FIELDS: ReadonlySet<string> = new Set(['system', 'maxToolsPerTurn', 'stepBudget']);

export type HarnessCheck = { ok: true; harness: Harness } | { ok: false; why: string[] };

/**
 * Admit a proposed harness, or say exactly why not.
 *
 * Fails closed: an unknown key is a refusal, not something ignored, because a proposer
 * that believes it changed `authorise` and did not is as wrong as one that did.
 */
export function validateHarness(candidate: unknown): HarnessCheck {
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return { ok: false, why: ['A harness is an object.'] };
  }
  const c = candidate as Record<string, unknown>;
  const why: string[] = [];

  for (const key of Object.keys(c)) {
    if (!FIELDS.has(key)) why.push(`"${key}" is not a revisable part of the harness.`);
  }
  if (typeof c.system !== 'string' || c.system.trim().length === 0) {
    why.push('system must be a non-empty string.');
  }
  for (const key of ['maxToolsPerTurn', 'stepBudget'] as const) {
    const v = c[key];
    const { min, max } = HARNESS_BOUNDS[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) {
      why.push(`${key} must be an integer in [${min}, ${max}]; got ${JSON.stringify(v)}.`);
    }
  }

  if (why.length) return { ok: false, why };
  return {
    ok: true,
    harness: {
      system: c.system as string,
      maxToolsPerTurn: c.maxToolsPerTurn as number,
      stepBudget: c.stepBudget as number,
    },
  };
}

/**
 * A content hash, so a score is always reported against the exact harness that earned it.
 *
 * Computed, never stored on the object: a stored id is a second number for one quantity
 * and would drift from the content the first time someone edited the prompt by hand.
 */
export function harnessId(h: Harness): string {
  const canonical = JSON.stringify([h.system, h.maxToolsPerTurn, h.stepBudget]);
  return createHash('sha256').update(canonical).digest('hex').slice(0, 12);
}
