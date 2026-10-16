# Harnesses: a revisable policy over frozen guards

An agent is its model plus its **harness**: the program that decides what the model is
told, which tools it may call, how many per turn, and how many turns it gets. The model's
weights are fixed here. The harness is the part that can be improved, and this document
sets out how to improve it without fooling ourselves.

```
npm run harness:eval:selftest   # proves the grader can fail. No key, ~15 s, runs in CI
npm run harness:eval            # scores Rodge under the seed harness. Needs a key, costs money
npm run harness:eval -- --harness h.json --out dir   # scores a revised harness
```

Source: arXiv:2609.35738, *Harness Learning Enables Generalizable Test-Time Adaptation*
(Zhang et al., JHU / CMU, 28 Sep 2026). Read 2026-10-16, main body pp. 1–9; appendices
pp. 12–36 not read. What is taken from it and what is not is in §6.

---

## 1. The general approach, in five rules

These apply to any agent in this repository, not only Rodge.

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

## 2. Rodge's harness, split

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
Rodge was built and never tuned, because until now there was no score to tune them
against. Their basis is `estimated`; the score is how they get replaced.

---

## 3. The grader

`scripts/harness-eval/`. Nine cases, three per split, each a goal in words, an input
patch and one metric to cite. Truth = `runModel(default Dubai + patch)[metric]`.

| Split | Cases | Metric |
|---|---|---|
| feedback | tariff 0.09 USD/kWh · price 150 USD/kW-mo · gearing 55% | minDscr · equity IRR · minDscr |
| score | PUE 1.25 · interest 8% · occupancy 90% | minDscr · minDscr · project IRR |
| eval | exit multiple 15× · tenor 15 y · price 180 + PUE 1.28 | equity IRR · minDscr · project NPV |

The patch values are test inputs, not reference data. They claim nothing about the world
and carry no provenance entry.

Each run goes through the production path: `createRun → loadSession → step(makeStepper)
→ saveScenario / saveMessages`, against pg-mem executing the real DDL. Four checks:

| Check | Passes when |
|---|---|
| `finished` | Status is `done`. Budget exhaustion is a failure, not a stop |
| `inputs` | The final scenario **equals** start + patch. Containing the patch is not enough |
| `cites` | The accepted conclusion has a ref whose path is the case's metric |
| `correct` | That ref resolves to the truth within 1e-9 relative (a JSON round-trip, not a modelling tolerance) |

### Measured, 2026-10-16

```
oracle            9/9 cases pass all 4 checks
agent             targets   finished  inputs  cites  correct   cases passed
stalls            finished  0/9       0/9     0/9    0/9       0/9
skips-the-change  inputs    9/9       0/9     9/9    0/9       0/9
extra-change      inputs    9/9       0/9     9/9    9/9       0/9
wrong-metric      cites     9/9       9/9     0/9    0/9       0/9
stale-citation    correct   9/9       9/9     9/9    0/9       0/9
```

`extra-change` applies the patch and also changes grid intensity, which nobody asked for.
The goal confinement **admits** that change, because every goal says "Dubai" and Dubai
names the region-seeded fields. It doesn't move the cited metric, so `finished`, `cites`
and `correct` all pass. Only the `inputs` equality check fails it. The guard and the grader
are different layers, and this is the case where only the second one sees the error. An
earlier version changed `churnPct`; once goal confinement landed, the guard parked that
change, so the saboteur was testing `authorise` rather than the grader. It was re-aimed.

`stale-citation` is the one that matters. It runs the model, sets the inputs, re-runs,
then cites the first run. It passes three checks and only the value check catches it.
That is the "right pieces, wrong wiring" failure CLAUDE.md §4 describes.

The grader was then mutation-tested through its own selftest. Each break below made the
selftest exit 1:

| Mutation to the grader | Caught by |
|---|---|
| Budget exhaustion counts as finished | `stalls` |
| `inputs` = "contains the patch" | `extra-change`, which then **passes 9/9** |
| Any ref counts as citing the metric | `wrong-metric` |
| Any resolved value counts as correct | `stale-citation` |
| A case whose patch does not move its metric (PUE swapped for rack density) | Non-vacuity. The oracle also fails that case, because confinement parks a rack change the goal never named |

### A finding: `rodge:live`'s default goal cannot test anything

*"Size the Dubai case at 120 kW direct-to-chip racks and tell me whether it clears a 1.3
minimum DSCR."* That is goal 1 of the five in `scripts/live-run.sh`. Changing `dlcRackKw`
from 200 to 120 leaves `minDscr` at 1.1330156826807152, identical to every digit. The
equity IRR and the capex are identical too. An agent that ignored the instruction entirely
would cite the right number.
That goal is useful for watching Rodge work, but no score taken on it means anything. The
non-vacuity check prevents a case like it from entering this set.

Whether rack density *should* move DSCR is a separate engine question. The `types.ts`
comment on `dlcLoadKw` already records a known rack-count discrepancy. It is not
investigated here.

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
- **Ties keep the parent.** A revision must strictly beat it on the score split.
- **The proposer never sees score or eval cases.** It sees only feedback reports.

### The statistical limit, stated before anyone reads a result

With no failures observed, the 95% upper bound on the failure rate is `1 − 0.05^(1/n)`:

| Cases (n) | Bound, 0 failures |
|---:|---:|
| 3 (one split) | 63% |
| 9 (all) | 28% |
| 30 | 9.5% |
| 100 | 3.0% |

Three score cases can tell a harness that never works from one that sometimes does, and
nothing finer. A keep/discard decision on three cases moves in steps of one-third, so it is
mostly noise. **Before stage 4 is run in earnest the case set needs to be on the order of
a hundred**, generated the same way: a patch, a metric, engine truth, a non-vacuity check.
That is mechanical work, and the selftest will police it.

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
| **Harness eval** | **Rodge, end to end, under a harness** | **The engine on expected inputs** | **Oracle + 5 saboteurs + non-vacuity** | **`npm run harness:eval`** |

The first four test the engine and the review layer. None of them scores the agent.
Rodge's live runs on 2026-10-15 (`docs/corpus-samples/rodge-live-run.md`) were five open
goals, read and judged by hand: valuable for finding defects, several since fixed, but with
no computed truth and no denominator beyond five. Rung 12, *Evaluated*, in
`docs/championship/02-autonomy-gap.md` §2 is now **instrumented, not yet scored**. The
instrument exists and is proven; the reading has not been taken.

`rodge:live` stays what its header says it is: an instrument for looking, with no
assertion. `harness:eval` is the instrument for scoring. They share the same run-store
path but not the same driver loop. `rodge:live` is `.mjs` and prints as it goes. Merging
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

- **Rodge has not been scored by this grader.** He has run live, and was hand-judged on
  five goals on 2026-10-15. But this session had no key (`scripts/live-run.sh` exited 2),
  so `npm run harness:eval` has never run against the real model. The seed's score is the
  first number stage 4 needs, and it does not exist yet.
- **Nine cases bound nothing tightly.** See §4. The selftest proves the grader is sound,
  not that the case set is sufficient.
- **Only Dubai, only single-metric goals.** No multi-step reasoning, no supervised-mode
  gates, no steering, no null-metric case (where the right answer is "unknown").
- **The prose is not graded.** A conclusion that cites the right figure and draws the
  wrong verdict from it scores as correct. Fixing that needs a structured verdict on
  `finish` (a tool-schema change, ruled out of scope) or a model judge (ruled out by rule 2).
- **The paper's appendices were not read.** Per-family tables and the exact retention
  protocols (App. B.1, D.3) are taken from the main text's summary of them.
