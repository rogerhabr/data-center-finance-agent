# Backtests: the engine against figures from outside it

Everything else that tests this engine tests it against itself. The 38 fuzz invariants
prove self-consistency over cases nobody wrote; the unit tests prove each piece does what
this repository believes it should. Neither can detect a **shared misunderstanding** — a
convention held consistently and wrongly in every place it appears. That is the error
class that survives a clean suite and is then found by a reviewer in a room.

`src/engine/__tests__/backtest.test.ts` holds 18 cases that reproduce numbers computed
somewhere else.

---

## How the published figures were read

**This matters and is stated first, because the weaker claim is the true one.**

`support.microsoft.com` does not resolve from this sandbox — `WebFetch` fails with
`ENOTFOUND`. The pages themselves were **not opened**. Every figure below came back through
a server-side web search that returned the page's own worked-example text, and each was
then **independently reproduced from first principles** before being written down.

So the claim is not "I read the documentation". It is "a search returned the
documentation's example text, and the figure checks out against the mathematics". The
second half is what makes it falsifiable: if the search had returned a wrong figure, the
independent computation would have disagreed and the case would not have been written.

Every URL is recorded in the test file for verification when the host is reachable.

---

## What is anchored

| Case | Published figure | Source |
|---|---|---|
| NPV, up-front cost | **$1,922.06** at 8% on −40,000 then 8,000 / 9,200 / 10,000 / 12,000 / 14,500 | Excel `NPV` docs |
| NPV, cost dated one period out | **$1,188.44** at 10% on −10,000 / 3,000 / 4,200 / 6,800 | Excel `NPV` docs |
| IRR, four years | **−2.1%** | Excel `IRR` docs |
| IRR, five years | **8.7%** | Excel `IRR` docs |
| IRR, two years | **−44.4%** (Excel needs a guess of −10%; this engine does not) | Excel `IRR` docs |
| XIRR | **0.373362535** — nine significant figures, over a leap year | Excel `XIRR` docs |
| PMT, end of period | **1,037.03** on 10,000 at 8%/12 over 10 months | Excel `PMT` docs |
| PMT, beginning of period | **1,030.16** | Excel `PMT` docs |

The two NPV cases are the most valuable pair in the file, and not for the arithmetic.
Excel's `NPV` discounts its *first* argument by a whole period, so an up-front cost cannot
be passed inside it — Microsoft's own page says the first value "must be added to the NPV
result". A data centre's capex **is** an up-front cost. Getting this wrong is a one-period
offset on the largest number in the model, in the direction that flatters it. One example
alone cannot pin the offset; two, on either side of it, can.

The XIRR case is the most demanding: nine significant figures pin the day-count convention
as well as the root, and 2008 is a leap year, so a model counting 366 days in it lands
close enough to look right at two decimal places and wrong here.

### Derived closed forms

Alongside the published figures, eight cases check the engine against closed forms from
published financial mathematics, written out in the comments so they are checkable by hand:

- A level annuity discounts back to exactly the principal it was struck on.
- An interest-free facility repays in equal instalments (the zero-rate branch, which the
  closed form cannot evaluate).
- Present value is zero exactly at the internal rate of return.
- **The whole model, stripped to a case with an analytic answer** — no debt, no tax, no
  opex, no energy cost, no escalation, no terminal value. What is left is revenue minus
  capex, and the flat tail has a published present value, so the engine's own NPV is
  checked against the annuity formula. This is the only case in the repository that tests
  the *wiring* against something external rather than the pieces.
- Equal-principal amortisation, including the single figure that covers the whole life of
  the loan: total interest = P·r·(n+1)/2.

---

## What the backtests found

Two real defects, both found by looking for a published number and not finding it.

### 1. The model does not amortise the way its own comment says

The comment beside the repayment loop in `src/engine/model.ts` said the facility was
"amortised as a **level annuity** over the tenor". It is not, and never was.
`scheduledPrincipal` is the facility divided by the tenor, so the **principal** is level
and the debt service **declines** as the balance reduces.

