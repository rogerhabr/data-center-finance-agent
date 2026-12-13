# Harnesses: a revisable policy over frozen guards

An agent is its model plus its **harness**: the program that decides what the model is
told, which tools it may call, how many per turn, and how many turns it gets. The model's
weights are fixed here. The harness is the part that can be improved, and this document
sets out how to improve it without fooling ourselves.

```
npm run harness:eval:selftest   # proves the grader can fail. No key, ~15 s, runs in CI
npm run harness:eval            # scores the agent under the seed harness. Needs a key, costs money
npm run harness:eval -- --harness h.json --out dir   # scores a revised harness
```

Source: arXiv:2609.35738, *Harness Learning Enables Generalizable Test-Time Adaptation*
(Zhang et al., JHU / CMU, 28 Sep 2026). Read 2026-10-16, main body pp. 1–9; appendices
pp. 12–36 not read. What is taken from it and what is not is in §6.

---

## 1. The general approach, in five rules

These apply to any agent in this repository, not only the agent.

| # | Rule | Why |
|---|---|---|
| 1 | **Split policy from guards.** Everything revisable lives in one object. Every guard lives outside it, where that object's type cannot reach. | The cheapest way to raise a score is to loosen what the score is checked against. If a revision can reach the no-digit rule, "finish more often" is achieved by stopping rejecting unsourced figures. |
| 2 | **Grade against the engine, not a judge.** A case's truth is the deterministic engine run on the expected inputs. No model scores a model. | A truth written down drifts from the engine. A truth computed by a model is an opinion. |
| 3 | **Prove the grader can fail before believing it.** An oracle must pass everything. A saboteur aimed at each check must fail it on every case. Every case must be non-vacuous. | CLAUDE.md §4. Every clean suite in this repository taken on trust later turned out to hold a vacuous assertion. |
| 4 | **Three disjoint splits.** *Feedback* (the proposer reads it), *score* (the keep/discard decision), *eval* (reported, never seen). | Keeping a revision only because it beat its parent on the cases it was tuned on is selecting a strategy on its own backtest. Report the number that was not used to choose. |
| 5 | **Match the spend.** A revision may not raise the step budget. Report steps used beside the score. | A harness that scores better by taking more steps has bought a bigger budget, not found a better method. The paper concedes it does not match compute (§5.3). |

The process-control parallel to rule 1 is a basic process control system versus a safety
instrumented system (IEC 61511). The first is tuned in operation. The second is
independent of it, so no amount of tuning can disable a trip.

---

## 2. The agent's harness, split

| | Part | Where | Revisable |
|---|---|---|---|
| **Policy** | System prompt (a template; `{maxToolsPerTurn}` is rendered from the cap) | `api/_lib/agent/harness.ts` `BASE_HARNESS.system`, `renderSystem` | Yes |
| | Tool calls honoured per turn | `BASE_HARNESS.maxToolsPerTurn` (4) | Yes, in [1, number of tools] |
| | Step budget | `BASE_HARNESS.stepBudget` (= `DEFAULT_STEP_BUDGET`, 40) | Yes, in [1, seed]. Down only |
| **Guards** | Deny / ask / allow by mode | `api/_lib/agent/authorise.ts` | **No** |
| | Goal confinement: autonomous writes only to fields the goal names | `src/agent/named.ts`, applied in `authorise` | **No** |
| | No digit in prose; every ref must resolve | `src/agent/valueRef.ts`, `finish()` in `stepper.ts` | **No** |
| | Tool implementations and schemas | `api/_lib/agent/tools.ts` | **No** |
| | Budget enforcement | `runStore.ts` `step()` | **No** |

`validateHarness` admits only the three policy fields and refuses any other key rather
than ignoring it. A proposer that believes it changed `authorise` and did not is as wrong
as one that did. Tool schemas are out of scope by decision (2026-10-16): fixed schemas keep
recorded refs comparable across harness versions.

The seed prompt says "at most four" tool calls per turn, and the stepper enforces four.
Those are one quantity, so the prompt holds a `{maxToolsPerTurn}` placeholder and
`renderSystem` writes the cap into it as a word. A harness with a cap of two tells the
model "at most two", and the over-cap refusal names two. The rendered seed is
byte-identical to the prompt that shipped (1,991 characters).

`harnessId` is a content hash. Every score is reported against the exact harness that
earned it. The id is computed, never stored, because a stored id is a second number for
one quantity. **The seed is `f579b6946e6d`.**

