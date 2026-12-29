# Rodge 2 brief — the voice conversational agent

Supersedes Rodge (removed in #94, `fef8d65`, 13 Dec 2026). Written under
`~/.claude/skills/agent-build`; this file is Step 1 and is committed before any agent code.

Covers the deterministic voice agent only. The model-driven agent that shares this panel —
"Ask the model to work on this instead" — has its own brief in `AGENT_BRIEF_RUN.md`, and
the coverage audit for this one is `AGENT_AUDIT.md`.

## Step 0 — reality check (what is actually there, 28 Dec 2026)

| Owner's claim about Rodge | Verdict against the code |
|---|---|
| "repetition loops for the help manual" | **Moot, not fixed.** `voice.ts` (2,706 lines), `interview.ts` (1,336), `VoiceConsole.tsx` (312) and the help lines were deleted in #94. The current surface has no help path at all, so the loop is gone because the feature is gone. A rebuild reintroduces the failure mode unless the driver is structurally loop-free. |
| "non-human voice" | **Still true, live today.** `src/agent/speech.ts:429` takes the *first* voice whose `lang` matches, `rate = 1.05`, no pitch, no preference for a neural voice. On Windows that resolves to Microsoft David/Zira. |
| "no full navigation map of the inputs" | **Still true, and understated.** `SETTABLE` holds **30** fields; the seven assumption sections hold **116** leaf inputs — 26% coverage. Worse: `named.ts` uses `SETTABLE` as the vocabulary that confines an autonomous run, so the other **86 inputs are not merely unsayable, they are unnameable** — no goal or steer can authorise a change to them. |
| "acted like a Q&A engine" | **Half fixed by architecture, not by design.** The current run does plan -> set inputs -> run engine -> read workbook -> conclude, so it is goal-shaped. But *what it asks next* is the model's choice, with no representation of what the case still needs. |

**The find that sets the architecture.** The platform already carries a machine-readable model of
its own intent, and nothing conversational reads it:

- **82 verdict-bearing checks** — 42 agent findings (`src/agents/*.ts`) + 40 engine checks (`src/engine/checks.ts`), each pass / warn / fail.
- **5 disciplines** that own them (`DISCIPLINES`): electrical, mechanical, financial, pmo, procurement.
- **`AgentProgress`** (`src/agents/progress.ts`) — the settled share of the checks a discipline owns. Its own comment: *"deliberately not how far through the form you are"*, and it already moves in both directions.
- **`CriteriaInputs`** — 10 numeric thresholds documented as *"Policy, not assumption"*: lockup DSCR, min ICR/LLCR/PLCR, max gearing, max debt/EBITDA, min reserve tail, max WAL, min equity IRR, min development yield.

That is the logical driver the owner is asking for. It is not to be invented.

## What the build learned (amendments, 28 Dec 2026)

Three things in the plan above were wrong and are corrected here rather than quietly:

1. **Influence cannot be measured against the panel.** Measured: `runModel` 4.4ms, `runChecks`
   2.4ms, `runPanel` **100.1ms** — the panel sweeps ten scenarios for its contests and also runs
   private equity, procurement, TARPs and the baseline. Probing 113 fields against it is 24
   seconds *per question*. So influence is measured against the 40 engine checks (6.8ms a probe,
   **1.3s for a whole turn**) and the panel runs once a turn to put its findings on the agenda.
   A panel finding no engine check shadows is reported but not driven — marked `S` in the audit,
   to be paid for if a golden case shows a question going missing because of it.
2. **The measurement belongs to the turn, not the question.** The first cut re-probed every
   field for every question — about 45 minutes of arithmetic for one conversation, which is how
   it was found. Split into `openAgenda` (expensive, once) and `nextQuestion` (a lookup).
3. **A threshold is not just the `criteria` section.** The first run offered
   `finance.dscrCovenant` as the eighth-best answer to "Minimum DSCR above covenant" — the bar
   that check reads on `checks.ts:691`, filed under `finance` and so passing a section test.
   `finance.distributionLockup` is excluded for a related reason: switching the trap off does not
   make the lockup test pass, it makes it vacuous. `isThreshold` covers all three and is asserted
   by test. Thresholds stay fully **nameable** — that was the whole fix for the 86 unreachable
   inputs — they are simply never the agent's own idea.
4. **Policy is stated, not interrogated.** An earlier version opened by asking all ten criteria
   one at a time, which is a form with a microphone attached. `policyStatement` reads them back
   in one line; they change only if somebody says so.

## Goal

A spoken conversation that moves a case from nothing to a verdict against the owner's own
financing criteria, by asking — in order of how much each answer would settle — only the questions
whose answers change a check, and reading back only what moved.

## Done condition (machine-checkable)

`npm run verify:rodge2` exits 0, asserting all five:

1. **Total reachability.** Every leaf input in the 7 assumption sections is addressable by the driver. Asserted as a set difference against `ModelInputs`, so a field added to the engine fails this until it is named. Target 116/116; `S`-marked exclusions must carry a written reason in this file.
2. **Monotone progress.** On every golden case, each answered question strictly reduces `outstanding` (unsettled checks with a verdict) or strictly reduces the unanswered-required set. No step may leave both unchanged — this is what makes a repetition loop an invariant violation rather than a prompt problem.
3. **Termination.** Every golden case reaches a terminal verdict within the step budget.
4. **No silent writes.** No input is written without a ledger entry, and no change outside `fieldsNamedBy` is applied without an approval event.
5. **pass^3** across the golden set.

## Success metric (human-measured)

Roger builds a 30 MW Gulf case to a financeable verdict hands-free, without touching the keyboard.
Baseline: not possible today (86 inputs unreachable, no question driver). Target: under 12 minutes
and no repeated question. Measured by Roger on the live site, first run after deploy.

## Scope limits (the negatives)

- Never writes to the case on screen without the adopt press. The run keeps its own copy — this is the one guarantee the current panel was built to make and it is not traded away.
- Never changes a field outside `fieldsNamedBy` without a gate. The Kuwait run is the precedent.
- No payments, no outbound email, no document publication, no external sharing.
- No new Vercel function file. The project sits at 12/12 on the Hobby ceiling, so every new capability rides `api/agent/[action].ts` as a new action.
- Voice is never required. The text composer stays equal and the microphone stays off until asked for.
- No deal data from reference material enters the repo.

## Side effects and approval rules

| Side effect | Rule |
|---|---|
| Write an input to the run's own scenario | Autopilot when the field is in `fieldsNamedBy`; otherwise park at a gate. |
| Adopt the run's scenario onto the screen | Reader presses. Never automatic. |
| Persist a case / version | Existing save path, reader-initiated. |
| Speak | Autopilot. Ducking or echo guard per `speech.ts`. |
| Send audio to a vendor recogniser | Disclosed on the surface; on-device opt-in honoured. |

## Failure modes (pre-mortem)

1. **The driver asks a question whose answer settles nothing** — signal: invariant 2 fails on a golden case.
2. **The neural voice is absent on the reader's machine** and it falls back to David/Zira silently — signal: the voice-selection unit test asserts the chosen voice is reported to the surface, and the panel names it.
3. **Reachability regresses** when an engine input is added — signal: invariant 1 is a set difference, so it fails on the next commit, not in six months.
4. **A question's phrasing is ambiguous to the recogniser** (the "for n over 3" class) — signal: adversarial golden cases carry recogniser-mangled transcripts.
5. **The conversation settles checks by writing values nobody said** — signal: invariant 4, plus every write carries a ledger origin.

## Kill rule

Independent of the model: the driver is deterministic and bounded. A turn exceeding
`MAX_STEPS_PER_TURN` hands the turn back; a run exceeding the step budget terminates with the
partial verdict it has. The reader can close the panel at any point and the case on screen is
untouched by construction.

## Budgets per run

- Steps: 24 per turn (existing `MAX_STEPS_PER_TURN`), 120 per run.
- Tokens: the driver itself is LLM-free. LLM spend is the existing run's, capped per run and recorded.
- Questions: no more than 116, bounded by invariant 1, and in practice bounded by the outstanding-check set.

## Golden set owner

`evals/golden/rodge2/*.json`, runner `evals/run_golden.mjs`, k=3.

## Progress against the done condition

| Invariant | State |
|---|---|
| 1. Total reachability | **Met.** 116/116, asserted as a set difference both ways in `verify:rodge2`. 3 excused in `NOT_ASKED` with reasons. |
| 2. Monotone progress | **Met.** The asked set strictly grows and a field leaves it the moment it is put, so a re-selection is a verify failure. Asserted on three regions including an empty case. |
| 3. Termination | **Met.** Every region terminates inside `ASKABLE.length + 5` turns. |
| 4. No silent writes | **Met.** The interview works on a copy; the caller's case is asserted byte-identical after a driven conversation, and adopting is a press. |
| 5. pass^3 golden | **Met.** 25 cases, 7 adversarial, 75/75 across three runs. |

`npm run verify:rodge2` is the command, and it is a CI step.

## What the build learned (28 Dec 2026)

Six corrections the build made to its own plan, each found by measurement rather than review:

1. **The panel costs 100 ms, the engine 4.4.** `runPanel` sweeps ten scenarios for its contests
   and runs private equity, procurement, TARPs and the baseline besides. Probing 113 fields
   against it is 24 s per question. Influence is therefore measured against the 40 engine
   checks (6.8 ms a probe) and the panel runs once a turn, to put its findings on the agenda.
2. **The measurement belongs to the turn, not the question.** The first cut re-measured inside
   the question loop — about 45 minutes of arithmetic to hold one conversation.
3. **Policy is stated, not interrogated.** Opening with ten criteria questions is a form with a
   microphone attached. `policyStatement` reads them back in one line instead.
4. **A threshold is not just the `criteria` section.** The first run offered `finance.dscrCovenant`
   as the eighth-best answer to "Minimum DSCR above covenant" — the bar that check reads.
   `isThreshold` now covers `criteria.*`, any key ending `Covenant`, and `distributionLockup`.
5. **`untestable` is an obligation.** Found in the browser, not in a test: every engine check on a
   new empty project reports `untestable` rather than failing, so the measurable set was empty,
   nothing was probed, and the interview opened by saying there was nothing left to ask. The
   emptiest case in the app produced the shortest conversation. Untestable is now weighted
   between fail and warn — a case that cannot be judged is worse than one with a warning.
6. **An instruction is not an answer.** Asked for the colocation price and told "set the gearing to
   fifty five per cent", the first version wrote a price of fifty-five dollars with a read-back
   that looked perfectly correct. A sentence that names its field now outranks the question on
   the table, and the interrupted question is put again rather than lost.

## What is built

| Piece | File | Proof |
|---|---|---|
| The map | `src/agent/fieldMap.ts` | 116/116, derived from `defaultInputs`, 7 tests |
| The driver | `src/agent/driver.ts` | agenda off 40 checks + 42 findings, 13 tests |
| The parser | `src/agent/parse.ts` | units, cents, options, negatives, 16 tests |
| The conversation | `src/agent/interview.ts` | anti-loop, re-ask, cost line, 14 tests |
| The voice | `src/agent/voicePick.ts` → `speech.ts` | neural ranking, 8 tests |
| The surface | `src/components/ConversationPanel.tsx` | driven in a real browser; no jsdom here |
| The done condition | `scripts/verify-rodge2.ts` | 5 invariants + golden pass^3, in CI |

Full suite 162 files / 2867 tests green. **Remaining: `AGENT_AUDIT.md` (the 77-row coverage
grid), and the run ledger as a file rather than the in-memory `InterviewEvent` list the panel
shows as its cost line.**

## Ladder position (Step 3)

**Workflow, deterministic core.** The question driver is pure TypeScript over the check set and
`CriteriaInputs` — no model call decides what to ask next. The LLM's job is narrowed to what it is
actually good at: reading an utterance into a field and a value, and writing prose. Moving right on
the ladder requires a golden case the workflow cannot pass, recorded here.
