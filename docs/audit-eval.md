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

23 seeded defects × 3 clean bases (Dubai, Riyadh, Frankfurt) = **69 cases**, plus 21
near-miss controls that must raise nothing.

| Layer | Caught |
|---|---:|
| Design checks | 54/69 (78%) |
| Lender criteria | 9/69 (13%) |
| Integrity identities | 24/69 (35%) |
| **Deterministic stack** | **69/69 (100%)** |
| Claude review | not run — needs `ANTHROPIC_API_KEY` |
| **Any layer** | **69/69 (100%)** |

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
full stack            69/69
every layer blinded   0/69
without checks        30/69   (39 fewer)
without criteria      69/69   ( 0 fewer)
without integrity     54/69   (15 fewer)
```

Blinding the whole stack takes it to **0/69**, so the figure is a measurement rather than a
default. The selftest fails if that is not true, if no single layer is load-bearing, or if
no layer catches anything the others miss.

The 0 false alarms matter as much as the 100%: a stack that flagged everything would also
score 69/69, and the controls are what separate detection from noise.

---

## The finding: the criteria layer never catches anything alone

| Layer | Sole catches | Defects only it sees |
|---|---:|---|
| Design checks | 39 | exit multiple, early exit, impossible PUE, doubled price, zero tax, perfect occupancy, halved capex, no DSRA, margin drift, lease shorter than debt, never stabilises, near-zero tariff, discount below debt |
| Lender criteria | **0** | — |
| Integrity identities | 15 | phantom distribution, debt roll break, sources-and-uses break, tax overcharge, losses not used |

**Deleting the criteria layer would not change the recall figure.** It fires on three
defects — gearing breach, rate shock, price below cost — and `checks` catches all three
too. So the "three-layer stack" is, for detection purposes, two layers and a reporter.

That is not an argument for removing it. Its job is reporting covenant status against the
thresholds a lender sets, and it does that whether or not it is first to notice a seeded
defect. But a report implying three layers hold the recall up would be crediting three for
the work of two, so it is written down here instead.

**Why it happens, precisely.** Of the 11 criteria, 5 are already failing on every clean
base — DSCR covenant, LLCR, PLCR, reserve tail and debt life — because the base is sized to
its covenant with zero headroom. The delta method correctly gives no credit for those. Of
the 6 that do pass on the base, no defect in the set breaches one *without* also tripping a
design check.

**The remedy, unimplemented:** a defect that breaches a covenant while leaving the checks
clean — something that moves `debt-to-ebitda` or `dscr-lockup` on its own. That is a gap in
the defect set rather than in the layer. It was not added here because changing the set
invalidates the baseline above, and a baseline recorded in the same change that moves it is
worth nothing.

---

## What this does not measure

Stated plainly, because a 100% headline invites over-reading.

- **It scores recall on defects somebody wrote.** Every one of the 23 is a defect this
  repository already thought of. The defects it has not thought of are, by construction,
  not in here, and that is the whole limitation of seeded-defect evaluation.
- **The Claude review layer has never run.** No `ANTHROPIC_API_KEY` in this environment, so
  the fourth layer is `not run` rather than scored. `--llm` costs about 69 calls.
- **Three regions, not twenty-one.** Dubai, Riyadh and Frankfurt. A climate-driven or
  tariff-driven defect could behave differently in the other eighteen.
- **The clean bases are not clean.** Each raises 9 to 11 findings before any defect is
  seeded, because debt is sized to the covenant with no headroom. That is realistic for a
  tightly sized case and it is also why the criteria layer scores as it does.
- **Precision is measured only against near-misses.** 0 false alarms on 21 controls bounds
  the false-alarm rate loosely; it is not a measurement over the space of reasonable cases.
