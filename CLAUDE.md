# Working rules for this repository

This is an engineering-led data centre project finance model. Its outputs go in
front of data centre engineers and lenders, who will check them. A number that
cannot be defended is worse than no number, because it will be believed.

These rules are not style preferences. They exist because each one was bought by
a specific defect found in this repository.

---

## 1. No invented numbers. Ever.

Every quantity in this codebase must be one of exactly three things, and which
one it is must be stated where it lives:

| Basis | Means | Must carry |
|---|---|---|
| `published` | Read from a public source | Publication, URL, date read, and the exact figure quoted |
| `derived` | Computed from published values or first-principles physics | The derivation, in a comment, checkable by hand |
| `estimated` | Neither of the above | An explicit label, a visible warning, and a plan to replace it |

There is no fourth category. "Typical", "industry standard", "roughly", "about",
"commonly used" and "reasonable" are not bases. If a figure arrived because it
felt plausible, it is `estimated` and must say so in the code, in the UI and in
the workbook — not only in a commit message.

**A round number is a confession.** `0.1`, `12`, `5`, `1.5%` and `20` are
suspiciously often somebody's guess. If a constant is round, either cite it or
label it.

**Never fabricate a citation.** Citing a source you have not read is worse than
admitting the value is an estimate, because it is unfalsifiable-looking. If you
believe a public source carries the figure but you could not reach it, record
`basis: 'estimated'`, `verified: false` and `verifyAt: <url>` — that is honest and
it makes the remaining work mechanical. Do not write `basis: 'published'` for a
value you have not actually seen published.

**Two numbers for one quantity is a defect, not a redundancy.** They will
diverge. The design day was carried both as `designDryBulbC` and as
`climate.cooling04C` and they disagreed for 17 of 21 regions, by up to 4.5°C at
Rabat — overstating free cooling there by 668 h/yr. The guard that was supposed
to catch it compared one copy against itself. Delete the duplicate and let the
compiler find the call sites.

---

## 2. Where to look, by discipline

Try these in order. Stop at the first that publishes the actual figure.

### Climate and psychrometrics
1. ASHRAE Handbook of Fundamentals, Ch. 14 *Climatic Design Information* — the
   authority. Station-keyed by WMO number.
2. ANSI/ASHRAE Standard 169 *Climatic Data for Building Design Standards* —
   free addenda PDFs on ashrae.org carry station tables.
3. `ashrae-meteo.info` — mirrors the 2009/2013/2017/2021 design conditions,
   queryable by WMO/lat/long, free.
4. EnergyPlus `.stat` and `.ddy` files — every EPW ships a `.stat` containing
   the ASHRAE design condition block, WMO id, elevation. Free from
   `climate.onebuilding.org` (organised by WMO region) and `energyplus.net/weather`.
5. NOAA NCEI / national met office station normals — for means and extremes when
   design percentiles are unavailable.
6. Vendor psychrometric and selection tools — Trane, Carrier, Daikin Applied,
   Johnson Controls all publish design-condition data and selection software
   free, and vendor application manuals are a legitimate public source.
7. Mechanical engineering references and practitioner forums — Engineering
   ToolBox, CIBSE guides, eng-tips — usable for method and for sanity bands,
   **not** as the citation for a station's design day.

Record the station, its WMO number and its elevation. A design condition without
a station is not a design condition.

### Equipment performance
1. Manufacturer catalogues and selection software — the primary source for
   chiller, CDU, CRAH, UPS and generator performance. Trane, Carrier, Daikin,
   Vertiv, Schneider, Stulz, Munters, Motivair, CoolIT.
2. Rating standards for the calibration anchor — AHRI 550/590 (water chillers),
   AHRI 551/591 (SI), Eurovent, ISO, IEC. **Always calibrate a performance curve
   to a published rating point**, so the model reproduces a figure a reviewer can
   look up.
3. ASHRAE 90.1 minimum efficiency tables — a floor, not a design value.
4. Uptime Institute / Open Compute / ASHRAE TC 9.9 — for envelopes and tiering.

### Platforms and IT load
Vendor datasheets and published rack specifications only — NVIDIA, AMD, Google.
Rack power moves faster than anything else in this model; a stale figure
misprices a whole hall. See the `platform-researcher` agent.

