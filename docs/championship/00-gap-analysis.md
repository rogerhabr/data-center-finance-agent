# Create AI Agents Championship — gap analysis

**Status:** item 0 of the revamp. Written 12 October 2026.

**Source basis.** The championship facts below come from the full text of the Dubai Media
Office release, supplied by the project owner. `hamdan.ae`, `mediaoffice.ae`,
`khaleejtimes.com` and `dubaichamberdigital.com` are all blocked by this environment's
egress policy (403 at the proxy), so nothing here was read from a live page by the model.
The text is treated as primary because the owner supplied it; the official entry terms on
`dubaichamberdigital.com` have **not** been read and may carry conditions this release does
not mention. Confirm against the official terms before relying on anything marked ⚠.

---

## 1. The decisive eligibility finding

> "Individuals and teams may enter with an innovative idea, prototype, or early-stage MVP.
> **Existing businesses may also submit a new AI-agent solution or capability**, while fully
> commercialised solutions are not eligible."

This settles the question that was open before the text arrived. The platform as it stands
— deployed, 12 stages, 1,582 tests — is plausibly "too finished" to enter as itself. But the
second sentence opens the correct route:

**Enter the autonomous agent layer as a new capability, not the platform as a product.**

The existing engine then stops being an eligibility problem and becomes the entry's single
greatest asset: the agent has a deterministic, test-pinned, provenance-enforced substrate to
act on, which almost no other entrant will have. The platform is the moat; the agent is the
entry.

⚠ Confirm with the organiser that this reading is right. It is the difference between a
valid entry and a disqualified one, and it rests on one sentence.

---

## 2. Category scoring

| Category | Fit | Reasoning |
|---|---|---|
| **Best Business AI Agent** | **Strong — target this** | The category is defined as agents that "enable public- and private-sector organisations to improve workflows, services, decision-making, and customer experience." A project-finance agent for data centre builds is squarely a decision-making agent for organisations. No stretch required. |
| Best Societal AI Agent | Moderate, as supporting narrative | The category names "sustainability" explicitly. The engine already computes PUE, WUE in litres/kWh, water draw and grid carbon intensity wired live through Ember. Data centre power and water siting is a genuine public-interest problem. Not strong enough to lead on, strong enough to carry a section of the pitch. |
| Best Personal AI Agent | No | Nothing about this is personal productivity, health or daily life. |
| Best Youth AI Agent | Ineligible | Requires the lead applicant to be under 21 at registration. |

**Decision: Best Business AI Agent**, with sustainability and infrastructure-resilience as a
secondary thread in the pitch rather than a second entry.

---

## 3. What the judges are actually asking for

The release is explicit that this is not a pure engineering contest:

> "Rather than concentrating solely on technical development, it encourages participants to
> identify priority challenges, develop solutions to address them, evaluate their potential,
> and explore how they could evolve into scalable and sustainable products, services, and
> business models."

Four things are being judged, and only one of them is code:

1. **Problem identification** — is the priority challenge real and worth solving?
2. **The agent itself** — does it work, and is it genuinely agentic?
3. **Measured impact** — did you *test the impact of the solution*, with evidence?
4. **Commercial potential** — can it scale into a venture?

This repository is unusually strong on (3) in the narrow sense — it can prove its own
arithmetic — and weak on (3) in the sense the judges mean, which is impact on a user. There
is no measurement anywhere of time saved, errors avoided, or decisions improved.

---

## 4. The honest gap

**What exists.** A deterministic finance engine (26 modules), 12 stages, 21 regions, a
ten-sheet Excel export with live formulae, an enforced provenance system, a dead-branch
audit, a fuzz harness bounding the error rate at 1 in 30,493, browser audits, and an
`src/agents/` layer — panel, populate, narrative, contest, progress — plus six sub-agent
definitions and one real Claude call in `api/narrative.ts`.

**What that is.** A very well-built deterministic model with an advisory LLM layer on top.

**What the championship asks for.** "Autonomous AI-agent systems integrated into practical
applications designed to meet real user needs and market requirements."

**The gap, stated plainly:**

| Dimension | Today | Needed |
|---|---|---|
| Agency | The user drives every step; the model comments | The agent plans and executes a multi-step task |
| Autonomy | None — no mode, no choice | Two explicit modes, visible from the first screen |
| Duration | Request/response | Long-running work with a visible run timeline |
| Steering | None | Interrupt, redirect, approve, resume |
| Memory | `localStorage` per browser | Durable run state that survives a reload |
| Impact evidence | Zero | Measured, with a baseline |
| Narrative | "A finance model" | "An agent that sizes and defends a data centre deal" |

The provenance discipline is the part to lean on hardest. The release stresses solutions that
"meet real user needs and market requirements" — and the one thing nobody trusts an AI with
is a number a lender will act on. **An agent that physically cannot fabricate a figure, because
every number comes from a deterministic engine with a declared basis, is a differentiated and
defensible pitch.** That is already true of this codebase and needs only to be surfaced.

---

## 5. The two modes, named

The owner's requirement is that both modes are obvious "from the get-go". Proposed naming,
subject to the research now running:

- **Supervised** — the agent proposes, the user approves. Every engine write is a diff the
  user accepts or rejects. Default for a real deal.
- **Autonomous** — the agent runs the whole task to a finished model and reports, stopping
  only at hard gates (an unsourced number, a covenant breach, a missing input it cannot
  derive). Default for exploration and for the demo video.

Both share one loop and one audit trail; the only difference is where the approval gates sit.
That matters for the pitch: it is one architecture with a dial, not two products.

---

## 6. Timeline and deliverables

| | |
|---|---|
| Registration closes | **December 2026** — between 7 and 11 weeks from today |
| Required at submission | AI-agent **prototype**, **pitch deck**, **demo video** |
| Support available | Three introductory Agentic AI workshops; Digital Academy opens in November with four advanced courses, four practical workshops and mentorship |
| Apply | `www.dubaichamberdigital.com/en/create-ai-agents` |
| Prize | AED 550,000 per category winner; one also takes AI Agent of the Year and AED 1,000,000; pool exceeds AED 2.5m |

The December close is the binding constraint on everything in the revamp backlog. Work that
does not show up in the prototype, the deck or the video is work that does not count for the
entry — which does not make it worthless, but it does order the queue.

**Immediate actions, in order:**

1. ⚠ Confirm the eligibility reading in §1 with the organiser. Nothing else matters if this
   is wrong.
2. Register, to get into the Digital Academy and the November workshops.
3. Build the agent (backlog item 1). It is the entry.
4. Instrument impact measurement early — a baseline measured in week one is worth more than
   a better agent measured in week ten.
5. The UI work (items 2, 3, 4, 8) is not cosmetic here: the demo video *is* the UI. Treat it
   as submission-critical rather than polish.

---

## 7. What this analysis could not establish

- The official entry terms and the **judging rubric**. Not read; `dubaichamberdigital.com` is
  blocked. The release says only that a jury applies "predetermined criteria".
- The exact **December date**. The release says "December 2026" without a day.
- Whether the **Oraseya Capital Launchpad** pathway offered to Create Apps finalists carries
  over to this championship. The release attaches it to the Create Apps Championship.
- Whether a **team** is required, or an individual entry is competitive. Team size caps were
  reported elsewhere but do not appear in this text.

To close these, add `dubaichamberdigital.com` and `hamdan.ae` to the environment's allowed
domains: cloud environment menu in the session title bar → Edit → Network access.
