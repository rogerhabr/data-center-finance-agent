import { randomUUID } from 'node:crypto';
import {
  renderStatement,
  type Fragment,
  type RecordedCall,
} from '../../../src/agent/valueRef.js';
import { diffScenario, verdictOf } from '../../../src/agent/scenarioDiff.js';
import type { ModelInputs } from '../../../src/engine/types.js';
import { fieldsNamedBy } from '../../../src/agent/named.js';
import { authorise } from './authorise.js';
import type { NewEntry, StepContext, StepOutcome, Stepper } from './runStore.js';
import { toolContent } from './toolContent.js';
import { applyTool, invalidSetInputs, TOOL_SCHEMAS } from './tools.js';

/**
 * One turn of the agent: ask the model what to do next, do the permitted part of it, and
 * hand back an outcome for the store to commit.
 *
 * The model is injected rather than called directly, so every property below is testable
 * without a network or a key. The tests drive a scripted model; production passes one that
 * calls the API.
 */

export interface ModelRequest {
  system: string;
  messages: ModelMessage[];
  /**
   * Optional, because not every caller of `ModelCall` is the stepper.
   *
   * `converse.ts` asks for one JSON object and wants no tools at all; requiring the
   * schemas there would mean passing a set it never intends to use, which reads as though
   * the model could call them.
   */
  tools?: typeof TOOL_SCHEMAS;
  /** A different model from the agent's, for a caller whose task warrants one. */
  model?: string;
  /** A structured-output format, for a caller that wants one JSON object and nothing else. */
  outputFormat?: unknown;
}

export interface ModelMessage {
  role: 'user' | 'assistant';
  content: unknown;
}

export interface ModelBlock {
  type: 'text' | 'tool_use';
  text?: string;
  id?: string;
  name?: string;
  input?: Record<string, unknown>;
}

export interface ModelReply {
  content: ModelBlock[];
  stopReason?: string;
}

export type ModelCall = (req: ModelRequest) => Promise<ModelReply>;

/** Everything the stepper needs that is not the run itself. */
export interface StepperDeps {
  call: ModelCall;
  /** The run's scratch scenario, loaded and saved by the caller. */
  scenario: ModelInputs;
  /** Tool results recorded so far, so a ref may cite an earlier step's call. */
  recorded: RecordedCall[];
  /** Transcript so far. Appended to by the stepper. */
  messages: ModelMessage[];
}

export const SYSTEM = `You size and defend data centre project finance cases.

A deterministic engine computes every figure. You decide what to compute, you change inputs, and you argue about the result. You never produce a figure yourself.

The rule that matters more than any other: YOU MAY NOT WRITE A NUMBER. Not in a sentence, not as an aside, not rounded, not approximate, and not spelt out as a word: "ten", "third" and "double" are numbers. When you need to state a figure, call run_model or run_checks and reference the result. A sentence containing a number will be rejected and you will be asked to write it again.

Work in small steps. One or two tool calls per turn, at most four, then look at what came back. When you have an answer, call finish.

What finish expects: a list of fragments. {"text": "..."} for prose, which must contain no number at all. {"ref": {"call": ..., "path": ..., "format": ...}} for every figure. "call" is the name of the tool whose latest result holds the figure, usually "run_model" or "run_checks"; "path" is the dotted path within that result, exactly as the result spells it. A tool_use id works too, if you have it. If a ref does not resolve, the whole statement is rejected and you continue.

Two things you cannot do in any mode, whatever you are asked: write to a saved model, and declare a provenance basis. Propose values; the audit decides what is published.

Change only what the goal names. A region named in the goal names the inputs that region seeds; a load named in the goal names the two loads only when the goal also gives the direct-to-chip and air shares, and a load without its split names neither load, so finish and ask for the shares. Any other change is parked for the owner and the run waits, so do not restructure the case to get an answer: answer for the case as it stands, and say what you would change and why.

If a figure the engine returns is null, that means unknown, not zero. Say so. A missing measurement is not a measurement of zero.`;

const MAX_TOOLS_PER_TURN = 4;

const STEER_PREFIX = 'Steering from the owner: ';

