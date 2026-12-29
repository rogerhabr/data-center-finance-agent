# Rodge 2 — coverage audit

The 77-item QAMap grid plus the 8 gap items from section 4 of the rubric note, marked
**P** (present, verified), **F** (framework offers it, unconfigured or partial),
**A** (absent), **S** (skipped on purpose, with the reason).

Audited at `5c98023`, 29 December 2026. Every P below is backed by a file, a command or a
measurement taken while writing this, not by recollection.

| | P | F | A | S | total |
|---|---|---|---|---|---|
| **85 items** | **49** | **8** | **7** | **21** | 85 |

## Verdict: not done

The method's own stopping rule is that an agent is not done while any item in **Task
Framing, Evals or Guardrails** is A without an S reason. One is:

> **Guardrails / audit logs — CLOSED 29 Dec 2026, and not the way this said.** The plan here
> was to move the ledger behind an action on `api/agent/[action].ts`. Following it literally
> would have put the reader's own spoken sentences into an append-only store the week after a
> Forget it button was shipped for them — a worse answer to privacy than no log at all.
>
> Split instead, because the two records answer different questions. `localStorage` keeps what
> was SAID and not understood: the parser's bug report, 30 days, erasable. `conversation_audit`
> keeps what the agent DID about it: which input it set, to what, append-only, and the agent
> cannot rewrite it. No utterance crosses — enforced in `shapeActions`, which rebuilds every
> field rather than passing it through, and asserted by a test that throws five differently
> named prose fields at it. An audit log does not need to know what somebody said in order to
> prove what was done.
>
> Amended 29 Dec 2026: this said the server was "the only way the improvement loop could read
> real use without the reader exporting it by hand". That was wrong about which problem the
> server solves. The export is now a button, so the loop reads real use today - what the
> server would add is a record the agent cannot rewrite, which is the rubric's actual
> requirement and is untouched by any of this.

Everything else in those three areas is P or a reasoned S. This one is real and is the
blocker.

## Scope, stated because it changes how the grid reads

Rodge 2 is **deterministic and LLM-free**: `openAgenda` measures the engine, `parseAnswer`
reads an utterance by rule, and no model is in the loop. That is a position on the
rubric's own ladder — leftmost rung, moved right only when a golden case proves it must —
and it is why 21 items are S rather than A. Prompt caching, few-shot, LLM judge and model
routing are not gaps in an agent with no prompt.

It also means one whole class of failure is absent rather than defended: an utterance
cannot become an instruction, because nothing reads it as one.

**The model-run path is a different agent.** The same panel offers "Ask the model to work
on this instead", which runs `api/agent/[action].ts` against `claude-sonnet-5-5`. It has no
brief and no audit, and it is the path that failed in production on 29 December with "The
run stopped from an error". It is out of scope here and that is itself a finding — the
audited agent is not the one that broke.

## 1. Task Framing — 7 P

| Item | | Evidence |
|---|---|---|
| Goal definition | P | `AGENT_BRIEF.md`, one sentence |
| Success criteria | P | Human-measured metric, stated separately from done |
| Scope limits | P | Written as negatives: never writes to the caller's case, never offers a policy threshold |
| Done conditions | P | `npm run verify:rodge2` — five invariants, exit code |
| Edge cases | P | Golden tags: units 9, loop 3, routing 2, refusal 1, regions 1, safety 1 |
| User intent | P | Read-back after every write ("Set the direct liquid cooled load to 40,000 kW"); misses bounded at 2, then it moves on |
| Failure modes | P | Five pre-mortem entries in the brief |

## 2. Planning — 4 P, 1 F, 1 A, 1 S

| Item | | Evidence |
|---|---|---|
| Task breakdown | P | The agenda: obligations → influence → one question |
| ReAct loops | S | No model in the loop; the observe step is a measured engine probe |
| Plan & execute | P | `openAgenda` plans, `respond` executes, re-planned on every write |
| Reflection | P | Re-measures the engine after each write — reflection on an external signal, which is the only kind the rubric rates |
| Backtracking | A | No checkpoints. A wrong answer is corrected by naming the field again, which is an override, not backtracking |
| Step budgets | F | `MAX_MISSES = 2` bounds repetition and the driver provably terminates (no field re-selected, 113 askable). There is no per-conversation turn cap in the production path; `MAX_TURNS` exists only in the scorer |
| Stop rules | P | Halt on "stop", `closed` state, skip |

## 3. Tool Design — 3 P, 1 F, 3 S

