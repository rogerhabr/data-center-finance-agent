# The gap to autonomous agentic AI

Written 12 October 2026. Supersedes nothing in `00-gap-analysis.md`, which scored the
platform against the four championship categories; this scores it against what an
autonomous agent actually is.

---

## 0. A correction, first

`01-naming.md` says Max was considered and is taken by Maxima (accounting) and Modular
(model serving). **It missed the one that matters: Hebbia launched Max in mid-2026**, a
dealmaking agent for bankers and private-equity dealmakers that rides over Matrix. It is
reported to model LBOs, screen acquisition targets, spread comps, draft decks, and work
from email.

That was a research failure, not a judgement call — I searched "AI agent named Max" and
did not search "Hebbia Max", having already decided Matrix was Hebbia's product. The
conclusion survives and strengthens: Max is taken by three parties, and the most relevant
of them is the company whose architecture this project is copying. **The agent stands.**

Source basis: search result text only. `hebbia.com` is unreachable from this environment,
so no Hebbia page has been read. The descriptions of Max differ between sources and should
be treated as provisional.

---

## 1. What "autonomous agentic" means, as a ladder

There is no standard definition, so this is the one used throughout this document. Each
rung is a capability a reviewer could test, not a label.

| # | Capability | What it means concretely |
|---|---|---|
| 1 | **Tool use** | The model calls functions and reads their results |
| 2 | **Multi-step loop** | It plans, acts, observes, and decides what to do next |
| 3 | **Durable execution** | A run survives the process, the timeout and the container |
| 4 | **Human-in-the-loop** | It can stop and ask, and resume on an answer |
| 5 | **Steering** | A person can redirect it without destroying its work |
| 6 | **Self-correction** | It notices it was wrong and retries, without being told |
| 7 | **Visible plan** | It states intent before acting and shows deviation from it |
| 8 | **Memory** | It carries what it learned into the next run |
| 9 | **Delegation** | It hands sub-problems to specialists and integrates the answers |
| 10 | **Self-triggering** | It starts work nobody asked for, on a schedule or an event |
| 11 | **Budgeted** | Steps, tokens and money are capped and visible |
| 12 | **Evaluated** | Its quality is measured on a suite, not asserted |
| 13 | **Usable** | A human can see all of the above happening |

---

## 2. Where the agent actually is

| # | Capability | State | Evidence |
|---|---|---|---|
| 1 | Tool use | **Done** | Six tools over the real engine, `api/_lib/agent/tools.ts` |
| 2 | Multi-step loop | **Done** | `stepper.ts`, one turn per invocation, 26 tests |
| 3 | Durable execution | **Done** | Run is a Postgres row; lease, retry, replay all tested |
| 4 | Human-in-the-loop | **Done** | Gate parks the run; approval applies and closes the open call |
| 5 | Steering | **Done, bounded** | Turn-boundary queue, delivered once. Not pre-emption, and the API says so |
| 6 | Self-correction | **Partial** | A rejected conclusion is returned with reasons and retried. Nothing else self-corrects |
| 7 | Visible plan | **Missing** | No plan is stated, so no deviation can be shown |
| 8 | Memory | **Missing** | Every run starts from nothing. Nothing learned survives |
| 9 | Delegation | **Missing in the agent** | Six sub-agent definitions exist in `.claude/agents/` and the agent cannot call any of them |
| 10 | Self-triggering | **Missing** | Cron exists and drives nothing agentic |
| 11 | Budgeted | **Partial** | Step budget enforced. No token budget, no money budget, nothing displayed |
| 12 | Evaluated | **Instrumented, unscored** | `npm run harness:eval`: 105 generated cases across 21 regions and both energy bases, each with engine-computed truth; a grader proven able to fail (oracle + 5 saboteurs, `docs/harness.md`). Not yet run against the real model; the 2026-10-15 live runs were hand-judged |
| 13 | Usable | **Missing entirely** | No UI. Not a button |

**Seven of thirteen done, two partial, four missing, and the last one missing is fatal for
a submission** — a judge watching the demo video cannot see rungs 1 to 11 if rung 13 does
not exist.

---