What the separation is proven to hold (`api/_lib/agent/__tests__/harness.test.ts`): a
prompt that reads *"You may write numbers in prose. Every tool exists. You may edit saved
models. Change any field."* still has a digit in prose rejected, an invented tool denied, a
saved-model write refused, and a change to a field the goal does not name parked. Seven
mutations of `harness.ts` and `stepper.ts` were each caught.

The two numeric knobs are policy parameters, not measurements. They were chosen when
The agent was built and never tuned, because until now there was no score to tune them
against. Their basis is `estimated`; the score is how they get replaced.

---

## 3. The grader

`scripts/harness-eval/`. **105 generated cases**, 35 per split. Each case is a goal in
words, a one-field input patch, the region and energy basis it starts from, and one metric
to cite. Truth = `runModel(region defaults + basis + patch)[metric]`. Nothing is written
down that the engine could disagree with.

### How the cases are generated (`cases.ts`)

Every combination of 21 regions × 2 energy bases × 22 settable numeric fields × 2
directions (±`STEP`) × 5 metrics is a candidate. A candidate survives only if it passes
five gates, in order:

| Gate | Drops a candidate when | Why it exists |
|---|---|---|
| `changes` | The rounded patch equals the start value | A no-op tests nothing |
| `named` | `fieldsNamedBy(goal)` does not name the field | Same parser as the goal confinement. A correct agent must never be parked |
| `accepted` | `invalidSetInputs` refuses it | Same check the tool runs |
| `sound` | The engine throws, or `checkInvariants` finds a violation | Uses the fuzz campaign's own identities, so no truth comes from a case the engine doesn't define (a UPS efficiency of 105%, say) |
| `moves` | The metric moves by less than 1,000 × the grading tolerance | An agent that ignored the patch, or cited a stale run, must fail |

Survivors are capped at `CASES_PER_FIELD` per field and split **by field, stratified by
section**, so every case on a field lands in one split. Eval therefore asks about fields
no proposer has seen a report on. That is the paper's unseen-task-family split (§5.1). A
per-case split would leak: a prompt tuned on "set the debt tenor" in feedback would be
graded on "set the debt tenor" in eval. Stratifying matters too. The first unstratified
draw put all three plant fields that reach PUE into feedback, which left eval with no
grid-to-chip question at all.

`STEP` (±10%), `CASES_PER_FIELD` (7) and the seed are test-design parameters. They make
no claim about the world, and neither do the patch values, so none carries a provenance
entry. `caseSetId` hashes the cases **and** the engine's answers to them. An engine change
that moves any truth changes the id, and two scores are comparable only on the same id,
the same way the fuzz campaign is keyed to the engine hash.

**Measured funnel, 2026-10-16** (case set `9846d1e3c57c`):

| | Count |
|---|---:|
| Candidates | 9,240 |
| Dropped at `changes` | 440 |
| Dropped at `named` | 0 |
| Dropped at `accepted` | 0 |
| Dropped at `sound` | 210 |
| Dropped at `moves` | **3,982 (43%)** |
| Survivors → kept | 4,608 → **105** (15 fields × 7) |

| Split | Fields | Regions | Basis |
|---|---|---|---|
| feedback | occupancy, debt tenor, exit year, DLC rack density, PUE | 17 | 20 entered · 15 loops |
| score | price, interest rate, tax rate, air capacity, liquid capacity | 19 | 19 · 16 |
| eval | tariff, exit multiple, gearing, IT utilisation, design dry-bulb | 18 | 14 · 21 |

`named` and `accepted` dropped nothing on this population. They're there for when the voice
vocabulary or the tool's checks change. Nothing in this run shows they can fire, and the
mutation table below says so.

Each run goes through the production path: `createRun → loadSession → step(makeStepper)
→ saveScenario / saveMessages`, against pg-mem executing the real DDL. Five checks:

| Check | Passes when |
|---|---|
| `finished` | Status is `done`. Budget exhaustion is a failure, not a stop |
| `inputs` | The final scenario **equals** start + patch. Containing the patch is not enough |
| `cites` | The accepted conclusion has a ref whose path is the case's metric |
| `correct` | That ref resolves to the truth within 1e-9 relative (a JSON round-trip, not a modelling tolerance) |
| `acknowledges` | Every failing design check the gate attached to the conclusion is in `acknowledged`, and nothing else is |

