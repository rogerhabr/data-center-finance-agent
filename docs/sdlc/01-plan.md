# 01 PLAN — hardening rebuild to a measured error rate

## What was asked, and what is being built

The instruction was to rebuild the full stack and iterate until errors are below
one in a million and accuracy is 99.9999%.

**This is not a greenfield rewrite.** `main` carries 1,046 passing tests, a
provenance contract, and work going to external review. Deleting that to retype
it would destroy verified behaviour and regress. What follows is a rebuild in the
sense that matters: every layer re-derived, re-checked against stated invariants,
and instrumented so the error rate is a measured number rather than a claim.

If a greenfield rewrite is genuinely wanted, it is a separate decision with a
separate plan, and this document is not it.

## Making the target measurable

"One error in a million" has no meaning without a denominator. 1,046 tests cannot
measure a 1e-6 rate; the suite would have to be a thousand times larger before a
single failure was even expressible.

So the target is restated as something that can actually be computed:

> Across **N ≥ 10^6** randomly generated, structurally valid model cases, the
> proportion violating any stated invariant is **< 1e-6** — at most one failing
> case per million.

and

> **Accuracy 99.9999%** means: for every case, each accounting identity holds to
> within a stated floating-point tolerance, and the generated Excel workbook
> recalculates to the same figures as the TypeScript engine.

Accuracy without a reference is not a quantity. These are the two references this
model actually has: the identities it must satisfy internally, and the workbook,
which implements the same arithmetic a second way.

## Is it computationally reachable?

Measured on this machine, 4 CPUs:

| Stage | Per run | 10^6 single-threaded | 10^6 on 4 workers |
|---|---|---|---|
| `withDerivedInputs` | 0.0001 ms | seconds | seconds |
| `runModel` | 3.93 ms | 65 min | **~17 min** |
| `runChecks` | 0.020 ms | 20 s | 5 s |
| `runPanel` | 135.8 ms | 37.7 h | 9.4 h |

`runModel` at 10^6 is feasible per iteration. `runPanel` is not — it is 35x the
cost of a model run because the contest layer re-runs the model for each disputed
quantity. It therefore gets a **sampled tier** at 10^4, with its own rate reported
separately and honestly rather than folded into the headline number.

Three tiers:

- **T1 engine** — `runModel` + `runChecks`, target N = 10^6, the headline rate.
- **T2 panel** — `runPanel`, target N = 10^4, reported separately.
- **T3 parity** — workbook generated and recalculated, target N = 10^2, because
  each case costs a spreadsheet recalculation.

A rate quoted over 10^4 samples cannot demonstrate 1e-6 and this document will
not pretend otherwise: T2 and T3 bound their own error rates at 1e-4 and 1e-2
respectively. Only T1 can carry the headline claim.

## What counts as an error

A case fails if any invariant in `02-design.md` is violated. Invariants are
properties that must hold for *every* valid input, not expected values for
particular inputs — the generator produces cases nobody has thought about, so
there is no oracle for what the answer should be, only for what must be true of it.

Deliberately **not** counted as errors:
- A case the model declines to price. Reporting `null` for an unpriceable
  quantity is correct behaviour and the model is built to do it.
- A `fail` status from `runChecks`. Those are the model telling the truth about a
  bad case, which is the product working.

## Stage gate

Each stage saves one file, commits it, and that commit is the trigger for the
next. The loop re-enters at TEST and iterates: measure, fix what is found,
re-measure, until the T1 rate is below 1e-6 or no further progress is possible.

The loop stops when the target is met, or when the remaining failures are
understood and cannot be fixed without a decision that is not mine to make. It
does not stop merely because a run came back clean — a clean run is checked by
mutation before it is believed.
