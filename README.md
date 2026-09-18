# data-center-finance-agent

Engineering-led project finance modelling for data center builds. Configure the technical
architecture, regional cost basis, energy profile and financing structure, then generate a
**ten-sheet Excel model whose every schedule is a live formula** reading from one input sheet.

Runs entirely in the browser. No backend, no account, no telemetry.

**Every session starts from the reference case.** Nothing is carried over from a previous session
unless you explicitly saved it and opened it by name — saved models live in this browser's
`localStorage`, and the workbook is written on your machine.

## Quick start

```bash
npm install
npm run dev
```

| Command | Does |
| --- | --- |
| `npm run dev` | Vite dev server on <http://localhost:5173> |
| `npm test` | Engine and workbook test suite (Vitest) |
| `npm run typecheck` | `tsc --noEmit` in strict mode |
| `npm run build` | Typecheck, then production build to `dist/` |
| `npm run preview` | Serve the production build locally |

## What it models

Eight stages, each feeding the next:

1. **Architecture** — IT load, PUE, electrical redundancy, rack density, cooling topology,
   utilisation and the phased delivery programme. A design review flags combinations that are not
   physically deliverable (density above the cooling ceiling, PUE below the topology floor, PUE
   outside the regional climate band) before any money is priced.
2. **Cost basis** — direct cost per MW seeded from region × cooling topology × redundancy, then
   overridable line by line. Soft cost, contingency, land, interest during construction and the
   arrangement fee build up to total funded cost.
3. **Assumptions** — pricing and lease-up, the energy and operating cost stack, and the debt
   package: gearing, rate, tenor, fee, DSCR covenant, tax, depreciation lives, discount rate and
   the exit.
4. **Delivery and procurement** — the programme and the bill of quantities. Import a Primavera P6
   `.xer` export and the PMO agent reads the schedule the site is actually building to: data date,
   scheduled finish against its own baseline and against the modelled phasing, driving path, the
   share of remaining work already on negative float, and what the gap costs in funded cost —
   priced by re-running the case on the duration the programme implies, not by a rate per day.
   Procurement runs the cycle from design freeze: a BOQ that can seed itself from the cost basis
   and reconciles to it to the dollar, multiple vendors per package, budget/committed/forecast kept
   distinct, and an order-by date for every package worked back from its phase COD through install
   and lead time. Alerts fire on both sides of the job — commercial (over budget, above the cost
   assumption, lapsed quotes, single-source, contingency absorbed) and lead time (past the order-by
   date, due inside the tender cover, no lead time at all). Every date in the section moves when
   the phasing moves or a new programme is imported.
5. **Sensitivity** — any two assumptions against each other on a live grid: lease price, lease
   tenor, capex index, interest rate, gearing, exit multiple. Both axes and their values are set by
   you, and a break-even solver answers "what does this input have to be to clear X?".
6. **Review** — the four return measures a proposal is expected to quote (levered and unlevered,
   each with and without terminal value), development yield, build multiple, NPV, DSCR, payback,
   MOIC, levelised economics, plus fourteen engineering and credit checks.
7. **Expert panel** — five specialists over the finished case: electrical
   engineering (power infrastructure), mechanical engineering (cooling
   infrastructure), financial analysis (project finance), delivery and PMO, and
   procurement. Each owns a set of the checks, a set of the headline figures, and
   a verdict; the panel takes the weakest of the five.
8. **Excel model** — the workbook.

### The expert panel

The same numbers, divided by who is answerable for them. Every check the model
runs has exactly one owner — a check nobody owns is a check nobody answers — and
each discipline reports a verdict on the part of the case it can actually sign.

What makes it a panel rather than three lists is the hand-offs, and they are real
dependencies in the engine rather than a diagram drawn over it. Critical IT load
sets heat rejection. Heat rejection sets installed tons and mechanical capex.
Both capex lines arrive on the analyst. **Three edges run backwards**, and those
are the ones a linear reading misses:

- the cooling design's own draw is load the electrical system has to supply, so
  a hall sized on IT load alone is short by exactly the PUE uplift;
- the analyst prices the engineers' choices back to them — what a point of PUE is
  worth a year, and what the chosen redundancy costs over a bare N build. Both
  are computed by running the model again with one input moved, not estimated.

**Open the working diagram** for the graph, with a replay that walks the
hand-offs in order so the path from an IT load to a levered IRR can be shown
rather than described.