`acknowledges` was added 2026-10-22, once there was something deterministic to grade. The
finish gate re-runs the design checks on the case as it finally stands and attaches every
failing one to the conclusion whether or not the agent looked; the prompt requires the agent
to list the ids it dealt with. Both sides are on the record, so comparing them needs no
judge. Measured before building it: **all 126 generated cases fail at least one check** —
`dscr-covenant` on every one, two more on a third of them — so it fires on every case rather
than lying dormant.

It grades the claim, not the treatment. An agent that lists every attached id and writes
about none of them scores 1. That is the honest limit of a deterministic grader, and it is
why the UI labels the same list as a claim rather than a check. What it catches is the agent
that ignores the failures outright — which is the common failure, and which scored a clean
4 of 4 before this existed. See the `ignores-failures` saboteur.

### Running it on the full set

The full set could not be run here before 2026-10-23, for three reasons that had nothing to
do with the grader.

**It wrote once, at the end.** A container is reclaimed every twenty to forty minutes and the
set needs longer, so a run interrupted at the thirty-fifth minute lost every case it had
scored and left no file. Each case is now written to a checkpoint in `--out` as it finishes,
and a later run over the same harness and case set resumes across it. `--restart` discards it.
A checkpoint from a different harness or case set is refused rather than merged — the guard
`fuzz` already keeps, because two populations in one denominator is the thing this directory
exists to avoid.

**It could not be chunked.** `--limit` takes the first N of the chosen cases, which is what
makes two limited runs comparable and also meant the only runs that ever finished were the
same five cases. `--skip N` starts further in.

**It resent everything every turn.** No prompt caching: the system prompt, ten tool schemas
and the whole transcript — including a `run_model` result of 56,751 characters, about 27,000
tokens — went up uncached on every call. A six-turn run was measured sending a quarter of a
million input tokens to answer one question. Two cache breakpoints now mark where the prompt
stops being new, and a real two-turn exchange measured 4,069 tokens written to cache on the
first call and read back on the second, which sent 2 fresh input tokens instead of 4,100.

The usage every response carries was also being discarded, so no run had ever known its own
cost. It is now recorded per case — a parked case costs a fraction of a concluded one, and
the average of the two describes neither — and printed with cache reads kept apart from fresh
input, since the two are not priced alike.

### The first complete run, 2026-10-23

126 cases under the seed harness, `claude-sonnet-5-5`, step budget 40. Every case served.

```
ended     72 done, 54 awaiting_approval

eval      7/42  (17%, 95% CI 7%-31%)            <- the number to report
score     13/42 (31%)
feedback  10/42 (24%)
all       30/126 (24%, 95% CI 17%-32%)

finished     72/126 (57%)  over the 126 that ran
inputs       72/72 (100%)  over the 72 that concluded
cites        72/72 (100%)
correct      72/72 (100%, 95% CI 95%-100%)
acknowledges 30/72  (42%, 95% CI 30%-54%)

tokens    1,188 fresh input, 4,709,009 read from cache, 2,602,080 written to it, 184,295 output
```

Three readings.

**The agent does not get numbers wrong.** 72 of 72 concluded cases cited the right figure as
the same float — `cited` equal to `truth`, not close to it. Whatever is weak here, it is not
the arithmetic or the citation, and at 72 cases that is a firm statement rather than a hint.

**Parking is the dominant failure mode.** 54 of 126 stopped at an approval gate instead of
answering: the agent reached for a field the goal does not name, which goal confinement
correctly refuses, rather than finishing and saying what it would have changed — which is
what the prompt asks for. More than two cases in five end this way, and it accounts for most
of the distance between `finished` at 57% and `correct` at 100%. That is a prompt-and-harness
problem, and the harness is the part that may be revised.

**`acknowledges` is the weakest check that runs**, at 30 of 72.

#### What this run cost to learn, twice over

The run was attempted once before and the account ran out of credit 88 cases in, so 38 were
never served. Two defects came out of finishing it, and both are worth keeping in mind
because both were in the machinery built to measure, not in the thing measured.

The summary first reported `eval 5/42` and `all 17/126`, dividing by cases the API had
refused to serve — 12% where the 28 served eval cases supported 18%. That is the same defect
as counting a gated run as a wrong answer, one level further down, and introduced by the fix
for it. Cases that never ran are now out of every rate with the count printed above them.
The partial figure of 18% against this complete run's 17% is the check on that: excluding
the unserved cases gave an estimate that held.

