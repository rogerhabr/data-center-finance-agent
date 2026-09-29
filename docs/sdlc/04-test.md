# 04 TEST — what the campaign found

## One engine defect, and it was in the returns

**Non-recurring revenue was dropped from the monthly series whenever final COD
landed on an exact twelve-month boundary.**

The annual series books it in `codYear = ceil(finalCodMonth / 12)`. The monthly
series placed it at month index `finalCodMonth`, which belongs to year
`floor(finalCodMonth / 12) + 1`. Those agree everywhere except on the boundary,
where the end of one year and the start of the next are the same instant written
two ways. There the monthly loop for `codYear` never reached the index, so the
revenue was not misplaced by a year — it was **gone from the monthly series
entirely**.

That matters more than a presentation slip. The cash flow statement is annual but
**the returns are struck on the monthly grain**, so a case with connection or
setup fees showed them in the revenue line a reader sees and left them out of the
equity IRR. Found at 36 months of construction in 7 phases 6 months apart: final
COD at month 72, $17.0M of revenue in the statement and absent from the return.

Fixed by clamping the monthly placement into `codYear`. Deliberately not by
changing `codYear` itself, which is used in six other places — debt repayment
start, commitment fees, reservation revenue, the DSCR window — where `ceil`
semantics are intended.

Locked in `monthlyReconciles.test.ts`, which walks every boundary COD from month
12 to 96 and runs a fixed 1,000-seed corpus inside the ordinary test suite, so
the regression is caught by `npx vitest run` rather than by somebody remembering
to fuzz.

## Three findings that were the harness's fault, not the engine's

Reported honestly because a suite that only ever blames the code under test is
not being read carefully.

**A4, 259 failures per 2,000 — the invariant was wrong.** It compared
`equityFunded + debtFunded` to `capex.total`. A case whose build programme runs
past its horizon — seven phases inside five years — never incurs the whole cost,
so funding correctly covers only what was spent. Rewritten against capex incurred.
An invariant that fires on correct behaviour is worse than none, because it buries
real findings in noise.

**A5, 53 failures per 2,000 — out-of-contract input.** A PUE of zero produces an
effective PUE of zero. The product already refuses that: `adviseInputs` raises a
`stop` reading "PUE of zero means the facility draws no power at all". The
campaign now excludes cases carrying a `stop` and reports the count, because
measuring the engine on inputs the app will not accept measures the generator's
willingness to produce nonsense.

**The generator produced nothing usable at all.** After adding the `stop`
exclusion, the first run reported `ran 0, scored -5,000` and printed
**"PASS — 100.000000% accuracy"**. Every single case was being refused, because
`costOfEquityPct` was never set and stops on zero. A hollow pass, and the exact
failure mode the house rules warn about: a clean result from a harness that is not
testing anything. The accounting made it visible; the generator now sets the
fields the product requires and 98% of cases are scored.

## The harness is checked the same way as everything else

A zero from a suite nobody has broken is not evidence.

**Self-corruption** (`--mutate`): corrupts one case in a thousand and confirms the
checker sees it. 5 corruptions in 4,913 scored cases, 5 found.

**Engine mutation**: five deliberate defects introduced into the engine, each
confirmed to fire the invariant that should catch it.

| Mutation | Result |
|---|---|
| The B7 fix reverted | 87 failing — A7 catches the real bug |
| Capex total drifts from its parts | 2,887 failing — A3 |
| COP blend inverted | 2,941 failing — A7 |
| Free-cooling band overcounted | 1,581 failing — A6 |
| Mechanical hours driven negative | 2,941 failing — A6 |

**One of those mutations initially escaped.** Inverting the harmonic COP blend
changed nothing detectable, because A7 was a bounds check — and an inverted blend
still lands inside `[mechanical, free-cooling]` for every free fraction, returning
the free COP at 0 and the mechanical COP at 1, both legal values. A7 now asserts
the harmonic relation itself rather than its range, and catches it across 2,941
cases.

## A seed identifies a case only against a generator version

Widening the input space renumbers every case after the changed draw. A test
pinned to seed 22 asserted `finalCodMonth === 72` and failed with 123 the moment
the generator grew a field. The generator now carries `GENERATOR_VERSION` and
reports seeds as `v2/12345`, and the regression test constructs its case rather
than pinning one.

## A campaign too long for one sitting runs as blocks

The sizing sweep costs four bisections a case and each is sixteen runs of the model,
so it measures about 33 cases a second: a 3.2M campaign is roughly twenty-seven
hours. A single invocation that long is all-or-nothing — it reports nothing at all if
it dies at hour twenty-six — so it runs as blocks of contiguous seeds:

```
npm run fuzz:sizing -- --n 400000 --offset 1        one block, about 3.3 hours
npm run fuzz:campaign docs/sdlc/fuzz-sizing-campaign.json    merge it into the total
```

The merge is where the campaign's arithmetic lives, so the totals are code rather
than something added up by hand. Bounds do not average: the rule of three is applied
to the summed denominator, never to the blocks and then combined.

It refuses four merges that would each produce a meaningless total — a block from a
different `GENERATOR_VERSION`, a block whose engine differs from the campaign's, the
same block twice, and a mutation run. The engine is identified by the last commit
touching `src` or `scripts`, not by HEAD, because the campaign record is committed
between blocks and HEAD moves for reasons that change nothing being measured. A
campaign with a hole in its seed range says so in `contiguous` and `gaps` rather than
reporting a total that looks whole.
