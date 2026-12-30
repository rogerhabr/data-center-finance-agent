# Rodge 2 — coverage audit

The 77-item QAMap grid plus the 8 gap items from section 4 of the rubric note, marked
**P** (present, verified), **F** (framework offers it, unconfigured or partial),
**A** (absent), **S** (skipped on purpose, with the reason).

Audited at `e97798c`, 30 December 2026. Every P below is backed by a file, a command or a
measurement taken while writing this, not by recollection.

Re-run after fifteen changes landed (#127-#141). Three marks moved and the arithmetic was wrong:
the previous totals row said 49 P / 8 F / 7 A where its own tables held 51 / 7 / 6, and two
section headers disagreed with the rows beneath them. Counted from the tables this time, not
carried forward - a tally nobody recomputes is how a closed blocker went on reading as open for a
day.

| | P | F | A | S | total |
|---|---|---|---|---|---|
| **85 items** | **53** | **5** | **6** | **21** | 85 |

## Verdict: done, on the method's own stopping rule

The rule is that an agent is not done while any item in **Task Framing, Evals or Guardrails** is
A without an S reason. Counted from the tables:

| Gating area | P | F | A | S |
|---|---|---|---|---|
| Task Framing | 7 | 0 | **0** | 0 |
| Evals & Testing | 6 | 0 | **0** | 1 |
| Guardrails | 6 | 0 | **0** | 1 |

No A in any of the three. The last one closed on 29 December and this document went on saying
"not done" for a day afterwards, because the verdict was prose and the tally was never recomputed.
That is the failure this re-run exists to catch, and it is the same shape as the defect the
platform itself keeps producing: a measure that no longer measures what it says.

> **Guardrails / audit logs - CLOSED 29 Dec 2026, and not the way the plan said.** The plan was to
> move the ledger behind an action on `api/agent/[action].ts`. Following it literally would have
> put the reader's own spoken sentences into an append-only store the week after a Forget it
> button was shipped for them - a worse answer to privacy than no log at all.
>
> Split instead, because the two records answer different questions. `localStorage` keeps what was
> SAID and not understood: the parser's bug report, 30 days, erasable. `conversation_audit` keeps
> what the agent DID about it: which input it set, to what, append-only, and the agent cannot
> rewrite it. No utterance crosses - enforced in `shapeActions`, which rebuilds every field rather
> than passing it through, and asserted by a test that throws five differently named prose fields
> at it. An audit log does not need to know what somebody said in order to prove what was done.
>
> Re-verified 30 Dec at `e97798c`: the module still carries INSERT and SELECT and no UPDATE or
> DELETE.

**Done is not finished.** Six items remain A and five F. None sits in a gating area, and each is
judged below on its merits rather than waved through - see the ordered list at the end.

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

## 3. Tool Design — 4 P, 3 S

Rodge 2 calls no tools. It calls pure functions, so several rows are about a risk it does
not carry.

| Item | | Evidence |
|---|---|---|
| Clear schemas | P | TypeScript strict throughout; `Field`, `Parsed`, `Agenda` typed |
| Idempotent tools | P | Every engine call is a pure function of its inputs — proven by the byte-identical invariant |
| Error messages | **P** | Closed 30 Dec (#135, #136, #137). `missLine` says what was missed for the KIND it was - a topology question does not get "I didn't catch a number" - then `whatWouldWork(field)` states what would be accepted for that exact field ("one of N, N+1, N+2, Block, 6N/5", or "a load, in either unit"), and offers three ways on: skip, name another input, or derive it where the field is nullable. A value the ENGINE refuses says the same rather than reading the exception aloud (#135: a reader was told "3027-01-01 is more than 200,000 working days after 2027-01-01"). The old generic line survives only in the comment recording why it went |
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
| Latency | P | Per event. The CI ceiling is `runsPerTurn`, not `msPerTurn` - engine runs are what the agent controls, and a string change was once reported as latency rising because the box was busy. ms is still measured and shown, never gated (`CEILINGS` in `scripts/score-rodge2.ts`) |
| Tool logs | P | Events name the path and the value |
| Replays | A | Utterances are kept only on misses, so a run cannot be re-driven end to end |
| Dashboards | F | The cost line and the missed-phrase line are the whole view; no aggregate |

## 9. Guardrails — 6 P, 1 S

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

## Gaps from section 4 — 6 P, 1 F, 1 S

| Item | | Evidence |
|---|---|---|
| Durable execution | F | The ledger persists the record, but a half-finished conversation cannot be resumed — reopening starts fresh |
| Release lifecycle | P | Eval-gated deploys: `verify:rodge2` and `score:rodge2 --check` both gate the merge; rollback via Vercel |
| Agent identity | S | No credentials. It runs as the page, with no principal of its own |
| Structured output contracts | P | TypeScript strict; no model output to validate or repair |
| Determinism and drift | P | No model, so no provider drift. The engine is pinned by the fuzz fingerprint over `src/engine/**` |
| Unit economics | P | Engine runs and ms per conversation, on screen for the reader |
| Data boundaries | **P** | `RETENTION_DAYS = 30`, applied on read so no caller can see past it; the panel states the period and offers Download the record / Forget it. Verified in the browser: 3 runs seeded, one 40 days old, 2 reported |
| ACI quality | **P** | Closed 30 Dec with the error messages, and then one further step: the sentences the agent INVITES are built from the parser's own phrase table (`inviteFor`, #137), so it cannot offer wording it is unable to read back - a test round-trips `${inviteFor(f)} 24` through `parseNamedWrite` for every numeric askable field. #136 did the same for the phrases the app's own guard teaches ("on the air side"), which it was not able to parse. #138 stops a figure landing on a field the person did not name |

## What this audit says to do next, in order

1. **Audit logs (A -> P, 29 Dec 2026).** Done, by splitting rather than moving - see the verdict.
2. **Error messages and ACI quality (F, F -> P, P, 30 Dec 2026).** Was the cheapest and
   highest-leverage pair on this list, and it took four changes rather than the one expected.
   Saying what would work per field was the easy half (#135). The half that was not on this list:
   an agent must not INVITE wording it cannot read. It was teaching "9,000 here and 1,000 on the
   air side" in its own guard text and then failing to parse it (#136), and offering `use 24` for
   fields where only a named-field sentence parses (#137). The generalising rule, now a test, is
   that invited prose is BUILT FROM THE PARSER'S TABLE and round-tripped through the parser.
3. **Feedback loops (F -> P, 29 Dec 2026).** `scripts/promote-misses.ts` classifies each recorded
   miss by handing the phrase back to the real parser, and writes a golden case for the floor cases
   only - a case for a parser gap would cement the bug.
4. **Data boundaries (F -> P, 29 Dec 2026).** Thirty days, stated beside the buttons, set by what
   the loop needs rather than by what storage allows.
5. **Replays (A), durable execution (F).** Both need the full utterance stream, which is
   deliberately not kept. The split in 1 is what makes a bounded version of this thinkable: the
   audit record can prove the WRITES of a run were reproduced without holding what was said. Not
   attempted.
6. **Dashboards (F).** The cost line and the missed-phrase line are still the whole view. Worth
   saying plainly that this one is a judgement about an audience of one, not a gap in the method.

Backtracking, long-term and semantic memory, user profiles and confidence thresholds are A and all
judged not worth building for this agent today. None sits in a gating area.

## What this re-run changed, and what it says about the method

Three marks moved and none of them moved because somebody set out to move it. Error messages and
ACI quality closed as a side effect of driving the conversation out loud and listening to what
came back; the arithmetic error surfaced only because the tables were recounted rather than
carried forward.

The standing lesson from the 30 December session holds here too. Five defects were found that
night by DRIVING THE PANEL and none by the 2,968-test suite that was green throughout. A grid like
this one has the same weakness as that suite: it records what was checked, in the words of whoever
checked it, and both go stale silently. Recount the tables on every re-run. Do not trust a header,
including these.