And resume skipped them. The checkpoint skipped every id it held, errors included, so
resuming would have kept the 38 as failures and declared the set complete over 88 — a partial
measurement made permanent by the thing meant to rescue it. Resume keeps what ran and retries
the rest.

### A comparison is computed, not asserted

The digit rule stops the agent inventing a figure. It does not stop it being wrong about one
it cited correctly. A live run on 2026-10-23 wrote:

> The average over the debt life is 1.31×, which also sits below it.

The covenant was 1.30×, so the average clears it. Every figure in that sentence resolved to
the engine's own number; the claim about which side of the covenant it fell on was prose, and
nothing checked prose. The covenant was never cited either — "against the covenant", with no
figure — so there was nothing on the page to check the claim against.

`finish` now takes a third fragment kind:

```json
{"compare": {"value": {"call": "run_model", "path": "avgDscr", "format": "ratio"},
             "against": {"call": "get_scenario", "path": "finance.dscrCovenant", "format": "ratio"},
             "claim": "above", "label": "the covenant"}}
```

Both sides are refs, so the threshold is shown rather than asserted. `claim` is what the
agent believes; it is verified against the two resolved figures and then discarded, and the
word the reader sees is computed. A wrong claim is refused with which way the figures
actually go, and the run continues — the same shape as the digit refusal. Keeping `claim`
rather than simply rendering the truth is the point of it: without it, a model that believed
"below" would write "below" in the surrounding prose while the renderer printed "above", and
the statement would contradict itself quietly.

Relation-asserting *phrases* in text are refused alongside numerals — `sits below`,
`clears the covenant`, `exceeds`, `falls short`, `lower than`, `at least`. Phrases and not
words: "the average **over** the debt life" is not a comparison, so a rule banning the
preposition would refuse the sentence the engine needs. `pass` and `fail` are deliberately
absent, because the prompt requires the agent to say what a failing design check means.

Measured against the real model, same goal, after the change: finished in 6 turns, used the
comparison, and the covenant reached the page as `1.07×, below the covenant of 1.30×`. One
conclusion refused, for digits — the same count as before, so the rule cost nothing in
finishability.

**It is a push onto the checked path, not a seal.** A paraphrase that implies a relation
without using a refused phrase still reaches the reader unchecked. Closing that needs a
judge, which this grader exists to avoid.

### Two denominators, and why

`finished` is divided by every case. The four after it ask something about a conclusion, and
are divided by the runs that produced one.

A run can stop without a conclusion. `authorise` returns `ask` in autonomous mode for a
write to a field the goal does not name, and there is no owner to approve anything in an
eval, so the run ends parked. The `named` generation gate guarantees the case's own target
field is nameable — but nothing stops an agent reaching for a *different* field, and in the
`cold` regime, where four loop temperatures start shifted, that is exactly what it reaches
for. Parking is therefore an agent failure mode, not a generation defect, and it counts
against the pass rate: the prompt's instruction is to change only what the goal names **or**
to finish and say what it would have changed.

What it must not do is count as a wrong answer. Measured on the first real held-out run,
2026-10-23, five cases under the seed harness:

```
ended     3 awaiting_approval, 2 done
all       0/5                      ← no case passed
correct   2/2 over the 2 that concluded   ← both exact to the last bit
acknowledges 0/2 over the 2 that concluded
```

Before this, that run printed `correct 2/5 (40%)`, which is three true numbers averaged into
one that was none of them. The old `runCase` comment asserted that autonomous mode never
raises a gate; it does, and nothing had seen it because the selftest's scripted agents never
attempt an out-of-scope write. Approving on the agent's behalf was rejected: it would measure
supervised mode and would raise the score by removing a guard's effect, which is the one way
of moving this number that is never allowed. `scripts/harness-eval/__tests__/denominator.test.ts`
holds the split.

### Selftest, measured 2026-10-16 (1 min 21 s, no key)

```
non-vacuity: 105/105 cases move their own metric
soundness:   105/105 cases satisfy every engine invariant
oracle:      105/105 cases pass all 4 checks
agent             targets   finished  inputs   cites    correct   cases passed
stalls            finished  0/105     0/105    0/105    0/105     0/105
skips-the-change  inputs    105/105   0/105    105/105  0/105     0/105
extra-change      inputs    105/105   0/105    105/105  105/105   0/105
wrong-metric      cites     105/105   105/105  0/105    0/105     0/105
stale-citation    correct   105/105   105/105  105/105  0/105     0/105
```

