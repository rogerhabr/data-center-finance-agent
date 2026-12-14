import { randomUUID } from 'node:crypto';
import {
  renderStatement,
  type Fragment,
  type RecordedCall, lintReason,} from '../../../src/agent/valueRef.js';
import { diffScenario, verdictOf } from '../../../src/agent/scenarioDiff.js';
import type { ModelInputs } from '../../../src/engine/types.js';
import { fieldsNamedBy } from '../../../src/agent/named.js';
import { recallBlock, type Lesson } from '../../../src/agent/lessons.js';
import { runChecks } from '../../../src/engine/checks.js';
import { runModel } from '../../../src/engine/model.js';
import { authorise } from './authorise.js';
import { BASE_HARNESS, renderSystem, type Harness } from './harness.js';
import type { NewEntry, StepContext, StepOutcome, Stepper } from './runStore.js';
import { toolContent } from './toolContent.js';
import { applyTool, invalidSetInputs, TOOL_SCHEMAS, type RunKnowledge } from './tools.js';
import { proposalFrom } from '../../../src/agent/propose.js';
import type { KnowledgeDraft, KnowledgeStatus } from '../../../src/knowledge/types.js';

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
   *
   * A list rather than the whole tuple, because the stepper withholds a tool the caller
   * cannot support: see StepperDeps.propose.
   */
  tools?: readonly (typeof TOOL_SCHEMAS)[number][];
  /** A different model from the agent's, for a caller whose task warrants one. */
  model?: string;
  /** A structured-output format, for a caller that wants one JSON object and nothing else. */
  outputFormat?: unknown;
  /**
   * A ceiling on the reply, for a caller whose answer is long by nature.
   *
   * The default suits a step of the agent loop, which answers in a paragraph or a tool
   * call. A reader that lists every obligation in a tender, quoting each one, needs
   * several times that: when the ceiling cuts the reply the JSON is left unterminated and
   * nothing can be recovered from it, so the whole read is lost over the last few words.
   */
  maxTokens?: number;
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
  /**
   * What the call cost, when the caller knows.
   *
   * Optional because the scripted models in the tests do not have one. The live client
   * discarded this field until 2026-10-23, so nothing in this repository had ever recorded
   * its own token spend and the only way to estimate a run was to count the prompt by hand.
   */
  usage?: ModelUsage;
}

export interface ModelUsage {
  inputTokens: number;
  outputTokens: number;
  /** Tokens served from the prompt cache rather than read afresh. */
  cacheReadTokens: number;
  /** Tokens written into the cache by this call, which are billed at a premium. */
  cacheWriteTokens: number;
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
  /**
   * The revisable policy: prompt and per-turn tool cap. Defaults to the seed. The guards —
   * authorise and its goal confinement, the finish gate — are not part of it and no
   * harness can reach them.
   */
  harness?: Harness;
  /** The approved knowledge the run may draw on, loaded by the route. See tools.ts. */
  knowledge?: RunKnowledge;
  /**
   * What previous runs showed this owner, loaded by the route from `agent_lessons`.
   *
   * Optional, and absent means no memory rather than an empty one: a caller that does not
   * supply it gets exactly the behaviour that shipped before memory existed, which is what
   * makes the harness eval able to measure the difference.
   */
  lessons?: readonly Lesson[];
  /**
   * Files a knowledge proposal, for a person to approve or reject later.
   *
   * Supplied by the route, which holds the pool, the actor and the case; absent — in the
   * harness evaluation, and in any caller with no database — the tool is not offered to
   * the model at all, rather than offered and then refused. A tool in the list that never
   * works spends the model's steps learning that.
   */
  propose?: (draft: KnowledgeDraft) => Promise<ProposalFiled>;
}

/** What filing a proposal came back with: an entry waiting for a person, or why not. */
export type ProposalFiled =
  | { ok: true; id: number; status: KnowledgeStatus }
  | { ok: false; problems: string[] };

/**
 * The seed harness's prompt as sent, kept under its old name for the callers and tests that
 * read it. The single copy lives in harness.ts; this is a rendering of it, not a second one.
 */
