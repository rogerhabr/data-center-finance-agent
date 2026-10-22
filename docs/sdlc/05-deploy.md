# 05 DEPLOY — making the measurement routine

## Commands

```
npm run fuzz                      2,000 cases, the detection sweep
npm run fuzz -- --n 5000 --mutate prove the harness can still fail
npm run fuzz -- --seed 12345      reproduce one case and print its violations
npm run fuzz -- --offset 2001     sample a fresh region of the space
npm run parity                    50 seeds, engine against the workbook, ~3 min
```

Exit status is the gate: zero when no case failed **and** at least 1,000 cases were
actually scored. Those are two conditions on purpose — a sweep that refuses every case
prints a clean sweep over nothing, and `npm run fuzz` once reported six-nines accuracy
over zero scored cases. Under `--mutate` the polarity inverts: finding nothing is the
failure, because a harness that cannot see a deliberate corruption is measuring nothing.

There is no longer a rate target in the gate. `rate < 1e-6` was satisfied by ten clean
cases as well as by ten million, because with no failures the rate is exactly zero.

## Where each tier belongs

| | Runs | Cost | Gate |
|---|---|---|---|
| 1,000-seed corpus | `npx vitest run` | ~5 s | every change |
| 2k detection sweep | `npm run fuzz` | ~20 s | **every push — the `fuzz` job in CI** |
| harness check | `npm run fuzz -- --mutate --n 4000` | ~35 s | **every push, beside the sweep** |
| workbook parity, 50 seeds | `npm run parity` | ~3 min | after an engine or workbook change |

The sweep is a **detection** run. It is not a bound, and sizing it as though it were
cost about two minutes of four cores on every engine change for two weeks.

### What the sweep is actually worth, measured 2026-10-22

Six deliberate engine defects, one at a time, each breaking an accounting identity one
of the 42 invariants exists to police. Who caught it:

| Defect | Engine suite (`npx vitest run src/engine`, 40 s) | Fuzz (n=2,000, 19 s) |
|---|---|---|
| Capex total omits the fee | caught, 3 tests | **missed** |
| Funding identity off 0.1% | caught, 16 | caught, 1,817 cases |
| EBITDA is not revenue − opex | caught, 21 | caught, 1,738 |
| DSCR on the wrong denominator | caught, 10 | caught, 1,485 |
| A month does not sum to its year | caught, 2 | **missed** |
| Billed capacity above contracted | caught, 13 | caught, 1,738 |

Two readings follow, and both are why this page changed:

- **Detection saturates almost immediately.** Every defect the invariants caught failed
  82% to 100% of scored cases — 1,485 to 1,817 out of 1,817. A broken identity is not a
  one-in-a-million event; it is a property of nearly every case. The fiftieth case knows
  what the hundred-thousandth knows. So the default sweep is 2,000 cases and the gate is
  that none failed over a real denominator, not a rate.
- **The invariants are a second opinion, not the barrier.** The suite caught 6 of 6; the
  invariants 4 of 6, a strict subset. On this sample the marginal catch rate over the
  unit tests is zero. They are worth 20 seconds a push — they check identities across
  the whole engine at once, which no single test does — and they are not worth minutes.

### The campaign that chased one in a million is retired

It never reached its target. Every run ever recorded bounds the rate near **1 in
30,000**; three earlier campaigns were closed at 86,000, 8,000 and zero scored cases,
each against a different engine; and the bound was never a number anybody acted on. The
history below is kept because the reasons it failed are the reasons not to start another
one, and `src/engine/__tests__/campaign.test.ts` still recomputes the one bound that was
closed properly, so the historical claim cannot drift.

**Where that time went instead.** `npm run parity` now compares 50 seeds rather than 10:
about 120,000 cells over 46 cases in roughly three minutes, where ten seeds compared
24,167 in 53 s. Seeds 11–50 were run for the first time on 2026-10-22 and came back
clean. This is the seam with the one confirmed catch in the whole fuzzing effort —
widening the *generator* to draw an exit exposed that three million cases had never
touched the exit path, and the break that revealed (the Returns sheet caching a breakeven
count over the whole horizon while its row is blank past the exit) was found by parity on
the newly reachable seeds, not by the invariants. It is also the only check that reads the
second implementation of the maths, which is the one place a unit test cannot look.

### History: the long campaign as a release gate

Kept as the record of why it is retired, not as instructions. Nothing below should be
started again; it is here because each reason it failed is a reason not to.

The multi-million-case campaign exists to support one sentence: *no invariant was
violated in N cases, which bounds the failure rate below 1 in M at 95% confidence*.
That sentence is worth having when the model goes in front of a lender. It is worth
nothing while the engine is changing, because:

- **every engine change invalidates it.** The campaign is keyed to a content hash of
  `src/engine/**` plus the fuzz worker. Chunks measured under one fingerprint are a
  different population from chunks measured under another, and merging them would
  produce a denominator that means nothing. The engine fingerprint moved four times in
  one day during the cooling and BOQ work; each move reset the campaign to zero.
- **a generator change invalidates it too**, separately. `GENERATOR_VERSION` went 5 to
  8 over the same period as cases gained cooling capacities, a delivery share and the
  air-side inputs.