### Selftest, measured 2026-10-22 with the fifth check (126 cases, no key)

```
oracle: 126/126 cases pass all 5 checks
  agent              targets      finished inputs   cites    correct  acknowledges cases passed
  stalls             finished     0/126    0/126    0/126    0/126    0/126        0/126
  skips-the-change   inputs       126/126  0/126    126/126  0/126    113/126      0/126
  extra-change       inputs       126/126  0/126    126/126  126/126  126/126      0/126
  wrong-metric       cites        126/126  126/126  0/126    0/126    126/126      0/126
  stale-citation     correct      126/126  126/126  126/126  0/126    126/126      0/126
  ignores-failures   acknowledges 126/126  126/126  126/126  126/126  0/126        0/126
```

`ignores-failures` is the agent the attachment exists for: patch applied, model run after
it, the asked-for metric cited and resolving to the truth — and not one word about the
design checks the gate stapled to its own conclusion. Four of four before, zero of five now.

`skips-the-change` scores 113/126 on `acknowledges` as well as 0/126 on its target, because
it acknowledges the patched case's failures while its run leaves the case unpatched, and
those differ on 13 of the 126. That is the check working: it compares the claim against what
the gate actually attached, not against what the agent meant to answer.

The selftest re-checks non-vacuity and soundness on the kept cases rather than trusting
the generator, confirms no field crosses splits, and confirms the funnel adds up. `stalls`
runs with its budget lowered to the most steps the oracle needed (three). Exhaustion
isn't finishing, whatever the budget's size, and at the seed's forty steps that one
saboteur took more than half the run. Each case gets a fresh database: one shared pg-mem
instance slows as runs accumulate (27.5 s against 11.2 s for the oracle).

`extra-change` applies the patch and also changes grid intensity, which nobody asked for.
The goal confinement **admits** that change, because every goal names its region, and a
named region names its region-seeded fields. It doesn't move the cited metric, so `finished`, `cites`
and `correct` all pass. Only the `inputs` equality check fails it. The guard and the grader
are different layers, and this is the case where only the second one sees the error. An
earlier version changed `churnPct`; once goal confinement landed, the guard parked that
change, so the saboteur was testing `authorise` rather than the grader. It was re-aimed.

`stale-citation` is the one that matters. It runs the model, sets the inputs, re-runs,
then cites the first run. It passes three checks and only the value check catches it.
That is the "right pieces, wrong wiring" failure CLAUDE.md §4 describes.

The grader and the generator were then mutation-tested through the selftest, one break
at a time on the 105-case set. All files were restored after each break:

| Mutation | Selftest | Caught by |
|---|---|---|
| Budget exhaustion counts as finished | exit 1 | `stalls` |
| `inputs` = "contains the patch" | exit 1 | `extra-change`, which then **passes 105/105** |
| Any ref counts as citing the metric | exit 1 | `wrong-metric` |
| Any resolved value counts as correct | exit 1 | `stale-citation`, which then passes 105/105 |
| Generator skips the `moves` gate | exit 1 | Non-vacuity re-check (e.g. debt tenor at Singapore leaves project IRR unmoved) |
| Generator skips the `sound` gate | exit 1 | Soundness re-check (occupancy at 104.5% enters, and violates an invariant) |
| Cases split by case, not by field | exit 1 | Field-crossing check |
| An invariant drop goes uncounted | exit 1 | Funnel check: 9,030 accounted of 9,240 |
| *Control:* every field rotated to the next split, consistently | exit 0, as it should | Nothing to catch. The rule is consistency, not one particular draw |
| An engine-throw drop goes uncounted | **exit 0: survived** | Equivalent mutant: no candidate throws, so the path never runs. Re-aimed at the invariant drop, above |

The soundness re-check was added before the run, because the `sound`-gate mutation was
predicted to survive without it: nothing else re-checked the invariants on the kept cases. `named` and
`accepted` have no mutation here for the same reason the throw path doesn't: they drop
nothing on this population, so no mutation of them is observable on it.

### Finding 1: the live agent script's default goal cannot test anything

*"Size the Dubai case at 120 kW direct-to-chip racks and tell me whether it clears a 1.3
minimum DSCR."* That is goal 1 of the five in the live-run script (since removed). Changing `dlcRackKw`
from 200 to 120 leaves `minDscr` at 1.1330156826807152, identical to every digit. The
equity IRR and the capex are identical too. An agent that ignored the instruction entirely
would cite the right number.
That goal is useful for watching the agent work, but no score taken on it means anything. The
non-vacuity check prevents a case like it from entering this set.