### Power, water, carbon
1. The national regulator or utility tariff schedule — DEWA, ADDC/AADC, SEC,
   Kahramaa, MEW Kuwait, EWA, ESB, etc. Regulated tariffs are published.
2. IEA, EIA, Ember — Ember's grid intensity is already wired in live via
   `api/_lib/sources/ember.ts`; extend that pattern rather than hardcoding.
3. National water authority tariffs for water cost.

### Cost, finance and market
1. Turner & Townsend *International Construction Market Survey*, Arcadis,
   RLB, Linesight — published construction cost indices by city, free annually.
2. Cushman & Wakefield *Global Data Center Market Comparison*, CBRE, JLL,
   Synergy Research, datacenterHawk — colocation pricing and vacancy, free reports.
3. Damodaran (NYU Stern) — free betas, equity risk premia, country risk premia,
   WACC by industry. The standard public reference for a discount rate.
4. US Treasury / national central banks — risk-free rates.
5. PwC / KPMG / Deloitte / EY worldwide tax summaries — statutory tax rates.
6. Lender term sheets and published project finance precedent for gearing, DSCR
   covenants and tenor.

### When the primary source is unreachable
The sandbox's egress policy blocks most of the above. Work the ladder:

1. Try the vendor or mirror rather than the standards body — vendors publish the
   same design data free to sell equipment.
2. Try a GitHub-hosted copy. `raw.githubusercontent.com` is reachable here, and
   weather files, standards tables and reference datasets are widely mirrored.
3. Try `WebSearch`, which runs server-side and can surface figures in result text
   even when `WebFetch` to the host is denied.
4. **Ask the user to widen network access.** Name the blocked host. They change
   Network access in the environment's settings — the cloud environment menu in
   the session title bar, then Edit — choosing a broader access level or adding
   the host to the allowed domains. Access levels are documented at
   https://code.claude.com/docs/en/claude-code-on-the-web
5. Only then fall back to `estimated`, labelled, with `verifyAt` set.

Never let a blocked source become a silent assumption. Report it.

---

## 3. Enforcement, not intention

Run `npm run audit:provenance`. It enumerates every reference value and fails on
any that is undeclared. A value with no provenance entry cannot reach `main`.

When adding a reference value, add its provenance entry in the same change. When
you cannot source it, the entry says `estimated` and the audit counts it. The
count is meant to fall over time; watch it rather than trusting memory.

---

## 4. Measure, do not assert

- **A zero-failure result is not evidence until it has been mutation-tested.**
  Break the source deliberately, one change at a time, and confirm each test
  catches its own mutation. Every clean suite in this repository that was taken
  on trust later turned out to contain a vacuous assertion. A fixture whose field
  is `undefined` cannot detect that field leaking, because `JSON.stringify` drops
  undefined keys — that mistake shipped twice.
- **Test the wiring, not only the pieces.** A mutation that priced compressors at
  the design day instead of the mean over compressor hours passed twenty tests of
  `chillerCop` and `meanAmbientAbove` in isolation.
- **A missing measurement is not a measurement of zero.** No tariff means the
  energy cost is *unknown*, not `$0`. No BOQ means the cost is *unpriced*, not
  free. Report `null` and say why; never let an absent input print as a number.
- For anything on screen, measure it in a browser. `npm run audit:layout` and
  `npm run audit:landing` both carry `SELFTEST=1` modes — run them, because a
  detector that has stopped matching reports zero findings just like a clean page.
  Both modes now **assert their own result**: each injected defect names the kind
  it is aimed at, a kind that does not come back fails the run and is named, and
  the `browser` job in CI runs both. They did not — each ended in an
  unconditional `process.exit(0)` and reported a pass whatever it caught, so the
  proof existed only on a console for somebody to read. Enforcing it immediately
  found that two of the landing probes were injecting nothing and that the
  landing colour parsers were double-escaped, which had made every contrast
  detector on the login gate unable to fire at all. A count is not enough:
  blinding one detector left the total unchanged at 162 findings.
- **Check the denominator before the rate.** Any measurement that reports a
  proportion must print what it divided by. `npm run fuzz` once reported a pass at
  six-nines accuracy over *zero* scored cases, because every generated case was
  being refused and nothing was being tested. A rate without its denominator is
  not a measurement, and a suspiciously perfect one usually means the sample is
  empty rather than the code is clean.