export const SYSTEM = renderSystem(BASE_HARNESS);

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
  const harness = deps.harness ?? BASE_HARNESS;
  /*
   * The prompt is the harness's; the recall is data appended to it.
   *
   * Deliberately not a field on `Harness`. A harness is policy — one prompt, one tool cap,
   * one step budget, revisable as a unit and scored as a unit. Lessons vary per owner and
   * grow with use, so folding them into the harness would make its id change every time
   * somebody ran the agent, and two runs under "the same harness" would no longer have been
   * run under the same thing. `harnessId` has to keep meaning what it says.
   */
  const system = renderSystem(harness) + recallBlock(deps.lessons ?? []);
  const cap = harness.maxToolsPerTurn;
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
      system,
      messages: deps.messages,
      // Nothing to file a proposal with means no proposing tool. See StepperDeps.propose.
      tools: deps.propose ? TOOL_SCHEMAS : TOOL_SCHEMAS.filter((t) => t.name !== 'propose_knowledge'),
    });

    deps.messages.push({ role: 'assistant', content: reply.content });

    const allToolUses = reply.content.filter((b) => b.type === 'tool_use');
    const toolUses = allToolUses.slice(0, cap);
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
    for (const use of allToolUses.slice(cap)) {
      const why = `At most ${cap} tool calls per turn; this one was not run. Call it again next turn.`;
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

      /*
       * The one tool that writes something durable, and the one that writes nothing a case
       * can use. The draft is built from the arguments and from the run — the case and its
       * client come from the run, never from what the model passed — and is then filed as
       * `submitted` for a person. See src/agent/propose.ts for what is forced and why.
       *
       * It is not recorded in `deps.recorded`, so nothing in it can be cited as a ref in
       * the conclusion. A proposal is not a figure the engine computed, and the finish gate
       * exists to make exactly that distinction.
       */
      if (name === 'propose_knowledge') {
        const proposal = proposalFrom(args, {
          modelId: run.modelId,
          client: deps.knowledge?.client ?? null,
          // The goal and every steer, which is the whole of what a person wrote in this
          // run. `priorSteers` is read back from the transcript and already includes the
          // ones applied at the top of this step.
          human: [run.goal, ...priorSteers],
        });
        // Not offered without somewhere to file it, so this is only reachable on a
        // transcript resumed into a caller that has none. Answered, not thrown.
        const filed: ProposalFiled = !deps.propose
          ? { ok: false, problems: ['This deployment has no knowledge base to file against.'] }
          : proposal.ok
            ? await deps.propose(proposal.draft)
            : { ok: false, problems: proposal.problems };
        const result = filed.ok
          ? {
              filed: filed.id,
              status: filed.status,
              note: 'Waiting for an approver. It is used by nothing — including this run — until a person approves it.',
            }
          : { refused: true, problems: filed.problems };
        entries.push({
          kind: 'tool_result',
          uuid: `${id}:result`,
          payload: { tool: name, ok: filed.ok, result },
        });
        toolResults.push({ type: 'tool_result', tool_use_id: id, content: toolContent(result) });
        continue;
      }

      if (name === 'finish') {
        const finishOutcome = finish(args, deps.recorded, entries, deps.scenario);
        if (finishOutcome) return finishOutcome;
        // Rejected: tell the model exactly what was wrong and keep going.
        toolResults.push({
          type: 'tool_result',
          tool_use_id: id,
          content: JSON.stringify(lastRejection(entries)),
        });
        continue;
      }

      const outcome = applyTool({ scenario: deps.scenario, knowledge: deps.knowledge }, name, args);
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
  scenario: ModelInputs,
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
      ...rendered.lint.map((f) => `Rejected: ${lintReason(f)}.`),
      ...rendered.wrong.map(
        (w) => `Fragment ${w.index} claims the figure is ${w.claimed}. It is not: ${w.detail} Say what the figures say, or check them again.`,
      ),
      ...rendered.unresolved.map((u) => `A ref did not resolve: ${u.detail}`),
    ];
    entries.push({
      kind: 'error',
      payload: { rejected: 'finish', why, lint: rendered.lint, unresolved: rendered.unresolved, wrong: rendered.wrong },
    });
    return null;
  }

  /*
   * The failing checks travel with the conclusion, always, whether or not it mentions them.
   *
   * Every figure in a statement was already traceable to an engine call. What was missing
   * is the other half: a statement could be perfectly cited and still present a case the
   * engine says is broken as though it were answered — the seeded case in this very
   * repository breaches its DSCR covenant at 1.07x against 1.30x, and Rodge concluded
   * "which clears the hurdle" on it.
   *
   * The first design rejected the statement until the agent acknowledged each failure by
   * id. Measured before shipping it: all 126 harness-eval cases carry at least one failing
   * check, and so does the shipped default. A gate that fires on every run is one people
   * learn to satisfy rather than read — the mistake the PUE contest made when it warned on
   * 364 of 364 cases — and an acknowledgement can be satisfied by listing an id without
   * addressing anything.
   *
   * So they are attached rather than demanded. The agent cannot omit them because it does
   * not supply them: they are recomputed here from the scenario as it finally stands,
   * whether or not `run_checks` was ever called, and stored on the conclusion for the
   * reader. `acknowledged` is recorded beside them, unverified and not gating, so a reader
   * can see which ones the agent claims to have dealt with and judge the prose against the
   * list.
   */
  const { failing, warning } = finalChecks(scenario, entries);
  const acknowledged = Array.isArray(args.acknowledged)
    ? (args.acknowledged as unknown[]).filter((v): v is string => typeof v === 'string')
    : [];
  /*
   * An acknowledgement naming nothing that failed.
   *
   * The list is still not policed — it does not gate, and an agent may address a failure
   * in prose without listing it. But an id that matches no failing check is not a
   * judgement call, it is a claim about this run that is false, and leaving it
   * indistinguishable from a real one would let the field read as corroboration. Recorded
   * beside the rest so a reader sees the claim and its answer together.
   */
  const failingIds = new Set(failing.map((c) => c.id));
  const acknowledgedNotFailing = acknowledged.filter((id) => !failingIds.has(id));

  entries.push({
    kind: 'note',
    payload: {
      conclusion: rendered.text,
      headline: typeof args.headline === 'string' ? args.headline : null,
      fragments,
      /*
       * Always present, so a reader never has to wonder whether the absence of a caveat
       * means the case is sound or means nobody looked. An empty array is the statement
       * that the engine found nothing failing, which is different from the field not
       * being there.
       */
      failingChecks: failing,
      /*
       * Carried separately rather than folded in with the failures.
       *
       * A warn is a thing worth saying; a fail is the engine stating the case cannot be
       * built as drawn. Putting them in one list buries the second among the first — the
       * seeded case carries several warnings and one failure, and a reader scanning a
       * single list of five would not see which one stops the case. Dropping them was the
       * other option and it loses real information, so they travel in their own field.
       */
      warningChecks: warning,
      acknowledged,
      acknowledgedNotFailing,
    },
  });
  return { kind: 'done', entries };
}