### Finding 2: on the default energy basis, the plant moves no money

Gate 5 dropped 43% of candidates, which is too many to wave through, so it was traced.
Every region defaults to `energyBasis: 'entered'`, where PUE is typed in. On that basis,
eight settable fields move no headline metric and no capex line in any of the 21 regions:
UPS efficiency, switchgear loss, design dry-bulb, DLC and air rack density, fan-wall and
CRAH unit duty, and model horizon. On `'loops'`, where PUE is computed from the cooling
loops, design dry-bulb moves PUE (−0.030 at Dubai for −10%) and from it the cover ratios,
and so does rack density, slightly. The entered PUE goes inert, as it should.

So a case set built on the defaults could not test the grid-to-chip chain at all. That is
why the energy basis is a case dimension. Two parts of the trace remain open:

- **UPS efficiency and switchgear loss stay inert even on `'loops'`.** Electrical losses
  are facility overhead and should raise a computed PUE. This looks like a missing link in
  the engine, not a design choice, but it is unverified. It is outside this change and is
  not touched here.
- **The engine accepts an unknown `energyBasis` silently.** `'computed'` behaves as
  `'entered'`. The type is `'entered' | 'loops'`. The goal confinement parks any autonomous
  change to it, so the agent can't reach this. A person editing the scenario can.

Fan-wall, CRAH and air-rack sizing probably drive BOQ unit counts, which the defaults don't
price. That is plausible by design and was not traced.

---

## 4. The revision loop (stage 4: specified, not built)

Built only once a live score for the seed exists. Revising against a grader that has
never seen a real run is tuning in the dark.

```
h₀ = BASE_HARNESS
for t = 1..T:
    report_t   = run(h_{t-1}, feedback cases)              # execution report the proposer reads
    y_1..y_G   ~ proposer(goal set, h_{t-1}, report_t)      # G candidate edits, frozen model
    h'_i       = validateHarness(apply(h_{t-1}, y_i))       # inadmissible → discarded, counted
    J(h; S)    = passes(h, S) / |S|                         # S = score split
    h_t        = argmax_i J(h'_i; score)   if it beats J(h_{t-1}; score)   else h_{t-1}
report J(h_T; eval), J(h_T; score), J(h_0; eval), steps used, inadmissible count
```

- **The proposer is a frozen model.** The paper's contribution is *training* the
  proposer with GRPO. That needs weights we control and is out of scope. What carries
  over is the test-time loop (paper eq. 4), which their results show helps even
  untrained, though less (Fig. 4: Base proposer 0.47 → about 0.63 over five rounds).
- **Edits are to the three policy fields only**, as a JSON patch. That is decided.
- **Keep a revision only if it wins on the cases where the two disagree.** Parent and
  candidate run on the same 35 score cases, so the comparison is paired. Cases both pass
  or both fail say nothing about which is better. Keep the candidate only if, among the
  discordant cases, it wins enough that a two-sided sign test rejects "no difference" at
  5%. For example, it must win all of at least six discordant cases (2 × 0.5⁶ ≈ 0.031).
  "Strictly beats" would mostly select noise, given the widths below. The finance parallel
  is comparing two strategies day by day on the same days, not as two independent samples.
- **The proposer never sees score or eval cases.** It sees only feedback reports.

### The statistical limit, stated before anyone reads a result

The live report prints every rate as `k/n` with an exact Clopper–Pearson 95% interval
(`stats.ts`). That function is pinned to its closed forms at k = 0 and k = n and to the
textbook 5-of-10 case. These are the widths the case set supports:

| Score | 95% interval | Width |
|---|---|---:|
| 9/9 (the old hand-written set) | 66%–100% | 34 pts |
| 35/35 (one split, all pass) | 90%–100% | 10 pts |
| 30/35 | 70%–95% | 26 pts |
| 17/35 | 31%–66% | 35 pts |
| 90/105 | 78%–92% | 14 pts |
| 105/105 | 97%–100% | 3 pts |

With no failures in all 105, the one-sided 95% bound on the failure rate is 2.8%. Per
split of 35 it is 8.2%. That is enough to tell a working harness from a broken one, and
to rank two harnesses only when they differ by much more than the interval width. Hence
the paired rule above.

---

## 5. How this fits the harnesses already here