/**
 * Build a stepper over these dependencies.
 *
 * The outcome mapping is where the two modes become mechanical:
 *  - a tool the predicate denies is refused, recorded, and the model is told why. The run
 *    continues, because a refusal is information, not a crash.
 *  - a tool the predicate asks about parks the run. Nothing is applied, so approving later
 *    applies it then — not a stale copy of it now.
 *  - a tool the predicate allows runs against the engine and its result is recorded whole.
 */
export function makeStepper(deps: StepperDeps): Stepper {
  return async ({ run, steers }: StepContext): Promise<StepOutcome> => {
    const entries: NewEntry[] = [];

    // Steering arrives as an ordinary user turn at the boundary. The model sees it the
    // same way it sees anything else a person said, which is the honest representation:
    // it was not interrupted, it was told something between steps.
    for (const steer of steers) {
      deps.messages.push({ role: 'user', content: `${STEER_PREFIX}${steer}` });
      entries.push({ kind: 'note', payload: { steerApplied: steer } });
    }

    if (deps.messages.length === 0) {
      deps.messages.push({ role: 'user', content: run.goal });
    }

    // What this run may change on its own: the fields the goal names, plus whatever the
    // owner has said since. Earlier steers are already in the transcript under their
    // prefix, so they are read back from there rather than carried separately.
    const priorSteers = deps.messages
      .filter((m) => m.role === 'user' && typeof m.content === 'string' && m.content.startsWith(STEER_PREFIX))
      .map((m) => (m.content as string).slice(STEER_PREFIX.length));
    const named = fieldsNamedBy(run.goal, ...priorSteers, ...steers);

    const reply = await deps.call({
      system: SYSTEM,
      messages: deps.messages,
      tools: TOOL_SCHEMAS,
    });

    deps.messages.push({ role: 'assistant', content: reply.content });

    const allToolUses = reply.content.filter((b) => b.type === 'tool_use');
    const toolUses = allToolUses.slice(0, MAX_TOOLS_PER_TURN);
    const prose = reply.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('')
      .trim();

    if (prose) entries.push({ kind: 'note', payload: { said: prose } });

    // A turn with no tool call and no finish is the model talking to itself. Recorded,
    // and the run continues — but it costs a step, which is what the budget is for.
    //
    // The transcript must not be left ending on the assistant's turn: the next request
    // would then read as an assistant prefill, which the current model refuses with a
    // 400, and the run fails. The first live run lost a goal to exactly that. So the
    // reply is answered, as a person would answer it, with the one thing wanted next.
    if (toolUses.length === 0) {
      deps.messages.push({
        role: 'user',
        content:
          'You called no tool. Call one to continue, or call finish with your conclusion as fragments. Figures only as refs.',
      });
      return { kind: 'progress', entries };
    }

    const toolResults: Array<{ type: 'tool_result'; tool_use_id: string; content: string }> = [];

    // Every tool_use block in the assistant turn needs a tool_result in the next user
    // turn, or the API rejects the transcript. The ones past the cap are not run, and the
    // model is told so in their place; silently dropping them cost the first live run its
    // Kuwait goal at the fifth set_inputs.
    for (const use of allToolUses.slice(MAX_TOOLS_PER_TURN)) {
      const why = `At most ${MAX_TOOLS_PER_TURN} tool calls per turn; this one was not run. Call it again next turn.`;
      toolResults.push({
        type: 'tool_result',
        tool_use_id: use.id ?? randomUUID(),
        content: JSON.stringify({ refused: true, why }),
      });
      entries.push({ kind: 'error', payload: { refused: use.name ?? '', why } });
    }

    for (const use of toolUses) {
      const id = use.id ?? randomUUID();
      const name = use.name ?? '';
      const args = use.input ?? {};

      // A malformed set_inputs is answered with what was wrong, before any question of
      // permission: there is nothing to park or to allow in a call that cannot be applied.
      const invalid = name === 'set_inputs' ? invalidSetInputs(deps.scenario, args) : null;
      if (invalid) {
        entries.push({ kind: 'tool_call', uuid: id, payload: { tool: name, args, decision: 'allow', why: 'Refused by the tool, not the mode.' } });
        entries.push({ kind: 'tool_result', uuid: `${id}:result`, payload: { tool: name, ok: false, result: invalid } });
        toolResults.push({ type: 'tool_result', tool_use_id: id, content: toolContent(invalid) });
        continue;
      }

      const verdict = authorise({ tool: name, args, mode: run.mode, named });
      entries.push({
        kind: 'tool_call',
        uuid: id,
        payload: { tool: name, args, decision: verdict.decision, why: verdict.why },
      });

      if (verdict.decision === 'deny') {
        toolResults.push({
          type: 'tool_result',
          tool_use_id: id,
          content: JSON.stringify({ refused: true, why: verdict.why }),
        });
        entries.push({ kind: 'error', payload: { refused: name, why: verdict.why } });
        continue;
      }

      if (verdict.decision === 'ask') {
        /*
         * Park before applying, and show what it would do.
         *
         * The change is described, not made, so approval applies it against the scenario
         * as it stands when the decision is taken. The diff is computed on a copy, which
         * is what lets the gate answer the question a reviewer actually has: not "set PUE
         * to 1.25" but what that does to the minimum DSCR. Every surveyed product shows
         * the proposal; none shows the consequence, and on a finance model the
         * consequence is the decision.
         */
        const diff =
          name === 'set_inputs' && typeof args.section === 'string'
            ? diffScenario(deps.scenario, {
                section: args.section,
                values: (args.values ?? {}) as Record<string, unknown>,
              })
            : null;
        entries.push({
          kind: 'approval_request',
          payload: {
            tool: name,
            args,
            why: verdict.why,
            toolUseId: id,
            diff,
            verdict: diff ? verdictOf(diff) : null,
          },
        });
        return { kind: 'awaiting_approval', entries };
      }

      if (name === 'finish') {
        const finishOutcome = finish(args, deps.recorded, entries);
        if (finishOutcome) return finishOutcome;
        // Rejected: tell the model exactly what was wrong and keep going.
        toolResults.push({
          type: 'tool_result',
          tool_use_id: id,
          content: JSON.stringify(lastRejection(entries)),
        });
        continue;
      }

      const outcome = applyTool({ scenario: deps.scenario }, name, args);
      deps.recorded.push({ id, tool: name, result: outcome.result });
      entries.push({
        kind: 'tool_result',
        uuid: `${id}:result`,
        payload: { tool: name, ok: outcome.ok, result: outcome.result },
      });
      toolResults.push({
        type: 'tool_result',
        tool_use_id: id,
        content: toolContent(outcome.result),
      });
    }

    if (toolResults.length) {
      deps.messages.push({ role: 'user', content: toolResults });
    }

    return { kind: 'progress', entries };
  };
}