- **An agent's harness is policy; its guards are not.** The agent's prompt, per-turn tool cap
  and step budget live in one `Harness` object (`api/_lib/agent/harness.ts`) that may be
  revised. `authorise` and its goal confinement, the no-digit finish gate and the tools may
  not, and no harness type can reach them. A revision is kept only on a held-out score from
  `npm run harness:eval`, never on the cases it was tuned against, and never by raising
  the step budget. See `docs/harness.md`.
- **An error rate needs trials, not opinions.** `npm run fuzz` runs randomised
  cases through the engine against the invariants in `src/engine/fuzz/invariants.ts`
  and reports the proportion that violate one. To claim a rate of 1 in 10^N you
  need on the order of 10^N trials; anything less bounds a larger number. Say which
  bound the run actually supports.

---

## 5. Physics before correlation

Prefer a first-principles relation with one calibrated parameter over a fitted
rule of thumb. But check the model in the regime it will actually run in: a pure
Carnot-fraction COP curve looked rigorous and returned 13 at the small lifts a
32°C liquid loop operates at, so the ceiling clamped 20 of 21 regions to
identical values and the model could no longer tell Kuwait from Dublin. The fix
was the physical term that was missing — parasitic input that does not scale with
lift — not a tighter clamp.

State every approach, efficiency and loss as a named constant with its basis. If
a constant has no basis, it is `estimated`.

---

## 6. Commercial and safety constraints

- **Never commit the user's `.xer` or P6 export.** `*.xer` and `*.xml.p6` are
  gitignored. A real programme file is live commercial data.
- **Credentials never reach the browser.** Connector secrets stay in serverless
  functions and environment variables.
- Do not create pull requests unless asked.
- Develop on the branch named in the session instructions; never push elsewhere.
- Do not put a model identifier in commits, PRs, code comments or anything else
  pushed to the repository.

---

## 7. Reporting

Say what you did, what you measured, and what you could not verify — in that
order, without softening the third. The user is submitting this work for external
review, so an unstated limitation becomes their problem in the room. State
limitations plainly and give the remedy.

Verification checklist before reporting a change complete:

```
npm run typecheck
npx vitest run
npm run audit:provenance
npm run audit:palette       # the count of literal colours, which only falls
npm run audit:layout          # and SELFTEST=1 to prove the detectors fire
npm run audit:landing
npm run harness:eval:selftest # the agent grader must still be able to fail
npm run build
```

After changing anything in `src/engine`, add:

```
npm run fuzz                  # 2,000 cases against the invariants, ~20 s
npm run fuzz -- --mutate      # prove the harness can still fail
npm run parity                # 50 seeds, engine against the workbook, ~3 min
```

All three also run in CI, as the `fuzz` and `flex-parity` jobs. Running them locally is
still worth it on an engine change, because finding a violation before the push is
cheaper than finding it after.

**The sweep is a detection run, and 2,000 cases is the whole of it.** Measured
2026-10-22 against six deliberate engine defects: every one the invariants catch fails
82% to 100% of scored cases, so the fiftieth case knows what the hundred-thousandth
knows. The same measurement bounds what the invariants are for — the engine suite caught
6 of 6 and the invariants 4 of 6, a strict subset, missing a capex total short of its fee
and a month that does not sum to its year. They are a cheap second opinion on the
identities, not the thing standing between a defect and a reader. Do not re-size the
sweep upwards to buy confidence; it does not sell any.

**The multi-million-case campaign is retired.** It never reached its target: every run
ever recorded bounds the rate near 1 in 30,000, and three separate campaigns were closed
at 86,000, 8,000 and zero scored cases — three populations, none supporting the claim the
campaign existed for. It resets on every change to `src/engine` or `GENERATOR_VERSION`,
and it cannot run unattended here, because the container is reclaimed every twenty to
forty minutes. Do not start another one. `docs/sdlc/05-deploy.md` keeps the history and
`src/engine/__tests__/campaign.test.ts` still recomputes the one bound that was closed
properly, so the historical claim cannot drift.

Read `scored`, not just `rate`, and **state the bound the run supports rather than the
target**: 1,817 scored bounds the rate below about 1 in 600, which is a detection result
and not a confidence claim. Where confidence about the maths is wanted, spend it on
`npm run parity` — the one check that reads the second implementation, and the one that
caught the only defect this whole effort has found.