Rodge 2 calls no tools. It calls pure functions, so several rows are about a risk it does
not carry.

| Item | | Evidence |
|---|---|---|
| Clear schemas | P | TypeScript strict throughout; `Field`, `Parsed`, `Agenda` typed |
| Idempotent tools | P | Every engine call is a pure function of its inputs — proven by the byte-identical invariant |
| Error messages | F | A miss produces one generic line, "I did not catch a figure in that". The rubric calls error text the highest-leverage prompt surface; this one is not structured and not actionable |
| Timeouts | S | Synchronous local arithmetic, no I/O. Measured: `runModel` 4.8 ms, `runChecks` 3.4 ms, `runPanel` 100 ms |
| Retries | S | A deterministic pure function cannot flake |
| Tool choice | P | Which field to ask is the choice, and it is measured rather than guessed |
| MCP servers | S | Client-side; no transport |

## 4. Memory Design — 4 P, 3 A

| Item | | Evidence |
|---|---|---|
| Short-term | P | `Interview` state within a conversation |
| Long-term | A | Nothing carries between conversations; each opens fresh |
| Episodic | P | `src/agent/ledger.ts` — every conversation, capped at 40 |
| Semantic | A | No store of facts |
| Summaries | P | `summary()` over the ledger, read back in the panel |
| Forgetting | P | `LEDGER_CAP`, oldest dropped, explicit. The rubric notes this is almost never built |
| User profiles | A | None |

## 5. Context Engineering — 2 P, 5 S

| Item | | Evidence |
|---|---|---|
| RAG | S | No prompt to retrieve into |
| Ranking | P | `questionFor` weight ordering and `PANEL_SHORTLIST = 6` are ranking under a budget — the same skill, measured |
| Trimming | S | No context window |
| Compaction | S | No context window |
| Token budget | S | No tokens. The analogue — engine runs and ms — is counted and ratcheted in CI |
| Templates | P | `sentence()` composes each question deterministically |
| Few-shot | S | No prompt |

## 6. Orchestration — 4 P, 3 S

| Item | | Evidence |
|---|---|---|
| Workflows | P | Fixed steps, deterministic core — the leftmost rung, deliberately |
| Routers | P | `send` routes halt / skip / named field / answer, positionally. Documented as never inferred from wording |
| Handoffs | P | `handOver` passes the answered copy to the model run |
| Sub-agents | S | The brief records no golden case that the workflow cannot pass, which is the rubric's condition for moving right |
| A2A | S | Not applicable, and thin adoption |
| State | P | `Interview` is explicit and immutable; each `respond` returns a new state |
| Parallel | S | One reader, one question at a time |

## 7. Evals & Testing — 6 P, 1 S

| Item | | Evidence |
|---|---|---|
| Golden sets | P | 25 cases, 10 tags, `evals/golden/rodge2/cases.json` |
| LLM judge | S | No judge; every expectation is a deterministic assertion, so there is no uncalibrated score to report |
| Trajectory | P | Terminates, no field re-selected, no threshold offered, caller's case byte-identical. **Hardened while writing this audit**: the threshold probes were bounded at `maxSteps` and said nothing on truncation. Measured first — every region finishes on its own in 3–5 turns, so the bound is never reached and the invariant was in fact complete — then guarded, so a future agent that asks more cannot weaken the claim silently |
| Regression | P | `npm run score:rodge2 -- --check` in the CI verify job |
| Simulation | P | `scripts/rodge2-corpus.ts` — 4 regions, 20% unparseable replies, seeded |
| Success rate | P | pass^3, not pass@3 |
| Red-team | P | 7 cases tagged `adversarial` |

## 8. Observability — 4 P, 1 F, 1 A, 1 S

| Item | | Evidence |
|---|---|---|
| Traces | P | One ledger run per conversation |
| Spans | P | `InterviewEvent` carries `at` ms, `runs`, `ms` per step |
| Token usage | S | No tokens; engine runs is the analogue and is counted |
| Latency | P | Per event, plus an `msPerTurn` ceiling enforced in CI |
| Tool logs | P | Events name the path and the value |
| Replays | A | Utterances are kept only on misses, so a run cannot be re-driven end to end |
| Dashboards | F | The cost line and the missed-phrase line are the whole view; no aggregate |

## 9. Guardrails — 5 P, 1 A, 1 S