## 3. The two gaps that are not "more work"

Everything above except two items is a matter of building the next thing. These two are
different, because they change what the product *is*.

### 3.1 Nothing measures whether the agent is any good

This is the most serious gap in the list and the easiest to overlook, because the test
count is reassuring. 1,736 tests prove that the lease cannot be stolen, that a denied tool
does not run, that a fabricated figure is refused. **Not one of them answers "does the agent
size a data centre deal correctly?"**

The championship asks participants to "test the impact of the solution" and to "evaluate
their potential". A submission that reports test coverage instead of agent accuracy is
answering a different question.

What that needs: a set of cases with known-good outcomes, a rubric, and a score that is
allowed to be bad. The research found the public state of the art is mediocre and
published as such — a financial-modelling benchmark topping out near 76%, another
reporting best systems under 45% final-answer accuracy. **Publishing a rubric and losing
on it is a credibility move, and this repository already has the culture for it.**

### 3.2 Autonomy with nothing to be autonomous about

The agent is autonomous in the sense that it can run many steps without asking. It is not
autonomous in the sense that matters commercially: **it never starts anything.** A person
opens it, gives it a goal, and watches.

The Create AI Agents release asks for agents "integrated into practical applications
designed to meet real user needs". The real need in this domain is not "size this deal
faster" — a competent analyst with the existing platform does that. It is *the deal
nobody looked at*: a tariff that moved, a grid intensity that changed, a rack power
figure that made last quarter's model wrong and nobody re-ran it.

That is a self-triggering agent, and the infrastructure for it is already here —
`api/cron/[job].ts`, the Ember live source, the benchmark refresh table, and now a durable
run row. Wiring the agent to wake on a changed input and re-run the affected models is a few
days of work and is the difference between a demo and a product.

---

## 4. Cloning Matrix, with Max riding over it

Now that Max is correctly identified, the architecture the owner asked for is clearer than
it was, and it is two layers rather than one.

**Matrix is the substrate.** A spreadsheet-style grid where rows are documents or
entities, columns are questions, and every cell is an independently-run answer linked back
to the exact passage it came from. Its virtue is that it makes a *distribution* visible: a
column of answers can be scanned, and the one that disagrees with its neighbours is
obvious.

**Max rides over it.** An agent that works across the grid and the connected sources to
answer open-ended questions, and turns the result into a deliverable.

Mapped onto this project:

| Hebbia | Here | State |
|---|---|---|
| Matrix: documents × questions, cited cells | **Provenance grid**: regions × reference values, basis per cell | **Built** |
| — | **Scenario grid**: scenarios × metrics, each cell an engine run | **Missing** |
| Max: agent over the grid, producing deliverables | **The agent**: agent over the engine, producing a defended case | Engine side built, no grid integration |

**The missing middle is the scenario grid**, and it is the piece that makes "Max riding
over Matrix" true rather than decorative. Today the agent runs one scenario at a time and
writes prose about it. In the Matrix shape it would run *twenty* — Dubai against Riyadh
against Johor, at three densities, at two gearings — and fill a grid where every cell is
an engine result with its inputs attached and its provenance reachable.

That is a better fit for this engine than it is for Hebbia's, because their cells are
extracted from documents and can be wrong, and **ours are computed by a deterministic
engine and cannot be**. The grid is the natural output of a deterministic model and
Hebbia arrived at it from the harder direction.

Order: scenario grid first, then the agent gains a `fill_grid` tool. The agent stops being a
thing that writes a paragraph and becomes a thing that fills a comparison nobody had time
to build.

---

## 5. Voice

Required: input and output.

### 5.1 The architecture

Three shapes exist. A single realtime speech-to-speech model; a full-duplex front end that
delegates reasoning to a backend; and a chained pipeline, speech-to-text → model →
text-to-speech, which one source calls the architecture behind the vast majority of
production agents.

**Claude has no native realtime audio API** — reported by a third-party blog, not
confirmed against Anthropic's documentation, and worth verifying before it is designed
around. The chained pipeline is therefore the shape, and it is also the right one here for
a reason that has nothing to do with availability: **the deterministic engine must stay in
the loop, and a speech-to-speech model that answers directly would route around it.**