Every figure on the panel is computed. **Ask each specialist to comment** adds a
written position from each — the argument around the numbers, never the numbers
themselves — and needs `ANTHROPIC_API_KEY` on the deployment plus a signed-in
user. Without it the button explains itself and the rest of the page is
unaffected; the model is handed only what the dashboard already displays, is
told not to state a figure it was not given, and nothing it writes re-enters the
financial model.

### Engineering derivations

Facility load at design PUE, UPS and standby generation sized on the redundancy factor,
transformer capacity at 0.95 pf, heat rejection in refrigeration tons, rack count, white space and
gross building area, WUE-driven water draw, annual energy and scope 2 emissions.

White space is **per rack and density-aware**: a rack module plus an allowance that scales with
rack power — CDUs, manifolds, busway and the service clearance a heavy rack needs — under a
circulation factor for cross-aisles, end-of-row and the column grid. A flat area per rack put a
250 kW accelerator hall at 39 kW/m² of white space, about three times the densest thing built; the
same formula now lands that hall near 15 kW/m² and a 12 kW air hall near 3 kW/m².

### Financial mechanics

- **Capacity delivery** is phase-by-phase from each phase's COD month; **lease-up** ramps
  contracted capacity to stabilised occupancy net of churn.
- **Lease term** rolls capacity off a set number of years after each phase's own COD. The building
  stays online and keeps costing money to hold, so an expired lease shows up as negative EBITDA
  rather than as a gap. A term of zero is a rolling book with no expiry.
- **Terminal value** is struck on exit-year EBITDA, taxed at its own rate, and only then is debt
  repaid out of the proceeds. Returns are reported **with and without** it, because a case that
  clears its hurdle only on the sale is a different proposition from one that clears it on
  operations.
- **Revenue** is contracted kW-months × the escalated price, plus the recharged share of energy
  cost.
- **Interest during construction** is solved in closed form — `T = B / (1 − g·(r·y + fee))` — and
  capitalised into funded cost, then drawn pro-rata. It is never charged twice.
- **Debt** is sized on funded cost rather than on a DSCR target. That is a deliberate choice: it
  keeps the generated workbook free of circular references, so Excel needs no iterative
  calculation.
- **Tax** carries losses forward; depreciation runs straight-line on separate shell and M&E
  vintages from the year each phase is placed in service.
- **CFADS** is struck after cash tax and sustaining capex; DSCR is CFADS over debt service.
- **IRR** is found by bisection on NPV over `[-0.95, 10]`, returning `null` when no real rate
  exists — a bracketed method that always converges beats Newton-Raphson on a cash-flow shape with
  a long construction outflow, a ramp and a terminal exit.
- **Operating cost** separates the lines that are separately negotiated: site operations staff,
  the hard-services FM contract and security each carry their own per-MW rate, with a flat
  allowance for contractually obliged site staff and for ground rent on a leasehold site. Ground
  rent runs from contract closing rather than from COD, because that is when a lease starts.
- **Sustaining capex** is a share of deployed plant, on the same base as planned maintenance — not
  a share of revenue. A compressor overhaul costs what it costs whether the hall is half let or
  full, and a revenue base made the reinvestment line collapse through exactly the lease-up years
  when new plant was arriving.
- **Levelised cost and levelised revenue** are both struck as NPV over NPV of contracted
  kW-months, so they compare like for like on timing and escalation. Neither includes exit
  proceeds: the check exists to show whether the asset pays for itself out of operations.

## The workbook

| Sheet | Contents |
| --- | --- |
| Cover | Headline metrics, the checks as evaluated at generation, and how the model recalculates |
| Inputs | Every assumption, with units and engineering notes — **the only hard-coded sheet** |
| CAPEX | Cost basis, funded cost, IDC, drawdown profile, depreciable pools |
| Revenue | Phase COD dates, delivered and contracted capacity, lease-up, contracted income |
| Energy | PUE, consumption, tariff, recharge, emissions, water |
| OPEX | Energy, site staff, FM, security, additional staff, land lease, management fee, maintenance, insurance, water, carbon, overhead |
| Debt | Facility sizing and annuity amortisation |
| Cashflow | EBITDA, depreciation, tax with loss carry-forward, CFADS, DSCR, equity cash flow |
| Returns | Exit and its tax, all four IRR measures, NPV, cover ratios, development yield, build multiple, levelised cost |
| Sensitivity | The two-way grids you configured, as **live Excel data tables** |

