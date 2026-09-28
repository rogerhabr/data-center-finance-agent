# 05 DEPLOY — making the measurement routine

## Commands

```
npm run fuzz                      100k cases, the default sweep
npm run fuzz -- --n 1000000       the full campaign, ~25 min on 4 cores
npm run fuzz -- --n 5000 --mutate prove the harness can still fail
npm run fuzz -- --seed 12345      reproduce one case and print its violations
npm run fuzz -- --offset 1000001  resume, or sample a fresh region of the space
```

Exit status is the gate: zero when the scored rate is below 1e-6, non-zero
otherwise. Under `--mutate` the polarity inverts — finding nothing is the failure,
because a harness that cannot see a deliberate corruption is measuring nothing.

## Where each tier belongs

| | Runs | Cost | Gate |
|---|---|---|---|
| 1,000-seed corpus | `npx vitest run` | ~5 s | every change |
| 100k sweep | `npm run fuzz` | ~2.5 min | before a merge |
| 10^6 campaign | `npm run fuzz -- --n 1000000` | ~25 min | before a release, or after engine maths changes |

The corpus lives in `monthlyReconciles.test.ts` so the ordinary suite catches a
regression without anybody remembering to fuzz. It is a fixed set of seeds, not a
random sample — deterministic, so a failure is the same failure on every machine.

## Reading the output

```
ran        1,000,000 cases
skipped        17,400 the product refuses (stop-level advice)
scored        982,600 cases
failing             0 cases
rate            0.000e+0   target < 1e-6
```

**`scored` is the denominator, and it is the number to look at first.** A run
reporting a perfect rate over a handful of scored cases is the failure mode this
harness has already produced once: every case was being refused, `scored` went
negative, and it printed a pass at six-nines accuracy while testing nothing. The
denominator is printed on its own line for that reason.

`skipped` counts cases carrying `stop`-level advice — inputs the app will not let
a user advance past. Excluding them measures the engine rather than the
generator's willingness to produce nonsense. A skip rate above a few per cent
means the generator has drifted out of the valid space and needs looking at, not
that the engine improved.

## Adding an invariant

Add it to `src/engine/fuzz/invariants.ts`, then **break the engine on purpose and
confirm it fires**. An invariant nobody has seen fail is a comment. Two of the
first sixteen here were faulty — one compared against the wrong quantity and
reported 259 false failures per 2,000, another was a bounds check too loose to
catch the defect it was written for.

## What this does not cover

- **`runPanel` (T2)** is not in the campaign. At 136 ms it is 35x a model run,
  because the contest layer re-runs the model for each disputed quantity, so 10^6
  panels is about 9 hours. It needs its own sampled tier and does not have one yet.
- **Workbook parity (T3)** is not in the campaign either. The suite has parity
  tests, but nothing that generates a random case, writes the workbook and
  recalculates it. That is the only external accuracy reference the model has.
- **The UI** is covered by the layout audits, not by this.

These are named in `06-maintain.md` as the work that remains rather than left to
be discovered by whoever reads the headline number.