The accurate comment was 160 lines away, next to `scheduledPrincipal`, where it correctly
describes straight-line amortisation and argues for it. **Two statements about one
quantity, disagreeing — and the wrong one was the one sitting next to the code that does
the work.**

This matters commercially, not just editorially. Equal-principal front-loads debt service,
so the early-year DSCR is materially worse than a level annuity at the same tenor and rate.
That is the more conservative profile and it is the right choice; the comment claiming
otherwise would mislead anyone reading the code to understand the covenant profile.

The behaviour was **not** changed. The comment was corrected, and the test now asserts that
the schedule is *not* a level payment, so a future change to an annuity has to come past it.

### 2. `annuityPayment` is exported and called from nowhere

The first draft of the PMT case claimed it was "the anchor under every debt service figure
the engine reports". It is not. `annuityPayment` has no caller outside the tests. It is
still worth pinning against a published figure — a facility sized on a level payment is a
plausible next option — but the claim has been corrected to say what is true.

---

## Mutation testing

**21 of 22 deliberate breaks to `src/engine/finance.ts` and `src/engine/model.ts` are
caught by these 18 cases alone**, with the rest of the suite not running. Including:

- `npv` dating `flows[0]` at t=1, at t−1, compounding simply, not discounting, or reading
  the rate as a percentage
- `irr` bracketing only non-negative rates, bisecting too few times, or taking the wrong
  half of the bracket
- `xirr` on a 360- or 366-day year, or ignoring the day count entirely
- `annuityPayment` dropping its compounding factor, off by one period, losing its
  zero-rate branch, or returning the beginning-of-period form
- the leading zero being dropped from the model's cash-flow series, so year one stops
  being discounted
- interest charged on the closing balance instead of the opening one
- the facility sized off the wrong base
- equity cash flow double counting capex

The 22nd is an **equivalent mutation**, not a gap: replacing `xirr`'s time origin
`Math.min(...dates)` with `dates[0]` changes nothing, because shifting the origin by Δ
multiplies every term by the common factor (1+r)^(Δ/365), and a common factor cannot move
a root. The choice of origin is numerical conditioning, not correctness. The invariance is
the testable fact, so there is now a case asserting it — same flows, same spacing, every
date moved on by a decade, identical rate to nine places.

---

## What is NOT anchored, and why

This is the honest part of the page, and the gap is larger than what is covered.

| Missing | Why | Remedy |
|---|---|---|
| **Any published project finance precedent case** | None reachable from this sandbox. Quoting a textbook case from memory would be a fabricated citation. | The largest gap. Needs a reachable published worked case — a lender term sheet, a rating agency pre-sale report, or an IFC/EBRD project appraisal with a full debt schedule. |
| **AHRI IPLV part-load weighting** | Searches returned the weights from several secondary sources and they **disagreed** — 0.01 against 0.10 on the full-load term. The standard itself was unreachable. | A backtest anchored to a figure whose sources conflict is worse than none, because it looks like one. Needs AHRI 550/590 itself. |
| **Capex build** | The capex total is taken from the model in the closed-form case rather than derived independently, so the cost build itself is not backtested — only everything downstream of it. | Needs a published cost benchmark per MW with a stated scope boundary (Turner & Townsend, Linesight). |
| **Depreciation and tax** | Zeroed in the stripped case to make the rest observable. No published depreciation schedule is reproduced. | IRS MACRS tables are published and would anchor `straightLineCharge`'s sibling if a declining-balance basis is ever added. |
| **Revenue and lease-up** | The stripped case fixes occupancy at 100% from handover, so the absorption ramp is not backtested. | Needs a published absorption curve, which is commercially sensitive and may not exist publicly. |
| **The chiller curve** | Already anchored elsewhere — `chillerCop.test.ts` reproduces the AHRI 550/590 rated COP at 7°C leaving chilled water and 35°C entering condenser air. Not repeated here. | — |

The AHRI rating point and the eight Excel figures are the only places where this model
reproduces a number a reviewer can look up. Everything else rests on internal consistency.

---

## Running them

```
npx vitest run src/engine/__tests__/backtest.test.ts
```

They are part of `npm test` and therefore part of the `verify` job in CI.