Prices, tariffs, escalations, the cost basis, gearing, rate, tenor, tax, exit year and exit
multiple all recalculate live in Excel — including the sensitivity grids, which are two-variable
data tables: Excel re-runs the whole model once per cell. Because Excel substitutes a data table's
inputs only into cells on the table's own sheet, the seven axis overrides sit at the top of the
Sensitivity sheet and the Inputs sheet reads back from them. They are blank in a downloaded file,
which means "use the Inputs sheet", and hold a value only while Excel is computing a grid cell.

**Only Excel evaluates data tables.** In any other reader the grid shows the values as generated —
the engine's own figures — and the anchor cell reads blank. Each grid carries a self-check that
compares its base-case cell against the metric struck directly on Returns, so a grid that has gone
stale against a changed model says so on the sheet rather than being read as current. Three things are fixed at generation because they change
the *shape* of the grid rather than a number, and the Cover sheet says so explicitly:

1. the number of phase rows,
2. the column count implied by the model horizon,
3. the average drawdown period behind interest during construction.

Change any of those in the app and export again.

## Verification

`npm test` runs 472 tests:

- **Finance primitives** — NPV, IRR against a hand-checked case and against `npv(irr) == 0`,
  `annuityPayment` against the Excel `PMT` convention and a full amortisation to zero, vintage
  straight-line depreciation recovering exactly the amount placed in service, interpolated payback.
- **Ramp parity** — the closed-form lease-up sum used in the Excel formula is checked against the
  month-by-month sum the engine walks, across 7 lease-up periods × 61 COD months × 8 years.
- **Model identities** — funded cost closes (base + IDC + fee = total), capex sums to funded cost
  across the drawdown, debt + equity = funded cost, the facility amortises to zero inside the
  tenor, contracted capacity never exceeds delivered capacity, revenue ties to contracted
  kW-months, energy ties to capacity × utilisation × PUE, EBITDA reconciles to the opex build,
  DSCR is CFADS / debt service, depreciation never over-recovers the pools.
- **Directional sensitivities** — price up moves equity IRR up, capex up moves it down, a later
  exit raises exit value.
- **Workbook** — the file is written, reloaded, and every headline row's cached value is compared
  against the engine year by year; formula wiring is asserted (capex reads `Inputs!$B$18`,
  depreciation is a `SUMPRODUCT` over the additions schedule, returns use live `IRR`/`NPV`, the
  in-workbook funded-cost check evaluates to zero); no formula points at row 0, `undefined` or
  `NaN`; the raw `xlsx` payload is checked for `fullCalcOnLoad="1"` and for cached zeros.

## Deployment

**The app deploys to Vercel from `main`.** `vercel.json` builds `dist/` and serves the functions
under `api/`; see [DEPLOYMENT.md](DEPLOYMENT.md) for the Entra ID and environment setup. A push to
any other branch produces a Vercel *preview* at its own URL, not the production site — work on a
branch never reaches the live URL until it is merged.

`.github/workflows/ci.yml` runs typecheck, tests and build on every push.

`.github/workflows/deploy.yml` is the abandoned GitHub Pages path. It ran once, failed at
`configure-pages` because Pages had never been enabled on the repository, and was **disabled
manually** the same day. It has not run since and merging to `main` does not trigger it. Either
enable Pages under **Settings → Pages → Source → GitHub Actions** and re-enable the workflow, or
delete the file — leaving a disabled workflow in the tree reads as a deployment path that works.

## Stack

React 19 · TypeScript (strict) · Vite 7 · ExcelJS · Vitest. ExcelJS is a lazy chunk, fetched only
when a workbook is actually requested.

## IT load and rack split

Load is entered as two totals — **DLC racks (kW)** and **air-cooled racks (kW)** — each with its own
rack density. Critical IT load is their sum and the liquid share of heat is derived from the split;
both are computed at the engine boundary, so the stored load can never drift from the split that
defines it.

**Design ambient dry-bulb is a user input**, entered for the actual site rather than taken from a
regional figure. It drives free-cooling hours, so it belongs to the site.

