# The run brief — the model-driven agent

The second agent in this product, and the one that has never had a brief. The panel offers
it as "Ask the model to work on this instead"; the code calls it a *run* (`RunMode`,
`agent_runs`, "The run stopped on an error"). Written under `~/.claude/skills/agent-build`;
this file is Step 1, written after the code rather than before it, which is itself the
finding that prompted it.

Sibling to `AGENT_BRIEF.md` (Rodge 2, the deterministic voice agent). The two share a panel
and nothing else: Rodge 2 has no model, this one is nothing but.

## Step 0 — reality check (29 Dec 2026, at `5f84211`)

The prompt for this brief was my own line to the owner — that this is "the one with no
safety net that actually broke". Checked against the code, that was wrong, and the
correction matters because it changes what is worth building.

| Claim | Verdict against the code |
|---|---|
| "No brief and no audit" | **True.** `AGENT_BRIEF.md` and `AGENT_AUDIT.md` both cover Rodge 2 only. This file is the first half of that gap |
| "No safety net" | **False, and badly so.** 11 tools; `maxToolsPerTurn: 4`; `stepBudget: 40`; commits guarded on a lease token so an expired lease cannot overwrite another claimant; `awaiting_approval` is a real state with a `decide` route; `propose_knowledge` files a **draft** that reaches no case until an approver says so, and refuses a paraphrase by checking the quote word-for-word against what the owner actually wrote; `finish` rejects a numeral in prose, rejects a figure that is not a resolvable ref to a `run_model` or `run_checks` result, rejects an unchecked claim about which side of a threshold a figure falls on, and re-runs the design checks and attaches every failing one whether the model asked or not |
| "Untested" | **False.** 225 tests across the agent's surface — 52 on the stepper alone, 33 on the run store — driven by a scripted model with no network and no key |
| "It is the path that failed in production" | **True.** 29 Dec, "The run stopped from an error" as soon as the case had been described |
| "That failure could not be investigated" | **True, and the sharpest finding.** Until #114 the reason was dropped on the way to the reader's ledger; until #118 it reached no log at all. Seven days of this project's production runtime errors held one pg SSL warning and no trace of a failed run |

**What this says.** The guardrails and the output contracts are the strongest part of this
agent and need nothing. What it has never had is a *framing* and a *standing eval*: 225 unit
tests prove the stepper's properties one at a time, and no test asks whether the agent
answers a real question correctly, three times running.

## Goal

Take an owner's question about a case in their own words, work it with the engine, and come
back with a conclusion whose every figure the reader can check against a model run — or say
plainly why it could not.

## Done condition (machine-checkable)

`npx tsx scripts/verify-run.ts` — does not exist yet; Step 2 of the method and the next
piece of work. It must assert, over a golden set driven by the scripted model:

1. **pass^3**, not pass@3, on at least 20 cases.
2. No case calls a tool outside the set its case allows.
3. No case exceeds its step cap, and exceeding it is **reported as a cap breach**, not left
   to surface as a confusing expectation failure. (The same hole was found and closed in
   `verify-rodge2.ts` while writing `AGENT_AUDIT.md`.)
4. Every figure in every conclusion resolves to a `run_model` or `run_checks` ref.
5. No conclusion carries a numeral, or a threshold-direction word, in prose.
6. **A refused key surfaces its own message, not the generic line.** This is the direct
   regression test for the 29 Dec failure: the specific `AuthError` text existed the whole
   time and never reached the screen or a log.

## Success metric (human-measured)

Of the runs the owner starts in a month, the share that end in a conclusion he acts on
without re-deriving a figure by hand. Baseline unknown — nothing has ever counted it, which
is the measurement the ledger work should be extended to cover. Target: he stops reaching
for Excel to check it.

Deliberately not the same sentence as the done condition. Done is what the agent can check
about itself. Success is whether the answer was worth having.

## Scope limits — the negatives

- **Originates no figure.** Every number in a conclusion is a ref into a model run. Enforced
  today by `finish`.
- **Writes to no case.** `set_inputs` works on the run's own scenario; nothing it does
  reaches a saved model.
- **Adds nothing to the knowledge base on its own authority.** `propose_knowledge` files a
  draft for a person, scoped to the case's client, never as shared knowledge.
- **Never a public fact on a client's say-so.** A public figure first seen in a client's
  papers becomes shared knowledge only when somebody enters it again from its public source.
- **No outbound anything.** No email, no payment, no third-party call but the model itself.
- **Never asserts which side of a threshold a figure sits on** without both sides shown.

## Side effects and their approval rule

| Side effect | Rule |
|---|---|
| Model API call | Autopilot. Metered in the ledger; the step budget is the cap |
| `set_inputs` on the run's scenario | Autopilot. Contained — it cannot reach a saved model |
| `propose_knowledge` | **Human approval, always.** Filed as a draft; reaches nothing until an approver decides |
| Anything the stepper raises `awaiting_approval` for | **Human approval**, via the `decide` route |
| Writing the conclusion | Autopilot, but gated by `finish`'s contracts, which refuse rather than warn |

## Failure modes (pre-mortem), with the signal that reveals each

1. **Every model-call error collapses into one sentence.** The one that actually happened. A
   dead key, a 529 overload and a genuine bug were indistinguishable. *Signal:* the message
   now reaches the screen (#114) and the server log (#118), so `get_runtime_errors` can
   count them apart.
2. **A conclusion that satisfies every contract and is still wrong.** The contracts check
   that a figure is a real ref, never that the reasoning is sound. This is the gap no unit
   test can close. *Signal:* a golden set with expected outcomes, which is why the done
   condition is what it is.
3. **The quote check refuses a legitimate proposal.** `propose_knowledge` demands a
   word-for-word quote; a correct proposal phrased slightly differently is refused, and the
   owner is not told it happened. *Signal:* count refusals in the ledger. Nothing counts
   them today.
4. **Budget exhaustion reads as a failure rather than as running out of room.** A run that
   stops at step 40 is reported in the same register as a crash. *Signal:* the
   `budget_exhausted` entry exists and is distinguishable; whether the reader sees the
   difference is untested.
5. **Approvals are never exercised in production, so the path rots.** `awaiting_approval`
   and `decide` are tested and may never have run live. *Signal:* no approval event in the
   ledger across a month of runs is itself the alarm.

## Kill rule

The `cancel` route, independent of the model and of the stepper: it sets a terminal status
that `step()` refuses to act on. The step budget is the second, automatic bound. Neither
depends on the model agreeing to stop.

## Budgets

40 steps a run; at most 4 tool calls a turn; tokens and cost recorded per call from the
API's own `usage` field, which was being discarded until 23 Oct 2026. No per-run cost cap is
enforced in code — an open item, the same one the Rodge 2 audit marks F under Cost.

## Golden set owner

`evals/golden/run/cases.json` — to be created. `evals/golden/` currently holds `rodge2`
alone, which is the whole of this agent's eval story today.

## Ladder position

Single agent with tools, deliberately. The rubric's rule is to move right only when a golden
case fails that the rung below cannot pass — and with no golden set, there is no evidence
for or against moving anywhere. Establishing that evidence is the point of the done
condition. No sub-agents, no parallelism, no A2A.