/**
 * The design checks the scenario fails and warns on, as it finally stands.
 *
 * Run here rather than read off a recorded `run_checks`, because the agent chooses
 * whether to call that tool and this gate must not be avoidable by not looking. It is one
 * extra engine run on the last step of a run, which is cheap against publishing a
 * conclusion that contradicts the model it came from.
 *
 * Warnings are deliberately not gated. A warn is a thing worth saying; a fail is the
 * engine stating the case cannot be built as drawn, and those are different obligations.
 * Gating on warns would make the gate routine, and a gate that always fires is one people
 * learn to satisfy rather than read — the same failure the PUE contest had when it warned
 * on every case.
 *
 * Fails open on a throwing engine, and says so. An engine that cannot run its own checks
 * is a defect to surface loudly, not a reason to trap a run behind a gate it has no way
 * to satisfy.
 */
function finalChecks(
  scenario: ModelInputs,
  entries: NewEntry[],
): { failing: CheckNote[]; warning: CheckNote[] } {
  try {
    const results = runModel(scenario);
    const all = runChecks(scenario, results);
    const note = (c: (typeof all)[number]): CheckNote => ({
      id: c.id,
      label: c.label,
      detail: c.detail,
    });
    return {
      failing: all.filter((c) => c.status === 'fail').map(note),
      warning: all.filter((c) => c.status === 'warn').map(note),
    };
  } catch (error) {
    entries.push({
      kind: 'error',
      payload: {
        checkGate: 'skipped',
        why: `The checks could not be run on the final scenario: ${
          error instanceof Error ? error.message : String(error)
        }. The conclusion carries none, and that is why — not because the case is clean.`,
      },
    });
    return { failing: [], warning: [] };
  }
}

/** One check, as it travels with a conclusion. */
interface CheckNote {
  id: string;
  label: string;
  detail: string;
}