That is the shape an accelerator deployment actually takes: a row of 230 kW NVL-class compute racks
beside the 12–15 kW network, storage and management racks that serve it. Each side is checked against
its own ceiling, because a single blended density tests neither.

A **platform picker** sizes both totals from current rack-scale systems — NVIDIA GB200/GB300 NVL72,
Vera Rubin VR200 (Max Q and Max P), Rubin Ultra, AMD Helios MI455X and MI355X, Google TPU v7 — using
each platform's rack power, liquid capture share and an air-cooled support allowance. Everything it
writes stays editable.

`src/engine/platforms.ts` carries a `PLATFORMS_CHECKED_ON` date and a source per row, and the
[`platform-researcher`](.claude/agents/platform-researcher.md) agent re-sources the table with a
citation per value. It is told to distinguish operating draw from bus-bar rating, to record vendor
renames rather than treat them as new products, and to label estimates as estimates.

## Cooling

Liquid technology is chosen: **none**, **direct-to-chip liquid**, or **single-phase immersion**.

The air side is a **fixed design basis**, not a set of inputs:

- Supply-air flooded room from peripheral air handlers, **no raised floor**
- Handlers sized for the air-cooled load, **N+1 on each of two sides** of the room
- **Hot aisle containment** on return

Handler count falls out of it: the air load is split across the two sides, each side sized for its
own half plus one spare, so a unit lost on one side is covered by that side rather than by borrowing
across the room. A check confirms the remaining units still carry the side with one down. Hot aisle
containment is what lets the air-side facility water run warm, which is where the PUE benefit sits.

The air distribution method carries no other effect — flooded room on peripheral handlers, containment, in-row are all design
choices that do not change what the model computes, and the DLC/air load split already says how much
heat goes each way.

Four loop temperatures are set by the user:

| Loop | What it is |
| --- | --- |
| **TCS supply / return** | Technology cooling system — the secondary loop to the cold plates |
| **FWS supply / return, liquid** | Facility water through the CDU heat exchanger |
| **FWS supply / return, air** | Facility water into the air handlers |

From those the engine derives, per loop, ΔT and volumetric flow from `Q = ṁ·cp·ΔT`, chiller COP,
**annual free-cooling hours on a bin-hour basis**, and a blended effective COP. Those roll up into a
**PUE implied by the cooling design**, shown beside the PUE you entered — the model still uses yours.

### Free-cooling hours

Counted against **ASHRAE annual design conditions**, not estimated from a single temperature. Each
region carries the published percentiles — 0.4%, 1% and 2% cooling dry-bulb, 99% and 99.6% heating,
and the annual mean — which are cumulative frequencies over the 8,760 hours and together describe a
distribution the model integrates. The site design dry-bulb you enter translates that curve onto your
own design day, so the shape comes from the station and the level from the plot.

The economiser logic uses **both** loop temperatures, as a water-side economiser actually does:

| Band | Condition | Chillers |
| --- | --- | --- |
| Full | ambient ≤ FWS supply − approach | off |
| Integrated | up to FWS return − approach | carrying part load |
| Mechanical | above that | full duty |

Effective hours are the full band plus half the integrated band. Dubai on a 32/42 °C DLC loop:
**4,223 h chillers fully off, 3,010 h integrated, 1,527 h mechanical — 5,728 effective hours, 65% of
the year.** The same bank on a legacy 7/13 °C loop gets **5 hours**.

FWS supply temperature is the cheapest PUE lever there is. Raising the liquid loop from 27/37 °C to
40/50 °C on a 30 MW hall moves implied PUE from 1.33 to 1.26, and warming the air loop too takes it
to 1.24.


## Redundancy

Electrical and mechanical redundancy are chosen **independently**, because they are independent
design decisions — a 2N electrical build behind N+1 cooling is an ordinary configuration.

| Electrical | Installed | Tier | Fault tolerant |
| --- | --- | --- | --- |
| N | 1.00× | I | no |
| N+1 | 1.25× | III | no |
| N+2 | 1.50× | III | no |
| Block redundant (catcher) | 1.33× | III | yes |
| 4N/3 distributed | 1.33× | IV | yes |
| 3N/2 distributed | 1.50× | IV | yes |
| 2N | 2.00× | IV | yes |
| 2N+1 | 2.25× | IV | yes |
| 2(N+1) | 2.50× | IV | yes |

