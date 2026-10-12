# Vertical AI agent products in finance, legal and other high-stakes domains — what to clone for a data centre project-finance agent

**Provenance warning, read this first.** In this sandbox `WebFetch` is not merely
proxy-403'd, it is DNS-blocked: every attempt (`www.harvey.ai`, `arxiv.org`,
`www.vals.ai`) returned `getaddrinfo ENOTFOUND`. Therefore **I read zero pages.**
`WebSearch` runs server-side and worked, so every finding below is marked
**[search-summary]** — a figure quoted inside a search-result summary, not a page I
opened. There is no **[read]** claim anywhere in this document, and the absence is
not an oversight. Any number here that will be put in front of a judge or a lender
must be re-verified against the primary page once egress is widened (see Gaps).

A second, compounding caveat: a large share of what search surfaced is vendor
marketing, SEO comparison blogs and aggregator pricing pages. I have labelled
*vendor-stated* vs *third-party estimate* vs *independent* throughout. Several
pricing figures conflict by an order of magnitude and I have reported the conflict
rather than picking a winner.

---

## Q1. For each named company: what the product does, how autonomous it is, and its core interaction model

### Takeaway
Two distinct architectures dominate. **Document-grounded analyst tools** (Hebbia,
Harvey, AlphaSense, Rogo) are *semi-autonomous and artefact-producing*: the human
sets up a structured task, the agent fans out over a document corpus, and the output
is a reviewable artefact with per-cell or per-sentence citations. **Operational agent
platforms** (Sierra, Glean) are *fully autonomous at runtime but constrained at build
time*: the engineering effort goes into declarative guardrails, release gating and
simulation, not into citation UX. For a defensible project-finance model the first
family is the right template and the second family is the right release discipline.

### Cited Findings

