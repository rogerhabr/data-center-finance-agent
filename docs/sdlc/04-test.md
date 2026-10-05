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

The sizing sweep costs four bisections a case and each is about nineteen runs of the
model, so it measures roughly 28 cases a second: a 3.2M campaign is about thirty-two
hours. A single invocation that long is all-or-nothing — it reports nothing at all if
it dies at hour thirty-one — so it runs as blocks of contiguous seeds:

```
npm run fuzz:sizing -- --n 200000 --offset 1        one block, about 2 hours
npm run fuzz:campaign docs/sdlc/fuzz-sizing-campaign.json    merge it into the total
```

**Size the block to the container, not to patience.** Blocks were 400,000 seeds, about
3.3 hours at the old cost. The session's container was reclaimed twice inside four
hours, and the second restart killed a 400k block that had printed nothing but its
header — the run reports only at the end, so a block that dies is a total loss of
however long it ran. The all-or-nothing argument that justifies blocks at all applies
to the block itself once the restart interval is the same order as the block time.
200,000 seeds is about two hours, which halves what a restart costs at the price of
twice as many merges, and the merge is cheap and refuses the mistakes that matter.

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

### What the first sizing campaign found, and why it restarted

It is worth recording, because the campaign paid for itself in block 3 and then had to
be thrown away — and both halves of that are the point.

Blocks 1 and 2 scored 759,584 cases with nothing failing. Block 3 found three cases
violating `S1`, the invariant that a sized position clears the covenant it was sized
to. All three were the same defect. The bisection converged correctly to a gearing it
had *measured* to clear, and then `Math.floor(lo * 10) / 10` returned a lower gearing
that had never been tested and did not clear. The rounding was justified by
monotonicity: less debt is less debt service, so less debt must be more cover.

That premise is false. `minDscrStabilised` is a `Math.min` over the stabilised years,
and the years do not respond to gearing with the same sign — more debt means more
interest, which shields more tax, which in some years lifts CFADS by more than it
lifts that year's service. On generator v5 seed 1,089,098 year 9 sets the minimum
below 2.667% gearing and *rises* with gearing, year 10 sets it above and falls, and the
minimum of a rising and a falling branch peaks where they cross. Cover at the solved
2.685% was 1.3070771 against a 1.3070741 covenant; at the floored 2.6% it was
1.3070686, which breaches. Taking debt out made the cover ratio worse.

`S1` existed for exactly this. Its doc comment said the search's answer clears by
construction *if* cover is really monotone in gearing, that monotonicity is a property
of the model rather than a guarantee about it, and that this was the check that would
notice it failing. It did, at 1.1M cases.

The fix walks down the tenths and returns the first one measured to clear, so the
answer is a tested gearing rather than a tested gearing adjusted on an assumption. It
changes the sized position on affected cases — seed 1,089,098 goes from 2.6% to 2.5% —
which makes it a real behavioural change and not an equivalence. So 1,139,314 scored
cases now describe code that does not exist, and the campaign restarts rather than
merging across the change. The old record is kept at
`fuzz-sizing-campaign-pre-rounding-fix.json` with its three failures and the reason it
was superseded, because a campaign that gets deleted when it finds something teaches
the wrong lesson about running one.

Two claims elsewhere in the repository rested on the same false premise and have been
corrected rather than removed: the note in `coverShortfall` saying its ceiling could
not bind, and a test asserting monotonicity as a property of the model. The ceiling is
load-bearing after all — without it the Financing section could answer too much debt
by proposing more of it — and the mutation that raised it to 95 and changed no answer
says only that no reference case sits on such an interval.
