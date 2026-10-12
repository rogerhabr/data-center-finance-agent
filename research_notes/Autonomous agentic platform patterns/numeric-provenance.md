# Numeric provenance, citation and audit trails in agentic systems

**Verification status convention used throughout.** Every claim below is tagged:

- **[read]** — I fetched the page and read the text myself. In this sandbox that was
  possible for exactly **one** source: Anthropic's Citations documentation at
  `platform.claude.com`. Everything in the Citations subsection marked [read] is
  quoted from the page body I retrieved.
- **[search-summary]** — the claim comes only from `WebSearch` result text. The search
  tool's summary quoted the underlying page, but I did not open it. Treat wording as
  near-quotation and figures as unconfirmed.

**Sandbox limitation, stated plainly.** `WebFetch` failed at DNS resolution
(`getaddrinfo ENOTFOUND`) for every host attempted except `platform.claude.com`:
`federalreserve.gov`, `artificialintelligenceact.eu` and **`arxiv.org` all failed**.
So no arXiv paper below was read. I could not even confirm that the arXiv identifiers
returned by search resolve to real papers — the identifiers are internally plausible
for their apparent dates, but **a report writer must not cite them as read**. The
regulatory texts (EU AI Act Articles 12/19/26, SR letters, NIST AI 600-1,
ISO/IEC 42001) were likewise not read in primary form. Remedy: run these lookups from
an environment with egress to `arxiv.org`, `eur-lex.europa.eu`,
`federalreserve.gov`, `nvlpubs.nist.gov` and `iso.org`.

---

## Q1. The separation between deterministic tool/code execution and model-generated text for numeric work

### Takeaway

There is a well-established *pattern* — the model writes the formula, an interpreter
evaluates it, and the application renders the interpreter's value rather than the
model's prose — but I found **no published standard or specification that mandates
it**, and no vendor documentation that guarantees a displayed number came from a
calculation. The strongest documented primitive is that structured outputs constrain
*shape, not value*, which is precisely the gap a provenance-typed engine must close
in application code.

### Cited Findings

