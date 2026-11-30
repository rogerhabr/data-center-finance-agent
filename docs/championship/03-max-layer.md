# Layer 3: Rodge as the Max layer

Design only. Nothing here is built. Written 30 November 2026.

The revamp was proposed as three layers around the engine: a corpus with extraction
agents, a grid of cases × fields, and **Rodge as the Max layer — skills over grid ops**.
The first two are merged. This is the third.

---

## 0. A correction, first — the record is stale

`02-autonomy-gap.md` and the revamp note in `SESSION_STATE.md` were both written 12–14
October, before #70–#75. Re-derived from the code rather than read off the docs:

| # | Capability | Doc said | Actually |
|---|---|---|---|
| 7 | Visible plan | Missing | **Partial** — `plan` is a shipped tool, and `authorise.ts` records that it grants no authority |
| 8 | Memory | Missing | **Done** — `api/_lib/agent/lessonStore.ts`, `src/agent/lessons.ts` (#71) |
| 9 | Delegation | Missing | **Missing** — still true, and this document is about it |
| 13 | Usable | "Missing entirely. No UI. Not a button" | **Largely done** — `RodgePanel.tsx`, `VoiceConsole.tsx`, `Conversation.tsx` (#72–#74); the `rodge panel` browser audit passes |

Also stale: the doc counts **six** tools. There are **eleven** — `get_scenario`, `plan`,
`set_inputs`, `run_model`, `run_checks`, `get_reference`, `explain_workbook`,
`read_workbook`, `eval_formula`, `propose_knowledge`, `finish`.

So layer 3 is not "the remaining nine tenths". It is rung 9, delegation, over the grid.
Both stale docs should be corrected in the same change that acts on this one, or the next
reader re-derives all of it again.

---

## 1. The constraint that decides the design

`docs/harness.md` rule 1, and CLAUDE.md §4:

> **Split policy from guards.** Everything revisable lives in one object. Every guard
> lives outside it, where that object's type cannot reach.

`harness.ts` names what is deliberately outside `Harness`, and the list includes **the
tool implementations and their schemas**. So:

**A skill may not be something the harness-revision loop can add.** If a skill were a
tool, and skills were revisable, the revision loop would reach `tools.ts` — and the stated
reason that boundary exists is that the cheapest way to raise a score is to loosen what
the score is checked against.

A human-authored, reviewed tool addition is a *different act* from a harness revision, and
is legitimate. But it is not free, and one coupling makes that concrete:

```ts
HARNESS_BOUNDS = { maxToolsPerTurn: { min: 1, max: TOOL_SCHEMAS.length }, ... }
```

**Every tool added silently raises the revision loop's own ceiling.** Measured: the seed
sets `maxToolsPerTurn: 4`, and the bound's max is **11** — the tool count — so a revision
may already go to 11 today. Adding the two grid tools widens that to **13**, without
anyone deciding it. The seed is unaffected; what moves is how far a future revision may
go. That has to be settled explicitly, not inherited — see §7.

---

## 2. The prerequisite nobody wrote down

"Skills over grid ops" presupposes grid ops Rodge can call.

**There are none.** No tool in `tools.ts` reaches `src/grid/`. Rodge today cannot build a
grid, cannot read a cell, and cannot ask what a field moves. The phrase has been carried
in the plan since October as though the grid were already reachable; it is not.

The good news is that the gap is small, and this was checked rather than assumed:
`src/grid/model.ts`, `moves.ts` and `labels.ts` import only from `src/engine`, `src/agent`
and `src/agents` — **no React, no DOM**. The agent route already imports across that
boundary (`authorise.ts` imports `src/agent/named.js`). So the grid is importable from
`api/` as it stands, with no port and no duplication.

That matters because the alternative — a second grid implementation server-side — would
be two numbers for one quantity, which CLAUDE.md §1 calls a defect rather than a
redundancy.

---

## 3. What a skill is

| Candidate | Fits the guard boundary? | Verdict |
|---|---|---|
| One new **tool per skill** | Legitimate if human-authored, but each skill then widens the tool surface and raises `maxToolsPerTurn.max` | **No** — authority grows with every skill |
| A **prompt fragment** composed into `Harness.system` | Fully inside policy; adds no authority at all | **Half** — but it cannot *do* grid ops, because no grid tool exists |
| A **named procedure in policy** that composes **existing** tools, over a small fixed set of read-only grid tools added once | Policy holds the procedures; the guard surface grows once and is then closed | **Yes** |

So, the design:

> **A skill is a named procedure, held in policy, that composes tools Rodge already has.
> The tool surface grows exactly once — by two read-only grid tools — and is then closed
> to skills.**

The invariant that makes this safe, and it is testable rather than asserted:

**A skill changes what Rodge attempts. It never changes what Rodge may do.**

Concretely: adding, removing or rewriting any skill must leave `authorise`'s decision
identical for every (tool, mode) pair, must leave the no-digit gate and ref resolution on
`finish` untouched, and must not change the step budget. §7 states how each is checked.

---

## 4. The two grid ops worth exposing

Both read-only, both already implemented, neither invents a figure:

| Tool | Returns | Why it is safe |
|---|---|---|
| `grid_build` | The case grid: one row per field, with its label, value, basis and cell state, grouped by the document that settles it | Reads `buildCaseGrid`. Every value is the case's own input; nothing is computed by a model. Measured: **116 rows, 0 unnamed** |
| `grid_moves` | Which outputs a field moves — **measured**, by nudging it and re-running the engine. Takes a whole case (265 ms) or one field (4 ms); see §5 | `moves.ts` declares nothing. It is a measurement of the engine as it stands, so it cannot drift from it |

Both belong in `authorise.ts`'s `READ_ONLY` set, beside `run_model` and `run_checks`:
allowed in both modes, changing nothing. Neither is a write, so **neither changes the
supervised/autonomous asymmetry**, which `authorise.ts` says is the only thing the two
modes disagree about.

`grid_moves` is the one that earns the layer. It is the difference between Rodge saying
"the tariff matters" and Rodge saying "the tariff moves these outputs, and here is the
engine run that shows it".

---

## 5. The cost — measured, and smaller than it looks

`moves.ts` measures rather than declares, and measurement costs engine runs. The first
draft of this document called a whole-case sweep "upwards of a hundred engine runs in one
serverless invocation" and treated that as a design risk. **Timed, it is not one.**

Measured 30 November 2026, `defaultInputs('abu-dhabi')`, every field the grid holds, one
warm-up sweep discarded so JIT warm-up is not charged:

```
fields swept        116
engine runs         112        (111 nudges + 1 baseline; 5 fields declined without a run)
wall clock          265 ms
per engine run      2.37 ms
measured / declined 111 / 5
single field        4 ms       (baseline + one nudge)
```

So the whole sweep costs about a quarter of a second, with roughly forty times headroom
against even a ten-second invocation budget — and it is negligible beside the model turn
that would ask for it. The denominator is stated because CLAUDE.md §4 requires it: 112
runs is what the 265 ms is divided by, and 5 of the 116 fields are declined by
`NOT_MEASURED` without an engine run, which is why the two counts differ.

**This settles §9 question 1: `grid_moves` can take a whole case.** The per-field variant
is still the right shape if a skill only wants one field, and it costs 4 ms, so both can
exist without either being a compromise.

Three honest limits on the figure: it is one region and one default case, on this machine
under Node 22, warm. A cold serverless start, a different energy basis or a
pathological region could all be slower. None of that is likely to consume forty times
headroom, which is why the conclusion is reported as robust rather than exact.

---

## 6. The first skills, grounded in what already exists

`.claude/agents/` holds six sub-agent definitions Rodge cannot call. They are the skill
set in spirit, and two translate almost directly:

| Skill | Composes | Mirrors |
|---|---|---|
| **What breaks this case first** | `grid_moves` → rank fields by what they move → `set_inputs` to the covenant edge → `run_checks` | `scenario-runner.md` |
| **What here is unsourced** | `grid_build` → cells whose basis is `estimated` → `get_reference` for each → `propose_knowledge` for the ones it can source | the provenance audit |
| **Defend this figure** | `run_model` → `grid_moves` on the inputs behind it → `run_checks` → `finish` with a ref per figure | what Rodge is for |

Note what none of them does: author a number. Every figure still arrives through
`valueRef` and the no-digit gate on `finish`. A skill is a plan for which tools to call,
not a licence to conclude.

---

## 7. What must not happen, and how each is checked

| Must not | Check |
|---|---|
| A skill authors a figure | Existing no-digit lint + ref resolution on `finish`. Unchanged by this layer; assert it is unchanged |
| A skill reaches `set_inputs` past goal confinement | `authorise` parks any change the goal does not name. Assert the decision table is byte-identical before and after skills exist |
| A skill buys a bigger budget | `harness.md` rule 5. Assert `stepBudget` unchanged and report steps used beside any score |
| Adding tools silently raises `maxToolsPerTurn.max` (11 → 13) | **Pin it.** Either freeze the bound at the pre-skill tool count of 11, or re-derive it deliberately and say so in the same change. Not inherited. Assert the chosen value, so the next tool cannot move it unnoticed either |
| The grader is believed without proof | `harness.md` rule 3 — an oracle that passes everything, a saboteur per check that fails it on every case, and a non-vacuous denominator |
| A skill is kept on the cases it was tuned on | `harness.md` rule 4 — three disjoint splits; report the eval split, which the proposer never sees |

The fourth row is the one that is new and easy to miss. It is a guard loosening caused by
a product change, with nobody's name on the decision.

---

## 8. Stages

| # | Stage | Done when | State |
|---|---|---|---|
| 1 | **Time a moves sweep** against a real case and record it with its denominator | A measured figure replaces the estimate in §5 | **Done** — 112 runs, 265 ms; §5 |
| 2 | **`grid_build` + `grid_moves` as read-only tools**, with `authorise` entries, and `maxToolsPerTurn.max` pinned deliberately | `authorise`'s decision table proven identical for every pre-existing (tool, mode) pair; mutation-tested | Not started |
| 3 | **Skills as policy** — a named-procedure type Rodge's prompt composes, holding no authority | Adding/removing a skill provably changes no guard; the invariant in §3 asserted | Not started |
| 4 | **The three skills in §6**, one at a time | Each graded on the held-out eval split, never the feedback split | Blocked — see below |
| 5 | **Correct the stale docs** — `02-autonomy-gap.md` rungs 7/8/13, the tool count, the revamp note in `SESSION_STATE.md` | A reader can trust the rung table again | Not started |

Stage 4 is **blocked on something outside this layer**: `harness:eval` has never been run
against a real model. Rung 12 records it as *"Instrumented, unscored… Not yet run against
the real model; the 2026-10-15 live runs were hand-judged"*, and those runs failed for
want of a key. Until there is a score, a skill cannot be kept or discarded on evidence —
only on taste, which `harness.md` rule 4 exists to forbid. Stages 2, 3 and 5 are
unaffected and can proceed.

---

## 9. Open questions for the owner

1. ~~**Is `grid_moves` per-case or per-field?**~~ **Answered by measurement (§5): both.**
   A whole-case sweep is 265 ms and a single field 4 ms, so neither is a compromise and
   cost does not force the choice. Remaining preference question, if any: should Rodge be
   *encouraged* to sweep a whole case, or to walk fields deliberately? That is a reasoning
   style, now free of the cost argument.
2. **`maxToolsPerTurn.max`: pin or re-derive?** Measured today: `BASE_HARNESS.maxToolsPerTurn`
   is **4** and the bound's max is **11**, the tool count. Adding the two grid tools makes
   it **13** with nobody deciding that. Pinning keeps the revision loop's ceiling
   where it was tested. Re-deriving lets a revision use the new tools in one turn. Both
   defensible; silence is not.
3. **Do skills ship behind the mode switch?** A skill is a procedure, not an authority, so
   it is safe in supervised mode. But "autonomous" plus a skill that sweeps a hundred
   fields is the first configuration that will spend real money.
4. **Does the grid belong to Rodge at all, or to the reader?** The grid is a UI surface
   today. Exposing it to the agent makes it both. Worth being deliberate: a surface with
   two consumers acquires two sets of requirements.
