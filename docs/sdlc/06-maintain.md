# 06 MAINTAIN — where this leaves the model

## The headline number, and exactly what it bounds

| Campaign | Seeds | Scored | Failing |
|---|---|---|---|
| 1 | 1 – 1,000,000 | 982,205 | 0 |
| 2 | 1,000,001 – 3,300,000 | 2,258,581 | 0 |
| **Total** | | **3,240,786** | **0** |

Zero failures in N trials bounds the rate at about 3/N — the rule of three — so
3,240,786 zero-failure cases support:

> **invariant failure rate < 9.3e-7 at 95% confidence**, i.e. fewer than one case
> per million. Accuracy ≥ 99.99991%.

The first campaign alone did **not** support this. 982,205 cases bound the rate at
3.05e-6, which is three times the target, and reporting it as "1e-6, achieved"
would have been wrong by a factor of three. The second campaign exists because of
that arithmetic and not because the first found anything.

**What the bound covers:** `runModel` and `runChecks`, against the sixteen
invariants in `src/engine/fuzz/invariants.ts`, over the generator's distribution.

**What it does not cover:** the panel, the workbook, the UI, and every property
nobody wrote an invariant for. A property suite proves the absence of the defects
it describes and nothing else. The number above is not a statement that the model
is correct; it is a statement that these sixteen things are true of it.

## Defects found

**1. Non-recurring revenue was missing from the equity IRR.** Booked annually in
`ceil(finalCodMonth/12)` and placed monthly at index `finalCodMonth`, which
belongs to `floor(finalCodMonth/12)+1`. On an exact twelve-month boundary the
monthly loop never reached the index and the revenue vanished from the series the
returns are struck on, while still appearing in the revenue line a reader sees.
Fixed and covered by `monthlyReconciles.test.ts`.

**2. The covenant sheet and the engine disagree about the opening debt balance.**
Open, and it needs a decision rather than a patch.

`covenantSheet.ts:149` caches `at(1).debtBalance + principal` for the row
"Debt outstanding at the start of the year" — the balance *after* the year's
drawdown. The formula in that cell is `=Debt!C12`, the opening balance *before* it.
For a first year that draws 423.8M and repays nothing, the engine says 423.8M and
the recalculated sheet says 0.

It does not stay in one cell. `Covenants!C18`, the loan-life coverage test, reads
`IF(AND(C12>0, …), C11, 0)` — so the app reports 27.8M of cash inside the loan
life and the workbook, once Excel recalculates, reports nothing.

Which quantity the covenant should use is a modelling decision and not one to make
silently: "outstanding at the start of the year" reads as the opening balance,
while a coverage test usually wants the debt actually outstanding across the
period. **Whichever is chosen, the two implementations have to agree**, because
today a reader who downloads the workbook and lets it recalculate sees a different
covenant result from the one on screen.

## Faults in the measurement, recorded because they were nearly believed

Six, and every one would have produced a confident wrong answer:

| | Symptom |
|---|---|
| Invariant A4 compared funding to `capex.total` | 259 false failures per 2,000 — a build running past its horizon never incurs the whole cost |
| Invariant A5 fired on a PUE of zero | The product already refuses that input with a `stop` |
| Generator never set `costOfEquityPct` | **Every** case refused; printed a pass at six-nines accuracy over *zero* scored cases |
| A7 was a bounds check | An inverted harmonic COP blend stays inside the bounds; the mutation escaped |
| LibreOffice CSV exported displayed values | 2,866 phantom parity mismatches, all of them number formatting |
| `Number('#N/A'.replace(…))` → `0` | Uncomputable cells became confident zeros and were reported as 100% errors |

The third is the one to remember. A harness reporting perfect accuracy while
testing nothing looks exactly like success, and the only thing that exposed it was
printing the denominator next to the rate.

## What remains

- **Triage the rest of the parity candidates.** 249 over three cases, of which the
  covenant break above is one confirmed root cause. The others have not been
  separated into real disagreements and remaining harness artefacts.
- **T2, the panel, is unmeasured.** At 136 ms a call — 35x a model run, because
  the contest layer re-runs the model per disputed quantity — 10^6 panels is about
  nine hours. It needs a sampled tier at 10^4, bounding 1e-4, reported separately.
- **Widen the generator.** The bound holds over the distribution it samples.
  Pricing modes, energy recharge bases, refinancing and the sensitivity pack are
  thinly covered or not reached at all.
- **The 183 provenance estimates** are untouched by any of this. An engine that is
  arithmetically sound to one in a million is still only as good as the numbers
  fed into it, and most of those remain labelled estimates.