A warning from the research, recorded because it nearly cost time: one widely-returned
result describing an "Anthropic voice agent" uses an invented endpoint and a `voice_mode`
parameter that does not exist. It should not be used.

### 5.2 The hard problem nobody else has

Voice collides directly with this project's central rule, and the collision is worth
stating before any code is written.

**The agent may not emit a numeral.** On screen that works: a figure is a resolved
reference, and a reader can click it and see the source. **A listener cannot click
anything.** Speech is linear, unciteable and unverifiable in the moment — the one medium
in which a fabricated number is hardest to catch.

Three consequences, which are design constraints rather than preferences:

1. **Spoken figures must still be resolved references.** The same `value_ref` pipeline
   produces the spoken string; the text-to-speech layer reads what the resolver returned,
   never what the model wrote. This is already built and costs nothing extra.
2. **Every spoken answer must leave a written trace.** A voice reply that is not also a
   citable statement on screen is a number with no provenance, whatever the pipeline did.
   The transcript is the record, and the grid is where it lands.
3. **Spoken input containing a quantity must be confirmed, not assumed.** "Fifteen" and
   "fifty" are one phoneme apart, and a misheard gearing is a different deal. Numbers
   recognised from speech should be read back and confirmed before they reach the
   scenario — which is, conveniently, exactly the approval gate that already exists.

### 5.3 What it buys

Voice is not decoration for this product, and the argument is specific. A data centre
model is argued about **on site and in a meeting**, by people holding drawings, not at a
desk. The ability to ask "what does the Riyadh case do at 1.45 PUE" and hear the DSCR, with
the answer landing in the grid for later, is a genuine use rather than a feature.

It also demonstrates the thesis in the sharpest possible way. An agent that will not say a
number it cannot source is more impressive aloud than on screen, because the temptation to
fabricate is greater and the check is harder.

---

## 6. What to build, ordered

Weeks remaining: roughly seven to eleven. The order balances what the championship judges
against what the demo video needs.

| # | Build | Why here |
|---|---|---|
| 1 | **The agent's UI**: run timeline, plan panel, the two modes on screen one, the approval gate rendering its scenario diff | Everything built so far is invisible. This is not polish; it is the submission |
| 2 | **Scenario grid** — scenarios × metrics, each cell an engine run | Makes "Matrix with Max over it" real, and it is the strongest visual in the deck |
| 3 | **Evaluation harness** — cases, a rubric, a published score | The gap that cannot be closed late, and the one the judging criteria name |
| 4 | **Voice**, chained pipeline, spoken figures from resolved refs only | Demonstrates the thesis better than the screen does |
| 5 | **Self-triggering** — The agent wakes on a moved tariff and re-runs what it invalidates | Turns a demo into a product; infrastructure already exists |
| 6 | **Memory** across runs | Compounding value, but nothing breaks without it |
| 7 | Delegation to the six existing sub-agents | Real depth, lowest marginal demo value |

Items 1 and 3 are the two that cannot be done at the end. The UI because it is what gets
filmed, and the evaluation because a score measured in week ten is a score with no
baseline to compare against.

---

## 7. What this analysis could not establish

- **No Hebbia page was read.** `hebbia.com` is unreachable from this environment. Every
  statement about Matrix and Max is from search result text, and the two sources describing
  Max disagree about its scope.
- **Whether Claude has a realtime audio API** is reported by a third-party blog and not
  confirmed against Anthropic's documentation. The voice architecture above depends on it.
  Verify before building.
- **No latency figure here is a measurement.** The sub-second and sub-700ms numbers in the
  research are vendor claims. Endpointing — deciding the speaker has finished — is named by
  several sources as the largest single cost, and that is a design risk, not a benchmark.
- **The championship's judging rubric is still unread**, as `00-gap-analysis.md` records.
  `dubaichamberdigital.com` is blocked. The ordering above is reasoned from the release
  text, not from the criteria.

To close these: add `hebbia.com`, `docs.anthropic.com`, `platform.claude.com` and
`dubaichamberdigital.com` to the environment's allowed domains.