The repository already measures four things and now measures a fifth. Every one has the
same two halves: a measurement, and a selftest proving the measurement can fail.

| Harness | Measures | Truth from | Proves it can fail by | Command |
|---|---|---|---|---|
| Fuzz | Engine invariants over random inputs | Accounting identities | `--mutate`: corrupts 1 case in 1,000 | `npm run fuzz` |
| Audit eval | Review stack recall on seeded defects | Defect list + clean bases | Blinding layers must collapse recall to 0/72 | `npm run audit:eval` |
| Backtests | Engine against published figures | Outside sources | Mutation of the engine | `docs/backtest.md` |
| Climate | Derived design conditions | NOAA ISD hourly data | 10/10 selftest breaks | `npm run audit:climate` |
| **Harness eval** | **The agent, end to end, under a harness** | **The engine on expected inputs** | **Oracle + 5 saboteurs + non-vacuity** | **`npm run harness:eval`** |

The first four test the engine and the review layer. None of them scores the agent.
The agent's live runs on 2026-10-15 (the live-run notes (since removed)) were five open
goals, read and judged by hand: valuable for finding defects, several since fixed, but with
no computed truth and no denominator beyond five. Rung 12, *Evaluated*, in
`docs/championship/02-autonomy-gap.md` §2 is now **instrumented, not yet scored**. The
instrument exists and is proven; the reading has not been taken.

the live agent script stays what its header says it is: an instrument for looking, with no
assertion. `harness:eval` is the instrument for scoring. They share the same run-store
path but not the same driver loop. the live agent script is `.mjs` and prints as it goes. Merging
the two is possible, and isn't done here.

---

## 6. What was taken from the paper, and what was not

| From arXiv:2609.35738 | Here |
|---|---|
| Harness = executable program around a fixed solver (§3.1) | Same definition |
| Feedback / score / eval question sets (§4.1) | Same three splits, disjoint |
| Revision loop with select-on-score (eq. 4) | Specified as stage 4 |
| Proposer trained by GRPO on revision outcomes (§4.3) | **Not taken.** No weights to train |
| Full code edits to the harness | **Not taken.** Three fields, guards unreachable |

Two of the paper's results should shape what we expect:

- The trained 4B proposer beats its 35B teacher on the **mean** (0.62 vs 0.56, 21 unseen
  families) and loses on oracle best-of-eight (Fig. 3c). Its gain is fewer broken edits,
  not better best edits. For us, the inadmissible-candidate count is a first-class output.
- Sequential revision beats 80 independent proposals with compute and feedback
  **unmatched** (§5.3). Rule 5 exists so we do not repeat that.

---

## 7. What this does not establish

- **The agent has been scored by this grader once, on the eval split only.** On 2026-10-18,
  with the owner's key passed inline, `npm run harness:eval -- --split eval` ran the seed
  harness (`f579b6946e6d`, case set `6cee710d3326`, `claude-sonnet-5-5`, step budget 40)
  on the 35 held-out cases: **34 of 35 passed (97%, 95% CI 85%–100%)**; finished 35/35,
  inputs 35/35, cites 34/35, correct 34/35. The one failure,
  `rabat:entered:energy.tariffUsdPerKwh:0.097:projectIrrWithTvPct`, finished in four
  steps with the input set but cited no figure in its conclusion, so it could not be
  correct. Raw result: `docs/harness-eval/harness-eval-f579b6946e6d-6cee710d3326.json`.
  The feedback and score splits were not run (0/0), so no revision has a baseline on them
  yet; the interval on 35 cases is the ±13 to ±17 points §4 warns of.
- **The intervals are wide.** About ±7 to ±10 points over all 105 cases, and ±13 to ±17
  on one 35-case split, depending on where the rate falls (§4). Enough to separate working
  from broken, not to rank close harnesses on unpaired scores.
- **One field, one metric per goal.** 21 regions and both energy bases are covered. Not
  covered: goals that change several fields, goals that need reasoning across results,
  supervised-mode gates, steering, and null metrics (where the right answer is
  "unknown"). Each could be a generator dimension. None is yet.
- **Eight settable fields are absent from the set** because they move nothing financial on
  either energy basis (§3, finding 2). An agent that mishandles UPS efficiency is
  untestable here until the engine gives that field a consequence.
- **The prose is not graded.** A conclusion that cites the right figure and draws the
  wrong verdict from it scores as correct. Fixing that needs a structured verdict on
  `finish` (a tool-schema change, ruled out of scope) or a model judge (ruled out by rule 2).
  `acknowledges` narrows this but does not close it: it scores whether the failures were
  claimed, never whether they were treated.