| Item | | Evidence |
|---|---|---|
| Permissions | P | No side effects at all. Writes land on a copy |
| Sandboxing | P | Browser, and the caller's case is proven byte-identical after writes |
| Rate limits | S | Local arithmetic, nothing remote to throttle |
| Input filters | P | The parser accepts only what it can read and refuses rather than guessing |
| Output checks | P | Unit conversion, unique-value mapping, and the policy rule that it never offers to move a threshold |
| Injection defense | P | No model in the loop, so an utterance cannot become an instruction — contained by construction, not filtered |
| Audit logs | **P** | `conversation_audit`, appended through one action; the module has INSERT and SELECT and no UPDATE or DELETE, asserted against its own source. Actions only, never utterances. Append-only by construction in code, NOT by a database role — this deployment has one connection string, stated rather than implied |

## 10. Cost & Latency — 2 P, 1 F, 4 S

| Item | | Evidence |
|---|---|---|
| Model routing | S | No model |
| Prompt caching | S | No prompt |
| Batching | P | The panel probe is carried per conversation rather than per turn — 2510 ms/turn to 1131 ms for identical reach |
| Small models | S | No model |
| Streaming | S | Nothing to stream |
| Early exit | P | Stops when nothing is owed, or when the reader says stop |
| Budget caps | F | `msPerTurn` is ratcheted in CI, but no per-run cap is enforced in code |

## 11. Human-in-the-Loop — 4 P, 1 F, 1 A, 1 S

| Item | | Evidence |
|---|---|---|
| Approvals | P | Writes never touch the caller's case until the reader adopts them |
| Escalation | P | `handOver` to the model run, carrying what has been answered |
| Feedback loops | F | The ledger now captures the phrases it could not read, but nothing turns them into golden cases. That step is still a human reading the panel |
| Overrides | P | Naming a field writes it, correcting any earlier answer |
| Confidence thresholds | A | Parsing is binary — read or missed. There is no confidence to threshold |
| Review queues | S | One reader, no queue |
| Handover notes | P | Memory note, brief, and a verify command that runs from the note alone |

## Gaps from section 4 — 4 P, 3 F, 1 S

| Item | | Evidence |
|---|---|---|
| Durable execution | F | The ledger persists the record, but a half-finished conversation cannot be resumed — reopening starts fresh |
| Release lifecycle | P | Eval-gated deploys: `verify:rodge2` and `score:rodge2 --check` both gate the merge; rollback via Vercel |
| Agent identity | S | No credentials. It runs as the page, with no principal of its own |
| Structured output contracts | P | TypeScript strict; no model output to validate or repair |
| Determinism and drift | P | No model, so no provider drift. The engine is pinned by the fuzz fingerprint over `src/engine/**` |
| Unit economics | P | Engine runs and ms per conversation, on screen for the reader |
| Data boundaries | **P** | `RETENTION_DAYS = 30`, applied on read so no caller can see past it; the panel states the period and offers Download the record / Forget it. Verified in the browser: 3 runs seeded, one 40 days old, 2 reported |
| ACI quality | F | Same finding as Tool Design / error messages: one generic line where the rubric says the highest leverage is |

## What this audit says to do next, in order

1. **Audit logs (A -> P, 29 Dec 2026).** Done, by splitting rather than moving — see the
   verdict above. Was: move the ledger behind an action on `api/agent/[action].ts`
   so it is append-only and outside the agent's write scope. The Hobby 12-function ceiling
   means a new action, never a new function file.
2. **Error messages / ACI quality (F, F).** One generic miss line is the single
   highest-leverage surface the rubric identifies and the cheapest of these to fix.
3. **Feedback loops (F -> P, 29 Dec 2026).** `scripts/promote-misses.ts` classifies each
   recorded miss by handing the phrase back to the real parser, and writes a golden case for
   the floor cases only - a case for a parser gap would cement the bug. The export button
   closes the last manual step: the detector reads the file the panel produces. Proven on a
   ledger exported from the browser, which is also how the detector's own silent-drop bug was
   found - two misses counted in its header and reported in no section.
4. **Data boundaries (F -> P, 29 Dec 2026).** Thirty days, stated beside the buttons, set by
   what the loop needs rather than by what storage allows. Forgetting is two clicks and
   reports failure rather than claiming success.
5. **Replays (A), durable execution (F).** Both need the full utterance stream, which is
   deliberately not kept. Worth doing only if 1 lands first.

Backtracking, long-term and semantic memory, user profiles, confidence thresholds and
dashboards are all A and all judged not worth building for this agent today. None of them
sits in a blocking area.
