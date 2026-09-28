# 02 DESIGN — the invariant catalogue and the harness

## Why invariants rather than expected values

A generator produces cases nobody has thought about, so there is no oracle saying
what the answer should be. There is only what must be *true* of any answer. That
is the whole design: properties that hold for every structurally valid input,
checked on every generated case.

An invariant is worth having only if it can fail. "Capex is a number" cannot. The
catalogue below is restricted to statements that a plausible defect would break.

## The catalogue

### A. Structural — a violation is always a defect

| # | Invariant | Why it can fail |
|---|---|---|
| A1 | No `NaN` or `Infinity` anywhere in the result tree | A division by an absent input. This reaches the screen as `$NaNM` |
| A2 | `itLoadMw === (dlcLoadKw + airLoadKw) / 1000` | The derivation chokepoint being bypassed |
| A3 | `capex.total` equals the sum of its named components | A component added to the breakdown but not the total |
| A4 | `equityFunded + debtFunded === capex.total` | The funding identity — money from nowhere |
| A5 | `effectivePue >= 1` | A PUE below 1 is a perpetual motion machine |
| A6 | Free-cooling hours ∈ [0, 8760], and full + partial + mechanical === 8760 | Threshold crossing or a negative band |
| A7 | `chillerCop <= effectiveCop <= FREE_COOLING_COP` | The harmonic blend inverted |
| A8 | `0 <= occupancyPct <= 100` and `billedMw <= contractedMw <= onlineMw` | Ramp and free-rent logic disagreeing |

### B. Accounting identities — the accuracy measure

| # | Invariant | Tolerance |
|---|---|---|
| B1 | `ebitda === revenue - opexTotal` | 1e-6 relative |
| B2 | `debtService === interest + principal` | 1e-6 relative |
| B3 | `debtBalance[t] === debtBalance[t-1] + debtDrawn[t] - principal[t]` | 1e-6 relative |
| B4 | Final `debtBalance === 0` | 1e-6 of peak balance |
| B5 | `dscr === cfads / debtService` wherever debt service is non-zero | 1e-9 relative |
| B6 | `dsraBalance >= 0` in every period | exact |
| B7 | Monthly flows sum **exactly** to their annual period | 1e-6 relative |

B7 is the sharpest of these because the module states it as an absolute promise:
a month is a placement of an annual figure, never a different figure. Any drift
between the two grains is a defect by the engine's own definition, and the monthly
series is what the returns are struck on.

### C. Monotonic responses — direction, not magnitude

Run the same case twice, moving one input, and require the sign of the response.
These catch sign errors and unit slips that leave every structural check intact.

| # | Moving | Must |
|---|---|---|
| C1 | More IT load | not reduce total capex |
| C2 | Higher entered PUE | not reduce annual energy |
| C3 | Warmer site design day | not increase free-cooling hours |
| C4 | Higher tariff | not reduce the energy bill |
| C5 | Higher gearing | not reduce interest during construction |

### D. Parity — the second implementation

| # | Invariant |
|---|---|
| D1 | The generated workbook's figures equal the engine's, to display precision |

This is the only *external* accuracy reference the model has: the same arithmetic
expressed a second way. It is expensive per case, so it samples.

## Generator design

Cases are drawn from the full declared input space, not from a band of plausible
ones — a defect is likelier at the edges, and every generated case is still
structurally valid.

- Loads spanning 0.1 to 500 MW, split liquid/air across the whole range including
  the all-liquid and all-air ends.
- Every region, every cooling topology, every redundancy pairing.
- Loop temperatures across their legal ranges, including orderings that produce a
  negative approach, which the engine must handle rather than divide by.
- Financing from all-equity to heavily geared, tenors shorter and longer than the
  horizon, horizons from 1 to 40 years.
- Zeros and absences deliberately included: no tariff, no BOQ, no cost basis. The
  model is built to report these as unpriced, and an invariant must not read a
  correct `null` as a failure.

**Seeded and reproducible.** Every case is generated from a 64-bit seed by a
deterministic PRNG, so a failure is reported as a seed that reproduces it exactly.
A fuzz finding nobody can reproduce is an anecdote.

## Tiers

| Tier | What | N | Bounds a rate of |
|---|---|---|---|
| T1 | `runModel` + `runChecks`, A + B + C | 10^6 | 1e-6 |
| T2 | `runPanel`, A + agent structure | 10^4 | 1e-4 |
| T3 | Workbook parity, D | 10^2 | 1e-2 |

Only T1 can carry the headline claim. T2 and T3 report their own bounds and are
not folded into it.

## Honest limits of the method

- A property suite proves the absence of the defects it describes, nothing more.
  An invariant nobody wrote cannot fail.
- Passing 10^6 cases bounds the rate **over the generator's distribution**. A
  region of the input space the generator never reaches is unmeasured, whatever
  the headline number says.
- The mutation discipline applies here as everywhere: a harness that finds nothing
  is checked by breaking the engine on purpose and confirming it screams.