Mechanical offers N, N+1, N+2, 3N/2, 2N and 2(N+1). Block and 2N+1 are deliberately absent:
chilled water plant is built as modules on a common ring, so spare capacity is expressed as N+x or
as full duplication.

**Target Uptime tier is a user input.** It is a requirement the offtaker states, not something the
model derives. Choosing a tier seeds the conventional redundancy for it — N/N for Tier I, N+1/N+1 for
Tier III, 2N/2N for Tier IV — and then gets out of the way. Both disciplines stay editable, and
reaching the same tier on less plant is the point: 4N/3 with 3N/2 is fault tolerant on 1.33× and 1.5×
installed capacity where 2N costs 2.0× on both.

The tier check informs, it never blocks. It passes when the topologies meet the target, notes
headroom when they exceed it, and warns rather than fails when they fall short, because a target can
be aspirational. Setting a target cannot change what the topologies deliver: claiming Tier IV does
not make N+1 fault tolerant, and a test pins that.

Each side drives its own plant sizing and its own capex line — electrical sets UPS, generation and
transformer capacity; mechanical sets installed cooling tons. **The facility tier is the weaker of
the two**, and two checks enforce it: one fails if either discipline cannot be maintained without
dropping load, and one warns when the two sit two or more tiers apart, because spend on the stronger
side is buying resilience the weaker side gives away.

## Markets

21 markets, grouped by country in the picker:

| Region | Markets |
| --- | --- |
| Arabian Gulf | Abu Dhabi, Dubai, Riyadh, Jeddah, Dammam, Doha, Kuwait City, Manama, Muscat, Salalah |
| Africa | Lagos, Abuja, Casablanca, Rabat |
| Asia Pacific | Kuala Lumpur, Johor Bahru, Singapore, Mumbai |
| Europe / North America | Dublin, Frankfurt, Northern Virginia |

Each carries a cost index, delivered industrial tariff, grid carbon intensity, statutory tax rate,
serviced land cost per MW, achievable colocation price, design dry-bulb, a climate-plausible PUE
band and a water cost. Several carry a note the picker surfaces — Lagos and Abuja price captive
generation rather than the Band A grid rate, Manama's nil headline tax needs overriding for a group
inside the 15% domestic minimum top-up, and Johor Bahru sits under a Singapore price umbrella.

**Read the sourcing note at the top of `src/engine/reference.ts` before relying on any of it.**
Tax rates are statutory and reliable; tariffs and grid intensities follow published figures; cost
index, land and colocation price are structured estimates anchored to the Northern Virginia and
Singapore reference points, because wholesale pricing for these markets is behind paywalled reports.
Every value is an editable default, and none of it is applied to a case until you press
**Re-seed cost basis, tariff and tax from reference data**.

## Not a substitute for advice

The reference data — regional cost indices, tariffs, carbon intensities, achievable pricing, PUE
bands, capex benchmarks — is a defensible starting point for structuring, not a market data feed.
Every number is visible and editable, and the model states its assumptions rather than hiding
them. Outputs are a modelling exercise, not investment advice.

## Subagents

Five project-scoped agents live in [`.claude/agents/`](.claude/agents) and travel with a clone. Each
exists because it needs either an isolated context sweep or a specialist toolset — not to wrap work the
main session already does well.

| Agent | Owns | When |
| --- | --- | --- |
| `model-auditor` | `src/engine` correctness | After engine math changes, or when a number looks wrong. Hunts unit slips, double counting, period misalignment; reports and writes failing tests, never fixes. |
| `formula-parity` | the `src/engine` ↔ `src/excel` seam | After any engine or workbook change. The same maths exists twice; cached values hide a wrong formula until a user recalculates. |
| `benchmark-researcher` | `src/engine/reference.ts` market data | Adding a region, or when the shipped tariffs/indices/pricing are stale. One citation per changed value or the value stands. |
| `scenario-runner` | sensitivity and stress grids | Downside cases, break-evens, "what breaks this first". Bisects to covenant breach and ranks fragility. |
| `ui-verifier` | the app in a real browser | After UI changes and before deploy. Walks all eight stages, proves the download path and the ExcelJS code-split, checks responsive overflow. |

Invoke by name (`use model-auditor to …`) or let them trigger from their descriptions. `model-auditor`
and `formula-parity` are the two that pay for themselves repeatedly — they guard the two places where
this repo can be quietly wrong.
