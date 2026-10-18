import { unnamedIn } from '../../../src/agent/named.js';
import type { RunMode } from './runStore.js';

/**
 * What a run may do without asking.
 *
 * The two modes differ here and nowhere else. That matters for the product as much as for
 * the code: "supervised" and "autonomous" are not two agents, they are one agent and a
 * predicate, so anything true of the autonomous one is true of the supervised one with
 * more stops in it.
 *
 * The asymmetry is deliberate and is lifted from the one permission model in the research
 * that was read rather than inferred: an allow is a convenience and may be suspended by a
 * mode, a deny is a rule and may not. There is no mode in which this agent may write to a
 * saved model, claim a figure is published without a source, or call a tool nobody wrote.
 * Choosing "autonomous" buys fewer interruptions, never more authority.
 */
export type Decision = 'allow' | 'ask' | 'deny';

export interface Authorisation {
  decision: Decision;
  /** Shown to the user at a gate, or recorded on a refusal. Always populated. */
  why: string;
}

/*
 * Tools that only read, or that only say something. Safe in both modes because they
 * change nothing — and `plan` in particular grants no authority: stating an intention
 * does not pre-approve it, and every step in a plan is authorised again when taken.
 */
const READ_ONLY = new Set(['run_model', 'run_checks', 'get_reference', 'get_scenario', 'plan', 'explain_workbook', 'read_workbook', 'eval_formula']);

/** Tools that change the scratch scenario. The only thing the two modes disagree about. */
const WRITES = new Set(['set_inputs']);

/** Tools that end the run. Always allowed; what they carry is validated elsewhere. */
const TERMINAL = new Set(['finish']);

export interface AuthoriseInput {
  tool: string;
  args: Record<string, unknown>;
  mode: RunMode;
  /**
   * The fields the goal and the owner's steers name, as `section.key`. In autonomous mode
   * a change to any other field is parked for the owner rather than made: the agent may
   * answer the question asked, not restructure the case to produce an answer. Absent means
   * nothing is named, which is the confined reading, not the permissive one.
   */
  named?: ReadonlySet<string>;
}

export function authorise({ tool, args, mode, named }: AuthoriseInput): Authorisation {
  // --------------------------------------------------------------- deny first
  //
  // Evaluated before anything else so no mode, allowlist or future convenience
  // can route around it. A deny that could be reached only after an allow had
  // been considered would be a deny in name.

  if (!READ_ONLY.has(tool) && !WRITES.has(tool) && !TERMINAL.has(tool)) {
    return {
      decision: 'deny',
      why: `There is no tool called "${tool}". An agent inventing a tool is guessing, and a guess is the thing this run is built not to do.`,
    };
  }

  // The scratch scenario is the whole sandbox. A run may model anything it likes
  // in it and may not touch a model somebody saved, in either mode. Without this
  // an autonomous run could silently rewrite a case that has already gone to a
  // lender.
  if (WRITES.has(tool) && typeof args.modelId === 'string' && args.modelId) {
    return {
      decision: 'deny',
      why: 'A run may only change its own scratch scenario. Saved models are written by a person, never by an agent.',
    };
  }

  // Provenance is not the agent's to assert. It may propose a value and a source
  // span; it may not declare a basis, because "published" is a claim about the
  // world that the audit, not the model, is entitled to make.
  if (WRITES.has(tool) && 'basis' in args) {
    return {
      decision: 'deny',
      why: 'The agent does not set a provenance basis. Propose the value and its source; the basis is decided by the provenance audit.',
    };
  }

  // ------------------------------------------------------------ then the mode
  if (READ_ONLY.has(tool) || TERMINAL.has(tool)) {
    return { decision: 'allow', why: 'Reads and finishing need no permission.' };
  }

  if (mode === 'autonomous') {
    const section = typeof args.section === 'string' ? args.section : '';
    const values = args.values && typeof args.values === 'object' && !Array.isArray(args.values) ? (args.values as Record<string, unknown>) : {};
    const outside = unnamedIn(section, values, named ?? new Set());
    if (outside.length) {
      return {
        decision: 'ask',
        why:
          `Autonomous: the goal does not name ${outside.map((k) => `${section}.${k}`).join(', ')}, so this change waits for the owner. ` +
          'Change only what the goal names, or finish and say what you would change and why.',
      };
    }
    return {
      decision: 'allow',
      why: 'Autonomous: a change to a field the goal names proceeds and is recorded for review.',
    };
  }

  return {
    decision: 'ask',
    why: 'Supervised: a change to the scenario is proposed and waits for you.',
  };
}