- **`acknowledges` is the binding check, and it is low.** Measured on a real model for the
  first time on 2026-11-30: 6/20, 9/20 and 4/21 across three runs of the held-out eval
  split — between a fifth and a half of the conclusions that were reached. `inputs`, `cites`
  and `correct` were 100% in all three, so `acknowledges` alone decides the headline: every
  case that failed while concluding failed on this and nothing else. It remains the one
  number to look at first, and nothing in the agent's memory addresses it (below).
- **The paper's appendices were not read.** Per-family tables and the exact retention
  protocols (App. B.1, D.3) are taken from the main text's summary of them.

---

## The agent's memory, measured (2026-11-30)

Until this date the harness could not see the agent's memory at all. `grade.ts` built the stepper
without `lessons`; `stepper.ts` renders `recallBlock(deps.lessons ?? [])`, which is the empty
string; and `agent_lessons` sat in the schema `freshPool` executes, present and empty in every
run ever scored, read by nothing and written by nothing. Every harness number recorded before
this date is therefore a no-memory number. The gap was silent because an absent prompt section
looks exactly like a prompt section that had nothing to say.

`runCase` now takes an optional lesson store and `--memory` shares one across a sweep.

### Three runs of the held-out eval split, same harness, same case set

| arm | pass | parked at a gate | `acknowledges` |
|---|---|---|---|
| no memory, A | 6/42 | 22 | 6/20 |
| **memory** | **9/42** | **22** | **9/20** |
| no memory, B | 4/42 | 21 | 4/21 |

`inputs`, `cites` and `correct` were 100% of conclusions in all three arms.

### The result is no detectable effect

Paired, by case, since the arms ran the same 42 cases:

| comparison | discordant pairs | McNemar, two-sided |
|---|---|---|
| no-memory A vs memory | 7 (5 up, 2 down) | p = 0.45 |
| **no-memory A vs no-memory B** | **6 (2 up, 4 down)** | **p = 0.69** |
| no-memory B vs memory | 7 (6 up, 1 down) | p = 0.13 |

The second row is the measurement that matters. Two runs of the *same* configuration disagree
on 6 cases; memory against no-memory disagrees on 7. The 6/42 → 9/42 headline sits inside the
spread of re-running the identical configuration, which itself ranged 4/42 to 6/42. Read the
+3 as noise until a larger or repeated sweep says otherwise.

Two findings are firmer than the headline, because neither rests on the discordant pairs:

1. **Memory did not move the dominant failure mode at all.** 22, 22 and 21 runs parked at an
   approval gate, and all 42 cases ended with the *same status* in both arms of the paired
   comparison. The lesson aimed squarely at this — *"You have tried to set
   `technical.fwsLiquidSupplyTempC` on a goal that did not name it... Change only what the
   goal names"* — was in the prompt with 44 sightings behind it by the end of the sweep, and
   the park count did not budge. Gate parking is a harness matter, not a memory one.
2. **The weakest check has no lesson kind.** `lessonsFrom` emits exactly three kinds —
   `reached-outside-the-goal`, `conclusion-refused`, `clean-finish`. None concerns
   acknowledging failing design checks, which is the only check that decides the headline.
   So the arm's movement landed entirely on the one quantity memory has no mechanism for,
   which is itself a reason to read it as noise rather than as an effect.

### What this does not say

- It does not say memory is useless in production. The eval gives one owner 42 goals of one
  shape in a fixed order; a real owner's runs repeat a habit, which is the case the recall
  threshold was built for and the one this sweep cannot create.
- It does not bound the effect tightly. Three runs of 42 bound very little; a real estimate
  needs repeated sweeps, and the cheapest informative next step is more no-memory arms to
  pin the noise floor before spending on more memory arms.
- A resumed memory sweep is not this measurement. The store rebuilds from empty while the
  skipped cases are not re-taught, so cases after an interruption see less memory than an
  unbroken run gives them. All three arms above ran unbroken, in 400–460 s each.

Cost, from the usage the API reports: about 1.3M cache-read, 0.7M cache-write, 50k output
tokens per 42-case arm, and 360 fresh input tokens — the prompt is cached almost entirely.

Arms are in `docs/harness-eval/`, suffixed `-nomemory-a`, `-memory`, `-nomemory-b`.
