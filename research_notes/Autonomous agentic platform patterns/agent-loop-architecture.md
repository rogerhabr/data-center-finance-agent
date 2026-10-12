# Agent Loop Architecture in Production Agentic Systems and Major Frameworks

**Research date: 2026-10-12.** Every claim below is tagged `[read]` (I fetched and read the
page, and the quoted names/numbers come from that page's text) or `[search-summary]` (the
substance comes only from a WebSearch result summary, not a page I opened). Treat
`[search-summary]` claims as unverified leads, not as citable facts.

**Sandbox limitation that shaped this research.** `docs.langchain.com`, `ai-sdk.dev`,
`mastra.ai`, `openai.github.io`, `langchain-ai.github.io`, `claude.dev` and `mintlify.wiki`
all failed DNS resolution in this environment. `raw.githubusercontent.com`,
`code.claude.com` and `www.anthropic.com` were reachable, so for LangGraph, Mastra,
OpenAI Agents SDK and Vercel AI SDK I read the **docs source and library source in the
GitHub repos** rather than the rendered docs sites. That is a primary source, often more
precise than the rendered page, but repo `main` may be ahead of the published release.

---

## Q1. What are the dominant loop architectures?

### Takeaway
There are five recurring shapes — the tool-calling (ReAct) loop, planner/executor,
orchestrator-worker (supervisor), evaluator-optimizer (critic/reflection), and
graph/state-machine orchestration — and Anthropic's own canonical taxonomy frames the
first four as *workflows* (control flow fixed in code) versus *agents* (the LLM holds
control flow). Production systems almost always nest them: a graph or supervisor outside,
a tool-calling loop at each leaf.

### Cited Findings

- **Anthropic names exactly five workflow patterns plus one autonomous agent loop:**
  prompt chaining, routing, parallelization (sectioning and voting), orchestrator-workers,
  and evaluator-optimizer. Orchestrator-workers is described as "a central LLM decides the
  subtasks at runtime, delegates them to worker LLMs, and combines their results";
  evaluator-optimizer as "one LLM generates a response while another critiques it, looping
  until the output is refined." — [read] [Anthropic, Building Effective Agents](https://www.anthropic.com/engineering/building-effective-agents)
