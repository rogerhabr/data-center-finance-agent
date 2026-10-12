# UI patterns for displaying long-running autonomous agent work

**Verification key.** Every claim is marked `[read]` (I fetched and read the page
myself) or `[search-summary]` (it comes only from WebSearch result text, which I
could not open to confirm in context).

**Sandbox limitation that shapes this whole file.** `WebFetch` had no DNS
resolution for any host except `raw.githubusercontent.com` — `aiuxplayground.com`,
`docs.devin.ai`, `docs.replit.com` and the rest returned `getaddrinfo ENOTFOUND`
before the proxy was even reached. Exactly one primary source could therefore be
read end to end: the Claude Code `CHANGELOG.md` on `raw.githubusercontent.com`.
**Everything else in this file is `[search-summary]` and is one evidential step
weaker than it looks.** Where a search summary quoted an official vendor doc
(Devin billing, Replit checkpoints, OpenAI's Operator post), I say so, but I
still did not read the page and the quote could be mis-scoped. Remedy: re-run
this brief with `docs.devin.ai`, `docs.replit.com`, `cursor.com`,
`code.claude.com`, `langfuse.com`, `docs.agentops.ai`, `w3.org` and
`openai.com` added to the environment's allowed domains, per
https://code.claude.com/docs/en/claude-code-on-the-web.

---

## Q1. Established display patterns for agent work in progress

### Takeaway
The pattern that recurs across every product examined is a **single scrolling
event stream of typed step rows, paired with a separate persistent plan/todo
panel that mutates in place** — the stream is append-only history, the panel is
current state. Progress for unknown-duration work is communicated by naming the
current activity plus a count (`3/7`), not by a percentage bar; terminal and IDE
surfaces add an indeterminate spinner carrying a live token counter.

### Cited findings

**Tabbed workspace + dedicated progress surface (Devin).** A product analysis
describes Devin's Workspace as **4 tabbed views: Shell (terminal), Browser,
Editor, and Planner**, the Planner being "a simple to-do list used by Devin to
plan what to do and track progress" — [ppaolo.substack.com](https://ppaolo.substack.com/p/in-depth-product-analysis-devin-cognition-labs) `[search-summary]`.
A later guide says Cognition's docs describe those three surfaces **plus a
"Progress" tab that unifies shell commands, code edits and browser activity in
one view** — [fast.io Devin session tools guide](https://fast.io/resources/devin-session-tools-guide/) `[search-summary]`.
**The two sources disagree on whether the fourth tab is "Planner" or "Progress"**;
I could not resolve this because `docs.devin.ai` would not resolve. Treat the
naming as unverified; the *shape* (three execution surfaces + one aggregated
progress surface) is agreed by both.

**Unified cross-surface stream.** The same guide's description of the Progress
tab — shell commands, code edits and browser activity interleaved in one view —
is the "one stream, many event types" pattern: the user reads a single
chronological narrative rather than correlating three logs —
[fast.io](https://fast.io/resources/devin-session-tools-guide/) `[search-summary]`.

**Step list with explicit fraction, not percentage.** A canvas node showing
`3/7` ("3 tasks complete out of 7 total") is cited as the progress affordance for
long-running agent work — [docs.pentagon.run](https://docs.pentagon.run/workflow/tasks) `[search-summary]`.
Opper's docs describe sidebar sections that "show agent status and progress bars
for long-running operations" — [docs.opper.ai](https://docs.opper.ai/opperator/custom-sidebars) `[search-summary]`.

**Screenshot-indexed step history with scrubbing (ChatGPT agent / Operator).**
A design review describes agent mode showing, on a browser inset, "all of the
logical steps and screenshots the AI walked through to complete a task", with
users able to "scrub back through the live video to view the steps in real time"
— [shapeof.ai](https://www.shapeof.ai/product/zoom) `[search-summary]`.
This is a third-party teardown, not OpenAI material.

**Terminal-surface status vocabulary (Claude Code).** The changelog shows a
deliberate three-state machine exposed to the host terminal: terminals
supporting Program Status Protocol (OSC 7501) "can show whether Claude Code is
working, waiting on you, or done" (2.1.295) — [Claude Code CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md) `[read]`.
A headless `claude -p` run that stays open "prints a stderr line saying what it
is waiting for" (2.1.295) — same source `[read]`. The working indicator is
treated as a correctness surface: it was fixed so it "stops with the reply
instead of spinning for several seconds afterward" in cloud sessions (2.1.290),
and in VS Code it "stops animating when reduced motion is enabled" (2.1.296) —
same source `[read]`.

**Spinner carrying a live token count.** Community tooling that replicates the
Claude Code spinner reproduces "a live ↓ N tokens count and a spinner that
animate[s] forward then backward" — [pi-claude-shimmer README](https://cdn.jsdelivr.net/npm/pi-claude-shimmer@1.0.5/README.md) `[search-summary]`.
A customisation tool is described as able to "restore token counter and elapsed
time" alongside the spinner — [Show HN: Tweakcc](https://hn.svelte.dev/item/45028282) `[search-summary]`.
So the de facto terminal composite is: **verb + indeterminate animation +
cumulative token count + elapsed time**, on one line.

**Indeterminate vs skeleton, for unknown duration.** Guidance is explicit: use a
shape-matched skeleton when the output's layout is known, and an indeterminate
spinner or bar when it is not — [skillselion loading-states](https://skillselion.com/skills/owl-listener/designer-skills/loading-states) `[search-summary]`.
"Use indeterminate indicators when the duration or progress of a process is
unknown or variable" — [uxdesign.cc, Loading & progress indicators](https://uxdesign.cc/loading-progress-indicators-ui-components-series-f4b1fc35339a) `[search-summary]`.
"Spinners should be used sparingly and never for long periods; supplement with
messages ('Checking availability…') or transition into a determinate bar once
you can size the job" — same source `[search-summary]`. For waits beyond ~10 s,
the recommendation is a combination: shimmer, backgrounding and
storytelling/tips — same source `[search-summary]`. Implementation details:
hold a skeleton at least ~300 ms to avoid a flash, and disable the animation
under `prefers-reduced-motion` — [skeleton loading-state spec](https://www.techinterview.org/post/3233475203/build-skeleton-loading-state-system/?format=md) `[search-summary]`.

**Text-only narration is a known failure mode.** A research paper on
computer-use agents ("Sidekick") finds current agent feedback is "primarily
text-based, requiring sustained attention to monitor progress", and proposes
ambient cues and multimodal summaries instead — [alphaxiv.org/abs/2607.17527](https://www.alphaxiv.org/abs/2607.17527) `[search-summary]`.

### Inferences
- The stable architecture is **two regions, different update semantics**: an
  append-only event stream (history, scrollable, never rewrites) and a
  mutable state panel (plan/todo, rewritten in place). Mixing them — rewriting
  the stream — is what makes agent UIs feel untrustworthy, because the user
  loses the audit trail.
- For a project-finance cockpit, the `3/7` fraction pattern maps directly onto
  the repo's own discipline: a step count with a denominator is defensible, a
  percentage synthesised from unknown remaining work is an invented number.
- Claude Code's OSC 7501 three-state model (`working` / `waiting on you` /
  `done`) is the minimal honest status vocabulary. A fourth state, `failed`, is
  needed for a finance engine, because a run that stopped is not a run that
  finished.

### Gaps
- Manus's actual progress UI could not be established. Search returned no
  description of its agent-computer sidebar or task progress display; the one
  Manus-specific result characterised its composer as "a task assignment bar,
  not a chat box", with Lite/Pro/Max selection before the run, and explicitly
  did not cover progress — [aiuxplayground.com Manus teardown](https://aiuxplayground.com/teardowns/manus/composer) `[search-summary]`, host unreachable for reading.
- No official source for Claude Code's todo-list rendering. The changelog has
  **no entries about the todo list at all** `[read]`, and search found only
  third-party spinner tools. The todo panel's visual design is therefore
  undocumented here.

---

## Q2. Showing a plan before and during execution, and deviation from it

### Takeaway
The dominant pattern is an **editable Markdown plan produced in a separate
read-only "plan" mode, approved as an artefact, then displayed as a live todo
list during execution** — with the plan treated as durable session state that
survives resume. Deviation display is the weakest area found: no product
examined was documented as visually marking "the agent departed from the
approved plan".

### Cited findings

**Plan mode as a distinct, non-mutating phase.** A guide describes Cursor's plan
mode as: "Agent researches the repo, asks clarifying questions, and produces a
Markdown plan (file paths, references). Edit the plan inline, then build" —
[developertoolkit.ai, Agent Modes Deep Dive](https://developertoolkit.ai/en/cursor-ide/build/agent-modes-deep-dive/) `[search-summary]`.
Devin is described as having "Ask mode for exploring the codebase and building a
plan without changing code" versus "Agent mode for full autonomous work" —
[fast.io Devin 2.0 guide](https://www.fast.io/resources/devin-2-0-guide.md) `[search-summary]`.

**Structured clarification inside the plan step.** Cursor's changelog is quoted:
"When creating plans, Cursor responds with clarifying questions… Cursor now
shows an interactive UI to easily answer questions" — [cursor.com/changelog](https://cursor.com/changelog/page/2) `[search-summary]`.
The same changelog is quoted for "Plan Mode now supports inline Mermaid
diagrams… with the option to send selected to-dos to new agents" — same source
`[search-summary]`. So a plan is not only text: it carries a diagram and its
line items are **dispatchable units**.

**Plan as durable session state.** Claude Code treats the plan as something that
must not be lost: "Plan mode is restored when resuming from the `--resume`
session picker or `/resume`" (2.1.292); "Plan mode is restored when resuming
with `--continue` or `--resume <session-id>`… A plan written in plan mode is no
longer lost when a cloud session's container restarts before the plan is shown"
(2.1.290) — [Claude Code CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md) `[read]`.
Plan approval is also an announced mode transition for accessibility: "Screen
reader mode announces the new permission mode when you approve a plan, including
via Shift+Tab" (2.1.288) — same source `[read]`.

**Plan-to-execution handoff is where products leak.** A Cursor feature request
states plan mode "still writes files before approval" and asks for "Nothing
writes to disk until I approve. Approve per hunk, per file, or 'Approve all.'" —
[forum.cursor.com](https://forum.cursor.com/t/manual-plan-approve-mode-in-cursor-custom-mode-delete-ui-bug/128090) `[search-summary]`.
I found no evidence this shipped.

**Plan visibility is surface-dependent, which users notice.** A forum post
complains the todo list produced by plan mode "is available in the editor view
but not in the Agents Window" — [forum.cursor.com, Agents Window is NOT GOOD](https://forum.cursor.com/t/agents-window-is-not-good/157226) `[search-summary]`.

**Planner decomposition.** A commentator's description: Devin's shell, editor and
browser "don't operate in isolation — they're orchestrated by Devin's planning
engine", which "decomposes [a task] into steps" —
[medium.com/@nitinmatani22](https://medium.com/@nitinmatani22/devins-cloud-sandbox-explained-shell-browser-and-editor-working-as-one-6e001f8c5d3c) `[search-summary]`.
Explicitly not an official account.

### Inferences
- A plan panel earns trust only if the **same plan object** is visible in every
  surface and survives interruption; the Cursor complaint above is evidence that
  a plan shown in one pane and absent in another reads as a bug.
- The deviation-display gap is an opportunity, not an oversight to copy. For a
  finance cockpit the cheap, honest version is to render each plan row with its
  outcome state (`as planned` / `changed` / `skipped` / `added mid-run`) and a
  one-line reason, so the delta between approved plan and executed plan is
  readable without diffing two documents.

### Gaps
- **No product examined was documented as visualising plan deviation.** No
  source described a "plan vs actual" view, a strikethrough-and-replace
  treatment, or a re-plan event marker. I cannot say whether this is absent from
  the products or merely absent from reachable documentation.
- Whether Cursor's plan mode now gates writes is unresolved — only a feature
  request was found, with no shipping confirmation.

---

## Q3. Approval and diff UX

### Takeaway
Two distinct granularities are in production: a **file-by-file diff list** as
the review surface for a completed batch of changes, and a **per-call permission
prompt** interrupting execution. Per-hunk approval and bulk approve/reject are
repeatedly requested but poorly evidenced as shipped; the review panel's design
is actively contested by users.

### Cited findings

**File-by-file diff as the pre-ship review surface (Factory Droid).** A Factory
Desktop update is reported to preview Droid's outputs inline: "documents and
PDFs open in a preview tab, live sites load in a built-in browser next to the
session, and code changes appear as a full file-by-file diff, so you know
exactly what changed before anything ships". The same update adds a "design
mode", where "you select an element directly in the preview and comment exactly
what you want changed" — [alphasignal.ai](https://alphasignal.ai/news/factory-s-droid-lets-developers-click-and-edit-ai-code-without-switching-windows) `[search-summary]`.
That comment-on-the-artefact affordance is the most directly transferable idea
found for a finance cockpit: annotate the rendered output, not the log.

**Change-by-change accept/reject as the core loop.** Users describe Cursor's
workflow as "review the code and go change by change seeing not only what the AI
did, but actually accepting or rejecting changes" — [2hatslogic.com](https://www.2hatslogic.com/?p=22126) `[search-summary]`.

**The review panel is contested.** A forum thread titled "Can we remove this
'Review' panel in the agent? (Make it opt-in at least)" reports that clicking a
file in the agent's list of changed files "opened the file in the editor" rather
than showing the classic file-by-file diff — [forum.cursor.com](https://forum.cursor.com/t/can-we-remove-this-review-panel-in-the-agent-make-it-opt-in-at-least/147619) `[search-summary]`.
Lesson: a review surface that replaces, rather than supplements, the diff list
is experienced as a regression.

**Per-hunk and bulk approval as an explicit ask.** "Approve per hunk, per file,
or 'Approve all.'" — [forum.cursor.com](https://forum.cursor.com/t/manual-plan-approve-mode-in-cursor-custom-mode-delete-ui-bug/128090) `[search-summary]`.
This is the clearest statement found of the three-tier granularity users want.

**Per-call permission prompts with denial reasons (Claude Code).** The changelog
shows the prompt is a typed, per-tool object, not a generic confirm: "Write,
Edit, NotebookEdit, LSP, and single Read, Grep, and Glob rows now show why a mod
denied the call" (2.1.292) `[read]`. Diff fidelity is explicitly caveated in the
UI rather than overstated: the Bash edit diff note "says the listed files
changed while the command ran, which can include writes by other processes"
(2.1.293), and for a chained command containing `git merge`, `pull` or
`checkout`, "the Bash changed-files view lists files without full diffs"
(2.1.290) — same source `[read]`. There is a dedicated `/diff` panel, and
notifications are sequenced around it: "Toasts and notifications no longer wait
unseen while the `/diff` panel or dialog is open" (2.1.296) — same source `[read]`.
Approval prompts are also focus-managed: in VS Code, "a permission prompt that
appears behind an open dialog no longer takes keyboard focus, so a key pressed
in the dialog can't answer it" (2.1.290) — same source `[read]`.

**Bulk control over fan-out.** "Permission prompts from background agents show
the Ctrl+X Ctrl+K shortcut that stops all background agents" (2.1.296) —
[Claude Code CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md) `[read]`.
That is bulk *rejection* surfaced inside the approval prompt itself.

**Ask-before-acting in a browser agent.** OpenAI's Operator post is quoted: "it
requests permission from the user before taking action so that they can
interrupt, take over, or stop tasks at any point in the process" —
[openai.com/blog/introducing-operator](https://openai.com/blog/introducing-operator) `[search-summary]`.

**Preview-plus-code as the approval surface in app builders.** Lovable "offers a
live preview and switch to code mode when (or if) you need deeper control" —
[superdesign.dev](https://superdesign.dev/blog/v0-vs-lovable) `[search-summary]`.

### Inferences
- The honest design is **two separate approval affordances for two separate
  risks**: a blocking per-action prompt for irreversible side effects, and a
  non-blocking batch diff review for reversible content changes. Conflating them
  produces either prompt fatigue or unreviewed writes.
- Claude Code's practice of **labelling the diff's own limitations in the diff
  note** is the pattern most aligned with this repository's rules: a change list
  that cannot guarantee attribution says so on screen rather than implying
  precision it lacks.

### Gaps
- No documented **side-by-side** (two-pane) diff for agent output was found in
  these results; all evidence points to unified/inline diffs and file lists.
  Absence of evidence only.
- v0's and Lovable's diff surfaces are undocumented in anything I reached —
  [softr blog comparison](https://v2.softr.io/blog/v0-vs-lovable) describes v0
  only as turning "text prompts or screenshots into React components with
  Tailwind CSS styling" `[search-summary]`, with no diff feature.
- No source gave the visual specification of a bulk approve/reject control
  (placement, affordance, confirmation).

---

## Q4. Control affordances: stop, pause, resume, rewind, steering

### Takeaway
Stop/interrupt and **checkpoint-restore** are the two affordances with real
documentation; true *pause-and-resume* of a mid-flight agent is essentially
absent, replaced by interrupt-then-resteer. Replit's checkpoint model and Claude
Code's `/rewind` are the two concrete implementations, and both restore
**conversation state as well as files** — which is the design detail that makes
rewind actually useful.

### Cited findings

**Checkpoints as whole-app snapshots with a timeline (Replit Agent).** Per
search quoting Replit's docs: checkpoints are "snapshots of the whole app
state", created automatically "at key development milestones", each recording
"project files, AI conversation context, and connected databases". Restore is
done from the Agent tab by picking a checkpoint and choosing **"Rollback to
here"**, behind a confirmation warning. Database data is restored only if
"Restore databases" is enabled under additional rollback options. Checkpoints
also appear "as commits in the Git pane", and "In Agent chat, click the history
icon to access a complete timeline of all checkpoints". A rollback "removes all
changes made after that point, including edits by you or AI-powered features and
AI conversation context" — [docs.replit.com, Checkpoints and rollbacks](https://docs.replit.com/features/version-control/checkpoints-and-rollbacks) `[search-summary]`.

**Rewind as a first-class menu with its own performance budget (Claude Code).**
The rewind menu is reachable two ways — "the rewind menu (Esc Esc or `/rewind`)"
— and was fixed so it "no longer freezes for hundreds of milliseconds per
keypress when the conversation holds a very large pasted stack trace or source
file" (2.1.290). `/rewind` "now lists a prompt sent while Claude was still
working" (2.1.290), i.e. the rewind list includes steering messages as restorable
points. Durability is explicit: "A prompt sent after `/rewind` is no longer
lost, and removed turns no longer reappear, when the session moves to the
background or is resumed after being killed" (2.1.287) —
[Claude Code CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md) `[read]`.

**Interrupt semantics are precise and heavily engineered.** From the same
changelog `[read]`: an interrupt "now ends the turn while Claude waits for an MCP
server's resource list, instead of waiting for a timeout" (2.1.295); "Esc now
stops a self-paced `/loop` that was moved to the background" (2.1.295); "Esc, or
No without feedback, on a permission prompt now stops the turn" (2.1.293); and
Esc during a `UserPromptSubmit` hook "no longer ends headless sessions, clears
the typed prompt, or lets an unchecked prompt through" (2.1.296). Context-
sensitivity matters: "Esc in the agents view now just reopens the session instead
of confirming a restart" (2.1.290).

**Backgrounding is a distinct control from stopping.** Same source `[read]`:
"`←` now stops a turn or `!` command that was running when the session moved to
the background, instead of letting it finish out of sight" (2.1.296); a
"Backgrounding cancelled" message appears when you stop a turn while `←` waits
for the current tool to finish (2.1.295); "Stopping a long-running MCP tool call
from the tasks panel or a connected client now tells Claude" (2.1.295). There is
a **Background tasks dialog / tasks panel** as a named surface (2.1.288–2.1.289).

**Steering by takeover (browser agents).** OpenAI's Operator post is quoted:
users "can interrupt, take over, or stop tasks at any point in the process", and
"When in takeover mode, Operator does not collect or screenshot information
entered by the user" — [openai.com/blog/introducing-operator](https://openai.com/blog/introducing-operator) `[search-summary]`.
A demo transcript adds "Operator won't take screenshots while you have control"
— [gotranscript.com](https://gotranscript.com/public/exploring-chatgpts-new-ai-agent-feature) `[search-summary]`.
Operator became ChatGPT agent mode on 17 July 2025 and the standalone
`operator.chatgpt.com` was shut down — [sdtimes.com](https://sdtimes.com/ai/chatgpt-now-has-an-agent-mode/) `[search-summary]`.

**Steering by selective intervention across parallel runs.** Devin 2.0 "expects
you to run concurrent agents, each with its own cloud IDE, and to intervene
selectively" — [fast.io Devin 2.0 guide](https://www.fast.io/resources/devin-2-0-guide.md) `[search-summary]`.

**Idle sleep as an implicit pause.** Devin "usually sleeps after about 0.1 ACU of
inactivity", attributed to Cognition's own Japanese and Chinese docs —
[usagebar.com](https://usagebar.com/blog/when-does-devin-usage-reset) and
[docs.devin.ai/ja/admin/billing/usage](https://docs.devin.ai/ja/admin/billing/usage) `[search-summary]`.

**Cross-product rewind landscape.** A community extension README states that
Claude Code (`/rewind`), Gemini CLI (`/rewind`), OpenCode (`/undo`) and Cline
(Checkpoints) all have rewind or undo features, and describes its own pattern as
"a `/rewind` command with a checkpoint browser, diff preview before restore, and
an Esc+Esc shortcut for quick files-only rewind" — [pi-rewind README](https://cdn.jsdelivr.net/gh/cullendotdev/pi-rewind@main/README.md) `[search-summary]`.
Third-party; the Claude Code half of that claim is independently confirmed
`[read]` above.

### Inferences
- The matrix that emerges: **stop** is universal; **rewind/checkpoint** is in
  Claude Code, Replit, Cline, Gemini CLI, OpenCode; **takeover** is specific to
  browser/computer-use agents; **pause-and-resume** is effectively nobody's
  feature. For a finance cockpit, "pause" is better implemented as *checkpoint +
  stop*, because a half-executed calculation held in memory is not a resumable
  state a reviewer can inspect.
- Two design details are doing the heavy lifting and should be copied: restoring
  **conversation context alongside artefacts** (Replit, Claude Code), and
  **opt-in scope for destructive restore** (Replit's separate "Restore
  databases" toggle). A rollback that silently reverts an input the user typed
  by hand is a data-loss event.
- "Backgrounding cancelled" is a small but instructive message: it names the
  race between *stop* and *background*, instead of leaving the user guessing
  which won.

### Gaps
- Cursor's checkpoint/restore UI: search returned nothing. Unknown, not absent.
- No layout-level description (button placement, icon, modal copy) of any stop
  or rewind control was found except Replit's "Rollback to here" label and
  Claude Code's keybindings.

---

## Q5. Cost, budget, time and step-count display

### Takeaway
The mature pattern is a **three-tier cost hierarchy — per-session, per-
organisation, per-enterprise — with the per-session figure openable by any user**
(Devin's Session Insights), plus caps set administratively. On the terminal side,
cost is a live, always-visible status-line element with a hard spend cap flag.

### Cited findings

**Three-tier consumption reporting (Devin, attributed to official docs).**
Enterprise admins see total ACU consumption at **Settings > Consumption** in
Enterprise Settings; org admins see **Settings > Consumption Analytics** in
Organization Settings; and "Any user can see the ACU cost of a specific session
from **Session Insights**" — [docs.devin.ai/ja/admin/billing/usage](https://docs.devin.ai/ja/admin/billing/usage) `[search-summary]`.
Self-serve plans show "monthly usage, remaining quota, and on-demand credit
balance" under **Settings > Plans**; enterprise admins "set ACU limits per
organization" — same doc set, Japanese and Chinese pages `[search-summary]`.
A third-party guide adds that the usage panel shows ACUs consumed in the current
billing period plus remaining balance, and that sessions show ACU cost after
completion — [fast.io ACU guide](https://fast.io/resources/devin-acu-guide/) `[search-summary]`
(less reliable).

**A named compute unit, not raw tokens.** Devin's unit of account is the **ACU
(Agent Compute Unit)** — [fast.io ACU guide](https://www.fast.io/resources/devin-acu-guide.md) `[search-summary]`.
Pooling: "ACU consumption is pooled across the team by default on Team plans" —
same source `[search-summary]`, unverified against Cognition's docs.

**Live cost in the status line, plus a hard budget flag (Claude Code).** The
changelog names four coupled cost surfaces in one entry: "`/cost`, the status
line, `--max-budget-usd`, and the SDK's cost figures now price Sonnet 5.5 cache
reads at $0.10 per million tokens (previously $0.20)" (2.1.296) —
[Claude Code CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md) `[read]`.
So: an on-demand command, an always-on status element, **an enforced budget
ceiling (`--max-budget-usd`)**, and a programmatic figure, all driven by one
price table. Token accounting is treated as a correctness surface in its own
right: counts for some models "no longer fail behind some gateways" (2.1.296),
and counts behind a Bedrock-backed gateway — "which `/context` and large file
reads use" — "now come from AWS's CountTokens API" (2.1.295) — same source `[read]`.
There is also a `/context` surface distinct from `/cost` `[read]`.

**Per-session and per-run cost in observability consoles.** AgentOps "tracks LLM
API costs per session and per run" — [thewearify.com](https://thewearify.com/ai-agent-observability-tools/) `[search-summary]`.

**Community demand indicates what a built-in indicator should look like.**
Feature requests propose a status-bar format `[Tokens: 37K/200K | 18.5%]` and a
"ring-shaped indicator with color coding" — [github.com/anthropics/claude-code issue 10593](https://github.com/anthropics/claude-code/issues/10593)
and [claudeissues.com/issue/14207-feature](https://claudeissues.com/issue/14207-feature) `[search-summary]`.
A statusline tool displays values like `156,107 (100%)` —
[token-nerd README](https://cdn.jsdelivr.net/npm/token-nerd@0.4.1/README.md) `[search-summary]`.
Note that each of these formats **prints its denominator** (`/200K`, `(100%)`).

**Pre-run cost tier selection.** Manus's composer is described as offering a
choice of "Lite vs Pro vs Max before the agent runs" —
[aiuxplayground.com](https://aiuxplayground.com/teardowns/manus/composer) `[search-summary]`.

### Inferences
- `--max-budget-usd` is the one piece of evidence found for a **hard, enforced**
  cap rather than a dashboard that merely reports overspend after the fact. For
  a project-finance cockpit this is the pattern to copy: the cap is a parameter
  of the run, displayed next to the spend, so the spend always has a denominator.
- The community formats above independently converge on *spent / limit /
  percentage* — which is exactly this repository's "check the denominator before
  the rate" rule applied to cost. A bare "$4.12 spent" is not a budget display.
- Devin's "any user can open Session Insights" is a governance choice worth
  mirroring: per-run cost visible to the operator, aggregate cost visible to the
  administrator.

### Gaps
- **No source described how elapsed time is laid out** beyond Tweakcc's
  "restore token counter and elapsed time". I found no product documentation
  specifying a run-duration display (format, placement, whether it counts
  wall-clock or active compute).
- No source described a **step-count** display tied to budget (e.g. "step 14 of
  max 40"), despite step caps being common in agent frameworks.
- I could not verify any current ACU-to-dollar rate or quota figure; search
  results flagged conflicting free-tier and pricing numbers across sources.

---

## Q6. Distinguishing agent output from user-authored or deterministic content

### Takeaway
This is the least-solved area examined. The best available guidance is to carry a
**dedicated AI visual treatment in the design system itself**, and to distinguish
*AI features* from *AI-generated content* — with GitLab Pajamas, IBM Carbon and
Twilio Paste named as the rare systems that do. Visual badging alone is
documented as failing screen-reader users.

### Cited findings

**Design systems should carry an explicit AI treatment.** The argument is for
"implementing specialized visual treatment to consistently separate AI content
and features from non-AI content and features", noting few open-source systems
cover this, "with GitLab's Pajamas, IBM's Carbon, and Twilio's Paste among the
exceptions" — [uxdesign.cc, AI transparency in UX](https://uxdesign.cc/ai-transparency-in-ux-designing-clear-ai-interactions-ba9b6ba4761b) `[search-summary]`.

**Two different things need two different treatments.** The same article reports
Pajamas "distinguishes AI features from AI-generated content" and recommends
labels such as **"Summarized by AI"**, paired with a prompt for the user to check
the output — same source `[search-summary]`. The label therefore carries both
provenance *and* an instruction to verify.

**Badges alone break assistive technology.** A study of AI-media provenance
indicators finds current indicators are tied to platform-specific visuals such
as watermarks and floating labels, that "YouTube hides disclosures under
expandable menus, and these inconsistencies force users to relearn disclosure
patterns for each platform", and that inconsistent placement breaks
screen-reader workflows. It proposes "a canonical AI disclosure schema modeled
after C2PA" so assistive tools can read provenance independently of where a
badge appears — [arxiv.org/pdf/2505.16057](https://arxiv.org/pdf/2505.16057) `[search-summary]`.

**Provenance can be carried in the data layer and persist through edits.** Patent
filings describe authorship tokens applied at creation that persist through
subsequent edits to show provenance — [USPTO 12462318](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12462318)
and [USPTO 12493775](https://image-ppubs.uspto.gov/dirsearch-public/print/downloadPdf/12493775) `[search-summary]`.
These are claims in filings, not evidence of deployed UI.

**Change attribution can be honestly bounded.** Claude Code's Bash edit diff note
"says the listed files changed while the command ran, which can include writes by
other processes" (2.1.293) —
[Claude Code CHANGELOG](https://raw.githubusercontent.com/anthropics/claude-code/main/CHANGELOG.md) `[read]`.
That is a shipped example of a product *declining* to over-attribute authorship.

### Inferences
- The directly transferable rule for this repository: a provenance marker must be
  **a field on the value, not a style on the component**. Three bases already
  exist in this codebase (`published` / `derived` / `estimated`); the UI treatment
  should render that field, and the agent-authored-vs-engine-computed distinction
  is a fourth, orthogonal axis (who produced it) that needs its own field rather
  than a shared colour.
- Pajamas' pairing of a provenance label with a verify prompt ("Summarized by
  AI… check the output") is the same move as this repository's visible warning on
  an `estimated` value. One consistent chip component can carry both.
- Per the arXiv finding, any provenance chip must expose its meaning in text to
  assistive technology, not only as a coloured dot or an icon — which is also the
  WCAG 1.4.1 requirement in Q7.

### Gaps
- I could not read Pajamas, Carbon or Paste directly (hosts unresolvable), so the
  **exact tokens** — border treatment, background tint, icon, chip copy — are not
  established. This is the single most worthwhile follow-up if network access is
  widened: `design.gitlab.com`, `carbondesignsystem.com`, `paste.twilio.design`.
- No source found describes distinguishing agent output from **deterministic
  engine output** specifically (as opposed to from human-authored content). This
  particular need appears undocumented in public design guidance.

---

## Q7. Cockpit / operational dashboard design, and accessible dark-mode colour

### Takeaway
On layout, the defensible guidance is: a hub-and-spoke hierarchy where the
headline number is a **doorway, not a dead end**, progressive disclosure capped
at 2–3 levels, and type-size (not colour) carrying the primary/secondary
distinction. On colour, the specific dark-mode traps are saturated status
red/green failing contrast, naive inversion of light-mode hexes, and pure
`#000`/`#FFF`.

### Cited findings — layout and density

**Density has a cost, stated as a mechanism.** "Every extra unit of information
competes with the relevant units and diminishes their visibility", which is given
as the reason menus and filters that hide secondary detail help; filters "let
users focus on relevant subsets of information" —
[aufaitux.com, dashboard best practices](https://www.aufaitux.com/blog/best-practices-dashboard-project/) `[search-summary]`.
See also [uxdesign.cc, Designing for information density](https://uxdesign.cc/designing-for-information-density-69775165a18e) `[search-summary]`.

**Progressive disclosure, with a depth limit.** Defined as showing "only the
information needed at a given point", revealing more on interaction. Key risks
are named: "hiding essential information, creating too many clicks, and
discoverability problems", with the recommendation to **limit disclosure depth to
2–3 levels** — [concepts.dsebastien.net](https://concepts.dsebastien.net/concept/progressive-disclosure/) `[search-summary]`.
Origin: formalised by J. M. Carroll and M. B. Rosson at IBM in the 1980s during
minimalist-instruction research, later popularised by Jakob Nielsen —
[blog.logrocket.com](https://blog.logrocket.com/ux-design/progressive-disclosure-ux-types-use-cases) `[search-summary]`.

**Signal that more detail exists.** A University of Waterloo project explores
"symbols, icons, and glyphs" to indicate hidden detail, revealed on click, hover
or zoom, noting applicability to data dashboards —
[uwaterloo.ca](https://uwaterloo.ca/women-in-computer-science/projects/project-17-visual-progressive-disclosure-information) `[search-summary]`.
Qlik's community design article covers the same ground as an explicit
"show more / show less" business-dashboard pattern —
[community.qlik.com](https://community.qlik.com/t5/Design/Show-More-Show-Less-Progressive-Disclosure-in-Business/ba-p/1466882) `[search-summary]`.

**A headline number must route somewhere.** "Revenue is a number, not a doorway"
— the argument being that a single headline figure gives no route to its causes;
executive dashboards work when they "mirror your org chart, with a hub at the top
routing to category dashboards" —
[definite.app](https://www.definite.app/blog/startup-executive-dashboards) `[search-summary]`.

**Drill-down as the hierarchy mechanism.** A management-dashboard analysis
describes drill-down/drill-up as refining KPIs hierarchically, where "a click on
the KPI opens a separate deep-dive page with further details" —
[pmc.ncbi.nlm.nih.gov/articles/PMC8166421](https://pmc.ncbi.nlm.nih.gov/articles/PMC8166421/) `[search-summary]`.
Collapsible tree structures with per-section expand/collapse give "a detailed or
consolidated view" from one layout — [teamguru.com](https://www.teamguru.com/blog/expand-your-kpis-objectives) `[search-summary]`.

**Hierarchy via type size.** Guidance to create visual hierarchy through "a much
larger primary metric font and a smaller secondary one", with drill-down to
detailed views — [tessl.io KPI dashboard design skill](https://tessl.io/registry/skills/github/secondsky/claude-skills/kpi-dashboard-design) `[search-summary]`.

**A real constraint on drill-down.** A Power BI thread notes a drill-down goes
deeper into an X-axis category, not from a count to a percentage — so "a single
big number that changes measure at each level may need a different design" —
[community.fabric.microsoft.com](https://community.fabric.microsoft.com/t5/Desktop/Combining-KPIs/td-p/187943) `[search-summary]`.

### Cited findings — colour and contrast

**Ratios.** Text and images of text at **≥ 4.5:1** under WCAG 1.4.3 (AA);
**3:1** for large text and interactive boundaries —
[dubbot.com, dark mode a11y](https://dubbot.com/dubblog/2023/dark-mode-a11y.html) and
[uxmagic.ai dark mode guide](https://uxmagic.ai/blog/dark-mode-ui-design-guide) `[search-summary]`.
**I did not reach w3.org**, so these thresholds are secondary-sourced; WCAG
1.4.11 (3:1 for UI component boundaries and meaningful graphics, which governs
status icons and chart segments) is from my own prior knowledge, **not** from any
source I read here — treat it as unverified.

**Avoid pure black and pure white.** Avoid `#000` backgrounds and `#FFF` text;
prefer "softer shades of black or dark grays while still meeting the 4.5:1
ratio" — [dubbot.com](https://dubbot.com/dubblog/2023/dark-mode-a11y.html) `[search-summary]`.

**Saturated status colours are the specific dark-mode failure.** "Bright,
saturated reds and greens are more likely to fail the WCAG color contrast ratio
criteria"; a dashboard that simply inverts its light-mode hex values ends up with
status indicators "vibrating aggressively against the dark surface". The fix
given is to **lighten the hue rather than only change its brightness**, with a
worked example mapping a brand blue to a lighter tint at **5.2:1** on dark —
[uxmagic.ai](https://uxmagic.ai/blog/dark-mode-ui-design-guide) `[search-summary]`.

**Colour is never the only signal.** "WCAG will still require more than just
color to convey meaning (SC 1.4.1)", so red/green must be paired with icons or
labels — [dubbot.com](https://dubbot.com/dubblog/2023/dark-mode-a11y.html) `[search-summary]`.

**Theme plumbing.** Declare `color-scheme: light dark` on `:root` and provide an
explicit override attribute, `data-theme="dark"`, so users can switch regardless
of OS setting — [uxmagic.ai](https://uxmagic.ai/blog/dark-mode-ui-design-guide) `[search-summary]`.
(This matches the dark-mode token contract already mandated for artifacts in this
environment.)

**Motion.** Respect `prefers-reduced-motion` on loading animation —
[techinterview.org skeleton spec](https://www.techinterview.org/post/3233475203/build-skeleton-loading-state-system/?format=md) `[search-summary]`
— and note Claude Code shipped exactly this for its working indicator in VS Code
(2.1.296) `[read]`.

### Inferences
- The product owner's three complaints map onto three different fixes, and
  conflating them will fail: *"visually rigid"* is a density-and-hierarchy
  problem (type-scale contrast, collapsible sections), *"unappealing colours"* is
  a dark-mode palette problem (lighten the hue, not the brightness; retire pure
  black), and *"pages too long"* is a progressive-disclosure problem (hub page
  with 2–3 levels of depth, not an endless single column).
- "Cockpit" in the sources resolves to **hub-and-spoke with drill-down**, not to
  a dense wall of gauges. The specific antidote to a long form is the Qlik
  show-more pattern plus a routing headline number: each section becomes a
  summary tile that opens its own deep-dive, with a glyph signalling that depth
  exists.
- For a finance model, the status palette must survive the 1.4.1 test, because
  the three bases (`published` / `derived` / `estimated`) are exactly the kind of
  meaning that must not be colour-only. Each needs an icon and a text label as
  well as a hue.

### Gaps
- **No authoritative cockpit-design source was found.** Search returned no
  aviation display standards, no driver-distraction guidelines, and no
  safety-critical display research; the one automotive "digital cockpit" hit was
  a brief, non-technical mention of adjusting "information density and layout in
  real time" with no supporting research —
  [horizons.questglobal.com](https://horizons.questglobal.com/?p=600) `[search-summary]`.
  The layout guidance above is general dashboard UX, not cockpit human-factors
  literature.
- **The term "inverted pyramid" returned nothing for dashboards.** No source used
  it. The findings above are the same idea under other names (hierarchy,
  drill-down, hub-and-spoke); if the brief's phrasing came from a specific
  source, I did not find it and cannot cite it.
- **WCAG itself was not read.** All contrast figures are secondary. Several
  results were auto-generated `pixeliro.com` "usage guide" pages self-reporting
  "WCAG AAA" scores with no authority; I excluded them. Any palette built on this
  file must be re-validated with a contrast checker against the normative W3C
  Understanding documents.
- **Braintrust and Langfuse run-timeline UIs are unverified.** Only AgentOps was
  described concretely: "session replay visualizes the full agent run as a
  step-by-step timeline" and the dashboard renders "sessions as interactive
  timelines", where you can expand a step to see its prompts and outputs —
  [thewearify.com](https://thewearify.com/ai-agent-observability-tools/) `[search-summary]`.
  For LangSmith, the only source naming the feature is a changelog entry saying
  traces can be visualised as a **waterfall graph** to find latency bottlenecks,
  see parallel versus sequential execution and tune response times —
  [changelog.langchain.com](https://changelog.langchain.com/announcements/ann_t0pJcFOimB0OD) `[search-summary]`;
  traces are otherwise described as a root run with child runs bound by a shared
  trace ID, forming a navigable timeline in which "branches, loops, retries, and
  conditional paths" can be inspected —
  [app.readytensor.ai](https://app.readytensor.ai/lessons/XOuxwqlmJmMG) `[search-summary]`.
  For Langfuse, a tutorial shows traces and spans measuring "the time taken for
  different steps" — [IBM Developer](https://developer.ibm.com/learningpaths/watsonx-orchestrate-agentops/observability-langfuse-telemetry/) `[search-summary]`
  — but **I found no explicit evidence of a Langfuse timeline view and none at all
  for a Braintrust step-level timeline**; one comparison frames Braintrust around
  eval-gated CI/CD instead — [latitude.so](https://latitude.so/blog/best-ai-agent-observability-tools-2026-comparison) `[search-summary]`.
  My `WebFetch` attempt at the Langfuse docs repo returned HTTP 404, so this gap
  is unclosed.