**Hebbia (finance / diligence)** — [search-summary]
- Core product is "Matrix", described as a spreadsheet-native interface where rows represent documents and columns represent questions, with AI answers filling the cells — [Dynamic Business](https://dynamicbusiness.com/ai-tools/hebbia-revolutionizes-ai-interface-meet-the-matrix.html); [Hebbia Matrix overview](https://simplifyaitools.com/hebbia/)
- Agents run in parallel to fill every cell, i.e. the unit of autonomy is one cell, not one conversation — [Dynamic Business](https://dynamicbusiness.com/ai-tools/hebbia-revolutionizes-ai-interface-meet-the-matrix.html)
- Matrix is described as decomposing complex financial tasks into smaller, traceable steps, with users able to see the steps behind each result and edit them — [SF Examiner marketplace piece](https://www.sfexaminer.com/marketplace/the-trust-factor-how-hebbia-solved-ais-black-box-problem-for-regulated-industries/article_a68edbc1-2db8-49d0-bdd3-e030ea7274e5.html); [Medium analysis](https://medium.com/@takafumi.endo/hebbias-edge-building-a-system-of-record-for-enterprise-reasoning-1264ab76ec6b)
- Note: the SF Examiner item is explicitly in a "marketplace" (paid/sponsored) section, so treat it as vendor-adjacent, not press.

**Harvey (legal)** — [search-summary]
- Product stack reported as Assistant + Vault + Workflows + a Word add-in; Vault described as secure storage with bulk querying across up to 10,000 files per project — [Agents AI](https://agentsai.fyi/agents/harvey)
- Vault + Workflows + Word is characterised by one reviewer as the M&A diligence stack that justifies the seat price — [Vaquill](https://www.vaquill.ai/blog/harvey-ai-review-honest-assessment)
- Harvey's own benchmark framing describes an end-to-end agentic mode requiring models to use search tools, identify relevant context, and deliver cited responses — [Harvey blog, via search summary](https://www.harvey.ai/blog/introducing-biglaw-bench); [Snorkel](https://snorkel.ai/biglaw-bench-research/)

**Rogo (investment banking)** — [search-summary]
- Runs agentic workflows for pitchbooks, comps, due diligence and financial models, producing institutional-grade Excel models, memos, and slide decks — [Vantaige review](https://vantaige.io/ai-tool/rogo-ai); [SiliconANGLE](https://siliconangle.com/2026/04/29/rogo-raises-160m-speed-financial-analysis-ai-agents/)
- "Felix" agent integrates into email, messaging, spreadsheets, data terminals and executes complex, multi-step workflows end to end, asynchronously — [Rogo news](https://rogo.com/news/the-next-phase-of-ai-transformation-in-finance)
- Acquired Offset, whose agents understand financial models structurally and learn how financial work evolves across assumptions, formulas, and outputs — [PR Newswire](https://www.prnewswire.com/news-releases/rogo-acquires-offset-to-bring-ai-agents-into-financial-workflows-302713749.html)
- Multi-model: fine-tuned OpenAI models plus integrated financial datasets (S&P Global, Crunchbase, FactSet) in the earlier OpenAI case study; funding coverage reports frontier models including GPT 5.5 and Anthropic Opus 4.7 — [OpenAI case study](https://openai.com/index/rogo/); [ZenML LLMOps database](https://www.zenml.io/llmops-database/scaling-financial-research-and-analysis-with-multi-model-llm-architecture); [ffnews](https://ffnews.com/news/rogo-raises-160m-series-d-to-scale-the-agentic-platform-for-finance)

**AlphaSense (market/equity research)** — [search-summary]
- Two-speed interaction model: "Generative Search" for everyday questions in seconds, "Deep Research" as a mode of the same tool that takes 10–30 minutes to think through complex topics — [AlphaSense on X](https://x.com/AlphaSenseInc/status/1934605633447141816); [VentureBeat](https://venturebeat.com/ai/alphasense-launches-its-own-deep-research-for-the-web-and-your-enterprise-files-heres-why-it-matters)
- Deep Research is described as a five-step pipeline: planning, searching and iterating, reasoning, reporting, and reviewing/auditing (citations) — [AlphaSense solutions page](https://www.alpha-sense.com/solutions/generative-ai-in-market-research/)
- Launch announced June 2025 — [VentureBeat](https://venturebeat.com/ai/alphasense-launches-its-own-deep-research-for-the-web-and-your-enterprise-files-heres-why-it-matters)

**Sierra (customer-service agents)** — [search-summary]
- Agent SDK is described as a declarative programming language purpose built for building agents, where developers specify goals and deterministic guardrails that the agent cannot cross (worked example: a 30-day return window) — [Sierra, Agent SDK](https://sierra.ai/product/agent-sdk); [Sierra, Agent Development Life Cycle](https://sierra.ai/blog/agent-development-life-cycle)
- "Supervisors" enforce guardrails, policies, and quality checks, which allows more agency for certain tasks — [Sierra, Constellation of models](https://sierra.ai/blog/constellation-of-models)
- Each agent release is a snapshot covering source code, prompts, and model versions, fitted into version control, release gating, CI/CD and audit — [Sierra, Agent Development Life Cycle](https://sierra.ai/blog/agent-development-life-cycle)
- Agents are abstracted from the underlying LLMs; agents built on Sierra are assembled using 15+ frontier, open-weight, and proprietary models — [Sierra, Constellation of models](https://sierra.ai/blog/constellation-of-models)
- Third-party guide reports simulation/testing, full API call and logic trace inspection, PII masking, and CI/CD via GitHub Actions — [Atlan](https://atlan.com/know/ai-agent/ai-agent-applications/what-is-sierra-ai/)

**Glean (enterprise search → agents)** — [search-summary]
- December 2025 launch of autonomous agents that interpret instructions, make decisions, and adapt as they go, eliminating the need for rigid workflows or low-level scripting — [Glean press release](https://www.glean.com/press/glean-launches-the-work-ai-institute-unveils-autonomous-agents-built-on-glean-enterprise-context-to-operationalize-ai-at-work); [BusinessWire](https://www.businesswire.com/news/home/20251210210198/en/Glean-Launches-the-Work-AI-Institute-Unveils-Autonomous-Agents-Built-on-Glean-Enterprise-Context-to-Operationalize-AI-at-Work)
- Agent builder "auto mode": describe the goal in plain English, set allowed knowledge sources and actions — [Glean press release](https://www.glean.com/press/glean-makes-horizontal-ai-agents-for-enterprises-expands-work-ai-with-glean-agents)
- 100+ built-in actions dynamically selected and sequenced based on enterprise context across Salesforce, Jira, Confluence, GitHub — [Reworked](https://www.reworked.co/knowledge-findability/glean-introduces-autonomous-enterprise-agents-and-work-ai-institute/)
- Governance: departmental moderators can restrict which individuals and departments may create agents with specific actions; at launch autonomous agents were in beta while moderators and action-level controls were GA — [Glean press release](https://www.glean.com/press/glean-launches-the-work-ai-institute-unveils-autonomous-agents-built-on-glean-enterprise-context-to-operationalize-ai-at-work)
- Competitor critique: Glean's execution layer relies on search and retrieval rather than a native action-first memory structure — [Dust (competitor)](https://dust.tt/blog/glean-agents)

### Inferences
- Nobody in this set ships a fully autonomous, unsupervised professional agent. The autonomy is bounded either by a reviewable artefact (grid, memo, workbook) or by declarative guardrails plus release gating. A data centre finance agent should claim bounded autonomy, not full autonomy, and should make the boundary visible.
- The successful interaction models are all *structured-task* rather than *chat*. Hebbia's grid, AlphaSense's two-speed search/deep-research split, and Sierra's declarative goal+guardrail file are three different escapes from the chat box.
- Sierra's "release snapshot = code + prompts + model versions" is directly transplantable to a finance model: a priced scenario should be reproducible from a pinned snapshot of engine code, constants and model versions. This is the same instinct as this repo's content-hash keying of fuzz campaigns.

### Gaps
- No page read for any of the above, so no confirmation of current (Oct 2026) feature availability. Glean's autonomous agents were beta at the Dec 2025 launch and I could not confirm GA status.
- Could not confirm Hebbia's own documentation exists publicly; search surfaced no Hebbia docs site and no reference to any "ISD" architecture term I probed for.

---

## Q2. Hebbia's "Matrix": what it is, why users rate it, and the generalisable pattern

### Takeaway
Matrix is a spreadsheet whose cells are agent runs: documents on the rows, questions
on the columns, a cited answer in each cell. Users rate it because it makes an
agent's output *checkable in parallel at a glance* — you scan a column for outliers
rather than reading a prose memo — and because every cell hyperlinks to the exact
source span. The generalisable pattern is: **decompose the task into an addressable
grid, run one agent per cell, and make every cell independently auditable and
independently re-runnable.**

### Cited Findings [all search-summary]
- Rows = documents, columns = questions, cells = agent outputs, with inline citations — [Dynamic Business](https://dynamicbusiness.com/ai-tools/hebbia-revolutionizes-ai-interface-meet-the-matrix.html)
- Familiarity is cited as the adoption driver: analysts already work this way, so the learning curve is short — [Hebbia Matrix overview](https://simplifyaitools.com/hebbia/); [datastudios](https://www.datastudios.org/post/hebbia-ai-document-research-for-finance-matrix-workflows-and-pricing)
- G2 reviewer quoted as valuing side-by-side citations directly linked back to the exact source page, saving hours of manual Ctrl+F searching — [G2 Hebbia reviews](https://www.g2.com/products/hebbia/reviews)
- Hover over any AI-generated answer to see the exact highlight in the original document — [Medium analysis](https://medium.com/@takafumi.endo/hebbias-edge-building-a-system-of-record-for-enterprise-reasoning-1264ab76ec6b)
- Each cell answer described as linked to the governing paragraph — [Cuckoo Network deep dive](https://cuckoo.network/blog/2025/06/07/hebbia)
- Users build workflows and share them with colleagues, accumulating reusable analysis templates — [datastudios](https://www.datastudios.org/post/hebbia-ai-document-research-for-finance-matrix-workflows-and-pricing)
- Compliance framing: citations help compliance teams demonstrate due diligence and maintain audit trails — [Blockchain.News](https://blockchain.news/news/hebbia-ai-matrix-financial-due-diligence)
- Stated weaknesses: extra capability makes it less intuitive for new users; pricing undisclosed and enterprise-only sales motion — [G2 pros and cons](https://www.g2.com/products/hebbia-ai-2026-02-24/reviews?qs=pros-and-cons)
- Critical review: citations make verification faster, but they do not remove the need for it, and ambiguous prompts produce inconsistent extractions across rows — [Cuckoo Network](https://cuckoo.network/blog/2025/06/07/hebbia)

### Inferences
- The grid works because it gives the reviewer a **denominator and a comparison set**. A column of 21 answers makes one wrong answer visually obvious; the same 21 answers in prose do not. This is structurally the same argument as this repo's rule that a rate must print what it divided by.
- Direct transplant for a data centre finance agent: **regions (or scenarios, or equipment selections) on the rows; reference values on the columns; each cell carries its basis badge (`published` / `derived` / `estimated`), its citation and its derivation.** The provenance audit this repo already runs is effectively the grid's contents; the missing piece is rendering it as a reviewable matrix rather than a CLI pass/fail. That single UI change converts an internal audit into the product's trust surface.
- The "ambiguous prompts produce inconsistent extractions across rows" failure is exactly the duplicate-quantity divergence failure mode described in this repo's CLAUDE.md (designDryBulbC vs climate.cooling04C disagreeing for 17 of 21 regions). A grid makes that class of defect visible; it does not prevent it. Guard with a single source of truth per quantity *and* show the grid.

### Gaps
- No Hebbia primary documentation or engineering blog reached, so the actual execution architecture behind cell fan-out (caching, dependency between cells, re-run semantics) is unverified. Whether Matrix supports cell-level dependency (one cell's output feeding another, as a spreadsheet formula would) is unknown and would be worth confirming, because a finance model needs exactly that.

---

## Q3. How these products handle financial modelling and spreadsheets; anything that builds or audits a model agentically; accuracy claims

### Takeaway
Agentic Excel modelling is real and crowded as of late 2026, and there is one
genuinely independent public leaderboard (Vals AI's Excel Modeling Benchmark).
Published scores are mediocre in absolute terms — the best reported EMB score is
roughly three-quarters, and the academic financial-research benchmark puts the best
systems under 60% rubric score. **Nobody has solved agentic financial modelling to
a standard a lender would accept unreviewed**, which is the commercial opening for a
product whose selling point is defensibility rather than speed.

### Cited Findings [all search-summary]

**Independent-ish benchmark**
- Vals AI runs an Excel Modeling Benchmark testing whether AI agents can generate complex Excel financial models typical in Investment Banking and Private Equity. As of 7 October 2026 its leaderboard is reported as Claude Fable 5.1 first at 76.67%, Claude Opus 5.5 at 75.94%, Claude Sonnet 5.5 at 75.71% — [Vals AI EMB](https://www.vals.ai/benchmarks/emb). **Caveat: the search summary itself flagged it could not verify those model names, and I could not open the page. Treat the three decimal-place figures as unconfirmed.**

**Vendor and vendor-linked benchmarks**
- Rogo's "Big Finance Bench": 928 questions written by ex-finance practitioners, scored against more than 15,000 rubric criteria, across ten frontier models — [Rogo](https://rogo.ai/news/introducing-the-big-finance-benchmark); [Rogo on X](https://x.com/RogoAI/status/2059743405203480888)
- Rogo reports rubric scores exceed final-answer accuracy by roughly 16 percentage points, and that no model leads across the dataset — each excels in a different class of financial work — [Rogo](https://rogo.ai/news/introducing-the-big-finance-benchmark); [benchmarklist](https://benchmarklist.com/benchmarks/rogo_big_finance_benchmark/)
- The academic write-up, BigFinanceBench, reports best systems remain below 60% rubric score and below 45% final-answer accuracy. Rogo's team is credited on the paper, so this is vendor-linked, not independent — [arXiv 2606.03829](https://arxiv.org/html/2606.03829v1)
- F2 (competitor) self-reports 95.25% on SpreadsheetBench Verified — a different benchmark, self-reported, not comparable to EMB — [F2 blog](https://f2.ai/blog/f2-vs-rogo-buy-side-vs-sell-side-ai-comparison)
- One review states Rogo's public materials do not publish benchmark accuracy figures for spreadsheet edits — [Consultance](https://consultance.ai/blog/rogo-for-excel-in-private-equity-2026)

**Spreadsheet agents with provenance affordances** (all claims vendor-adjacent)
- DataSnipper Excel Agents: validation, recalculation, reconciliation inside Excel, with every result traceable back to the originating document and location — [DataSnipper](https://www.datasnipper.com/resources/best-excel-ai-agents-tools-audit-finance)
- V7 Go: returns a citation showing exactly which page, paragraph, and sentence the number came from — [V7 Labs](https://www.v7labs.com/blog/best-ai-for-excel)
- Endex: Excel-native analyst for DCFs and three-statement models, traces cell logic, offers citation trails; drawbacks listed as enterprise focus, opaque pricing, learning curve — [V7 Labs](https://www.v7labs.com/blog/best-ai-for-excel)
- Shortcut: builds DCF and LBO models from prompts using a multi-agent plan, execute, and verify loop; web app and Excel plugin — [V7 Labs](https://www.v7labs.com/blog/best-ai-for-excel)
- Apers XL-2 (real estate underwriting): generates a formula-driven workbook in which every assumption is traced to a source document — [Apers](https://apers.app/post/excel-best-ai-for-excel-financial-modeling-compared-2026)
- ModelMonkey: Google Sheets sidebar that audits for hardcoded values and debt-schedule inconsistencies — [ModelMonkey](https://modelmonkey.io/blog/ai-assistant-financial-spreadsheets)
- Claude in Excel used for model audit, described as giving cell-level citations showing exactly where the numbers come from (blog description, not a spec); an `audit-xls` skill is published whose model-scope mode covers financial-model integrity checks (BS balance, cash tie-out, roll-forwards, logic sanity) — [the-ai-corner](https://www.the-ai-corner.com/p/claude-excel-spreadsheets); [explainx skill listing](https://explainx.ai/skills/anthropics/financial-services-plugins/audit-xls)
- Rogo's Offset acquisition is specifically about model *maintenance*: agents that understand financial models structurally and track how assumptions, formulas, and outputs evolve — [PR Newswire](https://www.prnewswire.com/news-releases/rogo-acquires-offset-to-bring-ai-agents-into-financial-workflows-302713749.html)

### Inferences
- The market has converged on three distinct jobs, and they are separable products: **build** the model (Shortcut, Rogo, Apers), **audit** an existing model (DataSnipper, ModelMonkey, audit-xls), and **maintain/update** a model as reality changes (Offset/Rogo). A data centre project-finance agent is unusual in needing all three, because the engine is the model — a rebuild is cheap, so "audit" becomes a continuous property rather than a separate pass.
- `ModelMonkey`'s audit targets — hardcoded values and debt-schedule inconsistencies — and the `audit-xls` integrity checks are a ready-made checklist for the finance side of this repo's own provenance audit. "Hardcoded value" is the spreadsheet world's name for exactly what CLAUDE.md calls a round number confession.
- The honest headline number for this space is "best public systems are at ~76% on Excel modelling and under 45% final-answer accuracy on financial research". A product that positions on *defensibility and provenance* rather than on *accuracy* is positioning against a real, published weakness, not an imagined one. That is a stronger commercial story than claiming a better accuracy number nobody can verify.

### Gaps
- Could not open the Vals EMB page, so the task design, scoring rubric and whether partial credit is given are unknown. The leaderboard model names could not be cross-checked and may be garbled in the summary.
- No independent head-to-head of Rogo vs any competitor on spreadsheet accuracy exists in what I found. Rogo is absent from the Vals EMB results reported.
- Found nothing on "Arc" or Bain-built financial-modelling AI despite probing for it.

---

## Q4. What these companies publish about accuracy, evaluation and benchmarks; is any of it independently verified?

### Takeaway
The pattern is striking and worth copying: **serious vertical agent companies publish
their own benchmark, built by domain practitioners, with a rubric, and they publish
scores that are not flattering.** Harvey (BigLaw Bench), Rogo (Big Finance Bench) and
Sierra (τ-bench) each did this. Almost none of it is independently verified; the
closest to independence are Snorkel's co-authorship with Harvey, the Vals AI
leaderboard, and arXiv publication — and the arXiv financial one has vendor authors.

### Cited Findings [all search-summary]
- Harvey introduced BigLaw Bench in August 2024 as a public-facing version of its internal evaluation dataset; tasks reported as derived from time entries representing billable legal work performed by lawyers — [Harvey blog](https://www.harvey.ai/blog/introducing-biglaw-bench); [GM-RKB summary](https://www.gabormelli.com/RKB/BigLaw_Bench)
- "BLB: Research" built with data partner Snorkel AI; described by Harvey as its first end-to-end benchmark requiring models to use search tools, identify relevant context, and deliver cited responses — [Snorkel](https://snorkel.ai/biglaw-bench-research/); [Blockchain.news](https://blockchain.news/news/harvey-ai-biglaw-bench-research-legal-ai-benchmark)
- Harvey reports a usefulness threshold: answers become unhelpful once a model completes less than 60% of the required task criteria, while slightly-off analysis with good citations still gives a research head start — [Snorkel](https://snorkel.ai/biglaw-bench-research/)
- Harvey reported expanding BLB more than fivefold — [TipRanks](https://www.tipranks.com/news/private-companies/harvey-expands-biglaw-bench-framework-to-deepen-legal-ai-benchmarking)
- Conflicting reported BLB scores: Gemini 2.5 Pro Preview at 85.02%; Claude Opus 4.6 at a record 90.2%; GPT-5 reported as topping the eval in Aug 2025 — [Artificial Lawyer](https://www.artificiallawyer.com/2025/08/08/gpt-5-tops-harveys-biglaw-bench-eval/); [mlq.ai](https://mlq.ai/news/harvey-integrates-claude-opus-46-achieving-record-scores-on-legal-reasoning-benchmarks/). These are vendor-published or secondary and are not mutually consistent as to sub-benchmark.
- Sierra publishes τ-bench; the τ-voice variant covers 278 grounded customer-service tasks across retail, airline and telecom; Sierra-Research reportedly marks the original retail and airline tasks as historical/superseded and recommends τ³-bench for new work — [Sierra τ-bench](https://sierra.ai/blog/tau-bench-shaping-development-evaluation-agents); [arXiv 2605.25632](https://arxiv.org/pdf/2605.25632)
- Rogo's Big Finance Bench: 928 practitioner-written questions, 15,000+ rubric criteria, ten frontier models — [Rogo](https://rogo.ai/news/introducing-the-big-finance-benchmark)
- AlphaSense's accuracy claims are essentially absent; its public material is marketing, with a CNBC Disruptor 50 top-ten placement used as the trust proxy — [AlphaSense press release](https://www.alpha-sense.com/press-releases/alphasense-ranks-in-the-top-10-of-the-2025-cnbc-disruptor-50-list-highlighting-value-of-trusted-generative-ai-for-business-workflows)

### Inferences
- **The copyable move is a named, practitioner-authored, rubric-scored benchmark that the company publishes and loses on.** Harvey publishing a 60% usefulness threshold, and BigFinanceBench reporting sub-45% final-answer accuracy, both buy credibility precisely by being unflattering. A data centre finance agent's equivalent is a backtest against published project costs and tariffs with the misses shown — which is already task #6 in this repo's list.
- Sierra's deprecation of its own superseded benchmark tasks is the mature version of the same discipline and matches this repo's rule that an engine change resets the fuzz population. Both are saying: a benchmark result is keyed to a version, and a stale result is not a result.
- The conflicting BLB numbers (85.02% vs 90.2%) across secondary outlets are a live demonstration of why vendor-stated accuracy figures should never be repeated without the sub-benchmark, the date and the harness version. Apply the same rule to our own numbers.

### Gaps
- No page read, so I cannot confirm BLB's scoring methodology, whether scoring is human or model-judged, or whether any third party has reproduced any score. The Harvey blog remains the single most valuable unread source.
- No independent audit or reproduction of any vendor benchmark surfaced. I found no equivalent of a regulator or academic consortium certifying any of these claims.

---

## Q5. How they earn professional trust: citations, source linking, human review, audit logs, "show your work"

### Takeaway
There are five recurring affordances, and they are remarkably consistent across legal,
finance and research: (1) citation to the narrowest possible span, (2) hover/click to
the highlighted source in situ, (3) visible decomposition of the agent's steps, (4)
preserved human overrides with attribution and timestamp, and (5) versioned,
auditable releases. Items 4 and 5 are weaker in the document-analyst tools and
strongest in Sierra; items 1–3 are the reverse.

### Cited Findings [all search-summary]
- **Narrowest-span citation.** AlphaSense: answers link to the exact snippet of text it came from, traceable to specific sentences — [AlphaSense product article](https://www.alpha-sense.com/resources/product-articles/what-is-alphasense/). V7 Go: page, paragraph and sentence — [V7 Labs](https://www.v7labs.com/blog/best-ai-for-excel). Hebbia: linked to the governing paragraph — [Cuckoo Network](https://cuckoo.network/blog/2025/06/07/hebbia)
- **Hover to highlight in the original.** Hebbia described as letting users hover over any answer to see the exact highlight in the original document — [Medium](https://medium.com/@takafumi.endo/hebbias-edge-building-a-system-of-record-for-enterprise-reasoning-1264ab76ec6b)
- **Visible decomposition / editable steps.** Users can see the steps behind each result and edit them — [SF Examiner marketplace](https://www.sfexaminer.com/marketplace/the-trust-factor-how-hebbia-solved-ais-black-box-problem-for-regulated-industries/article_a68edbc1-2db8-49d0-bdd3-e030ea7274e5.html)
- **Review as an explicit pipeline stage.** AlphaSense's Deep Research names "reviewing/auditing (citations)" as the fifth step of five — [AlphaSense](https://www.alpha-sense.com/solutions/generative-ai-in-market-research/)
- **Overrides preserved with attribution.** A commercial-lending buyer's guide lists what lenders should require: source-page citations behind every extracted number, preserved overrides with attribution and timestamp, documented model-change communication, retained per-file record — [Aloan guide (vendor-influenced)](https://aloan.ai/guides/ai-agents-commercial-lending-workflows)
- **Release-level auditability.** Sierra: release snapshot of source code, prompts and model versions, with release gating and audit in the SDLC — [Sierra](https://sierra.ai/blog/agent-development-life-cycle); full API call and logic trace inspection reported third-party — [Atlan](https://atlan.com/know/ai-agent/ai-agent-applications/what-is-sierra-ai/)
- **Permissioned autonomy as governance.** Glean: departmental moderators restricting who may build agents with which actions — [Glean press release](https://www.glean.com/press/glean-launches-the-work-ai-institute-unveils-autonomous-agents-built-on-glean-enterprise-context-to-operationalize-ai-at-work)
- **Auditability as the headline feature in an adjacent domain.** Built's AI Draw Agent for construction lending: automates draw reviews with complete auditability and control, giving lenders a continuous view of outstanding risk, funding velocity, and compliance status across every active project — [Built](https://getbuilt.com/blog/agentic-ai-in-lending/)
- **Regulatory tailwind.** One source states the EU AI Act's high-risk-system obligations became fully enforceable on 2 August 2026, which would push lenders toward explainability and audit tooling — [thestartupdigests (low-confidence source)](https://thestartupdigests.substack.com/p/ai-agents-are-already-signing-off). Flagged as unverified; the date and scope need checking against the Act itself before anyone repeats it.
- **The honest counterpoint.** Citations make verification faster, but they do not remove the need for it — [Cuckoo Network](https://cuckoo.network/blog/2025/06/07/hebbia)

### Inferences
- The strongest competitive position available to a data centre finance agent is the union of the two halves nobody has joined: **Hebbia-grade per-number citation UX plus Sierra-grade versioned release auditability.** A lender does not only want to click a number and see its source; they want to know that the scenario they approved last week can be reproduced bit-for-bit.
- This repo's existing three-basis taxonomy (`published` / `derived` / `estimated`) is *stronger than anything the market publishes*, because it discloses the absence of a source as a first-class state. Every product above shows a citation when it has one; none of them appears to have a visible, counted "this number is a guess" state. That is a differentiator and should be surfaced in the UI, not hidden in a CLI audit — a visible estimated-count that falls over time is precisely the "show your work" affordance lenders reward.
- The `null`-not-zero rule in CLAUDE.md ("a missing measurement is not a measurement of zero") is the same insight as the citation-span rule, applied to inputs instead of outputs. No competitor found publicises this. It is worth making explicit in the product narrative.

### Gaps
- Could not verify any audit-log implementation detail for Hebbia, Harvey, Rogo or AlphaSense. Whether any of them retain an immutable record of which human approved which AI-produced number is unknown.
- The EU AI Act date and applicability claim comes from one weak source and must not be repeated without checking the primary legislation.

---

## Q6. Pricing and go-to-market shape, as evidence of what the market values

### Takeaway
Every company in this set is enterprise-sales, no public list price, with high
five- to six-figure annual entry points — and the two newest pricing innovations run
in opposite directions: Sierra charges per successful *outcome*, Glean charges per
agent *run* consumed. The market is paying for defensible professional judgement at
roughly the cost of a junior professional, which is strong evidence that a
project-finance agent should be priced per deal or per model, not per seat.

### Cited Findings [all search-summary — pricing figures are third-party estimates, none company-confirmed]
- **Harvey:** no published pricing. Most-repeated figure is roughly $1,200 per seat, with a LexisNexis-bundled seat near $2,400 — [eesel](https://www.eesel.ai/blog/harvey-ai-pricing); [Francis Okafor](https://www.francisokafor.com/tools/harvey). **Caution: sources disagree on whether $1,200 is per month or per year — the eesel summary reads "per user per month" while other write-ups frame ~$1,200/seat annually.** Reported seat minimums of 20–25 on 12-month contracts, giving an entry point reported at roughly $288K–$360K/yr — [Contracko](https://contracko.com/clm-comparisons/legora-vs-harvey-ai); [Claude for Lawyers](https://claudeforlawyers.com/blog/harvey-ai-pricing). A pay-as-you-go credit plan is reported to exist — [Vaquill](https://www.vaquill.ai/blog/harvey-legora-cocounsel-pricing-reality). One aggregator explicitly declines to repeat the per-seat numbers because they conflict and trace to no primary source — [Agents AI](https://agentsai.fyi/agents/harvey)
- **Harvey ARR:** conflicting — one report says $50M to roughly $300M in 18 months — [eesel](https://www.eesel.ai/blog/harvey-ai-pricing); another, tied to an $11B Series D valuation, says roughly $100M+ — [AI Vortex](https://www.aivortex.io/legal/compare/harvey-pricing-2026/). Neither company-confirmed.
- **Hebbia:** pricing undisclosed, enterprise-only sales motion, called out by reviewers as a barrier for small teams — [G2 pros and cons](https://www.g2.com/products/hebbia-ai-2026-02-24/reviews?qs=pros-and-cons)
- **Rogo:** $160M Series D led by Kleiner Perkins, April 2026, valuation reported at approximately $2 billion (coverage differs) — [SiliconANGLE](https://siliconangle.com/2026/04/29/rogo-raises-160m-speed-financial-analysis-ai-agents/); [ffnews](https://ffnews.com/news/rogo-raises-160m-series-d-to-scale-the-agentic-platform-for-finance); [TAMradar](https://www.tamradar.com/funding-rounds/rogo-series-d-160m). Reported adoption: more than 35,000 financial professionals at 250+ institutions using it daily as of May 2026 — [Vantaige](https://vantaige.io/ai-tool/rogo-ai) (vendor-derived review, unverified)
- **AlphaSense:** custom-quoted across five paid tiers; one aggregator range of $10,000–$100,000 per user per year; another puts average enterprise spend at $123,760/yr; free trial, no free plan — [Costbench](https://costbench.com/software/financial-data-terminals/alphasense/); [Spendhound](https://www.spendhound.com/marketplace/alphasense-pricing); [G2 pricing](https://www.g2.com/products/alphasense/pricing)
- **Glean:** no published price; reported deployments from about $25–$48/seat/month up to $50–75+/user/month with a ~100-seat minimum; Enterprise Flex introduces usage-based pricing where agent runs consume FlexCredits based on connectors searched, steps taken, memory, tools used, and models selected — [gosearch](https://www.gosearch.ai/blog/glean-pricing-explained/); [gosearch FAQ](https://www.gosearch.ai/faqs/glean-enterprise-search-pricing-explained-costs-tiers-hidden-fees-gosearch-comparison/); [getmacha](https://www.getmacha.com/blog/glean-ai-complete-guide). Glean valuation cited at $7.2B in one commentary — [Epicenter](https://www.epicenter.to/p/how-to-build-an-ai-agent-company)
- **Sierra:** outcome-based pricing, rate negotiated individually and not published; Sierra's own post quoted as "If the conversation is unresolved, in most cases, there's no charge." Third-party estimates of ~$1–$2.50 per successful outcome and annual contracts of approximately $150,000 or more, all unconfirmed — [Sierra, via cloudtalk](https://www.cloudtalk.io/blog/sierra-ai-pricing/); [eesel](https://www.eesel.ai/blog/sierra-ai-pricing); [fin.ai](https://fin.ai/learn/sierra-ai-pricing)

### Inferences
- Not one of these seven publishes a price. The GTM shape is uniform: design-partner land, enterprise contract, expand by workflow. For a championship judged on commercial potential, the defensible claim is a *per-model* or *per-deal* price anchored to the cost of the human work replaced (a feasibility study or a lender's model review), not a SaaS seat.
- Sierra's "no charge if unresolved" is the most aggressive trust signal in the set, and it is only possible because resolution is objectively measurable. A finance agent's analogue would be charging only when the model passes a defensible-provenance gate — e.g. zero `estimated` values in the critical path, or a lender sign-off. That is a commercially bold, and structurally honest, positioning that follows directly from this repo's provenance audit.
- Glean's FlexCredits metering by *steps taken and connectors searched* shows the market now accepts paying for agent compute transparently. That makes a "deep research" mode with a visible cost and a visible runtime (AlphaSense's 10–30 minutes) commercially legible rather than alarming.

### Gaps
- Every price above is a third-party estimate. No vendor price list was reached. The Harvey $1,200 per-month-vs-per-year ambiguity is unresolved and should not be presented either way without a primary source.
- Hebbia's valuation, ARR and funding were not surfaced in my searches.

---

## Q7. Anything in the data centre, infrastructure or project-finance space using agents?

### Takeaway
**No mature, off-the-shelf AI agent performs data centre engineering feasibility or
project-finance modelling end to end.** The space contains (a) research prototypes,
(b) static Excel templates, (c) operations/DCIM tools, and (d) construction-lending
draw automation. The adjacent-domain product that most resembles the target is
Built's AI Draw Agent for real estate construction lending. This is the clearest
white-space finding in the whole research task.

### Cited Findings [all search-summary]
- Search for an AI agent doing data centre engineering feasibility end to end returned no shipping product; the strongest signals were research prototypes and operations-focused vendor tools — synthesis of [aimultiple data centre automation tools](https://aimultiple.com/data-center-automation-tools); [Nlyte](https://www.nlyte.com/blog/ai-powered-data-center-operations-and-optimization/)
- Closest research analogue: a "Fusion Intelligence" paper proposing a GenAI agent that turns natural-language requirements into a structured template plus a physics-based agent that simulates and tunes the design, motivated by the claim that traditional AIDC design is a multi-step, iterative process that can take weeks — [arXiv 2505.19409](https://arxiv.org/pdf/2505.19409)
- NetArena benchmarks LLM agents on data centre capacity planning, including adding switches and ports to a simulated topology of about 5,500 nodes — benchmarking, not a product — [arXiv 2506.03231](https://arxiv.org/pdf/2506.03231)
- A 2026 "Agentic Automation Canvas" paper offers a structured framework for designing, governing, and documenting agentic automation projects, addressing the gap between user expectations and technical feasibility — not data centre specific — [arXiv 2602.15090](https://arxiv.org/pdf/2602.15090)
- Commercial DCIM: Nlyte offers simulation and what-if analysis for new hardware before physical changes, checking power, cooling and space capacity — [Nlyte](https://www.nlyte.com/blog/ai-powered-data-center-operations-and-optimization/)
- Closest financing analogue: Built's AI Draw Agent applies agentic logic to automate draw reviews with complete auditability and control — [Built](https://getbuilt.com/blog/agentic-ai-in-lending/)
- The modelling itself is currently served by static Excel templates: 15-year cash flows with construction and refinancing debt schedules, reporting project IRR, equity IRR, CFADS, DSCR and LLCR, with sensitivities on GPU utilisation, pricing, PUE and power cost — [Eloquens](https://www.eloquens.com/tool/rLJZhkbl/noureddine-harzoune/ai-gpu-data-center-investment-model-15-year-project-finance-returns-analysis); [Adventures in CRE](https://www.adventuresincre.com/data-center-development-model/)
- Modelling convention worth matching: the core revenue metric should be IT load in kW rather than floor area, with capex also expressed per kW — [Adventures in CRE](https://www.adventuresincre.com/data-center-development-model/)
- Lender sizing convention: construction debt sized to loan-to-cost and a stabilised DSCR; multi-tenant colocation carries more lease-up risk than hyperscale leases backed by investment-grade tenants — [AI Consulting Network](https://www.theaiconsultingnetwork.com/blog/ai-data-center-financing-capital-stack-modeling-2026) (blog, unverified)
- Financing structure context: J.P. Morgan describes two main debt routes — corporate balance-sheet debt and project-level debt — and flags power availability, supply chains and permitting as the factors that stretch schedules and reshape terms — [J.P. Morgan](https://www.jpmorgan.com/insights/banking/capital-markets/financing-ai-infrastructure-data-centers)
- Market scale, for GTM framing only, and note the methodologies are not comparable: J.P. Morgan puts 2026 capex for the five largest US hyperscalers at $697 billion — [J.P. Morgan](https://www.jpmorgan.com/insights/banking/capital-markets/financing-ai-infrastructure-data-centers); Goldman Sachs' baseline implies about $765 billion of annual AI capex in 2026 rising to $1.6 trillion by 2031 — [Goldman Sachs](https://www.goldmansachs.com/insights/articles/tracking-trillions-the-assumptions-shaping-scale-of-the-ai-build-out); PwC's central case is around $31.6 trillion of data centre capex through 2050 within a range of roughly $22–50 trillion — [PwC](https://www.pwc.com/gx/en/1/services/consulting/technology/data-centre-outlook.html)
- Capex benchmark for sanity-checking only: roughly $900 million to $1.5 billion for a 100 MW hyperscale facility including land, building and power and cooling plant — [Alpha-Matica](https://www.alpha-matica.com/post/deconstructing-the-data-center-a-look-at-the-cost-structure-1) (blog; **do not use as a `published` basis without the primary source**)

### Inferences
- The white space is specific and defensible: the engineering feasibility layer and the finance layer exist as separate artefacts today — a consultant's study and a banker's spreadsheet — and nothing joins them agentically. A product that configures the technical architecture *and* prices it *and* carries provenance through both is not competing with an incumbent; it is creating the category. The championship story writes itself.
- The Fusion Intelligence paper's two-agent split (language agent for requirements, physics agent for simulation and tuning) independently validates this repo's "physics before correlation" rule. It is a research proposal, which means the architecture is unoccupied commercially.
- The metric conventions found — kW as the revenue denominator, capex per kW, IRR/equity IRR/CFADS/DSCR/LLCR as the output set — are what a lender expects to see. If the engine does not print all of CFADS, DSCR and LLCR, it will read as an engineering model wearing a finance hat. Worth checking against the current engine outputs.

### Gaps
- I found no startup positioned specifically on project-finance model audit, despite a targeted search. It is possible one exists under terminology I did not hit (e.g. "model review", "lender model audit", "financial model assurance"). Worth one more search pass with those exact phrases.
- The arXiv papers were not read, only summarised by search. Their actual results, and whether the Fusion Intelligence pipeline was evaluated at all, are unknown.

---

## Q8. Which single product is the best architectural template? Reasoned recommendation

### Takeaway
**Clone Hebbia's Matrix as the interaction model, and Sierra's Agent Development Life
Cycle as the engineering model.** If forced to name one, it is **Hebbia** — because
the hardest problem in this product is not generating the model, it is making every
number in it checkable at a glance by an engineer and a lender at the same time, and
the grid is the only interaction model in the surveyed set that solves that. Sierra
is the necessary second half and should not be dropped.

### Cited Findings (restating the load-bearing evidence) [all search-summary]
- Matrix's grid makes agent output checkable in parallel with per-cell citation to the governing paragraph, and analysts adopt it because they already work this way — [Dynamic Business](https://dynamicbusiness.com/ai-tools/hebbia-revolutionizes-ai-interface-meet-the-matrix.html); [Cuckoo Network](https://cuckoo.network/blog/2025/06/07/hebbia); [G2](https://www.g2.com/products/hebbia/reviews)
- Sierra's release snapshot covers source code, prompts, and model versions within version control, release gating, CI/CD and audit — [Sierra](https://sierra.ai/blog/agent-development-life-cycle)
- Sierra's declarative goals with deterministic guardrails the agent cannot cross — [Sierra Agent SDK](https://sierra.ai/product/agent-sdk)
- Harvey's practice of publishing a practitioner-authored rubric benchmark including an unflattering usefulness threshold — [Snorkel](https://snorkel.ai/biglaw-bench-research/)
- AlphaSense's two-speed fast-search / 10–30-minute deep-research split with auditing as a named pipeline stage — [AlphaSense](https://www.alpha-sense.com/solutions/generative-ai-in-market-research/)
- Rogo/Offset's framing of models as structures that evolve across assumptions, formulas, and outputs — [PR Newswire](https://www.prnewswire.com/news-releases/rogo-acquires-offset-to-bring-ai-agents-into-financial-workflows-302713749.html)

### Inferences — the recommended composite, in priority order
1. **From Hebbia: the grid as the primary surface.** Rows = regions or scenarios or equipment selections. Columns = the reference values and derived outputs. Each cell shows the value, a basis badge (`published` / `derived` / `estimated`), and click-through to the citation or the hand-checkable derivation. Each cell is independently re-runnable. This turns `npm run audit:provenance` from a CI gate into the product's main screen, and it is the single highest-leverage change available.
2. **From Sierra: versioned releases and declarative guardrails.** Every priced scenario is reproducible from a pinned snapshot of engine code, constants and model versions — the discipline this repo already applies to fuzz campaign hashing, extended to published outputs. Guardrails become hard physical and covenant constraints the agent may not cross (ASHRAE envelope limits, DSCR floors), expressed declaratively rather than hoped for in a prompt.
3. **From Harvey: publish your own unflattering benchmark.** A backtest against published project costs, tariffs and design conditions, with a stated pass threshold and the misses shown, scored by rubric. Given the public state of the art (~76% on Excel modelling, sub-45% final-answer accuracy on financial research), an honest score is competitive.
4. **From AlphaSense: the two-speed split.** A fast interactive mode and an explicit long-running deep mode with a visible runtime and a named review/audit stage. It sets expectations and makes the agent's cost legible.
5. **From Rogo/Offset: treat the model as a living structure.** Re-derivation when a tariff, grid intensity or rack specification moves — which the existing live Ember wiring already prefigures.
6. **Do not clone Glean.** Its value is horizontal retrieval across many enterprise systems and permissioned agent sprawl; neither is the bottleneck here, and its own competitors' critique is that retrieval is the wrong execution layer for action-taking work.

### Why Hebbia over Rogo, despite Rogo being nearer the domain
- Rogo is the closer *domain* fit (it builds Excel models for bankers) but the weaker *architectural* template: coverage found no published spreadsheet-accuracy benchmark from Rogo and one review states its public materials do not publish benchmark accuracy figures for spreadsheet edits — [Consultance](https://consultance.ai/blog/rogo-for-excel-in-private-equity-2026). Its interaction model is also Excel-and-chat, which inherits the spreadsheet's core weakness: a wrong number looks exactly like a right one.
- Hebbia's grid does the opposite: it makes the *distribution* of answers visible, which is how the duplicate-design-day defect described in this repo's CLAUDE.md would have been caught by eye in seconds rather than by a guard that compared one copy against itself.

### Gaps in the recommendation
- The recommendation rests on search summaries only. Before it is presented as researched fact, the Hebbia product page, the Sierra Agent Development Life Cycle post and the Harvey BigLaw Bench post should each be read directly. All three were DNS-blocked here.
- Whether Matrix supports inter-cell dependency (one cell feeding another, as a spreadsheet formula would) is unknown and materially affects how closely the pattern can be copied for a model with a calculation chain.

---

## Overall gaps and remedies

- **Zero pages read.** `WebFetch` DNS resolution fails for all hosts in this sandbox. Remedy: widen network access for the environment (cloud environment menu in the session title bar → Edit → broader access level or add hosts) for at minimum `www.harvey.ai`, `www.hebbia.com`, `sierra.ai`, `rogo.ai`, `www.vals.ai`, `arxiv.org`, `www.alpha-sense.com`, `www.glean.com`. Access levels documented at https://code.claude.com/docs/en/claude-code-on-the-web
- **No independently verified accuracy figure exists for any product in this survey.** The nearest to independent is the Vals AI EMB leaderboard, which I could not open and whose reported model names the search itself could not verify.
- **All pricing is third-party estimate.** None of the seven publishes a price. The Harvey per-seat figure is ambiguous between monthly and annual across sources.
- **Several load-bearing sources are sponsored or vendor-adjacent** — specifically the SF Examiner "marketplace" piece on Hebbia, the Dust critique of Glean, the F2 critique of Rogo, and most of the pricing aggregators. Flagged inline; none should be the sole support for a claim made to judges.
- **Not searched for lack of budget:** "financial model assurance", "lender model audit" and "model review" as alternative terminology for the project-finance audit white space; Hebbia's funding and ARR; any Legora/CoCounsel comparison that might add a second legal data point.