- **it needs something to keep the session alive.** The container is reclaimed after a
  period of inactivity. A self-bound scheduled trigger queues a notification and does
  not wake an idle session: seventy-nine hourly firings produced zero chunks. The
  checkpointing is sound and `scripts/campaign-run.sh` resumes correctly, but something
  has to hold the session open.

  **That something has now been found, and the campaign has been run to completion.**
  A harness background task — a shell command started with `run_in_background` — keeps
  the session active for as long as it runs and notifies when it exits. The campaign
  ran 4,787 seconds (80 minutes) straight through under one, on four cores, and closed
  with all 132 chunks recorded. The container was not reclaimed. The earlier claim in
  this file that it "cannot run unattended here" was true of scheduled triggers and
  false in general, and it is corrected rather than deleted because the distinction is
  the useful part: a queued notification does not wake an idle session, a running
  process keeps it from going idle.

  One caveat earned the hard way during that run: anything else that wants CPU competes
  with it directly. The first four chunks took five minutes with the cores free and
  twenty-five while audits, builds and browsers ran alongside. Start the campaign, then
  stay off the machine.

So: freeze the engine, run it once, record the bound it actually supports, and stop.
Do not leave it running in the background between changes — that is how three
separate runs came to be closed at 86,000, 8,000 and zero scored cases, each a
different population, none of them supporting the claim the campaign is for.

### The campaign of 2026-10-12, closed

Engine `12a84392662f3fbd` at commit `98cbf74`, generator 8. Record in
`fuzz-campaign-closed-engine-12a84392.json`.

```
ran        3,279,370 cases in 4787.3s  (685/s)
skipped      280,731 the product refuses (stop-level advice)
scored     2,998,639 cases
failing            0 cases
bound      < 1.000e-6 at 95% (rule of three on 2,998,639 scored)
supports   1 in 999,546
```

That run supports 1 in 999,546, not 1 in 1,000,000 — short by 1,361 scored cases.

**Why a full re-run did not fix it.** The seed count a target needs is computed from the
refusal rate observed in the previous run, and that rate is only known after the fact, so
the estimate lands on the boundary every time. A second 78-minute run at `--n 3280859`
closed at 2,999,981 scored: **nineteen** cases short. Two runs of eighty minutes bought
1,361 cases and then 19.

The rate itself is not the problem — it is remarkably stable, 8.5605% against 8.5611%
across the two full runs, six ten-thousandths of a point apart over 3.28M cases each.
That stability is exactly why the shortfall was small and persistent rather than erratic,
and why chasing it with more full runs was never going to converge.

**What closed it.** `--offset` samples a fresh region of the seed space. Five thousand
seeds from 3,280,860 scored 4,581 more cases in seven seconds, and adding them is
legitimate because the two runs measured the same population: identical engine
fingerprint, identical generator version, disjoint seed ranges.

```
run 2   seeds 1 .. 3,280,859          2,999,981 scored   0 failing
offset  seeds 3,280,860 .. 3,285,859      4,581 scored   0 failing
                                      -------------------------------
combined                              3,004,562 scored   0 failing
bound < 9.9848e-7 at 95%  (rule of three)    supports 1 in 1,001,520
```

**A summed denominator is a claim, so it is a test and not a sentence.**
`src/engine/__tests__/campaign.test.ts` reads both run records off disk and recomputes
all of it: that both carry engine `12a84392662f3fbd` and generator 8, that neither is a
mutation or sizing run, that the ranges are disjoint, that `scored + skipped == ran` in
each, that neither found a failing case, and that 3 / 3,004,562 is below 1e-6. It fails
if a figure in this document is edited without the record behind it, and it fails if the
two runs ever stop being combinable. Eight mutations of the records were seeded against
it and all eight were caught.

One correction worth keeping, because it was an error of the kind this file is about: the
first version of that test required the two runs' refusal rates to agree within a tenth
of a percentage point, and failed at 0.18. That was the assertion being wrong, not the
runs disagreeing — a 5,000-case sample cannot pin a rate that tightly, and at p = 0.0856
one standard error is 0.40 points. The tolerance is now computed from the binomial
standard error of the smaller sample rather than chosen.

**State the bound the run supports, not the target.** Zero violations in 91,481
scored bounds the rate below about 1 in 30,000. It is not 1 in a million, and saying
so is the whole point of the `bound` line in the output.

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

## After the deploy: measure the deployment

Every other check in this repository measures the repository. `npm run audit:deployed`
measures what the deployed site actually sends, which is a different claim:

```
npm run audit:deployed                      the production URL
DEPLOYED_URL=https://… npm run audit:deployed
SELFTEST=1 npm run audit:deployed           prove the header comparison can fail
```

It signs in to nothing. It compares every response header against `vercel.json` rather
than against a copy — two statements of one policy diverge, and the one in the test is the
one nobody deploys — and it asks every serverless route, unauthenticated, for the one
thing an outsider can check: that it refuses in words rather than crashing. A 500 there is
not itself a hole, but it means the route never reached its own auth check, so nothing can
be concluded about what that check does. An external review of this deployment read a 500
on `/api/agent/runs` as a missing auth check; it was not that, and it could not be ruled
out from outside.

**Open finding, 2026-10-21.** `audit:deployed` fails on one route: every action under
`/api/agent/*` returns `FUNCTION_INVOCATION_FAILED`, including an action the handler does
not have, so the function dies before the handler runs. The other five functions answer
correctly. It could not be diagnosed from the sandbox — the module graph loads under
`tsx`, under plain Node as ESM and as CJS, and from an `@vercel/nft` trace copied into an
empty tree (707 files, 6.3 MB), and `api/agent/[action].ts` is the only entry point that
reaches `exceljs` and `fast-formula-parser`, which both load cleanly in all of those. The
next datum is the function's runtime log in the Vercel dashboard, which names the module
and the line; nothing short of that distinguishes the candidates.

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
