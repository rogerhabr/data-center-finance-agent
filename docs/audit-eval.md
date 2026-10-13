# Audit evaluation: does the review stack catch what a reviewer would?

`docs/championship/02-autonomy-gap.md` §3.1 calls this "the gap that cannot be closed
late", because a score measured in week ten has nothing to compare against. The harness
existed and had never been run, wired to a script, or recorded — which is the same as not
having it. A measurement nobody takes is not a measurement.

```
npm run audit:eval              # deterministic layers, free, about three minutes
npm run audit:eval:selftest     # blind the layers and require the score to collapse
npm run audit:eval -- --llm     # adds the Claude review; needs a key, costs money
```

Both run in CI on every push, in the `verify` job.

---

## The baseline, as measured on 2026-10-12

24 seeded defects × 3 clean bases (Dubai, Riyadh, Frankfurt) = **72 cases**, plus 21
near-miss controls that must raise nothing.

| Layer | Caught |
|---|---:|
| Design checks | 54/72 (75%) |
| Lender criteria | 12/72 (17%) |
| Integrity identities | 24/72 (33%) |
| **Deterministic stack** | **72/72 (100%)** |
| Claude review | not run — needs `ANTHROPIC_API_KEY` |
| **Any layer** | **72/72 (100%)** |

The first run of this harness was 23 defects over 69 cases, with the same 100% and the
same 0 false alarms. The 24th was added to close the finding below; the per-layer
percentages fall slightly because the denominator grew and only one layer catches the
new case, which is the point of it.

**False alarms on the 21 near-miss controls: 0.**

A defect counts as caught only when the seeded case raises a finding at warning or worse,
tagged with one of the defect's expected areas, **that the clean case did not already
raise**. Measured on the delta, so a layer gets no credit for a warning the clean base
already carried.

---

## Why 100% is not a boast

A rate that cannot fall is not a measurement, and this repository has shipped that reading
before — `npm run fuzz` once reported six-nines accuracy over *zero* scored cases. So the
harness is required to prove it can fail:

```
full stack            72/72
every layer blinded   0/72
without checks        33/72   (39 fewer)
without criteria      69/72   ( 3 fewer)
without integrity     57/72   (15 fewer)
```

Blinding the whole stack takes it to **0/72**, so the figure is a measurement rather than a
default. The selftest fails if that is not true, if no single layer is load-bearing, or if
no layer catches anything the others miss.

The 0 false alarms matter as much as the 100%: a stack that flagged everything would also
score 69/69, and the controls are what separate detection from noise.

---

## The finding that the first run produced, and how it was closed

| Layer | Sole catches | Defects only it sees |
|---|---:|---|
| Design checks | 39 | exit multiple, early exit, impossible PUE, doubled price, zero tax, perfect occupancy, halved capex, no DSRA, margin drift, lease shorter than debt, never stabilises, near-zero tariff, discount below debt |
| Lender criteria | 3 | leverage covenant tightened |
| Integrity identities | 15 | phantom distribution, debt roll break, sources-and-uses break, tax overcharge, losses not used |

**On the first run, the criteria layer had zero sole catches.** It fired on three defects —
gearing breach, rate shock, price below cost — and `checks` caught all three too, so
deleting the layer outright would not have moved the recall figure. The "three-layer stack"
was, for detection purposes, two layers and a reporter.

**Why, precisely.** Of the 11 criteria, 5 already fail on every clean base — DSCR covenant,
LLCR, PLCR, reserve tail and debt life — because the base is sized to its covenant with zero
headroom, and the delta method correctly gives no credit for a warning the base already
carried. Of the 6 that do pass, no defect in the set breached one *without* also tripping a
design check. A gap in the defect set, not in the layer.

**What closed it.** `leverage-covenant-tightened`: the lender drops the peak debt/EBITDA
ceiling from 7.0x to 3.5x and **nothing about the project changes**. The cash flows, the
engineering and every design assumption are untouched; only the mandate is stricter. Peak
gross debt over stabilised EBITDA sits at 4.58x to 4.66x on the three clean bases, so 3.5x
breaches all three with room to spare.

A design check cannot catch that, and should not — there is nothing wrong with the
engineering. Reporting a case against the thresholds a lender actually sets is the criteria
layer's entire job, and this is the case that measures whether it does it. Blinding the
layer now costs 3 catches rather than 0.

It was added in a **separate change** from the one that recorded the 69/69 baseline, so the
baseline it is measured against was not moved to accommodate it. That ordering is the only
reason the before-and-after above means anything.

---

## What this does not measure

Stated plainly, because a 100% headline invites over-reading.

- **It scores recall on defects somebody wrote.** Every one of the 24 is a defect this
  repository already thought of. The defects it has not thought of are, by construction,
  not in here, and that is the whole limitation of seeded-defect evaluation.
- **The Claude review layer has never run.** No `ANTHROPIC_API_KEY` in this environment, so
  the fourth layer is `not run` rather than scored. `--llm` costs about 72 calls.
- **Three regions, not twenty-one.** Dubai, Riyadh and Frankfurt. A climate-driven or
  tariff-driven defect could behave differently in the other eighteen.
- **The clean bases are not clean.** Each raises 9 to 11 findings before any defect is
  seeded, because debt is sized to the covenant with no headroom. That is realistic for a
  tightly sized case and it is also why the criteria layer scores as it does.
- **Precision is measured only against near-misses.** 0 false alarms on 21 controls bounds
  the false-alarm rate loosely; it is not a measurement over the space of reasonable cases.