- Program-aided approaches have the model translate a problem into executable
  instructions while an interpreter performs the calculation; Toolformer and PAL/PoT
  are named as the originating pattern ("PoT and PAL generate programs that can be
  executed") — [search-summary] [arXiv 2608.28447, "Learning to Use Tools: Reinforcement Learning for Tool-Integrated Mathematical Reasoning"](https://arxiv.org/html/2608.28447v1)
- A hypersonic thermal-protection engineering benchmark uses exactly this split —
  the model writes the arithmetic steps, a Python interpreter executes them — and the
  stated purpose of the split is to **isolate formula and reasoning failures from
  arithmetic failures** — [search-summary] [TPS-CalcBench, arXiv 2604.17966](https://arxiv.org/pdf/2604.17966)
- Structured outputs "reduce malformed JSON, missing fields, extra fields, and
  incorrect value types, but do not turn a language model into a deterministic
  function"; the source explicitly separates *schema conformance* from *semantic
  correctness* — [search-summary] [Vincent Schmalbach, "Structured outputs and LLM determinism"](https://www.vincentschmalbach.com/structured-outputs-llm-deterministic/)
- A tool-output architecture decision record for an MCP server splits every tool
  response into narrative + evidence + metadata, labels results that are "computed
  deterministically from a registered model", and requires the LLM to attach a
  disclaimer otherwise — [search-summary] [ADR-005, xai-mcp](https://glama.ai/mcp/servers/@florenciakabas/xai-mcp/blob/c736de05c07e62675939d12c01c31354b9ea9c3b/docs/decisions/005-tool-output-structure.md)
- "Deterministic UI" in the AI-SDK sense means the model emits structured data, the
  app validates it, and a pre-existing component renders it — the model never
  composes the presentation — [search-summary] [Vue School, "Generate deterministic UIs with Vue and the AI SDK"](https://app.next.vueschool.io/articles/vuejs-tutorials/generate-deterministic-uis-with-vue-and-the-ai-sdk/)
- **Citations and structured outputs are mutually exclusive on the Anthropic API.**
  Enabling citations on any `document` or `search_result` block while also passing
  `output_config.format` returns a **400**, "because citations require interleaving
  citation blocks with text output, which is incompatible with the strict JSON schema
  constraints of structured outputs" — [read] [Anthropic Citations docs](https://platform.claude.com/docs/en/build-with-claude/citations)

### Inferences

- The architectural rule that follows is stronger than anything published: **a number
  may be rendered only if it carries a reference to the tool call that produced it.**
  Implement it as a type, not a convention — e.g. the agent layer may only emit
  `{value_ref: <tool_call_id>, field: <path>}`, never a literal numeral, and a
  render-time resolver dereferences it against the recorded tool result. Any literal
  digit in model prose that is not resolvable to a `value_ref` is a lint failure. This
  is the agent-layer analogue of the repository's existing `basis` discriminator: a
  model-authored numeral has no basis and therefore cannot exist.
- The citations/structured-outputs 400 is a real design constraint for this project
  [read]: you cannot have one call both return a strict JSON numeric payload *and*
  carry span citations. The workable shape is **two calls** — a cited, prose/extraction
  pass that lands source spans into a provenance store, then a strict structured pass
  (or plain code) that computes over the stored values. That two-pass split happens to
  match the published/derived distinction already in the codebase.
- Because an interpreter "will faithfully calculate the wrong thing if asked"
  (see Q2), offloading arithmetic moves the failure mode from *arithmetic error* to
  *wrong formula or wrong input selection*. Guard the second with unit/dimension
  checks and range invariants on tool inputs, which is where the existing fuzz
  invariants belong.

### Gaps

- I found **no** vendor documentation, standard, or published engineering write-up that
  states a guarantee of the form "this displayed figure was produced by code, not by
  the model." Searches for it returned design-pattern blog posts only. If the report
  needs an authority for this rule, there is none; it must be presented as a
  project-adopted invariant.
- No published figures on how often a model restates a tool-computed number
  incorrectly in its summary prose (the "transcription" failure). This is the most
  directly relevant error rate for a finance model that displays agent-written
  narrative next to engine outputs, and it appears unmeasured.

---

## Q2. Code-execution and calculator tool patterns, and published error rates for model-computed vs tool-computed figures

### Takeaway

The qualitative finding — tool-computed arithmetic beats model-computed arithmetic — is
consistent across sources, and there is one striking quantified claim (top models
falling from ~95.6% on lookups to near 0% on multivariate calculations). But the
specific error-rate numbers surfaced by search are from preprints I could not read, and
two widely-circulated figures were flagged as unverifiable by the search tool itself.

### Cited Findings

- Anthropic's API offers a code execution tool that "run[s] Python code in a sandboxed
  environment to produce computational results and data visualizations" —
  [search-summary] [Anthropic, agent capabilities API](https://anthropic.com/news/agent-capabilities-api)
- Before the code execution tool, Claude "could attempt such tasks but lacked a
  mechanism to mathematically verify the results," so answers "weren't always
  incredibly accurate" — [search-summary] [TechCrunch, 24 Oct 2024](https://techcrunch.com/2024/10/24/anthropics-ai-can-now-run-and-write-code)
- **FinVerBench** reports that top models "collapse from 95.6% accuracy on simple
  lookups to near 0% on multivariate calculations" — [search-summary] [arXiv 2605.29586](https://arxiv.org/pdf/2605.29586)
- **FinGround** reports that generic hallucination detectors miss **43% of
  computational errors** that require arithmetic re-verification against structured
  tables — [search-summary] [arXiv 2604.23588](https://arxiv.org/html/2604.23588)
- Calculation errors "account for a substantial portion of incorrect responses," and
  tool integration reduces arithmetic and verification errors — [search-summary] [arXiv 2608.28447](https://arxiv.org/html/2608.28447v1)
- The residual risk after offloading is input and formula selection, not arithmetic:
  "a calculator will faithfully calculate the wrong thing if asked," and the model may
  simply **not reach for the tool** (a documented Grok 3 currency-multiplication error
  attributed to answering without a tool call) — [search-summary] [Maxim Saplin, "LLMs are bad at math"](https://dev.to/maximsaplin/llms-are-bad-at-math-5h4d)
- Anthropic's Financial Analysis Solution markets that "information is verified across
  sources to reduce errors, every claim links directly to its original source for
  transparency" — [search-summary] [FinTech Futures](https://www.fintechfutures.com/ai-in-fintech/anthropic-launches-financial-analysis-solution-offering-claude-for-financial-services)
- An independent 2026 write-up on using Claude Code in finance concludes that
  "documented errors mean every numerical output requires human verification before it
  touches reporting" — [search-summary] [Rillet](https://www.rillet.com/blog/claude-code-for-finance)

### Inferences

- The FinVerBench shape (near-perfect lookup, near-zero multivariate calculation) maps
  onto the existing basis taxonomy almost exactly: a model is usable for *retrieving*
  a `published` figure and unusable for *producing* a `derived` one. The agent layer
  should be permitted to propose `published` values with spans, and **forbidden** from
  emitting `derived` values at all — those come from `src/engine`.
- "Not reaching for the tool" is the failure a provenance audit catches for free: if
  every numeral must carry a `value_ref` to a tool call, a model that answered from its
  own weights produces an unresolvable reference and fails closed. This is strictly
  better than trying to detect the arithmetic error.
- Anthropic's "verified across sources" is a marketing claim, not an evaluated one
  [search-summary]; the project should not lean on a vendor's verification language in
  anything shown to lenders.

### Gaps

- **No head-to-head error rate for model-computed vs tool-computed figures on a common
  task** was obtainable. The sources assert the direction, not a paired measurement.
- The search tool explicitly flagged two circulating statistics as unverifiable and
  advised against relying on them: a "Stanford HAI" claim of up to 40% failure on
  multi-step math, and an "EleutherAI 2024 benchmark" multiplication error rate
  — [search-summary] [Medium, dojolabs](https://medium.com/@dojolabs.main/why-does-ai-get-math-wrong-understanding-ai-calculation-errors-1586128f1da5); [DEV](https://dev.to/james_anderson_h/why-llms-are-bad-at-math-explained-simply-3omj). **Do not cite either.**
- I could not read the Anthropic code-execution tool documentation page itself, so I
  have no verified detail on its sandbox limits, file persistence, or whether results
  are retained in a form usable as an audit record.

---

## Q3. Citation and grounding: attributing a number to a source

### Takeaway

This is the **only** area where I obtained primary, read documentation. Anthropic's
Citations feature gives span-level provenance with a specific and valuable property:
`cited_text` is **extracted by the API, not generated by the model**, so citations
"are guaranteed to contain valid pointers to the provided documents." Google's Vertex
AI offers a complementary numeric *support score* with a tunable threshold for
filtering at inference time.

### Cited Findings — Anthropic Citations (all [read])

All from [Anthropic Citations documentation](https://platform.claude.com/docs/en/build-with-claude/citations):

- Stated purpose: "Ground Claude's responses in your source documents. Citations return
  the exact passages that support each claim, so you can verify answers and surface
  sources to your users." Status: **GA**, on Claude API, Claude Platform on AWS,
  Amazon Bedrock, Google Cloud and Microsoft Foundry. "All active models support
  citations."
- **The guarantee that matters.** "Because the API parses citations into the response
  formats described in the following sections and extracts `cited_text` directly,
  citations are guaranteed to contain valid pointers to the provided documents."
  Also: "In Anthropic's evaluations, the citations feature is significantly more likely
  to cite the most relevant quotes from documents than purely prompt-based approaches."
- **`cited_text` does not count toward output tokens** (stated twice in the page, as a
  cost-savings advantage over prompting for quotes).
- Three citation location types, with exact field sets:
  - `char_location` — `cited_text`, `document_index`, `document_title`,
    `start_char_index` (0-indexed), `end_char_index` (exclusive)
  - `page_location` — `cited_text`, `document_index`, `document_title`,
    `start_page_number` (1-indexed), `end_page_number` (exclusive)
  - `content_block_location` — `cited_text`, `document_index`, `document_title`,
    `start_block_index` (0-indexed), `end_block_index` (exclusive)
- **Granularity is set by chunking, and you can control it.** PDFs: text extracted and
  "chunked into sentences." Plain text: "chunked into sentences that can be cited
  from." Custom content documents: "Your provided content blocks are used as-is and no
  further chunking is done" — i.e. "Custom content documents give you control over
  citation granularity."
- Response structure interleaves text blocks, each optionally carrying a `citations`
  array — so attribution is per-span of output, not per-response.
- Documents accept a `title` and a `context` field, where `context` is explicitly
  "Context about the document that will not be cited from."
- Constraints: "citations must be enabled on all or none of the documents within a
  request"; "Only text citations are currently supported. Image citations are not yet
  possible"; "PDFs that are scans of documents and do not contain extractable text are
  not citable."
- Prompt caching interacts usefully: "The citation blocks generated in responses cannot
  be cached directly, but the source documents they reference can be cached" — apply
  `cache_control` to top-level document content blocks.
- PDFs may be supplied as base64, **a URL, or by `file_id`**.

### Cited Findings — other platforms

- Vertex AI Search's **check grounding API** returns an overall **support score from 0
  to 1** for how well an answer candidate agrees with supplied facts, and "by setting a
  citation threshold, chat bots can filter out responses at inference time that are
  likely to contain hallucinated claims." In that API version "a sentence is considered
  a single claim." LangChain exposes the threshold as `citation_threshold` in
  `CheckGroundingSpec` — [search-summary] [Google Cloud, Check grounding with RAG](https://cloud.google.com/generative-ai-app-builder/docs/check-grounding); [LangChain vertex_check_grounding source](https://reference.langchain.com/v0.3/python/_modules/langchain_google_community/vertex_check_grounding.html)
- Gemini `GroundingSupport` carries a per-reference **confidence score 0–1**, where 1
  is most confident, and "each score list must have the same size as the
  `grounding_chunk_indices`" — [search-summary] [Vertex AI GroundingSupport reference](https://cloud.google.com/vertex-ai/generative-ai/docs/reference/nodejs/1.6.0/vertexai/groundingsupport)
- **Conflict, unresolved:** a third-party course page states confidence scores are not
  returned for Gemini 2.5 and later, and applications should rely on citation links
  themselves; Google's own reference pages found do not mention this restriction
  — [search-summary] [neurals.ca](https://neurals.ca/tech/gemini/grounding/) vs the Google reference above. **Flag, do not resolve.**
- GitHub Copilot SDK also exposes a citations feature — [search-summary] [GitHub docs](https://docs.github.com/en/copilot/how-tos/copilot-sdk/features/citations)
- Harvey (legal AI) advertises applied-AI work to "design and implement a method for
  evaluating the correctness of document citations," with the goal of "building a large
  dataset of ground-truth citations to improve its citation algorithm" — i.e. citation
  correctness is treated as its own supervised evaluation problem, not a byproduct
  — [search-summary] [Harvey job posting via BuiltIn](https://builtin.com/job/applied-ai-engineer/7391432)
- Harvey reportedly acquired **Guardrails AI** (output validation) around 9 Sept 2026;
  reported only by secondary/commentary sites, with no primary announcement found
  — [search-summary] [SignalBase](https://www.trysignalbase.com/news/acquisitions/guardrails-ai-acquired-by-harvey-acquisition); [LearnFormula commentary](https://learnformula.com/latest-intelligence/the-dollar155-billion-sovereign-inside-harveys-massive-war-chest-the-guardrails-ai-acquisition-and-big-laws-deterministic-future)
- A third-party guide to Harvey's engineering frames the design constraint as:
  "evaluation, citation checking, and a path for the system to say 'I don't know'
  belong in your design from the start" — [search-summary] [techinterview.org](https://www.techinterview.org/companies/harvey-ai-interview-guide/)

### Inferences

- **Custom content documents are the right mechanism for this codebase.** Because no
  further chunking is applied to custom content blocks [read], you can make one content
  block equal one provenance-bearing quantity — e.g. one block per ASHRAE station row
  or per tariff line. Then `content_block_location.start_block_index` *is* a primary
  key into your provenance table, and a citation becomes a machine-checkable foreign
  key rather than a prose reference. This directly implements the repository's "exact
  figure quoted" requirement: `cited_text` holds the quoted figure, extracted by the
  API rather than retyped by the model.
- The `cited_text`-is-extracted guarantee [read] is exactly the anti-fabrication
  property the project needs, but note its limits: it guarantees the span exists in the
  document you supplied, **not** that the document says what the model claims it says,
  and **not** that the document is authoritative. Source-admissibility (is this ASHRAE,
  or is it a forum post?) remains the application's job — which is what the CLAUDE.md
  source ladder already encodes.
- A cheap and strong post-hoc guard follows from the field set [read]: for every
  `published` value the agent proposes, re-extract the substring at
  `[start_char_index, end_char_index)` from your stored copy of the document, assert it
  equals `cited_text`, and assert the proposed numeral appears within it. That is a
  deterministic check with no model in the loop, and it is the natural extension of
  `npm run audit:provenance` to the agent layer.
- Google's `citation_threshold` / support-score pattern [search-summary] gives a
  precedent for a *numeric gate* rather than a binary one — useful if the project wants
  an agent to downgrade a proposal from `published` to `estimated` when grounding
  support falls below a calibrated threshold, rather than dropping it silently.

### Gaps

- I could not read OpenAI's current documentation on citations/annotations or file
  search provenance; no OpenAI citation source appears in these notes and the report
  should not imply one was checked.
- No published measurement of citation *correctness* (as opposed to citation presence)
  for any vendor feature. Anthropic's "up to 15% recall accuracy" improvement appeared
  only in search summaries of the launch article, not in the documentation page I read
  — [search-summary] [Anthropic launch article](https://claude.com/resources/articles/introducing-citations-api). Treat the 15% as unverified.

---

## Q4. Audit trails: what regulated-industry agent deployments record

### Takeaway

The emerging de facto *format* is OpenTelemetry GenAI semantic conventions — a nested
span tree where a run reads top-to-bottom — and the emerging *statutory retention floor*
is the EU AI Act's six months, with a specific carve-out that routes financial
institutions to their existing financial-services recordkeeping instead. The critical
practical warning: prompt and completion **content capture is opt-in**, so a trace that
looks complete may contain no evidence of what was actually said.

### Cited Findings

- Trace shape: session at the top, each agent invocation a span beneath it, model and
  tool calls as children — "a production agent run produces a nested trace that reads
  top to bottom as a description of what happened" — [search-summary] [Morph, Agent tracing with OpenTelemetry (2026)](https://www.morphllm.com/agent-tracing)
- Operation names: `chat` (model call), `invoke_agent` (agent run), `execute_tool`
  (tool call), `embeddings`, `create_agent` — [search-summary] [Morph](https://www.morphllm.com/agent-tracing); [Greptime](https://greptime.com/blogs/2026-05-09-opentelemetry-genai-semantic-conventions)
- Model-call spans carry requested model, token counts and finish reasons — "which
  model, how many tokens, why it stopped (`stop` vs `tool_calls`)" — [search-summary] [Greptime](https://greptime.com/blogs/2026-05-09-opentelemetry-genai-semantic-conventions)
- Context propagation keeps the tree intact when a sub-agent runs in another service —
  essential for reconstructing delegated work — [search-summary] [Klu, LLM session tracing](https://klu.ai/glossary/llm-session-tracing-opentelemetry)
- **Content capture is opt-in**: prompt and completion content must be enabled
  explicitly, and there is an external-reference recommendation for content, both of
  which bound what an audit log holds — [search-summary] [TraeAI, OTel GenAI conventions](https://learn.traeai.com/t/ai-engineering/phases/14-agent-engineering/23-otel-genai-conventions.html)
- **Maturity conflict, unresolved:** one June-2026 article says the GenAI SIG
  "stabilized the GenAI Semantic Conventions in June 2026"; another refers to stable
  attributes "in v1.37 and up"; an older Portkey post describes the spec as still in
  development — [search-summary] [Greptime](https://greptime.com/blogs/2026-05-09-opentelemetry-genai-semantic-conventions) vs [Portkey](https://portkey.ai/blog/opentelemetry-semantic-conventions-for-genai-traces/). I could not check the official spec.
- Common coverage failure: treating basic application logs as full traceability, and
  omitting "retrieved context, tool outputs, model versioning, or human intervention
  records" — [search-summary] [NHI Mgmt Group glossary, AI system traceability](https://nhimg.org/glossary/ai-system-traceability/)
- Useful conceptual split: logging records events, provenance describes origin and
  lineage, traceability connects records into a coherent sequence — [search-summary] [NHI Mgmt Group](https://nhimg.org/glossary/ai-system-traceability/)
- For log *content* controls, NIST SP 800-53 Rev 5 audit-record, system-monitoring and
  accountability families are the pointer — [search-summary] [Private AI](https://www.private-ai.com/en/blog/nist-ai-risk-management)
- **Retention — provider duty (Art. 19):** providers keep the Article 12(1) logs "to
  the extent such logs are under their control," for a period appropriate to the
  intended purpose and **at least six months** — [search-summary] [ertas.ai logging checklist](https://www.ertas.ai/blog/eu-ai-act-logging-requirements-checklist)
- **Retention — deployer duty (Art. 26(6)):** deployers "shall keep the logs
  automatically generated by that high-risk AI system to the extent such logs are under
  their control," for a period suited to the intended purpose and **at least six
  months**, unless other EU or national law (especially data protection law) says
  otherwise — [search-summary] [EU AI Act Service Desk, Article 26](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-26)
- **Financial-services carve-out:** "Deployers that are financial institutions subject
  to requirements regarding their internal governance, arrangements or processes under
  Union financial services law shall maintain the logs as part of the documentation
  kept pursuant to the relevant Union financial service law" — [search-summary] [EU AI Act Service Desk, Article 26](https://ai-act-service-desk.ec.europa.eu/en/ai-act/article-26)
- **Correction to a widely-repeated error:** several sites attribute the six-month floor
  to Article 12; it is in Articles 19 (providers) and 26(6) (deployers). One article
  claiming Article 19 "applies to deployers, not providers" was flagged as wrong
  — [search-summary] [DeepInspect](https://www.deepinspect.ai/blog/eu-ai-act-article-19-logs), flagged by the search tool itself.
- ISO/IEC 42001 **Annex A control A.6.2.8** concerns recording event logs across the AI
  system life cycle; described as machine-generated logs "retained and controlled so
  they remain trustworthy evidence over time" — [search-summary] [Aurascape](https://aurascape.ai/answers/iso-42001-technical-controls/)
- ISO/IEC 42001 "does not prescribe physical formats"; retention should follow the
  longest applicable requirement, which may be the EU AI Act or GDPR — [search-summary] [Hicomply](https://www.hicomply.com/hub/documentation-requirements)
- A vendor blog suggests 5–10 year retention for consequential decisions; this is advice
  and not statute — [search-summary] [ertas.ai](https://www.ertas.ai/blog/eu-ai-act-logging-requirements-checklist)

### Inferences

- For a project-finance model the audit record must be *replayable*, not merely
  readable. The minimum run record is: engine content hash (the repository already
  hashes `src/engine` for the fuzz campaign — reuse it), input scenario, every tool call
  with arguments and raw results, every citation span with `document_index` and offsets,
  the resolved `basis` of every value, the model id and version, and any human override.
  Those last two are exactly the items the traceability source says teams omit
  [search-summary].
- Since the trace spans are the audit record and content capture is off by default
  [search-summary], a deployment that relies on default OTel instrumentation will have
  a complete-looking trace with no defensible evidence of inputs. Turn content capture
  on deliberately, or store tool arguments/results in the provenance store and reference
  them from spans (the external-reference pattern).
- The financial-services carve-out is strategically useful [search-summary]: if the
  user's lender-facing deliverable sits inside an institution already subject to EU
  financial-services recordkeeping, the AI run record should be filed with the model
  documentation rather than in a parallel AI log store — one place to defend, not two.
- Six months is far shorter than the economic life of a data centre financing decision.
  Set retention by the decision's life, not the regulatory floor.

### Gaps

- **I did not read any primary EU AI Act text.** Article 12/19/26 wording above is
  search-summary quotation of secondary sites and of the Commission's Service Desk
  rendering. Before any of it reaches an external reviewer, check the Official Journal.
- **Application dates are genuinely contested in my sources.** One says Article 12
  applies from 2 Dec 2027 (Annex III high-risk) / 2 Aug 2028 (Annex I) per Article
  113(c); another gives 2 Aug 2026; a third says the interaction with the deferred
  dates "is not resolved on the face of the amendment" — [search-summary] [artificialintelligenceact.eu Art. 12](https://artificialintelligenceact.eu/article/12/); [Lyceum](https://lyceum.technology/magazine/ai-act-article-26-deployer-logging-6-month/). Do not state a date.
- No concrete published example of an actual regulated-industry agent audit record
  (field list, schema, retention policy) from a named financial institution was found.
  Everything is framework-level.

---

## Q5. Standards and frameworks bearing on numeric provenance

### Takeaway

The most consequential finding is a **possible regime change in US model risk
management**: multiple secondary sources report that SR 11-7 was replaced in April 2026
by SR 26-2, which explicitly places generative and agentic AI **out of scope**, leaving
a stated gap. I could not verify this against the Federal Reserve, and the report must
not assert it as fact — but it is important enough that it should be verified before any
SR 11-7-based argument is made to a lender.

### Cited Findings

- **SR 26-2 reportedly replaces SR 11-7** as the primary interagency model risk
  guidance, dated **17 April 2026**, with generative AI and agentic AI **explicitly out
  of scope**; the agencies reportedly plan a request for information addressing model
  risk management generally and banks' use of AI including generative AI
  — [search-summary] [The Data Experts, "SR 26-2 vs SR 11-7"](https://www.thedataexperts.us/writing/sr-26-2-vs-sr-11-7-model-risk-management.html); [Elevate Consult, "SR 11-7 Rescinded"](https://elevateconsult.com/insights/sr-11-7-rescinded-model-risk-guidance-ai-gap/)
- Under the revised guidance, third-party obligations reportedly still fall under
  interagency third-party risk guidance and accountability is unchanged
  — [search-summary] [Elevate Consult](https://elevateconsult.com/insights/sr-11-7-rescinded-model-risk-guidance-ai-gap/)
- Pre-change position: "if an LLM informs a business decision, it is a model," subject to
  validation, effective challenge and ongoing monitoring; but regulators "have been
  careful not to assert that all generative AI tools are models in the SR 11-7 sense"
  — [search-summary] [Arjun Jaggi](https://arjunjaggi.com/blog/model-risk-management-llms-sr-11-7); [Seekr](https://www.seekr.com/resource/model-risk-management-generative-ai-sr-11-7/)
- **Effective challenge is the binding constraint**, because "outputs that can't be
  traced to sources and reasoning are hard to challenge independently"
  — [search-summary] [Seekr](https://www.seekr.com/resource/model-risk-management-generative-ai-sr-11-7/)
- SR 11-7 "assumes models have explicit, interpretable mathematical formulations,
  defined input-output mappings, and quantifiable uncertainty," which LLMs do not fit
  — [search-summary] [Arjun Jaggi](https://arjunjaggi.com/blog/model-risk-management-llms-sr-11-7)
- An arXiv paper on Model Risk Management for Generative AI in Financial Institutions
  exists at [arXiv 2503.15668](https://arxiv.org/pdf/2503.15668) — [search-summary]; **fetch failed, contents unknown.**
- NIST **AI 600-1** is the Generative AI Profile for AI RMF 1.0; it calls out **content
  provenance and the authenticity of AI-generated or AI-modified content** as an
  explicit risk category under **MEASURE** — [search-summary] [BABL AI](https://babl.ai/profiling-the-future-nists-framework-extensions-for-generative-al)
- **Version conflict on AI 600-1:** one blog describes a *discussion draft* Generative AI
  Profile released November 2025; the search tool's own understanding was that AI 600-1
  was finalised July 2024 — [search-summary] [BABL AI](https://babl.ai/profiling-the-future-nists-framework-extensions-for-generative-al). Unresolved; check nist.gov.
- ISO/IEC 42001 uses "documented information" to cover both the documents defining the
  management system and the records proving it ran; the wording signals which: "shall
  retain documented information" = a record, "shall be available as documented
  information" = a living document — [search-summary] [GloCert](https://www.glocertinternational.com/resources/articles/iso-42001-required-documentation/); [Hicomply](https://www.hicomply.com/hub/documentation-requirements)
- ISO/IEC 42001 clause **7.5.1** covers documented information generally
  — [search-summary] [Cyberday](https://www.cyberday.ai/requirement/iso-42001-7-5-1-general-documented-information)
- One source claims ISO/IEC 42001 requires **all** Annex A controls to be documented, a
  departure from ISO 27001's selective approach; flagged as a secondary reading
  — [search-summary] [GAICC](https://gaicc.org/blog/documentation-required-under-iso-iec-42001/)
- Typically-mandatory AI-specific records named: AI policy, AI system inventory, risk and
  impact assessments, data management records, and model governance documentation
  (training data, model versioning, validation results) — [search-summary] [GloCert](https://www.glocertinternational.com/resources/articles/iso-42001-required-documentation/)

### Inferences

- If SR 26-2 really excludes generative AI [search-summary], the practical consequence
  for this project is the opposite of relief: there is no safe-harbour framework to point
  at, so the burden shifts entirely to **demonstrable traceability of each number** —
  which is the project's existing strength. Frame the provenance system as satisfying
  *effective challenge* directly: a reviewer can re-derive any figure from its basis
  entry without trusting the agent at all.
- The SR 11-7 objection that LLMs lack "explicit, interpretable mathematical
  formulations" [search-summary] does not apply to this architecture if the model never
  computes. Under the `value_ref` discipline of Q1, the *model* is not the model —
  `src/engine` is, and it is explicitly formulated, deterministic and already fuzzed.
  That argument is worth making in writing to a lender's model-risk function, and it is
  a strong one.
- NIST's placement of content provenance under MEASURE [search-summary] means provenance
  is expected to be *measured*, not merely declared — which is exactly what
  `npm run audit:provenance` does. Reporting the estimated-value count over time is
  defensible evidence against that subcategory.

### Gaps

- **SR 26-2 is unverified.** `federalreserve.gov` was unreachable. Three secondary sites
  agree, which is suggestive, not sufficient. A claim that SR 11-7 has been rescinded is
  exactly the sort of load-bearing assertion that must not go to a lender on blog
  authority. **Verify at federalreserve.gov/supervisionreg/srletters/ before use.**
- I could not obtain the specific NIST AI 600-1 action IDs (e.g. MEASURE subcategory
  numbers) for provenance, so no mapping table can be built from these notes.
- No ISO/IEC 42001 primary text; all clause and control numbers above are secondary.
- I found **no** financial-services supervisory guidance specifically addressing
  *numeric* provenance or citation in AI outputs. The guidance is about model
  governance, not about where a displayed figure came from.

---

## Q6. Published techniques for detecting or preventing hallucinated figures specifically

### Takeaway

The most implementable published pattern is **atomic claim decomposition with
type-routed verification**: split the output into claims, classify each (numerical,
computational, temporal, entity-attribute, comparative, regulatory), and route each type
to its own checker — with arithmetic re-computation against structured tables as the
check for computational claims. Sampling-based abstention (conformal abstention) is the
best-established method for refusing rather than guessing, but I found nothing evaluating
it on numeric answers.

### Cited Findings

- **FinGround** splits answers into atomic claims, classifies them into a six-type
  taxonomy (numerical, temporal, entity-attribute, comparative, regulatory,
  computational), and routes each type to its own check; it argues generic detectors miss
  computational errors and reports missing **43%** of computational errors requiring
  arithmetic re-verification against structured tables. A distilled 8B detector is
  reported at **91.4% F1** at **18×** lower per-claim latency — [search-summary] [arXiv 2604.23588](https://arxiv.org/html/2604.23588)
- **FinVerBench** tests whether LLMs can detect numerical errors already present in
  financial statements (verification rather than generation) — [search-summary] [arXiv 2605.29586](https://arxiv.org/pdf/2605.29586)
- **PHANTOM** (NeurIPS 2025 poster) is a benchmark for hallucination detection in
  long-context financial QA; "out-of-the-box models face severe challenges in detecting
  real-world hallucinations on long-context data" — [search-summary] [NeurIPS poster page](https://neurips.cc/virtual/2025/poster/121830)
- **"Confidently Wrong"** studies detecting numeric financial QA errors from LLM internal
  states, on the premise that confidently wrong answers "can pass both automated filters
  and human review" — i.e. uncertainty signals alone are insufficient — [search-summary] [arXiv 2607.11414](https://arxiv.org/pdf/2607.11414)
- **Conformal abstention** (Abbasi-Yadkori et al., 2024): sample several responses, have
  the LLM judge whether they agree via a thresholded similarity function, and use
  conformal prediction to **bound the hallucination rate**; reported to keep the
  abstention rate lower than log-probability baselines — [search-summary] [arXiv 2405.01563](https://arxiv.org/pdf/2405.01563); [NeurIPS 2024](https://neurips.cc/virtual/2024/105548)
- **VeriFY** (2026): a training-time factual self-verification loop — draft, generate and
  answer a probing verification question, make a consistency judgment, then answer or
  abstain; authors argue mapping uncertainty straight to abstention is "overly
  conservative" — [search-summary] [arXiv 2602.02018](https://arxiv.org/html/2602.02018v1)
- **MediQ** applies self-consistency to numeric answers specifically: "the average of n
  samples for numerical and scale answers and the mode for binary ones" — [search-summary] [arXiv 2406.00922](https://arxiv.org/pdf/2406.00922)
- A curated list of hallucination-detection papers is maintained at
  [EdinburghNLP/awesome-hallucination-detection](https://github.com/EdinburghNLP/awesome-hallucination-detection) — [search-summary]
- Practical rules-based option: cross-reference model outputs against trusted financial
  data sources and flag discrepancies — explicitly characterised as less rigorous than
  the research methods — [search-summary] [Packt tutorial](https://www.packtpub.com/en-us/learning/how-to-tutorials/detecting-addressing-llm-hallucinations-in-finance)
- Google's inference-time filter via `citation_threshold` on a 0–1 support score is the
  productised version of "refuse when grounding is weak" — [search-summary] [Google Cloud, Check grounding](https://cloud.google.com/generative-ai-app-builder/docs/check-grounding)

### Inferences

- FinGround's taxonomy maps onto this repository almost one-to-one: *numerical* claims
  ≈ `published` (check the span), *computational* claims ≈ `derived` (re-compute), and
  anything that is neither ≈ `estimated` (must be labelled). Implementing a claim
  classifier whose output is the `basis` discriminator would make the agent layer's
  checker the same artefact as the existing audit.
- "Confidently wrong" [search-summary] is the direct argument against relying on model
  self-reported confidence as the gate for a lender-facing figure. Use deterministic
  re-computation and span re-extraction (both model-free) as the primary gates, and keep
  sampling-based agreement as a secondary, advisory signal only.
- Self-consistency averaging over n samples [search-summary] is **actively harmful** for
  this use case even though it is published: averaging n sampled guesses produces a
  number with no basis at all, and a plausible-looking one. It would manufacture exactly
  the "round number is a confession" failure the repository guards against. Note it in
  the report as a technique to reject, with reasons.
- Conformal abstention's real value here is that it **bounds** a rate rather than
  asserting one [search-summary] — the same epistemology the repository already applies
  to fuzz campaigns ("state the bound the run supports"). If an abstention gate is built,
  report its calibrated bound and the number of calibration cases, not a target.

### Gaps

- **Constrained decoding for numerics: nothing found.** I found no published work on
  constraining a decoder so it cannot emit a numeral absent from its context (a
  "numeral-only-from-source" grammar). This looks like an unexplored and highly
  implementable idea — a token-level filter restricting digit tokens to spans present in
  the supplied documents — but I can cite no source for it, so it must be presented as
  an inference, not a technique.
- No published work evaluates a verification pass specifically for *unknown* numeric
  answers (abstention on numbers); the search tool confirmed this absence.
- All papers in this section are unread (arXiv unreachable). The 43%, 91.4% and 18×
  figures are search-summary only.

---

## Q7. Representing and displaying "unknown" rather than zero or a plausible guess

### Takeaway

The design principle is well supported and old — SQL's semantics, where any arithmetic
involving NULL returns NULL, is the canonical implementation of "unknown propagates" —
but I found **no published UX pattern library or API style guide** for null/unknown
propagation in computed financial results. Sources agree absence must be distinct from
zero and disagree on the mechanism (null, sentinel, or metadata marker).

### Cited Findings

- "In SQL, any arithmetic involving NULL returns NULL" — unknown values poison
  expressions unless explicitly handled — [search-summary] [Mimo glossary, null/undefined/none](https://mimo.org/glossary/programming-concepts/null-undefined-none)
- The same point in plain terms: adding five to an unknown number leaves the result
  unknown, so one missing value can spread through a whole forecast, "turning a precise
  calculation into a shrug" — [search-summary] [beyondloom, "Nil for Lil"](https://beyondloom.com/blog/nil.html)
- **Zero as a sentinel is a documented real-world defect.** A Mindat API issue records
  that the database used `0` for missing coordinates, with the objection that "0N0E is a
  real place!", and a request that the API "return None or some other marker for these
  missing values instead of 0" — [search-summary] [openmindat issue #6](https://github.com/chubl/openmindat/issues/6)
- Zero-value defaults actively hide bad data: using ordinary zero values like `0` and
  `""` "hides these upon ingestion, making them difficult to filter, replace, or
  otherwise observe" — [search-summary] [beyondloom](https://beyondloom.com/blog/nil.html)
- Time-series precedent: a DB.nomics decision records that fetchers **should not fill in
  missing values**, and that the API must define how missing values are represented;
  options considered were a dedicated symbol and metadata listing which values count as
  missing (NaN, N/A, -1, 9999 …) — [search-summary] [DBnomics management issue #29](https://git.nomics.world/dbnomics-fetchers/management/-/issues/29)
- A contrary and weaker position: handle nulls at the API layer and substitute sentinels
  the front end can render — the example uses `0` for account numbers, which the search
  tool itself flagged as debatable rather than best practice — [search-summary] [Akshay Jain, Medium](https://akshayvjain.medium.com/handling-null-checks-at-api-for-consistent-api-design-a62e5a1df3d4)
- Origin of the semantics: Codd proposed null in the 1970s to mean "value at present
  unknown" **or** "not applicable" — two distinct meanings under one marker. Hoare's 1965
  null reference ("billion-dollar mistake") is a separate, pointer-related origin
  — [search-summary] [beyondloom](https://beyondloom.com/blog/nil.html)
- Abstention as a first-class product requirement: "a path for the system to say 'I don't
  know' belong[s] in your design from the start" — [search-summary] [techinterview.org, Harvey guide](https://www.techinterview.org/companies/harvey-ai-interview-guide/)

### Inferences

- Codd's two meanings matter directly for a project-finance model [search-summary]:
  "no tariff published for this region" (unknown, researchable) and "no water cost
  because the design is air-cooled" (not applicable) must be different values, or
  the audit cannot tell a research gap from a correct zero. That is a third state
  beyond the repository's current `null`-and-reason convention, and worth adding:
  `{state: 'unknown' | 'not_applicable' | 'unpriced', reason, verifyAt?}`.
- SQL's propagation rule is the implementable specification [search-summary]: make the
  engine's arithmetic total over `number | Unknown`, where every operator returns
  `Unknown` if any operand is `Unknown`, and the `Unknown` carries the *union of the
  reasons* that produced it. Then a top-line NPV that is unknown can tell the user
  exactly which missing tariff caused it — which is the display pattern the repository's
  "report null and say why" rule asks for, made compositional.
- The Mindat case is the cleanest citable argument against sentinel values
  [search-summary]: any in-band sentinel eventually collides with a legitimate value,
  and `0` collides immediately in a cost model where some costs genuinely are zero.
- Because no UX pattern library exists for this, the display rule must be asserted and
  defended rather than cited: an unknown renders as a distinct glyph with its reason
  attached and never participates in a total that is presented as complete; a total
  containing an unknown is itself labelled unknown or labelled "partial, excludes n
  items" with n shown. This is the "check the denominator before the rate" rule applied
  to money.

### Gaps

- **No published UX pattern** (design-system documentation, pattern library, or vendor
  guidance) for displaying unknown vs zero in computed financial results was found. The
  sources are database semantics and API-design blog posts.
- No API specification or style guide (OpenAPI convention, Google API design guide, JSON
  Schema practice note) addressing unknown propagation in *derived* values was found —
  only representation of missing *inputs*.
- Nothing found on how regulators or auditors expect unknown values to be presented in
  financial models, AI-generated or otherwise.

---

## Overall gaps and recommended follow-up

1. **Verify SR 26-2.** Three secondary sources say SR 11-7 was rescinded in April 2026
   and that generative/agentic AI is out of scope of its replacement. Unverified;
   `federalreserve.gov` unreachable here. This is the single highest-value verification
   remaining.
2. **Read the arXiv papers.** None were readable. FinGround (claim decomposition with
   type-routed verification) and FinVerBench (the 95.6% → ~0% collapse on multivariate
   calculation) are the two most useful to the project and both are unread. Confirm the
   identifiers resolve before citing.
3. **Primary regulatory text.** EU AI Act Articles 12, 19 and 26(6) — including the
   financial-institution carve-out, which is the most actionable single sentence found —
   are secondary-sourced only. Application dates are contested across sources and should
   not be stated.
4. **NIST AI 600-1 version and action IDs**, and ISO/IEC 42001 clause/control numbers,
   both unverified.
5. **OpenAI and Google citation/annotation documentation** were not read at all; only
   Google's check-grounding support score reached these notes, via search summary.
6. Two circulating statistics — a "Stanford HAI" 40% multi-step math failure rate and an
   "EleutherAI 2024" multiplication error rate — were flagged as unverifiable by the
   search tool. **They must not appear in the report.**