- **The workflow/agent distinction is about who holds control flow.** The autonomous agent
  loop in its basic form is "just LLMs using tools based on environmental feedback in a
  loop"; agents "begin their work with either a command from, or interactive discussion
  with, the human user," and check progress against ground truth from the environment
  (tool results, code execution) at each step. — [read] [Anthropic, Building Effective Agents](https://www.anthropic.com/engineering/building-effective-agents)
- **Anthropic explicitly prescribes stopping conditions and checkpoints in the same post:**
  "...include stopping conditions (such as a maximum number of iterations) to maintain
  control" and "Agents can then pause for human feedback at checkpoints or when
  encountering blockers." — [read] [Anthropic, Building Effective Agents](https://www.anthropic.com/engineering/building-effective-agents)
- **The canonical tool-calling loop, as implemented in a shipped product.** Claude Code's
  loop is documented as a five-stage cycle: (1) receive prompt + system prompt + tool
  definitions + history, emitting a `SystemMessage` with subtype `"init"`; (2) model
  evaluates and emits text and/or tool calls as `AssistantMessage` objects, one per content
  block; (3) SDK executes each tool and collects results, emitted as `UserMessage`;
  (4) steps 2–3 repeat, "Each full cycle is one turn", until Claude "produces a response
  with no tool calls"; (5) final `AssistantMessage` plus a `ResultMessage` carrying final
  text, token usage, cost and session ID. — [read] [Claude Agent SDK, How the agent loop works](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **Termination is "no tool calls in the response", not an explicit DONE signal**, in both
  the Claude Agent SDK and the OpenAI Agents SDK. The OpenAI JS runner inspects each model
  response and branches three ways: final output ("returned when the model produces text of
  the desired type with no tool calls"), handoff (switch agent, keep accumulated history,
  repeat), or tool calls (execute, append results, repeat). — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop); [read] [openai-agents-js, Running agents (docs source)](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- **Orchestrator-worker in production, with measured results.** Anthropic's research system
  uses a lead agent that plans and spawns subagents searching in parallel, plus a separate
  `CitationAgent` that attributes claims to sources; subagents return findings to the lead,
  which synthesizes and decides whether more research is needed. — [read] [Anthropic, How we built our multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **A fourth shape — script-driven orchestration that is neither ReAct nor supervisor.**
  Claude Code's "dynamic workflows" move the plan out of the conversation into a JavaScript
  script the runtime executes: "A workflow script holds the loop, the branching, and the
  intermediate results itself, so Claude's context holds only the final answer." The docs
  give a comparison table whose axis is *who decides what runs next*: subagents = "Claude,
  turn by turn"; skills = "Claude, following the prompt"; agent teams = "The lead agent,
  turn by turn"; workflows = "The script". Where intermediate results live differs the same
  way: context window vs. shared task list vs. **script variables**. — [read] [Claude Code, Orchestrate subagents at scale with dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Graph/state-machine orchestration is LangGraph's whole premise**: a compiled graph of
  nodes whose state is checkpointed per super-step, with explicit edges and conditional
  routing; checkpointers give "short-term, thread-scoped memory" and are what make time
  travel and fault tolerance possible. — [read] [LangGraph persistence (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/persistence.mdx)
- Blog/secondary taxonomies converge on the same list and add the hybrid rule of thumb:
  "most production agents in 2026 are graph or supervisor at the outer layer with ReAct
  loops at the leaves", and a "Plan-and-Execute outer loop, where each executor step is a
  ReAct agent with its own tools". Plan-and-execute's documented weakness is rigidity —
  it "restarts from the planner when a result invalidates the plan" — which implementations
  patch with a re-planner. — [search-summary] [Agent Architecture Patterns 2026 Taxonomy](https://www.digitalapplied.com/blog/agent-architecture-patterns-taxonomy-2026); [search-summary] [datasciencedojo, Agentic loops explained](https://datasciencedojo.com/blog/agentic-loops-explained-from-react-to-loop-engineering-2026-guide/); [search-summary] [dev.to, ReAct, Plan-and-Execute, or Reflection?](https://dev.to/gabrielanhaia/react-plan-and-execute-or-reflection-the-three-agent-patterns-every-engineer-needs-in-2026-355p)
- The ReAct paper is Yao et al., 2022 — **mark as 2022, four years old**. — [search-summary] [apxml, Agent Architectures](https://apxml.com/courses/langchain-production-llm/chapter-2-sophisticated-agents-tools/agent-architectures)

### Inferences
- For a deterministic finance engine, the engine is *ground truth* in Anthropic's sense:
  the loop's "environmental feedback" is a recomputed model run, not a text judgement. That
  makes the tool-calling loop with an evaluator-optimizer wrapper the natural fit, and makes
  the planner/executor split less valuable, because a plan drawn before the first engine run
  is a plan drawn without any of the data.
- The "who holds the plan" axis in the Claude Code workflows table is the most useful
  decision frame I found for a TypeScript target: if the orchestration is repeatable and the
  intermediate results are large, put the plan in code (a script, or a graph) and keep the
  model's context for the final answer.

### Gaps
- I found no peer-reviewed or vendor-neutral benchmark comparing these five shapes on the
  same task set. All comparative latency/cost claims I saw were blog assertions.

---

## Q2. How does each framework model an agent? Unit of state and persistence

### Takeaway
There are three distinct state models. (a) **Message-log state**: the unit is an append-only
transcript (Claude Agent SDK sessions, OpenAI Agents SDK sessions/`RunState`, AutoGen chat
history). (b) **Channel/graph state**: the unit is a typed state object with per-channel
versions, checkpointed per super-step (LangGraph). (c) **Step-journal state**: the unit is a
workflow run whose completed steps are journalled so the run can be replayed or resumed
(Mastra, Inngest, Temporal, Restate). Vercel AI SDK deliberately has **no** persistence unit
— it models the loop only.

### Cited Findings

#### LangGraph (Python + JS; `@langchain/langgraph`)
- **Exact checkpoint shape, from the JS library source.** `Checkpoint` carries
  `v: number` (format version, currently **4**), `id: string` (uuid6), `ts: string`,
  `channel_values: Record<C, unknown>`, `channel_versions: Record<C, ChannelVersion>`,
  `versions_seen: Record<N, Record<C, ChannelVersion>>`. `ChannelVersion = number | string`.
  — [read] [langgraphjs libs/checkpoint/src/base.ts](https://raw.githubusercontent.com/langchain-ai/langgraphjs/main/libs/checkpoint/src/base.ts)
- **`CheckpointTuple`** = `{ config: RunnableConfig; checkpoint: Checkpoint; metadata?: CheckpointMetadata; parentConfig?: RunnableConfig; pendingWrites?: CheckpointPendingWrite[] }`.
  `parentConfig` is what makes the checkpoint chain a tree and time travel possible.
  — [read] [langgraphjs checkpoint base.ts](https://raw.githubusercontent.com/langchain-ai/langgraphjs/main/libs/checkpoint/src/base.ts)
- **The persistence port is five methods.** `BaseCheckpointSaver` declares
  `getTuple(config)`, `list(config, options)` (an `AsyncGenerator<CheckpointTuple>`),
  `put(config, checkpoint, metadata, newVersions)`,
  `putWrites(config, writes, taskId, taskPath?)`, and `deleteThread(threadId)`. That is the
  whole contract you must implement to back LangGraph with your own store.
  — [read] [langgraphjs checkpoint base.ts](https://raw.githubusercontent.com/langchain-ai/langgraphjs/main/libs/checkpoint/src/base.ts)
- **Interrupts are encoded as reserved negative write indices**: `WRITES_IDX_MAP` maps
  `ERROR: -1`, `SCHEDULED: -2`, `INTERRUPT: -3`, `RESUME: -4`. This is the mechanism by
  which a pause is a durable row rather than an in-memory promise.
  — [read] [langgraphjs checkpoint base.ts](https://raw.githubusercontent.com/langchain-ai/langgraphjs/main/libs/checkpoint/src/base.ts)
- **Two separate persistence systems, not one.** Checkpointers = thread-scoped short-term
  state; **Stores** = application-defined key-value data *outside* graph state, long-term
  and cross-thread. "A checkpointer tracks the current thread, and a store tracks durable
  information across threads." Wiring: Python `builder.compile(checkpointer=..., store=...)`;
  JS `builder.compile({ checkpointer, store })`. JS classes are `MemorySaver` and
  `MemoryStore` from `@langchain/langgraph`. — [read] [LangGraph persistence (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/persistence.mdx)
- **Thread identity** is `{"configurable": {"thread_id": "thread-1"}}` in the graph config.
  With `PostgresSaver`/`AsyncPostgresSaver` the `thread_id` column is length-limited — the
  docs advise keeping it under 255 characters and show `str(uuid7())[:255]`.
  — [read] [LangGraph persistence (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/persistence.mdx)
- **Named implementations:** `InMemorySaver`/`MemorySaver` (RAM; "all checkpoints are lost
  on process restart"), `SqliteSaver` (local file, dev), `PostgresSaver`/`AsyncPostgresSaver`
  (`from_conn_string(...)` to construct, `setup()` to create tables and indexes).
  — [read] [LangGraph persistence (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/persistence.mdx)
- **Two documented operational traps.** (1) Checkpoints accumulate over long conversations,
  affecting latency and storage; the docs recommend pruning or a retention policy and
  explicitly **name no built-in API for it**. (2) "Each subgraph manages its own checkpoint
  namespace, so a parent graph may not see subgraph state changes right away."
  — [read] [LangGraph persistence (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/persistence.mdx)
- The rendered docs for `StateSnapshot`, `get_state`, `get_state_history` and `update_state`
  live on separate Checkpointers/Stores pages that I could not reach. I therefore **cannot
  verify those API names** — see Gaps.

#### Claude Agent SDK (TypeScript + Python)
- **The unit of state is a session: an append-only JSONL transcript.** "A session is the
  conversation history the SDK accumulates while your agent works. It contains your prompt,
  every tool call the agent made, every tool result, and every response. The SDK writes it to
  disk automatically." Stored at `~/.claude/projects/<encoded-cwd>/*.jsonl`, where the
  encoding replaces every non-alphanumeric character in the absolute cwd with `-`.
  — [read] [Claude Agent SDK, Work with sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- **Sessions persist the conversation, not the filesystem.** File changes are a separate
  feature (`enableFileCheckpointing` / file checkpointing). — [read] [Claude Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- **Three continuity options, distinct semantics.** `continue: true` (TS) /
  `continue_conversation=True` (Py) resumes the most recent session in the cwd with no ID
  tracking; `resume: <sessionId>` resumes a specific session; `forkSession: true` /
  `fork_session=True` creates a *new* session seeded with a copy of the original's history,
  leaving the original untouched. The TS SDK has no session-holding client object — the
  experimental V2 `createSession()` API "was removed in TypeScript Agent SDK 0.3.142".
  — [read] [Claude Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- **`persistSession: false`** (TypeScript only) keeps a session in memory for the duration of
  the call and writes nothing to disk. — [read] [Claude Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- **The loop is configured, not coded.** `maxTurns` (counts tool-use round trips only;
  default: no limit), `maxBudgetUsd` (default: no limit), `effort`
  (`low|medium|high|xhigh|max`), `permissionMode`
  (`default|acceptEdits|plan|dontAsk|auto|bypassPermissions`), `allowedTools`,
  `disallowedTools`, `settingSources`, `includePartialMessages`.
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **Termination is typed.** `ResultMessage.subtype` ∈ `success`, `error_max_turns`,
  `error_max_budget_usd`, `error_during_execution`, `error_max_structured_output_retries`.
  The `result` text field is **only present on `success`**; every subtype carries
  `total_cost_usd`, `usage`, `num_turns`, `session_id`. A separate `stop_reason` field
  (`end_turn` | `max_tokens` | `refusal` | `null`) reports why the model stopped on its final
  turn. — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)

#### Vercel AI SDK (TypeScript)
- **The loop is modelled as a stop-condition predicate over a step array, and nothing else.**
  From library source: `StopCondition` is "A predicate that decides whether a tool-calling
  loop should stop after the current step", taking `{ steps: StepResult[] }` and returning
  `PromiseLike<boolean> | boolean`. `isStopConditionMet` "Returns `true` as soon as any stop
  condition is met" — it runs all conditions in parallel with `Promise.all` and ORs the
  results. `hasToolCall` "returns `true` when the most recent step contains a tool call with
  any of the specified names." The step-count helper in this source file is named
  **`isStepCount`** ("Creates a stop condition that returns `true` when the number of
  completed steps equals `stepCount`", implemented as `({ steps }) => steps.length === stepCount`).
  — [read] [vercel/ai packages/ai/src/generate-text/stop-condition.ts](https://raw.githubusercontent.com/vercel/ai/main/packages/ai/src/generate-text/stop-condition.ts)
- **Naming conflict to flag:** all documentation and announcements call this helper
  `stepCountIs(n)`, while the source file on `main` defines `isStepCount`. Most likely
  `stepCountIs` is the public export aliasing the internal `isStepCount`, but **I did not
  verify the export site**, so treat the public name as `stepCountIs` per the docs and the
  internal name as `isStepCount` per source. — [read] (source) [stop-condition.ts](https://raw.githubusercontent.com/vercel/ai/main/packages/ai/src/generate-text/stop-condition.ts) vs. [search-summary] (docs/announcement) [Vercel, AI SDK 5](https://vercel.com/blog/ai-sdk-5)
- `stopWhen` turns a single `generateText`/`streamText` call into a tool-calling loop; the
  loop also ends when the model returns text with no tool call; passing an array stops when
  **any** condition is met; the **default is 20 steps** if `stopWhen` is unset. `prepareStep`
  runs before each step and can change the model, messages, instructions, available tools or
  tool choice. AI SDK 6 packages this as a `ToolLoopAgent` class, whose examples default to
  `stepCountIs(20)`. — [search-summary] [Vercel, AI SDK 5](https://vercel.com/blog/ai-sdk-5); [search-summary] [AI SDK Loop Control docs](https://mintlify.wiki/vercel/ai/agents/loop-control); [search-summary] [Telerik, Learning Vercel AI SDK Part 2](https://www.telerik.com/blogs/learning-vercel-ai-sdk-part-2-creating-your-first-agent)
- **There is no unit of persisted state.** Nothing in the stop-condition source, and nothing
  in the loop-control material, defines a run record, a checkpoint or a resume path — the
  caller owns the message array. — [read] (absence in) [stop-condition.ts](https://raw.githubusercontent.com/vercel/ai/main/packages/ai/src/generate-text/stop-condition.ts)
- An open issue reports `prepareStep` with a forced `toolChoice` causing an **infinite loop**
  after a step with parallel tool calls; the maintainer could not reproduce and the issue was
  open as of these results. — [search-summary] [vercel/ai issue #12335](https://github.com/vercel/ai/issues/12335)

#### OpenAI Agents SDK (JS/TS)
- **The unit of resumable state is `RunState`.** The run input "can be a string (treated as a
  user message), a list of input items, or a `RunState` object for human-in-the-loop flows";
  the docs describe `RunState` as "the way to build human-in-the-loop agents". `AgentsError`
  exposes a `state` property carrying the current run state.
  — [read] [openai-agents-js, Running agents (docs source)](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- **`maxTurns` default is 10**; on exceeding it the runner throws `MaxTurnsExceededError`;
  passing `null` disables the limit; `errorHandlers.maxTurns` can convert the error into a
  final output instead of throwing. — [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- **Handoffs keep history.** "A handoff switches the active agent and keeps the conversation
  history." `handoffInputFilter` in `RunConfig` can mutate input items during a handoff
  unless the handoff defines its own filter; `toolNameCollisionPolicy` governs collisions
  between function tools and handoffs, defaulting to `'warn'` (`'error'` fails before the
  model request). — [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- **Full typed error surface**, all extending `AgentsError`: `MaxTurnsExceededError`,
  `ModelBehaviorError`, `ModelRefusalError`, `ModelTimeoutError`, guardrail tripwire errors,
  `GuardrailExecutionError`, `ToolTimeoutError`, `ToolCallError`, `UserError`.
  — [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- **A documented resume subtlety:** passing a saved state does **not** re-trigger input
  guardrails; output guardrails *can* be rerun from saved state after a
  `GuardrailExecutionError` without another model call. — [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- `RunState` serialization / `toJSON` is **not documented on the running-agents page** — the
  page points to a separate Results guide I could not reach. — [read] (absence) [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)
- In the Python SDK, "Sessions" are described as a persistent memory layer within the agent
  loop, with SQLite/SQLAlchemy/Conversations API backends; a handoff is implemented literally
  as a tool call named `transfer_to_X`, which makes it visible in traces. Input guardrails run
  on the first user message of a chain, output guardrails on the final output.
  — [search-summary] [OpenAI Agents SDK docs](https://openai.github.io/openai-agents-python/agents/); [search-summary] [datarekha, handoffs & guardrails](https://datarekha.com/agentic-ai/openai-agents-sdk/)
- **AgentKit: I found nothing substantive.** A targeted search returned no primary material on
  OpenAI's AgentKit and how it relates to the Agents SDK. Flagged as a gap.

#### Mastra (TypeScript)
- **The unit is a workflow run with a snapshot.** `suspend()` is called inside a step's
  `execute` (`return await suspend({})`), pauses "a specific step" and sets the run's status
  to `suspended`. Typed contracts: `suspendSchema` defines the data passed *to* `suspend()`,
  `resumeSchema` defines the shape of `resumeData` passed *on resume*, and a `suspendData`
  parameter in `execute` is populated on resume with what was originally suspended.
  — [read] [Mastra, Suspend and resume (docs source)](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)
- **Snapshots survive restarts and deploys.** "Snapshots are stored in your configured storage
  provider and persist across deployments and application restarts." The page does **not name
  specific storage adapters**. — [read] [Mastra suspend-and-resume](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)
- **Resume API.** `run.resume({ resumeData, step })`, where `step` may be a step object (full
  type-safety for `resumeData`), a step ID string (for an ID that came from user input or a
  database), or omitted (Mastra resumes the last suspended step if only one is suspended).
  `forEachIndex` targets a specific `foreach` iteration. `run.resume()` "can be called from
  any part of the app, such as an HTTP endpoint, an event handler, or a timer."
  — [read] [Mastra suspend-and-resume](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)
- **Detecting and recovering a suspension.** `result.status === 'suspended'`;
  `result.suspended` is an array of suspended step IDs, and for nested workflows it includes
  the parent (e.g. `['nested-workflow', 'step-1']`). After a process restart:
  `workflow.getWorkflowRunById(runId)` → `createWorkflowStateReader(state)` →
  `getSuspendedStep()` / `getResumeLabel()` → `createRun({ runId })` → `resume()`. For nested
  workflows, `suspendedStep.path` gives the resume path. To resume by run ID alone, call
  `workflow.createRun({ runId })` first. — [read] [Mastra suspend-and-resume](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)
- **Timed waits are a distinct status.** `.sleep(ms)` and `.sleepUntil(date)` set status
  `waiting`, **not** `suspended` — so a human gate and a timer are not the same state.
  — [read] [Mastra suspend-and-resume](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)
- Community reports and recent PRs point to rough edges in combining `dowhile`/`parallel` with
  suspend/resume, and in resuming a suspension inside a child workflow through the child's own
  registered workflow rather than the parent. — [search-summary] [mastra PR #25234](https://github.com/mastra-ai/mastra/pull/25234); [search-summary] [mastra PR #26589](https://github.com/mastra-ai/mastra/pull/26589); [search-summary] [DEV, "this workflow run was not suspended" error](https://dev.to/devamaz/mastra-this-workflow-run-was-not-suspended-error-4o3a)

#### CrewAI, AutoGen / AG2
- **I could not reach primary docs for either, and the secondary sources conflict.**
  CrewAI models work as *Crews* (autonomous agent teams, state passed as task outputs
  sequentially) and *Flows* (event-driven, deterministic control over execution paths, state
  and branching), with guidance to combine them. On persistence, sources disagree outright:
  one comparison table rates CrewAI persistence "Basic", another calls it a platform feature,
  a third describes a shared crew store that is "often a local SQLite database". None cites
  official CrewAI docs. — [search-summary] [DataCamp, CrewAI vs LangGraph vs AutoGen](https://www.datacamp.com/tutorial/crewai-vs-langgraph-vs-autogen); [search-summary] [Galileo, AutoGen vs CrewAI vs LangGraph vs OpenAI Agents](https://galileo.ai/blog/autogen-vs-crewai-vs-langgraph-vs-openai-agents-framework)
- **AutoGen/AG2: state is the transcript.** "state lives in the conversation history: each
  agent reads past messages to decide what to do", in-memory by default; one source states
  AutoGen "does not provide native state persistence across conversations", implying an
  external layer is required in production. AG2 is described as a community-led fork
  preserving the backward-compatible v0.2 `GroupChat` API, with Microsoft's line characterised
  as maintenance-mode. **All of this is third-party and unverified.**
  — [search-summary] [DataCamp comparison](https://www.datacamp.com/tutorial/crewai-vs-langgraph-vs-autogen); [search-summary] [thinking.inc, CrewAI vs AutoGen](https://thinking.inc/en/tool-comparisons/crewai-vs-autogen/)

### Inferences
- The three state models map cleanly onto three costs. Message-log state is cheapest to adopt
  and worst to query (you cannot ask "what is the current gearing assumption" without
  replaying). Channel/graph state is the only one where the agent's state is *the application's
  state* and can be read directly by a UI. Step-journal state is the only one that survives a
  process death mid-step without re-running the step.
- For a React SPA + serverless TypeScript target wrapping a deterministic engine, the
  channel/graph model is the closest match to what the SPA needs to render: a typed state
  object with versions is directly a view model. A message log is not.
- Vercel AI SDK is a loop primitive, not an agent runtime. Choosing it means you own
  persistence, HITL and durability yourself. That is a legitimate choice given a strong
  existing domain engine, but it should be an explicit one.

### Gaps
- LangGraph `StateSnapshot` field list, `get_state`, `get_state_history`, `update_state`
  semantics and the `checkpoint_writes` table layout: the Checkpointers and Stores docs pages
  live on `docs.langchain.com`, which does not resolve here. One search result asserts that
  "as each node within a super-step finishes, its outputs are written to the checkpointer's
  `checkpoint_writes` table", which lets completed nodes avoid re-running on resume
  — [search-summary] [LangChain Checkpointers docs](https://docs.langchain.com/oss/python/langgraph/checkpointers) — but I could not read the page.
- `RunState` serialization in the OpenAI Agents JS SDK (whether it is JSON-round-trippable, and
  across what versions) is undocumented on the page I read. This is the single most important
  unknown if that SDK were chosen for a serverless HITL flow.
- OpenAI AgentKit: no substantive findings at all.
- CrewAI and AutoGen/AG2: no primary source read. Everything above is third-party and
  internally inconsistent. Do not cite these in a recommendation without verification.

---

## Q3. Checkpointing and durability — surviving crashes and serverless timeouts

### Takeaway
Three live approaches: **graph checkpointing with a tunable durability mode** (LangGraph),
**transcript mirroring to an external store with a dual-write contract** (Claude Agent SDK's
`SessionStore` — the only published, read-verified pattern specifically designed for stateless
serverless hosts), and **step-journalled durable execution** (Temporal, Inngest, Restate).
All three persist at step boundaries and isolate side effects; they differ in whether they
replay deterministic code or journal step results.

### Cited Findings

#### LangGraph durability
- **Three durability modes with explicit trade-offs.** `"exit"` checkpoints only at the end of
  a run — fastest, and "it saves only when a run ends, so it can't recover from a crash
  mid-run". `"async"` writes checkpoints in the background while the next step runs, with "a
  small risk of skipping checkpoints if the process crashes". `"sync"` — "Changes are persisted
  synchronously before the next step starts" — gives the strongest guarantee at a performance
  cost. Default is `durability="async"`, persisting on every super-step.
  — [search-summary] [LangChain reference, Durability](https://reference.langchain.com/python/langgraph/types/Durability); [search-summary] [aegra issue #500](https://github.com/aegra/aegra/issues/500)
- `MemorySaver` loses everything on process restart; Postgres is the production path, created
  with `from_conn_string(...)` and `setup()`. On LangChain's hosted Agent Server, "persistence
  is handled automatically, with no manual checkpointer or store setup."
  — [read] [LangGraph persistence (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/persistence.mdx)

#### Claude Agent SDK `SessionStore` — the published serverless pattern
- **The problem statement is exactly the serverless one.** "Serverless functions, autoscaled
  workers, and CI runners don't share a filesystem. A shared store lets replicas resume each
  other's sessions." — [read] [Claude Agent SDK, Persist sessions to external storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **The adapter interface is two required + four optional methods.** Required:
  `append(key: SessionKey, entries: SessionStoreEntry[]): Promise<void>` and
  `load(key: SessionKey): Promise<SessionStoreEntry[] | null>`. Optional: `listSessions(projectKey)`,
  `listSessionSummaries(projectKey)`, `delete(key)`, `listSubkeys({projectKey, sessionId})`.
  `SessionKey = { projectKey: string; sessionId: string; subpath?: string }`.
  — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **`projectKey` encodes the working directory**, so you must resume from a cwd matching the
  original run's — a real constraint for a serverless deployment where cwd is incidental.
  `subpath` is set for subagent transcripts and sidecars, e.g. `subagents/agent-<id>`; when
  undefined the key refers to the main transcript.
  — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **Dual-write architecture, with a non-obvious ownership rule.** The subprocess always writes
  locally first and the SDK forwards the same batch to `append()`, "so the store is a mirror of
  the local transcript rather than a replacement for it." Which copy outlives the run depends
  on the path: a fresh session leaves the local transcript as the durable copy and the store as
  a copy; **a run resumed from the store deletes its local copy at run end, so the store holds
  the only durable copy.** — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **Mirror writes are best-effort, and the failure mode is documented.** If `append()` rejects,
  the SDK retries up to two more times with a short backoff (three attempts total); a call that
  times out is **not** retried "since the original call may still land". If the batch still
  fails the SDK logs it, emits `{ type: "system", subtype: "mirror_error" }` into the iterator,
  **drops the batch**, and continues the query. Because a retried batch can re-deliver entries
  that already landed, "deduplicate by `entry.uuid` in your `append()` implementation." On a
  run resumed from the store, "a dropped batch has no surviving copy once the run ends."
  — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **Resume from the store works by materialising a temp config dir.** The SDK asks the store for
  the transcript *before* spawning the subprocess, writes it into a temporary config directory,
  runs with `CLAUDE_CONFIG_DIR` pointing there, and deletes the directory at run end.
  — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **Two options are incompatible with a store and throw at startup:** `persistSession: false`
  (removes the local writes the mirror is built from) and file checkpointing
  (`enableFileCheckpointing`, which writes backups straight to local disk and is not mirrored).
  — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **Reference adapters exist for all three storage shapes**, with the storage model spelled
  out: object store = one part file per `append()`, `load()` lists/sorts/concatenates parts
  (S3); key-value = one list per transcript pushed to by `append()` and read in range by
  `load()`, plus a sorted session index (Redis); relational/document = one row per entry stored
  as JSON ordered by an insert-assigned key (Postgres). They are **not published as packages** —
  you copy the closest one and adapt it. Both SDKs also ship a **conformance suite** asserting
  the behavioural contract (TS: copy `examples/session-stores/shared/conformance.ts`; Python:
  `run_session_store_conformance` from `claude_agent_sdk.testing`).
  — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **`load` must return deep-equal entries, not byte-equal**, so a binary-JSON column that
  reorders object keys is fine. — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **Compaction changes what resume sees.** `getSessionMessages({ sessionStore })` "returns the
  linked message chain the agent would see on resume" — after auto-compaction, "a session whose
  store holds 503 raw entries may return 18 messages". For raw history you must call
  `store.load(key)` directly. — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **`forkSession` is not a byte copy**: it reads the source entries, rewrites every `sessionId`
  field and remaps message UUIDs, then appends under a new key — an adapter-level `CopyObject`
  shortcut would leave stale session IDs. — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **The SDK never deletes from your store.** "Retention is the adapter's responsibility."
  Local transcripts are swept separately by `cleanupPeriodDays`; a run resumed from the store
  leaves no local transcript, "so for those runs your store's retention is the only retention
  there is." — [read] [Claude Agent SDK session-storage](https://code.claude.com/docs/en/agent-sdk/session-storage)
- **The honest fallback the docs themselves recommend.** Among the three ways to resume across
  hosts, the third is: "**Don't rely on session resume.** Capture the results you need (analysis
  output, decisions, file diffs) as application state and pass them into a fresh session's
  prompt. This is often more robust than shipping transcript files around."
  — [read] [Claude Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)

#### Claude Code dynamic workflows — result-level resume
- **The runtime journals each agent's result**, "which is what makes a run resumable within the
  same session." Every run writes its script to a file under the session's directory in
  `~/.claude/projects/`. — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Replay rules are explicit and worth copying.** On relaunch, agents replay in start order:
  completed agents return saved results; "**The first agent whose prompt differs from the
  previous run** ... runs again, and so does every agent after it, even ones that completed."
  Agents still running when you stopped start over. A **failed** agent runs again "and so does
  every agent that started after it, even ones that completed" — so "a failure in the middle of
  a fan-out reruns work that already finished." Worked example: A, B, C, D with B failing →
  relaunch returns A from cache and runs B, C, D again.
  — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Determinism is enforced, not requested.** "Claude Code makes `Date.now()`, `Math.random()`,
  and a no-argument `new Date()` throw inside the script, so that a relaunched run repeats the
  same `agent()` calls. Pass a timestamp in through `args` instead." Also: `import()` in a
  script fails the run before it starts. — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Cloud/VM-reclaim durability.** "In a cloud session, Claude Code also saves the run's results
  with the session's conversation history, which survives when the session's VM is reclaimed."
  When saved results can't be found at all, relaunch fails with a `nothing to resume` error
  rather than silently restarting. — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)

#### Durable execution engines
- **Temporal**: most mature; workflow/activity split separates deterministic orchestration from
  side effects; heaviest ops footprint (described as four services plus a database); Signals,
  Updates and Worker Versioning cited as strengths; one source reports a first-party
  integration with the OpenAI Agents SDK. — [search-summary] [comuvia, Durable Execution for AI Agents 2026](https://comuvia.ai/articles/durable-execution-for-ai-agents-temporal-vs-inngest-vs-restate-vs-prefect); [search-summary] [turion.ai comparison](https://turion.ai/blog/temporal-vs-restate-vs-hatchet-vs-inngest-durable-execution-agents-2026/)
- **Restate**: single server binary with embedded state (RocksDB); **journals results of steps
  rather than replaying deterministic code**, so it carries fewer determinism constraints;
  keyed virtual objects described as a fit for per-session agent state.
  — [search-summary] [comuvia](https://comuvia.ai/articles/durable-execution-for-ai-agents-temporal-vs-inngest-vs-restate-vs-prefect); [search-summary] [spheron](https://www.spheron.network/blog/ai-agent-workflow-orchestration-temporal-inngest-restate-gpu-cloud/)
- **Inngest**: event-driven functions in TypeScript or Python; one binary, SQLite by default,
  Postgres to scale. **Durability depends on step names staying stable — rename a step and an
  in-flight run can't recover.** — [search-summary] [comuvia](https://comuvia.ai/articles/durable-execution-for-ai-agents-temporal-vs-inngest-vs-restate-vs-prefect)
- **Inngest AgentKit** is the TypeScript-native combination: multi-agent Networks with a shared
  typed `State`, a `router` function receiving `lastResult` and `callCount` to decide the next
  agent, and inference steps running through Inngest `step.ai` for automatic retries and cached
  results. One 2026 comparison calls it pre-1.0 and notes it assumes Inngest in your stack.
  — [search-summary] [inngest/agent-kit](https://github.com/inngest/agent-kit); [search-summary] [AgentKit Networks docs](https://agentkit.inngest.com/concepts/networks); [search-summary] [open-multi-agent, Best TypeScript multi-agent frameworks 2026](https://open-multi-agent.com/blog/best-typescript-multi-agent-frameworks-2026/)
- The common underlying pattern across all three, per multiple sources: persist progress at step
  boundaries, replay deterministic code, isolate side effects. DBOS, Vercel Workflow and
  LangGraph checkpointers are listed as alternatives. These are vendor/blog sources from 2026
  that **do not agree on a best choice** (Temporal for regulated workloads vs. Restate for
  minimal ops). — [search-summary] [cadenya comparison](https://cadenya.com/other-content/durable-execution-for-ai-agents); [search-summary] [comuvia](https://comuvia.ai/articles/durable-execution-for-ai-agents-temporal-vs-inngest-vs-restate-vs-prefect)

### Inferences
- The Claude Agent SDK `SessionStore` contract is the most directly transferable design in this
  whole research set, regardless of which framework is chosen: an append-only entry store keyed
  by `{projectKey, sessionId, subpath}`, with `append`/`load` as the only required operations,
  dedup by entry UUID, deep-equal (not byte-equal) round-tripping, and retention owned by the
  adapter. Those five properties are what any serverless agent run state needs.
- The dual-write "which copy is authoritative" rule is a trap worth designing out: a store that
  is sometimes a mirror and sometimes the sole copy has two different durability guarantees
  depending on how the run started. A design that makes the external store authoritative from
  the first write avoids reasoning about that at all.
- The dynamic-workflows replay rule — *a changed prompt invalidates that agent and everything
  after it* — is effectively content-addressed memoisation, and is a better fit for a
  deterministic finance engine than transcript replay: engine inputs hash, so engine results
  can be cached and invalidated exactly.
- Determinism enforcement by **making `Date.now()` and `Math.random()` throw** is a technique
  worth stealing outright for any replayable orchestration layer. It converts a silent
  non-determinism bug into a startup failure.

### Gaps
- I did not read any primary Temporal, Inngest or Restate documentation. All engine-specific
  claims in this section are `[search-summary]` and should be verified against vendor docs
  before any of them is recommended.
- No read-verified source on Vercel Workflow / Vercel's own durable agent primitives, despite
  the target stack being serverless TypeScript. This is a material gap for the recommendation.
- No published figures on checkpoint write amplification or latency cost of LangGraph
  `durability="sync"` vs `"async"`.

---

## Q4. Human-in-the-loop: approval gates, interrupts, resuming a paused run

### Takeaway
LangGraph's `interrupt()` / `Command(resume=...)` is the best-documented pattern and its
**critical, easily-missed semantic is that the interrupted node re-executes from its
beginning on resume** — so any side effect before the interrupt call runs twice unless it is
idempotent. Mastra's typed `suspendSchema`/`resumeSchema` is the strongest TypeScript-native
equivalent. The Claude Agent SDK handles approvals *in-loop* via `canUseTool` rather than by
suspending the run, which is a different and simpler model.

### Cited Findings

#### LangGraph interrupt/Command — read-verified semantics
- **`interrupt(value)` pauses at the call site and saves state through the checkpointer. It
  requires a checkpointer and a `thread_id` in config.** The payload must be JSON-serializable.
  Callers see it on `stream.interrupts` (Python, `stream_events(..., version="v3")`) or under
  `__interrupt__` in the `invoke()` result. "Execution waits indefinitely. When resumed, the
  resume value becomes the return value of `interrupt()`."
  — [read] [LangGraph interrupts (docs source)](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)
- **Typed resume validation.** Python `response_schema` (requires `langgraph>=1.2.12`) validates
  resume values against a Pydantic model, TypedDict or dataclass, raising
  `pydantic.ValidationError`; a JSON Schema dict is exposed but **not validated**. JS
  `responseSchema` takes a Zod schema (requires `@langchain/langgraph` 1.4.16 or later) and
  raises `ZodError`. — [read] [LangGraph interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)
- **Resume is `Command(resume=...)` / `new Command({ resume: ... })`**, passed as the input to
  `invoke()`, `stream()` or `stream_events()` with the same `thread_id`. It "is the only
  `Command` form meant as input" — `update`, `goto` and `graph` are for returning from nodes,
  and multi-turn conversation should use a plain input instead.
  — [read] [LangGraph interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)
- **Node re-execution is the headline trap.** "The node restarts from its beginning, not from
  the line where `interrupt()` was called. Code before the interrupt runs again." The documented
  remedies: make pre-interrupt side effects idempotent, move them after the interrupt, or move
  them into a separate node. For subgraphs invoked as functions, **both** the parent node and
  the subgraph node re-execute from their start.
  — [read] [LangGraph interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)
- **A bare `try/except` or `try/catch` around `interrupt()` swallows the pause signal** — you
  must re-throw after handling other errors. — [read] [LangGraph interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)
- **Multiple interrupts.** Parallel branches each calling `interrupt()` can be resumed in one
  invocation by mapping each interrupt ID to its resume value. **Within a single node, matching
  is strictly index-based** — keep the order of `interrupt()` calls consistent, don't skip them
  conditionally, don't loop over non-deterministic data.
  — [read] [LangGraph interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)
- **Dynamic vs static interrupts, with an explicit recommendation.** Dynamic `interrupt()` can
  go anywhere and be conditional on application logic, and is "the recommended mechanism for
  human-in-the-loop work." Static `interrupt_before`/`interrupt_after` (JS:
  `interruptBefore`/`interruptAfter`) pause around named nodes, settable at compile or run time,
  "meant for debugging and stepping through nodes", and are **"not recommended for
  human-in-the-loop workflows"**. Static interrupts also require a checkpointer and resume by
  invoking with no input (`None`/`null`).
  — [read] [LangGraph interrupts](https://raw.githubusercontent.com/langchain-ai/docs/main/src/oss/langgraph/interrupts.mdx)

#### Mastra
- Typed suspend/resume via `suspendSchema` and `resumeSchema`, `result.status === 'suspended'`,
  `result.suspended` as an array of step IDs, and `run.resume({ resumeData, step })` callable
  from an HTTP endpoint, an event handler or a timer. Snapshots persist across restarts and
  deployments. (Full detail under Q2.) — [read] [Mastra suspend-and-resume](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)
- Mastra distinguishes a **human gate** (`suspended`) from a **timed wait** (`waiting`, via
  `.sleep()`/`.sleepUntil()`). — [read] [Mastra suspend-and-resume](https://raw.githubusercontent.com/mastra-ai/mastra/main/docs/src/content/en/docs/workflows/suspend-and-resume.mdx)

#### Claude Agent SDK — approvals in-loop, not by suspension
- **Permission prompts and `AskUserQuestion` do not end the call.** "Within a single `query()`
  call, the agent already takes as many turns as it needs, and permission prompts and
  `AskUserQuestion` are handled in-loop (they don't end the call)."
  — [read] [Claude Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- **The gate is three interacting options plus a callback.** `allowedTools` auto-approves listed
  tools; `disallowedTools` blocks regardless of other settings; `permissionMode` sets how much
  oversight. In `"default"` mode, "Tool calls that need approval and aren't covered by allow
  rules trigger your `canUseTool` callback; **no callback means deny**." `"plan"` mode explores
  and plans without editing source files. `"dontAsk"` never prompts and hard-denies anything
  that would prompt — chosen when "you ... prefer a hard deny over silent reliance on
  `canUseTool` being absent". `"auto"` uses a model classifier to review shell commands and
  network requests. Tool rules can be scoped, e.g. `"Bash(npm *)"`.
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **A denied tool is a normal loop event.** "When a tool is denied, Claude receives a rejection
  message as the tool result and typically attempts a different approach or reports that it
  couldn't proceed." A `PreToolUse` hook that rejects a call prevents execution and Claude
  receives the rejection instead. Hooks "run in your application process, not inside the agent's
  context window, so they don't consume context."
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **Workflow-level approval gate, with per-mode behaviour.** A dynamic workflow run shows an
  approval prompt listing the planned phases, with options "Yes, run it", "Yes, and don't ask
  again for `<name>` in `<path>`", "View raw script", "No". In `claude -p` and the Agent SDK
  Claude Code **never** shows this prompt — the `Workflow` tool call goes through normal
  permission evaluation, so it is gated by an allow rule (`Workflow` or `Workflow(<name>)`),
  `auto` mode's classifier, a `PreToolUse` hook, or a `canUseTool` callback.
  — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Explicit limitation: no mid-run sign-off inside a workflow.** "No mid-run user input — A run
  pauses on its own only for agent permission prompts and a usage-limit wait. **For sign-off
  between stages, run each stage as its own workflow.**"
  — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)

#### OpenAI Agents SDK (JS)
- Approval interruptions come from local function tools that require approval. Rejection:
  `result.state.reject(interruption, { message })`. With
  `toolExecution.preApprovalInputGuardrails` enabled, input guardrails run *before* the
  interruption is recorded, and a `rejectContent` result is returned as the tool output so no
  approval is requested at all; if allowed, approval is still requested, and after approval the
  input guardrails run **again** right before the tool executes. Rejection message precedence:
  per-call `message` → `toolErrorFormatter` → default "Tool execution was not approved."
  — [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)

#### Published practitioner patterns (unverified)
- The common shape: checkpoint state, park the request in a queue with a time limit, resume from
  the checkpoint when a human responds; a state machine in which the execution thread suspends
  and the proposed action, context and an **idempotency key** are saved to an external store.
  Generating the idempotency key *before* the interruption is presented as how you guarantee a
  resumed action runs once. Suggested approval TTLs ~7 days for ordinary operations, 24 hours for
  sensitive ones — practitioner defaults, not a standard. A named hazard: **OAuth tokens can
  expire during a long wait**, so the action can break even after approval. Gating policy advice
  is to gate by consequence — low-risk actions run with logging, irreversible or high-cost
  actions require approval. — [search-summary] [digitalapplied, HITL escalation design 2026](https://www.digitalapplied.com/blog/human-in-the-loop-escalation-design-ai-agents-2026); [search-summary] [agentdraft, HITL approval for autonomous agents](https://agentdraft.io/blog/human-in-the-loop-approval-autonomous-agents); [search-summary] [explainx, when to gate agents](https://www.explainx.ai/blog/human-in-the-loop-ai-when-to-let-agent-run-2026)

### Inferences
- LangGraph's node-restart-on-resume and Mastra's step-level snapshot are the same constraint
  seen from two sides: **the resumable unit must be idempotent**. For a finance model this is
  benign — recomputing a deterministic engine run is free of side effects — but writing a
  version, emailing a lender pack or committing a scenario is not. Those belong after the gate
  or in their own node/step.
- The index-based matching of multiple `interrupt()` calls within one node is a sharp edge that
  argues for one interrupt per node, which is also what makes the pause addressable from a UI.
- The two gating models are not interchangeable. `canUseTool` keeps the process alive and is
  right for an interactive SPA session where a WebSocket or SSE connection is open.
  `interrupt()`/`suspend()` persists the pause and is right when the approver may be a different
  person, hours later, on a different device — which is the realistic case for a lender
  signing off a model assumption.

### Gaps
- I found no primary-source documentation on how a *function-based serverless platform* keeps a
  multi-day HITL wait cheap (i.e. no function billed while waiting). The pattern is obvious in
  principle — the wait lives in the store, not in a process — but I have no read-verified
  vendor page stating the mechanism or its cost.
- LangGraph durability-mode interaction with interrupts (whether `durability="exit"` can lose an
  interrupt) is not covered on the interrupts page I read, and the page says only that
  production should use a durable DB-backed checkpointer.

---

## Q5. Interruption and steering: redirecting an agent mid-run without losing its work

### Takeaway
Steering requires a persistent bidirectional session, not a request/response call. The Claude
Agent SDK makes this explicit: **streaming input mode supports queued messages and real-time
interruption; single-message mode does not**, and single-message mode is the one recommended for
stateless lambda environments. That is a direct architectural tension for a serverless target.

### Cited Findings
- **Two input modes with explicitly different capabilities.** Streaming input mode is "the
  **preferred** way to use the Claude Agent SDK ... It allows the agent to operate as a long
  lived process that takes in user input, handles interruptions, surfaces permission requests,
  and handles session management." Its listed benefits include "**Queued messages**: send
  multiple messages that process sequentially, with ability to interrupt" and real-time feedback.
  — [read] [Claude Agent SDK, Streaming Input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)
- **Single-message mode's limitations are stated as a warning**, and they are exactly the
  steering capabilities: it does **not** support direct image attachments, **dynamic message
  queueing**, **real-time interruption**, or natural multi-turn conversations. Its stated use
  case includes "You need to operate in a stateless environment, such as a lambda function."
  — [read] [Claude Agent SDK, Streaming Input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)
- **The streaming input shape is an async generator of user messages**, which is what makes
  mid-run injection possible: `query({ prompt: generateMessages(), options: {...} })` where
  `generateMessages(): AsyncGenerator<SDKUserMessage>` yields
  `{ type: "user", message: { role: "user", content }, parent_tool_use_id: null }` and can
  `await` arbitrarily long between yields.
  — [read] [Claude Agent SDK, Streaming Input](https://code.claude.com/docs/en/agent-sdk/streaming-vs-single-mode)
- **Queued-message semantics at a turn boundary are documented precisely.** "With streaming
  input, a message that is still queued when a turn ends at the max-turns limit stays queued.
  Claude Code doesn't add it to that turn's last model call. It starts a new turn for the
  message, and the max-turns count starts over for that turn. The budget total keeps
  accumulating across messages." — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **A streaming session survives errors that kill a one-shot call.** "A streaming input session
  stays alive, and you can keep sending messages, except after a session crash, which emits a
  final `error_during_execution` result and exits the process." A single-shot `query()` yields
  the final result message and then *throws*, and the underlying process exits non-zero.
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **What interruption costs, by orchestration shape.** The Claude Code comparison table's
  "Interruption" row: subagents — "Restarts the turn"; skills — "Restarts the turn"; agent teams
  — "Teammates keep running"; workflows — "**Resumable in the same session**". So a turn-by-turn
  orchestrator loses the turn on interruption, while a script-driven one loses only the
  in-flight agents. — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Pause and resume as a first-class run control.** A workflow run can be paused and resumed
  with `p` in the `/workflows` view; a stopped run is relaunched by asking Claude to relaunch
  with the same script, and "If agents from the stopped run haven't exited yet, Claude Code
  refuses the relaunch until they have, so a second copy of those agents can't run alongside
  them." Stopping the whole run "doesn't count any agent as failed", whereas stopping one agent
  alone "counts as failing" — and failing an agent reruns everything that started after it.
  — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Stopping usually keeps completed work**: "you can stop the run there at any time, usually
  without losing completed work." — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Anthropic's research system names the absence of mid-run steering as a top failure.**
  "Synchronous execution bottlenecks the flow of information, since the lead can't steer
  subagents mid-task and waits on the slowest one."
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Forking is the non-destructive alternative to steering.** `forkSession: true` creates a new
  session seeded with the original's history while the original "stays unchanged", giving two
  independently resumable sessions — but it branches the conversation, **not** the filesystem:
  "If a forked agent edits files, those changes are real and visible to any session working in
  the same directory." — [read] [Claude Agent SDK sessions](https://code.claude.com/docs/en/agent-sdk/sessions)
- OpenAI Agents SDK streaming: `stream: true` returns a `StreamedRunResult` emitting events as
  the model produces them, iterated with `for await`; summary properties are complete after the
  `completed` promise resolves. The page documents no mid-run input injection.
  — [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx)

### Inferences
- "Steerable" and "serverless" are in direct tension in every system I read. The resolution
  visible in the Claude Agent SDK's own design is to split the two: run the loop in a long-lived
  process (or a durable-execution worker) and let the serverless function be the *transport* —
  it appends a steering message to the run's queue and returns, while the loop picks it up at the
  next turn boundary. The queued-message semantics quoted above are exactly that contract.
- The cheapest honest version of steering for a React SPA is a **turn-boundary queue**, not true
  pre-emption: the UI writes a steering message to the run record, the loop drains the queue
  before each model call (the same slot `prepareStep` occupies in the Vercel AI SDK), and nothing
  in flight is cancelled. That loses no completed work and needs no process-level interrupt.
- Fork is underrated for a finance model: "what if we instead assumed X" is naturally a branch,
  and branching the *conversation* while the engine state is explicit and versioned avoids the
  filesystem-divergence problem that makes forking dangerous in coding agents.

### Gaps
- I did not find a read-verified API for *cancelling an in-flight tool call* (as opposed to
  stopping at the next turn boundary) in any framework. Claude Code's `x` key stops an agent in a
  workflow, but the docs describe re-signalling processes that are still running, implying
  cancellation is cooperative.
- No read-verified documentation of an `interrupt()`-style control method on the TypeScript
  Claude Agent SDK (the streaming-input page says the mode "handles interruptions" but names no
  method). The removed V2 `createSession()` API is explicitly gone as of 0.3.142.

---

## Q6. Sub-agent delegation: context in, context out, and when to delegate

### Takeaway
The consistent rule across Anthropic's product docs and engineering writing: **nothing is
inherited except the prompt you write, and nothing comes back except the final message.** That
makes the delegation prompt the entire interface, and makes the published failure mode —
vague delegation producing duplicated work and coverage gaps — predictable.

### Cited Findings

#### What crosses the boundary
- **In: only the Agent tool's prompt string.** "The only content you pass from parent to subagent
  is the Agent tool's prompt string, so include any file paths, error messages, or decisions the
  subagent needs directly in that prompt."
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **Out: only the final message.** "intermediate tool calls and results stay inside the
  subagent; only its final message returns to the parent ... The parent receives a concise
  summary, not every file the subagent read." The parent may further summarise it; to preserve it
  verbatim you must instruct that in the parent's prompt or `systemPrompt`.
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **Precise inheritance table.** A non-fork subagent receives: its own system prompt
  (`AgentDefinition.prompt`) plus the Agent tool's prompt; project CLAUDE.md (via
  `settingSources`, unless `omitClaudeMd`); tool definitions (inherited or the `tools` subset).
  It does **not** receive: the parent's conversation history or tool results; preloaded skill
  content unless listed in `AgentDefinition.skills`; the parent's system prompt. It does inherit
  the main session's extended thinking configuration.
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **The return channel is treated as untrusted.** From v2.1.210, Claude Code "scans the final
  message for instruction-shaped patterns before the parent reads it": control-tag imitation such
  as a `<system-reminder>` block is neutralised in place by inserting a backslash after the
  opening angle bracket; a line starting with `Human:` or `Assistant:` gets a backslash before
  the colon; permission-configuration mentions are kept as written. A `[harness: ...]` marker
  line is prepended for control-tag or permission-config matches. "it never removes or rewords
  the subagent's text." — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **`AgentDefinition` fields (TypeScript).** Required: `description` ("Natural language
  description of when to use this agent"), `prompt`. Optional: `tools`, `disallowedTools` (accepts
  `mcp__server`, `mcp__server__*`, `mcp__*` patterns), `model` (alias or full ID, including
  `'inherit'`), `skills`, `memory` (`'user'|'project'|'local'`), `mcpServers`, `initialPrompt`,
  `maxTurns`, `background`, `omitClaudeMd`, `effort`, `permissionMode`.
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **Subagents are resumable.** A completed subagent's Agent tool result includes a text block
  containing `agentId: <id>`; resume by capturing `session_id`, parsing `agentId`, then passing
  `resume: sessionId` with the agent ID in the prompt. A subagent stopped at `maxTurns` has its
  output "marked as partial, so Claude knows the run is unfinished". Built-in `Explore` and `Plan`
  agents are one-shot and return no `agentId`. Subagent transcripts are stored in separate files
  and persist independently of the main conversation.
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **Hard caps on the delegation tree.** `CLAUDE_CODE_MAX_SUBAGENT_SPAWN_DEPTH` default **3**
  layers (set `1` to stop subagents spawning their own); `CLAUDE_CODE_MAX_CONCURRENT_SUBAGENTS`
  default **20**, returning `Concurrent subagent limit reached` as the Agent tool result when
  exceeded; `maxBudgetUsd` counts subagent spend and at the cap refuses new subagents
  (`Budget limit reached`), stops running background subagents, and ends the query with
  `error_max_budget_usd`. — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **Budget overshoot is bounded but non-zero.** Spend is compared to the cap *after* model
  responses arrive, so "Spend can therefore pass the cap by up to the cost of that one response,
  plus anything that subagents still running at that moment spend before they stop."
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **Model-specific delegation behaviour is documented.** "Claude Opus 5 delegates to subagents
  more readily than earlier models, so the depth, concurrency, and spend limits matter most on
  queries that run Opus 5." With the `claude_code` system prompt preset on Opus 5, Claude Code
  adds a line telling Claude not to call the Agent tool unless asked; with a custom prompt that
  line is absent. "Either instruction only steers Claude, so set the limits as well."
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)

#### When to delegate vs inline
- **Four stated benefits of delegating**: context isolation, parallelization ("independent
  subtasks finish in the time of the slowest one rather than the sum of all of them"),
  specialized instructions and knowledge, and tool restrictions. Context-efficiency guidance:
  "Use subagents for subtasks ... The main agent's context grows by that summary, not by the full
  subtask transcript." — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents); [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **The scale boundary is stated explicitly.** "Subagents work well for a few delegated tasks per
  turn. For runs that coordinate dozens to hundreds of agents, use the `Workflow` tool, which
  moves the orchestration into a script the runtime executes outside the conversation context."
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents)
- **Effort scaling by query complexity, from the research system**: simple fact-finding — one
  agent with 3–10 tool calls; comparisons — 2–4 subagents; complex research — more than 10. The
  lead runs 3–5 subagents in parallel and subagents run 3+ tools in parallel, which "cut research
  time by up to 90% on complex queries."
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Delegation prompt requirements, learned from failure.** "Vague delegation instructions caused
  duplicated searches and coverage gaps. Each subagent needs a clear objective, output format,
  tool and source guidance, and task boundaries."
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Return size, quantified.** A sub-agent "returns only a condensed, distilled summary of its
  work", often **1,000–2,000 tokens**.
  — [read] [Anthropic, Effective context engineering for AI agents](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Pass references, not payloads, when the output is large.** "Subagents can write outputs to
  external storage and pass lightweight references back to the coordinator, which reduces
  information loss and token overhead."
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **The measured payoff, and its price.** A lead agent on Claude Opus 4 with Claude Sonnet 4
  subagents "outperformed single-agent Opus 4 by 90.2% on the internal research eval." Agents use
  about **4x** the tokens of chat; multi-agent systems about **15x**. In the BrowseComp analysis
  "token usage alone explained about 80% of performance variance", with tool call count and model
  choice bringing three factors to about 95%. **Note: this is Claude 4-generation data from the
  original post, so treat the specific numbers as of that writing, not as current.**
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Structured delegation with typed returns, in the workflow runtime.** An `agent()` call with a
  `schema` returns JSON matching the shape instead of prose; the schema is checked before the
  subagent starts and a provably self-contradictory schema fails the call without starting the
  agent (named example: a `required` key that `additionalProperties: false` rules out). If output
  still fails validation after **five** attempts the call fails with the last validation failure;
  `MAX_STRUCTURED_OUTPUT_RETRIES` changes the count. Primitives: `agent()` (one subagent),
  `pipeline()` (one per list item), `parallel()` (a set at once), `phase()` (grouping in the
  progress view), `log()`, and the `args` global.
  — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Cross-checking as a delegation pattern, not just fan-out.** "it can have independent agents
  adversarially review each other's findings before they're reported, or draft a plan from
  several angles and weigh them against each other, so you get a more trustworthy result than a
  single pass." `/deep-research` "votes on each claim, and returns a cited report with claims
  that didn't survive cross-checking filtered out", and when verifier agents cannot check a claim
  (rate limit, API error) "the report lists that claim as unverified instead of counting it as
  refuted." — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **The dispute worth recording.** Cognition AI argued against parallel subagents because of
  context isolation; Anthropic's write-up presents the orchestrator approach as a counterpoint.
  — [search-summary] [trilogyai, The multi-agent moment](https://trilogyai.substack.com/p/the-multi-agent-moment)
- OpenAI's equivalent axis is handoff (peer-to-peer; the delegated agent receives the conversation
  history and takes over) versus agents-as-tools (a central orchestrator keeps control).
  — [search-summary] [OpenAI Agents SDK docs](https://openai.github.io/openai-agents-python/agents/)

### Inferences
- The delegation interfaces split on one question: **does the sub-agent see the parent's
  history?** Claude Agent SDK subagents do not (prompt only); OpenAI handoffs do (history is
  carried over). The first is a function call with an explicit argument list; the second is a
  continuation. For auditable finance work the first is strictly better — the inputs to a
  sub-task are written down and reviewable, which is also what makes the sub-task reproducible.
- `schema` on a delegated call plus pre-flight schema validation is the single most transferable
  idea here for this codebase: a sub-agent that must return typed JSON cannot return a narrative
  that smuggles an unsourced number past a reviewer. It converts delegation into a typed
  boundary.
- "Pass lightweight references back" and "store outputs externally" is the same insight as the
  dynamic-workflow design (intermediate results in script variables, not context): the orchestrator
  should hold pointers to engine runs, not prose about them.

### Gaps
- No read-verified guidance on *when not to delegate* beyond the scale boundary and the Opus 5
  over-delegation note. The threshold at which delegation's 15x token cost stops paying for
  itself is not published in anything I read.
- CrewAI's and AutoGen's delegation context semantics are unverified.

---

## Q7. Documented failure modes of agent loops, and mitigations

### Takeaway
The failure modes are well documented and the mitigations are boringly consistent: hard step
caps, hard spend caps, repeat-call detection, concurrency and depth caps, forced determinism, and
compaction plus external memory for context exhaustion. The most important documented subtlety is
that **budget enforcement is cooperative** — checked between round trips — so every cap overshoots
by one in-flight call.

### Cited Findings

#### Runaway loops and budget exhaustion
- **Anthropic's own prescription is a maximum iteration count**: "...include stopping conditions
  (such as a maximum number of iterations) to maintain control."
  — [read] [Anthropic, Building Effective Agents](https://www.anthropic.com/engineering/building-effective-agents)
- **Caps as shipped defaults.** Claude Agent SDK: `maxTurns` (no default limit) and
  `maxBudgetUsd` (no default limit), with "Setting a budget is a good default for production
  agents" and a named hazard for unbounded runs on open-ended prompts ("improve this codebase").
  OpenAI Agents SDK JS: `maxTurns` **default 10**, throwing `MaxTurnsExceededError`. Vercel AI
  SDK: **default 20 steps** when `stopWhen` is unset.
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop); [read] [openai-agents-js running-agents](https://raw.githubusercontent.com/openai/openai-agents-js/main/docs/src/content/docs/guides/running-agents.mdx); [search-summary] [Vercel, AI SDK 5](https://vercel.com/blog/ai-sdk-5)
- **Overshoot is inherent and documented.** Claude Agent SDK: spend is compared to the cap after
  each model response, so spend can exceed it "by up to the cost of that one response, plus
  anything that subagents still running at that moment spend before they stop. Leave headroom for
  this when you set the cap." — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- The same cooperative-enforcement limitation is stated independently: "the agent loop checks
  tokens, wall-clock time, and tool calls against budget between round-trips, which means a single
  in-flight call is not interrupted." — [search-summary] [arXiv 2607.00038, Stop Hand-Holding Your Coding Agent](https://arxiv.org/pdf/2607.00038)
- **Three independent ceilings, none substituting for another.** A step ceiling stops endless tool
  calling; a dollar ceiling catches cheap steps whose growing context inflates cost; a time ceiling
  catches hung tools. Budgets should be checked in code before each model call, not asserted in the
  system prompt. — [search-summary] [getreadyforagents, Agent cost runaway detection](https://www.getreadyforagents.com/blog/agent-cost-runaway-detection-token-enforcement-production/); [search-summary] [dev.to, Give your agent a budget](https://dev.to/gabrielanhaia/give-your-agent-a-budget-cost-ceilings-that-stop-runaway-loops-6i9)
- **Rate-based circuit breaker as an alternative to total spend**: one report describes a
  10,000 tokens-per-minute threshold catching a runaway loop within 60 seconds, claiming healthy
  agents rarely sustain more than ~3,000–4,000 tokens/minute. **Single-source blog numbers; treat
  as a starting point to tune, not a standard.** — [search-summary] [getreadyforagents](https://www.getreadyforagents.com/blog/agent-cost-runaway-detection-token-enforcement-production/)
- **Repeat-call (thrash) detection, concrete proposal**: flag the same tool with identical
  arguments 3 times in a row by injecting a note telling the model it is repeating itself and
  should change approach; stop the run at 5 repeats. Same proposal: default step cap of 40 plus a
  configurable per-run token budget. **A GitHub issue, not documentation.**
  — [search-summary] [Fluxify issue #643](https://github.com/Fluxify-rest/Fluxify/issues/643)
- **A motivating incident, reported third-hand**: two agents ping-ponging requests with no budget
  cap in a LangChain pipeline, surfacing days later as roughly **$47,000** on a billing dashboard;
  the post-mortem named the missing per-agent ceiling and the lack of pre-execution enforcement.
  **Unverified single blog source — do not cite as fact.** — [search-summary] [getreadyforagents](https://www.getreadyforagents.com/blog/agent-cost-runaway-detection-token-enforcement-production/)
- **Caps on the agent tree, as production defaults** (restating Q6): depth default 3, concurrency
  default 20, plus budget. In the workflow runtime: up to 16 concurrent agents by default (fewer on
  fewer CPUs, configurable 1–256 via `CLAUDE_CODE_WORKFLOW_MAX_CONCURRENT_AGENTS`); up to 4,096
  items in a single `parallel()` or `pipeline()` call, with a longer list rejected because "A
  silent cap would drop part of the workload without telling the script"; and **1,000 agents total
  per run**, whose stated reason is literally "Prevents runaway loops". A `Large workflow` warning
  fires above 25 scheduled agents or a projected 1.5 million tokens, and is advisory only.
  — [read] [Claude Agent SDK, Subagents](https://code.claude.com/docs/en/agent-sdk/subagents); [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)
- **Stall detection with bounded retries.** An agent whose output stops arriving for the stall
  window restarts from the same prompt, shown as `(retry 1)` / `attempt 2 (stalled)`; at most
  **five** restarts, so a sixth stall fails the call with one of three named errors
  (`agent stalled on all 6 attempts`, `agent lost its reply on all 6 attempts`,
  `agent abandoned after 6 attempts`). "The new attempt starts without the stalled attempt's
  transcript. Files the stalled attempt already changed stay changed, and the tokens it spent stay
  in the run's total." Per-agent override `stallMs`; global
  `CLAUDE_ASYNC_AGENT_STALL_TIMEOUT_MS`. — [read] [Claude Code, dynamic workflows](https://code.claude.com/docs/en/workflows)

#### Context exhaustion
- **Context rot is the named mechanism.** As context grows "the model's ability to accurately
  recall information from that context decreases"; context is "a finite resource with diminishing
  marginal returns". The stated goal is the "smallest possible set of high-signal tokens".
  — [read] [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Compaction, and what it costs you.** "Compaction is the practice of taking a conversation
  nearing the context window limit", summarizing it, and starting a new window with the summary;
  maximize recall first, then improve precision; clearing old tool results is a light-touch form.
  In the SDK, compaction is automatic and emits `{ type: "system", subtype: "compact_boundary" }`
  (TS: a separate `SDKCompactBoundaryMessage`). **The operational consequence is stated plainly:
  "Compaction replaces older messages with a summary, so specific instructions from early in the
  conversation may not be preserved. Persistent rules belong in CLAUDE.md ... rather than in the
  initial prompt, because CLAUDE.md content is re-injected on every request."** Customisation
  routes: a summarization-instructions section in CLAUDE.md (the compactor "matches on intent, so
  the section header is free-form"), a `PreCompact` hook receiving a `trigger` field
  (`manual`|`auto`), and sending `/compact` as a prompt.
  — [read] [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents); [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **Structured note-taking / external memory.** The agent writes notes "persisted to memory
  outside of the context window" and pulls them back later (to-do lists, NOTES.md), cited with
  Claude playing Pokémon as a long-horizon example. In the research system, "The lead saves its
  plan to memory, because context beyond 200,000 tokens gets truncated", agents summarize completed
  phases and store key information externally, and "When context runs low, they can spawn fresh
  subagents and hand off state."
  — [read] [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents); [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Just-in-time retrieval over preloading.** Agents keep lightweight references (file paths,
  stored queries, links) and load content at runtime through tools; Claude Code uses this, trading
  speed for flexibility; a hybrid of some preloaded and some fetched on demand is also described.
  — [read] [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **What actually consumes context, per component.** System prompt (small fixed, always present);
  CLAUDE.md (full content every request, prompt-cached); tool definitions (built-in schemas every
  request; MCP schemas deferred by default via tool search); conversation history (grows with
  prompts, responses, tool inputs **and tool outputs**); skill descriptions (short summaries, full
  content only on invoke). "Large tool outputs consume significant context. Reading a big file or
  running a command with verbose output can use thousands of tokens in a single turn."
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)

#### Tool thrash and tool-set bloat
- **The tool-selection test.** A common failure is bloated tool sets: "if a human engineer can't
  definitively say which tool should be used" in a situation, the agent will struggle too.
  Curating a minimal viable toolset also makes context pruning easier.
  — [read] [Anthropic, Effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents)
- **Scope the tool surface per agent.** "Be selective with tools. Every tool definition takes
  context space. Use the `tools` field on `AgentDefinition` to scope subagents to the minimum set
  they need." Watch MCP server costs: with tool search off or fallen back, "each MCP server adds
  all its tool schemas to every request, so a few servers with many tools can consume significant
  context before the agent does any work."
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)
- **Observed thrash behaviours from a production multi-agent system.** Early versions "spawned
  excessive subagents for simple queries, searched endlessly for sources that didn't exist, and
  sent each other excessive updates." Agents "continued searching after they already had enough
  results, wrote overly long queries, chose wrong tools, and favored SEO-optimized content farms
  over authoritative sources."
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Mitigation framing: deterministic safeguards plus model-level adaptation.** "Deterministic
  safeguards such as retry logic and regular checkpoints are combined with the agent's own
  adaptation, such as telling it when a tool is failing." And on recovery cost: "Restarting from
  the beginning after an error is expensive, so the system resumes from where the agent was when
  the error occurred." — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Non-determinism as a debugging failure mode.** "Non-deterministic runs made debugging hard
  until full production tracing was added."
  — [read] [Anthropic, multi-agent research system](https://www.anthropic.com/engineering/multi-agent-research-system)
- **Parallel-execution safety.** Read-only tools (`Read`, `Glob`, `Grep`, and MCP tools marked
  read-only) can run concurrently; state-modifying tools (`Edit`, `Write`, `Bash`) run sequentially
  to avoid conflicts. **Custom tools default to sequential** and opt into parallelism via
  `readOnlyHint` in their annotations.
  — [read] [Claude Agent SDK agent loop](https://code.claude.com/docs/en/agent-sdk/agent-loop)

### Inferences
- Four of the caps in these docs are set at values that look like the sum of experience rather
  than theory (depth 3, concurrency 20, workflow concurrency 16, 1,000 agents per run, 5 stall
  retries, 5 structured-output retries). For a recommendation, the transferable principle is not
  the numbers but the **shape**: every unbounded dimension of a loop gets an explicit ceiling, the
  ceiling returns a typed result rather than throwing, and exceeding it is reported to the model
  as a tool result so it can adapt.
- "A silent cap would drop part of the workload without telling the script" is the same principle
  as this repository's rule that a missing measurement is not a measurement of zero. Reject the
  oversized request loudly instead of truncating it.
- The compaction warning — early instructions may not survive summarization, so persistent rules
  must be re-injected every request — is the single most actionable context finding for this
  codebase. Provenance rules, basis labels and the no-invented-numbers constraint must live in a
  re-injected system layer, not in the opening prompt of a long run, or a long session will
  silently lose them.
- Budget overshoot being bounded by one in-flight call means a cap is a *soft* guarantee. Any
  hard guarantee (e.g. "this run cannot cost more than X") has to be enforced outside the loop, by
  the thing that holds the API credential.

### Gaps
- No authoritative or standardised thresholds exist for repeat-call detection or token-rate
  circuit breakers. Every specific number I found for those two mitigations came from an
  individual blog post or GitHub issue, and I could not corroborate any of them.
- I found no read-verified published study of loop-detection effectiveness (e.g. false-positive
  rate of "same tool, same args, 3 times" as a thrash signal).
- The $47,000 runaway-cost incident is from a single blog and should not be repeated as fact.

---

## Cross-cutting notes for the report writer

- **Currency.** Everything tagged `[read]` was fetched on 2026-10-12. Two items are explicitly
  older and must be marked as such in any report: Anthropic's *Building Effective Agents* (late
  2024) and the ReAct paper (Yao et al., 2022). The multi-agent research system post's headline
  numbers (90.2% uplift, 4x/15x tokens, ~200k context) describe a Claude 4-generation system at
  time of writing, not current models.
- **Verification asymmetry to disclose.** The Anthropic/Claude side of this research is
  read-verified in depth, because `code.claude.com` and `www.anthropic.com` were the two reachable
  documentation hosts. LangGraph, Mastra, OpenAI Agents SDK and Vercel AI SDK are read-verified
  from **repo source** (docs `.mdx` and library `.ts`), which is primary but may lead the
  published release. **CrewAI and AutoGen/AG2 are not verified at all.** A report that presents
  these on an equal evidentiary footing would misrepresent the research.
- **Single conflicting-source note.** On Vercel AI SDK, the public docs/announcements name the
  step-count stop condition `stepCountIs`, while `packages/ai/src/generate-text/stop-condition.ts`
  on `main` defines `isStepCount`. I did not read the export site, so I cannot resolve which name
  a caller writes today.