/** The payload of the most recent rejection, for feeding back to the model. */
function lastRejection(entries: NewEntry[]): unknown {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.kind === 'error' && (entry.payload as { rejected?: unknown })?.rejected) {
      return entry.payload;
    }
  }
  return { rejected: 'finish', why: 'The statement was rejected.' };
}

/**
 * Validate a conclusion, or refuse it.
 *
 * This is the gate the whole agent exists behind. A conclusion is accepted only if every
 * figure in it resolves to something the engine actually computed, and no digit appears in
 * prose. A model that answered from memory lands here with an unresolvable ref and does
 * not finish, which is the failure mode worth having: it stops rather than publishes.
 *
 * Returns null when the statement was rejected, having pushed the reason onto `entries`.
 */
function finish(
  args: Record<string, unknown>,
  recorded: readonly RecordedCall[],
  entries: NewEntry[],
): StepOutcome | null {
  const fragments = args.fragments;
  if (!Array.isArray(fragments)) {
    entries.push({
      kind: 'error',
      payload: { rejected: 'finish', why: 'fragments must be an array.' },
    });
    return null;
  }

  const rendered = renderStatement(fragments as Fragment[], recorded);
  if (!rendered.ok) {
    const why = [
      ...rendered.lint.map(
        (f) =>
          `Fragment ${f.index} contains the figure ${f.offending} in prose. Every figure must be a ref to a tool result.`,
      ),
      ...rendered.unresolved.map((u) => `A ref did not resolve: ${u.detail}`),
    ];
    entries.push({
      kind: 'error',
      payload: { rejected: 'finish', why, lint: rendered.lint, unresolved: rendered.unresolved },
    });
    return null;
  }

  entries.push({
    kind: 'note',
    payload: {
      conclusion: rendered.text,
      headline: typeof args.headline === 'string' ? args.headline : null,
      fragments,
    },
  });
  return { kind: 'done', entries };
}
