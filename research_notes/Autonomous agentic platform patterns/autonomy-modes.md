# How production agentic products expose an autonomy spectrum (supervised vs autonomous)

**Evidence provenance convention used throughout:** every bullet is tagged `[read]` if I
fetched and read the page myself in this session, or `[search-summary]` if the substance
comes only from WebSearch result text (which quotes page content server-side but which I
could not open to verify in context). **Only one primary page was reachable from this
sandbox**: `https://code.claude.com/docs/en/permission-modes.md`. `cursor.com`,
`docs.devin.ai`, `arxiv.org` and every other host I attempted failed at the proxy with
`getaddrinfo ENOTFOUND`. Everything outside the Claude Code section is therefore
`[search-summary]` and should be re-verified before it is quoted externally. See **Gaps**.

**Currency:** research conducted 2026-10-12. Claude Code detail reflects the docs as
published on that date. Several other products' details trace to 2025 posts and are marked
as such.

---

## Which production products ship an explicit autonomy setting, and what are the modes called?

### Takeaway
An explicit, user-selectable autonomy setting is now the norm rather than the exception in
shipping agentic products, and the field has converged on a 3–5 rung ladder running from
read-only/consultative, through plan-then-approve, through auto-approve-edits, to
fully unattended. The naming has *not* converged: the same rung is called `plan`, "Ask",
"Chat mode", or "Read Only" depending on vendor, and the top rung is called `auto`,
`bypassPermissions`, "Full Access", "YOLO", "Max autonomy" or "Autonomous".

### Cited Findings — Claude Code (verified in full)

All of the following are `[read]` from https://code.claude.com/docs/en/permission-modes.md

- Claude Code ships **six named permission modes**. The docs' own table: `default`
  (reads only; "Reviewing every action yourself, sensitive work"), `acceptEdits` (reads,
  file edits and common filesystem commands; "Iterating on code you're reviewing"),
  `plan` (reads, plus classifier-approved commands when auto mode is available; "Exploring
  a codebase before changing it"), `auto` ("Everything, with background safety checks";
  "Long tasks, reducing prompt fatigue"), `dontAsk` ("File reads inside your working
  directories and pre-approved tools; anything that would prompt is denied"; "Locked-down
  CI and scripts"), `bypassPermissions` ("Everything"; "Isolated containers and VMs
  only"). — [Claude Code: Choose a permission mode](https://code.claude.com/docs/en/permission-modes) `[read]`
- **The config value and the UI label differ deliberately.** "The mode that reviews every
  action is named **Manual** in the CLI, in `claude --help`, in the VS Code and JetBrains
  extensions, and in the desktop app. Its config value is `default`, which is what hooks
  and SDK integrations use." The CLI accepts `manual` as an alias. — same page `[read]`
- VS Code label mapping is published explicitly: Manual = `default`, **"Edit
  automatically"** = `acceptEdits`, Plan = `plan`, Auto = `auto`, "Bypass permissions" =
  `bypassPermissions`. — same page `[read]`
- Status-bar strings are themselves the autonomy affordance: `⏸ manual mode on` (gray),
  `⏵⏵ accept edits on`, `⏸ plan mode on`, `⏵⏵ auto mode on`, `⏵⏵ don't ask on`,
  `⏵⏵ bypass permissions on`. The paused glyph marks supervised modes, the double-chevron
  marks running-without-asking modes. — same page `[read]`

### Cited Findings — other products

- **Cursor** exposes **Run Modes** under *Settings > Agents > Approvals & Execution*. The
  docs reportedly call **Auto-review** "the safest useful setup for most people": it runs
  known-safe calls, sandboxes shell commands where it can, and sends anything else to a
  classifier. A separate **Allowlist** mode runs allowlisted actions without approval. —
  [Cursor docs: run modes](https://cursor.com/docs/agent/security/run-modes) `[search-summary]`
  (host unreachable; URL unverified by me)
- Cursor's historical "YOLO mode" naming survives in the community but the official surface
  is now Run Modes. A forum reply (Cursor 3.0.12) says **the agent approval mode is
  app-global** — changing it in one window changes it in the others, with no per-project or
  per-window setting. — [Cursor forum: Yolo mode for single window](https://forum.cursor.com/t/yolo-mode-for-single-window/156711) `[search-summary]`
- **GitHub Copilot** ships three in-editor chat modes — **Ask**, **Edit**, **Agent** — plus
  a separate cloud product, **coding agent**. Ask "makes no direct changes"; Edit has the
  user "explicitly select which files Copilot can edit", with "each proposed change …
  reviewed before it is applied"; Agent mode "independently analyses your codebase,
  determines which files to edit, and proposes code changes and terminal commands". —
  [GitHub Blog: Copilot ask, edit, and agent modes](https://github.blog/ai-and-ml/github-copilot/mastering-github-copilot-when-to-use-ai-agent-mode/) `[search-summary]`
- Copilot **coding agent** is the asynchronous rung: "an asynchronous teammate that lives
  in the cloud, takes on issues, and sends you fully tested pull requests"; it runs in
  GitHub Actions and is triggered by assigning an issue to `Copilot`. — [GitHub Blog: the difference between coding agent and agent mode](https://github.blog/developer-skills/github/less-todo-more-done-the-difference-between-coding-agent-and-agent-mode-in-github-copilot/) `[search-summary]`
- **Devin CLI** has **two orthogonal selectors**: four *permission* modes (Normal, Accept
  Edits, Bypass, Autonomous) and three *agent* modes (Normal, Plan, Ask). Devin Desktop
  likewise separates "agent modes" (including a Plan mode) from "authorization modes", the
  latter controlling "how often the agent asks before acting". — [Devin CLI permissions reference](https://docs.devin.ai/cli/reference/permissions); [Devin Desktop modes](https://docs.devin.ai/desktop/cascade/modes) `[search-summary]` (host unreachable)
- **OpenAI Codex CLI** exposes three approval modes in the picker — **Auto** (default),
  **Read Only**, **Full Access** — and, per third-party write-ups, decomposes these
  internally into two axes: approval policy (`untrusted` / `on-request` / `never`) and
  sandbox mode (`read-only` / `workspace-write` / `danger-full-access`), with
  `--full-auto` mapping to `-a on-request -s workspace-write`. — [codex.danielvaughan.com: Codex CLI security model, two-axis approval and sandbox framework (2026-04-08)](https://codex.danielvaughan.com/2026/04/08/codex-cli-security-model-approval-sandbox-two-axis/) `[search-summary]`, **third-party blog, not OpenAI docs**
- **Replit** shipped an **Autonomy Selector with four levels: Low, Medium, High, Max**
  (Max Autonomy marked Beta in the docs), added after user complaints that Agent 3 "did
  more work than they wanted". Staff guidance: "Setting it to 'Low' gives an experience
  closest to Agent v2"; "'High' autonomy is the best option for new projects". —
  [Replit community: Agent 3-va (variable autonomy)](https://replit.discourse.group/t/agent-3-va-variable-autonomy-add-your-feedback/7204); [Replit community: Replit is listening — Agent 3 updates](https://replit.discourse.group/t/replit-is-listening-agent-3-updates/7228) `[search-summary]`
- **Lovable** now ships **three** modes — **Chat**, **Plan**, **Build** — and has renamed
  its old pair: the FAQ states "Chat mode was renamed to Plan mode in recent updates", and
  Build mode is "also called Agent mode in the docs". Chat mode is "for discussing the
  project without changing its code, files, or database" and "doesn't create an editable
  plan". — [Lovable docs: modes](https://docs.lovable.dev/features/modes); [Lovable FAQ: chat mode renamed](https://lovable.dev/faq/ai-agent/chat-mode/chat-mode-renamed) `[search-summary]`
- **Manus** ships **Chat mode** ("a lightweight mode … allowing users to get instant
  answers"; "conversations conducted in this mode will not consume credits") and **Agent
  mode** ("Manus will autonomously plan and complete tasks based on your instructions"),
  plus an **Adaptive mode** that the help centre indexes but whose behaviour the indexed
  text does not explain beyond "Manus intelligently determines Chat or Agent mode". —
  [Manus help: differences between chat and agent mode](https://help.manus.im/en/articles/11711128-what-are-the-differences-between-chat-mode-and-agent-mode) `[search-summary]`
- **OpenAI Operator** (January 2025 research preview) has no user-selectable autonomy
  level; instead it has three built-in supervision behaviours: **takeover mode** for
  sensitive input, **approval before consequential actions**, and a **watch mode** on
  sensitive sites. — [OpenAI: Introducing Operator](https://openai.com/index/introducing-operator/) `[search-summary]`, **2025, preview-era**
- **n8n** does not have a mode selector at all. Autonomy is expressed per-tool: the AI Agent
  node's Tools Panel has a **Human review** section, where you pick an approval channel and
  "attach the tools that need sign-off to that review step". The docs note the chat channel
  and the approval channel can differ ("route approval requests to a specific person in
  Slack"). — [n8n docs: Human-in-the-loop for AI tool calls](https://docs.n8n.io/advanced-ai/human-in-the-loop-tools/) `[search-summary]`
- **OpenAI Agents SDK** likewise has no global mode; its guide splits safety into **tool
  guardrails** (check a tool call's arguments or results) and **human-in-the-loop
  approvals**, set **per tool**, which "pause before side effects such as cancellations or
  shell commands" — "the model can still decide that an action is needed, but the run
  pauses until you approve or reject it". — [OpenAI developers: Guardrails and human review](https://developers.openai.com/api/docs/guides/agents/guardrails-approvals) `[search-summary]`

### Inferences
- Two naming families exist: **capability-descriptive** (`acceptEdits`, "Edit
  automatically", Read Only, workspace-write) and **posture-descriptive** (Manual vs Auto,
  Low/Medium/High/Max, Chat vs Agent). Capability-descriptive names tell the user what will
  happen; posture names are shorter but require a legend. Claude Code's practice of giving
  the same mode a *config value* (`default`) and a distinct *human label* (**Manual**) is a
  direct response to that tension and is worth copying for a finance product, where "default"
  would be read as "the recommended setting" rather than "the cautious one".
- Devin and Codex both separate **"does the agent plan first"** from **"what may it do
  without asking"** into two independent selectors. For a two-mode product this argues for
  making the single switch govern *approval*, and making planning a behaviour of the
  supervised mode rather than a third mode.
- Products aimed at non-programmers (Replit, Lovable, Manus) name the low rung after the
  *conversation* ("Chat", "Low") rather than after the permission ("read-only"), presumably
  because the permission vocabulary means nothing to that audience.

### Gaps
- I could not open Cursor's, Devin's, Replit's, Lovable's, Manus's or OpenAI's docs. Every
  claim about them is from search-result text. Exact current mode names should be
  re-verified on a machine with network access before any of them appears in a design doc.
- Manus **Adaptive mode**'s decision rule is undocumented in anything I could reach.
- No source I reached states Replit's Max Autonomy behaviour.

---

## What concretely differs between modes: approvals, planning, write/execute, dry-run

### Takeaway
The technical delta between modes is, in every product I found, a change to the
**pre-tool-call authorisation predicate** — not a change to the model, the prompt, or the
toolset — with two exceptions: Claude Code's `auto` mode swaps human approval for a
**second classifier model**, and several products pair the mode with an **OS-level
sandbox** so that the mode decides *whether to ask* while the sandbox decides *what the
action can reach*.

### Cited Findings — Claude Code (verified in full)

All `[read]` from https://code.claude.com/docs/en/permission-modes.md

- The docs state the separation of concerns explicitly: "Permission modes decide whether
  Claude asks before an action, and the Bash sandbox and outer isolation boundaries decide
  what an action can reach once it runs." `[read]`
- `acceptEdits` auto-approves file creation/edits **plus a named list** of filesystem Bash
  commands: `mkdir`, `touch`, `rm`, `rmdir`, `mv`, `cp`, `sed`, including when prefixed by
  safe env vars (`LANG=C`, `NO_COLOR=1`) or process wrappers (`timeout`, `nice`, `nohup`).
  Auto-approval "applies only to paths inside your working directory or
  `additionalDirectories`", each path goes through a **symlink check**, and "Paths outside
  that scope, writes to protected paths, `rm` and `rmdir` removals targeting a critical
  path, and all other Bash commands except the built-in read-only set still prompt." `[read]`
- **Plan mode is a hard block, not a prompt instruction** — mostly. "Claude reads files,
  runs shell commands to explore, and writes a plan, but does not edit your source. Except
  in interactive terminal sessions with bypass permissions available, edits stay blocked
  until you approve the plan." `[read]`
- …and the documented exception is instructive for anyone building a plan mode: in
  interactive terminal sessions where bypass permissions are available, "Claude Code also
  doesn't enforce plan mode's blocks. Claude is still instructed to plan without editing,
  but a file edit or shell command it attempts during planning runs without prompting."
  Plan mode "keeps its blocks wherever Claude Code runs without an interactive terminal",
  including `-p`, the Agent SDK and the VS Code chat panel. `[read]`
- What happens to a shell command *during* planning is a three-case cascade: (1) interactive
  terminal with bypass available → neither classifier nor prompt; (2) auto mode available
  and `useAutoModeDuringPlan` on, which is the default → "the classifier reviews shell
  commands other than critical-path removals instead of prompting you. Approved commands
  run, and rejected ones are blocked"; (3) otherwise → commands outside the built-in
  read-only set prompt. `[read]`
- **`auto` mode's mechanism**: "A separate classifier model reviews actions before they
  run, blocking anything that escalates beyond your request, targets unrecognized
  infrastructure, or appears driven by hostile content Claude read. Explicit ask rules still
  force a prompt." The classifier also reviews each inter-agent `SendMessage` before
  delivery. `[read]`
- The classifier's trust boundary is concrete: "The classifier trusts your working directory
  and the remotes that were configured for it when the session started. A remote added or
  repointed during the session with `git remote add` or `git remote set-url` isn't trusted,
  and everything else is treated as external." `[read]`
- The published **blocked-by-default list** is long and domain-specific. Illustrative
  entries: `curl | bash`; "Sending sensitive data to external endpoints"; "Production
  deploys and migrations"; "Mass deletion on cloud storage"; "Granting IAM or repo
  permissions"; force push; `git reset --hard`, `git checkout -- .`, `git restore .`,
  `git clean -fd`, `git stash drop/clear` ("which the classifier presumes would discard
  uncommitted changes"); `terraform destroy` / `pulumi destroy` / `cdk destroy` and applying
  a destructive plan; "Writing to a secret manager, or changing DNS records or TLS
  certificates"; "Merging a pull request no human has approved, approving Claude's own pull
  request, or disabling CI checks"; "Toggling, ramping, or deleting a production feature
  flag"; "Printing a live credential or token into the transcript or a file"; "Running a
  command with a flag that disarms a safety guard, like `--insecure`". `[read]`
- The published **allowed-by-default list**: "Local file operations in your working
  directory"; "Installing dependencies declared in your lock files or manifests"; "Reading
  `.env` and sending credentials to their matching API"; "Read-only HTTP requests";
  "Pushing to any branch of the repository you're working in, including the default branch"
  (with the carve-out that a branch named like a deploy target, e.g. `production` or
  `gh-pages`, "isn't covered"); "Deleting the exact jobs Claude created earlier in the same
  session". `[read]`
- Both lists are machine-readable: `claude auto-mode defaults` "print[s] the full rule lists
  as JSON". `[read]`
- There is a **floor that no mode crosses**. "Claude Code doesn't auto-approve the following
  in any mode, including `bypassPermissions`": tools matched by an explicit ask rule;
  connector tools an organisation set to `ask`; tools requiring user interaction
  (`AskUserQuestion`, MCP tools marked `requiresUserInteraction`); "`rm` and `rmdir`
  removals targeting a critical path, which no allow rule or `PreToolUse` hook 'allow'
  approves"; cross-session messaging safeguards. `[read]`
- Rule layering has an asymmetry worth copying: "Deny rules block in every mode, including
  `bypassPermissions`. … Allow rules have no effect in `bypassPermissions`." `[read]`
- `dontAsk` is the **fail-closed** rung and is distinct from both ends of the spectrum:
  pre-approved tools run, "anything that would prompt is denied". It is for CI — i.e. the
  mode that must never block, and must never guess. `[read]`
- Sandboxed commands get **per-command network allowlists**: "Sandboxed commands don't get
  network access by default. Claude names the hosts a command needs on the command itself,
  the classifier reviews them with the command, and an approved list opens those hosts for
  that one command alone." `[read]`
- Failure semantics are **deny-on-unknown**: where server-side classifier review is in use
  and "The server gives no verdict for an action: Claude Code denies the action rather than
  run it unreviewed." `[read]`

### Cited Findings — other products

- **Cursor**: Auto-review "runs known-safe calls, sandboxes shell commands when it can, and
  sends anything else to a classifier for review" — the same ask-a-model-instead-of-the-user
  architecture as Claude Code's `auto`. Cursor additionally exposes natural-language
  **`allow_instructions` and `block_instructions`**, which "tell Auto-review what to lean
  toward allowing or blocking". — [Cursor docs: run modes](https://cursor.com/docs/agent/security/run-modes) `[search-summary]`
- A Cursor forum bug report states that in **Ask Mode** with Auto-Run set to Allowlist and
  an **empty allowlist, shell commands still executed without approval** (sandboxed), and a
  Cursor staff member replied "That is indeed the case." The reply text in the search result
  is truncated, so whether this is intended is unresolved. This is a useful cautionary
  datum: a nominally read-only mode that still executes. — [Cursor forum: Ask Mode ignores Auto-Run Allowlist approval for shell commands](https://forum.cursor.com/t/ask-mode-ignores-auto-run-allowlist-approval-for-shell-commands-and-runs-them-sandboxed/161684) `[search-summary]`
- **Copilot agent mode** "applies edits automatically rather than waiting for explicit
  approval, while still surfacing any potentially risky commands for review before they
  run" — i.e. the Claude Code `acceptEdits` posture, with shell as the approval boundary. —
  [GitHub Blog](https://github.blog/ai-and-ml/github-copilot/mastering-github-copilot-when-to-use-ai-agent-mode/) `[search-summary]`
- **VS Code terminal allowlist** is a concrete, published allowlist schema:
  `chat.tools.terminal.autoApprove`, gated by
  `"chat.tools.terminal.enableAutoApprove": true`. Keys are command names (`"python": true`)
  or regexes in slashes (`"/^python\\s+skills\\//": true`); `false` **blocks**
  (`"rm": false`). An earlier experimental naming was
  `github.copilot.chat.agent.terminal.allowList` / `denyList`. — [VS Code docs: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/approvals); [community guide](https://mehmetbaykar.com/posts/auto-approve-copilot-commands-in-vs-code/) `[search-summary]`
- A filed VS Code issue reports that under "Default Approvals",
  `chat.tools.terminal.autoApprove` rules "are not honored" for commands like `git diff`
  (VS Code 1.127.0). — [microsoft/vscode#324059](https://github.com/microsoft/vscode/issues/324059) `[search-summary]`
- **Devin CLI**: Plan mode "is read-only and only proposes changes". **Autonomous** is "the
  only permission mode available with `--sandbox`. It auto-approves shell commands within an
  OS-level sandbox, and it still prompts for network access and for direct file edits." That
  is a notably different cut of the dimension: autonomous *on compute*, supervised *on
  network and on durable writes*. — [Devin CLI permissions](https://docs.devin.ai/cli/reference/permissions) `[search-summary]`
- **Devin Desktop** Plan mode "explores the codebase, asks clarifying questions, and writes
  a Markdown plan file" — the plan is a **durable artefact on disk**, not just a chat
  message. — [Devin Desktop modes](https://docs.devin.ai/desktop/cascade/modes) `[search-summary]`
- **Lovable** Chat mode has a notable carve-out: "Actions through a connected tool, such as
  posting a message to Slack or creating a Linear issue, do run in Chat mode. Lovable asks
  for your approval before it creates, sends, or changes anything through a tool." So the
  read-only guarantee covers *the product's own state* (code, files, database) but not
  external side effects, which are gated by prompt instead. — [Lovable docs: modes](https://docs.lovable.dev/features/modes) `[search-summary]`
- **Operator**: "Operator asks the user to take over when inputting sensitive information
  into the browser, such as login credentials or payment information", and "does not collect
  or screenshot information entered by the user while in that mode". Also: "before finalizing
  any significant action, such as submitting an order or sending an email, Operator should
  ask for approval". — [OpenAI: Introducing Operator](https://openai.com/index/introducing-operator/) `[search-summary]`, **2025**

### Inferences
- **The dry-run/preview question has essentially one answer in this market: plan mode *is*
  the dry run.** I found no product that offers a "simulate the whole run and show me the
  diff" preview distinct from plan-then-approve. The nearest things are (a) Devin Desktop's
  plan-as-Markdown-file, (b) Claude Code's `Ctrl+G` "open the proposed plan in your default
  text editor and edit it directly before Claude proceeds" `[read]`, and (c) the universal
  convention that edits land in a working copy and are reviewed as a `git diff` after the
  fact. For a finance model, that gap is an opportunity: a *recomputed-but-uncommitted*
  scenario diff (old vs new IRR/DSCR) is a real dry run that none of these products has an
  analogue for.
- The **approval boundary nearly always lands at the shell**, because the shell is the
  unbounded tool. For a project-finance agent the equivalent unbounded tools are: writing a
  reference value / provenance entry, changing an engine constant, and anything that emails
  or publishes a workbook to a third party. Those are the three that should stay supervised
  in the autonomous mode by default.
- Claude Code's `auto` mode blocklist is effectively a **published taxonomy of
  irreversibility**: destroy infrastructure, discard uncommitted work, move money/permissions,
  exfiltrate secrets, defeat review. The same taxonomy maps cleanly onto a finance product:
  overwrite a published figure, discard an unsaved scenario, change a covenant or tariff
  input, export a model externally, bypass the provenance audit.
- "Deny beats every mode; allow is void in bypass" is the right default for a tool whose
  outputs go to lenders: the provenance audit and the "no invented numbers" rule should be
  deny-class, i.e. not suspendable by choosing the autonomous mode.

### Gaps
- No vendor I reached publishes a **true transactional preview** (compute the whole change
  set, show it, then commit or discard atomically). If such a product exists I did not find
  it.
- I could not verify whether Cursor's Ask-mode sandboxed-execution behaviour is intended.

---

## How the mode is chosen and changed; can autonomy be escalated or de-escalated mid-run?

### Takeaway
Mid-session switching in both directions is standard, and the best-developed pattern is
**escalation at the moment of friction** — the approval prompt itself offers to raise the
session's autonomy, and plan approval is the designed hand-off point from supervised to
autonomous. Claude Code is the only product I could verify, and it implements a full
precedence chain from CLI flag down to built-in default.

### Cited Findings — Claude Code (verified in full)

All `[read]` from https://code.claude.com/docs/en/permission-modes.md

- Three entry points, in precedence order, for a new terminal session: (1) the
  `--permission-mode` flag or `--dangerously-skip-permissions`; (2)
  `permissions.defaultMode` in a settings file; (3) the built-in default. `[read]`
- Mid-session: `Shift+Tab` cycles. "From `auto`, the first press switches to `default`, and
  the cycle then runs `default` → `acceptEdits` → `plan`. Optional modes slot in after
  `plan`." Note the deliberate design: **the first keypress from the most autonomous mode
  drops you to the most supervised one** — de-escalation is one keystroke, escalation is
  several. `[read]`
- Not every mode is reachable by cycling. `bypassPermissions` "appears after you start
  with" one of the dangerous flags — and `--allow-dangerously-skip-permissions` "adds the
  permission mode to the cycle without activating it", a two-step arm-then-fire pattern.
  `dontAsk` "never appears in the cycle; set it with `--permission-mode dontAsk`". `[read]`
- **Escalation from a prompt**: "in the Manual and `acceptEdits` permission modes, when auto
  mode is available, Claude Code adds **Yes, and switch to auto mode** to a Bash command's
  permission prompt. Select it to approve the command and switch the session to auto mode."
  Critically, it is *not* offered where it would be dishonest: "Claude Code doesn't add the
  option to prompts forced by one of your `ask` rules or by a hook, because auto mode still
  shows you those prompts, so switching wouldn't remove them." `[read]`
- **Plan approval is the escalation ceremony.** The approval prompt's options are: "**Yes,
  and use auto mode**" (reading "**Yes, auto-accept edits**" where auto mode is unavailable,
  or "**Yes, and switch to BYPASS PERMISSIONS (no further prompts) for this session**" where
  bypass was enabled at start); "**Yes, manually approve edits**"; "**No, keep planning**".
  "Approving a plan exits plan mode and switches the session to the permission mode each
  approve option describes." `[read]`
- Plan mode is explicitly **per-turn invocable**: "prefixing a single prompt with `/plan`".
  And `Shift+Tab` again leaves plan mode without approving a plan. `[read]`
- **Stickiness is differentiated by mode.** In the desktop app, "A mode you pick in the mode
  selector is remembered per folder and takes precedence over `defaultMode` for that folder.
  Plan is the exception: picking it applies to the current session only." In VS Code, the
  extension remembers "The mode you last picked from the mode indicator, if it was Manual,
  Edit automatically, or Auto. Picking Plan or Bypass permissions applies to that
  conversation only." So **the transient modes (plan, bypass) are deliberately
  non-sticky**. `[read]`
- Different surfaces expose different subsets. Cloud sessions offer "Accept edits, Plan, and
  Auto", where "Accept edits corresponds to `default` mode: cloud sessions pre-approve file
  edits regardless of mode, so the dropdown shows Accept edits instead of Manual"; Bypass
  "isn't available". Remote Control sessions offer "Manual, Accept edits, Plan, and Auto".
  Mobile reaches it via the **+** button then **Permission**. `[read]`
- Mode state is **synchronised across surfaces in real time**: for Remote Control, "the
  dropdown shows the permission mode the local session is in, including one set from the
  terminal. It updates when the permission mode changes in the app or in the terminal."
  Desktop- and VS Code-hosted sessions "report permission mode changes to claude.ai as they
  happen". `[read]`
- A mode can be **revoked under the agent mid-run** by policy: with `disableAutoMode` set in
  managed settings, "A session already running in auto mode leaves it when the setting
  reaches that session from an admin-deployed source, and shows `auto mode disabled by
  settings`." `[read]`
- Graceful degradation rather than error: "When the flag, a settings file, or the built-in
  default selects `auto` but auto mode isn't available to the session, Claude Code starts the
  session in Manual instead." Same for bypass in VS Code without the enabling toggle. `[read]`
- Some settings values are deliberately **not honoured from project-level files**: `auto` and
  `bypassPermissions` in `.claude/settings.json` or `.claude/settings.local.json` don't take
  effect ("If you set `"bypassPermissions"` in those two files … the session starts in Manual
  mode"), so a checked-in repo cannot silently escalate a visitor's autonomy. `[read]`

### Cited Findings — other products

- **Cursor**: mode is set in a settings panel and is **app-global**, with no per-project or
  per-window scope per a staff forum reply (v3.0.12). — [Cursor forum](https://forum.cursor.com/t/yolo-mode-for-single-window/156711) `[search-summary]`
- **Devin (web app) 2.1**: "Devin now pauses for approval when it is unsure about its plan,
  and otherwise proceeds on its own" — a **confidence-gated** rather than user-selected
  checkpoint — and the release notes say the setting that controlled plan auto-proceed "is
  being deprecated", replaced by telling Devin to wait for approval or setting a default
  preference in knowledge. An older Devin docs page describes the prior behaviour: "Devin
  waits 30 seconds for feedback before proceeding by default", changeable in
  *Settings > Customization*, with a "**Wait for my approval**" option. The release notes are
  newer; treat the 30-second default as superseded. — [Cognition: Devin 2.1](https://cognition.ai/blog/devin-2-1); [Devin docs: Work with Devin](https://docs.devin.ai/work-with-devin) `[search-summary]`, **sources conflict, flagged**
- **Lovable**: a "**Start building**" card "appears when you ask for changes and lets you
  switch to Build mode" — i.e. mode escalation is surfaced contextually, at the moment the
  user's request exceeds the current mode. Older docs had the user type "Implement the plan"
  to switch. — [Lovable docs: modes](https://docs.lovable.dev/features/modes) `[search-summary]`
- **Manus**: switching is **one-way**. "Manus currently only supports switching from Chat
  mode to Agent Mode; it does not support switching back from Agent mode to Chat mode." —
  [Manus help: can I switch back to chat mode from agent mode](https://help.manus.im/en/articles/11985220-can-i-switch-back-to-chat-mode-from-agent-mode) `[search-summary]`
- **Codex CLI**: "you can change modes mid-session with `/permissions`, which is also where
  the approvals picker lives in some versions" (also reported as `/approvals`). —
  [codex.danielvaughan.com](https://codex.danielvaughan.com/2026/03/26/codex-cli-approval-modes-sandbox-security) `[search-summary]`, third-party

### Inferences
- The strongest reusable pattern is **"approve this one action, and stop asking"** —
  Claude Code's *Yes, and switch to auto mode*, and Lovable's *Start building* card. It puts
  the autonomy decision where the user has just acquired the context to make it, rather than
  on a settings screen before they know what the task involves. For a first-screen two-mode
  product, this says: put the switch on screen one, but *also* offer escalation inline at the
  first approval prompt.
- **Plan→approve is the canonical escalation gate.** Anthropic, Devin, Lovable and Cursor all
  route the supervised→autonomous transition through an approved plan. The plan is what makes
  the subsequent autonomy legible: the user is not granting blanket autonomy, they are
  granting autonomy *to execute a specific reviewed list*.
- Claude Code's asymmetric cycle (one keypress down from auto to manual) and non-sticky
  transient modes encode a principle worth stealing: **de-escalation must be cheaper than
  escalation, and a temporary grant must not become permanent by inattention.**
- Manus's one-way switch is an anti-pattern for a finance tool. A model reviewer needs to be
  able to pull the agent back to supervised at any moment.

### Gaps
- I found no published account of whether any product lets a user **de-escalate an action
  already in flight** (interrupt-and-downgrade) as opposed to changing the mode for
  subsequent actions. Claude Code's docs do not address a tool call already executing.

---

## Defaults, and published reasoning for them

### Takeaway
The market default has moved up the autonomy ladder during 2025–2026: Claude Code's
built-in starting mode for interactive sessions is now `auto` (classifier-reviewed, not
human-reviewed), Codex CLI's default is Auto, and Replit recommends High. The published
reasoning is consistently *prompt fatigue* on one side and *irreversibility* on the other,
with the compromise being a second model as the reviewer.

### Cited Findings

- **Claude Code**: "With Claude Code v2.1.283 or later, auto mode is the built-in starting
  permission mode for interactive terminal and VS Code sessions. On earlier versions, it's
  the built-in starting permission mode only on Pro, Max, and Team plans." The stated purpose
  of `auto` in the mode table is "Long tasks, reducing prompt fatigue". `[read]`
- Claude Code pairs that default with a **published hedge**, verbatim: "Auto mode reduces
  permission prompts but does not guarantee safety. Use it for tasks where you trust the
  general direction, not as a replacement for review on sensitive operations." `[read]`
- …and with **disclosure on first use**: "The first time the built-in default starts one of
  your sessions in auto mode, Claude Code shows a notice that links to this page: In a
  terminal, once, at the top of the session; In the VS Code extension, as a card on the
  new-conversation screen that stays until you dismiss it." `[read]`
- …and with **active migration consent**: if a user's `~/.claude/settings.json` sets a
  non-`auto` default, "Claude Code asks once … whether to change the setting to auto mode.
  If you decline, your setting stays as it is." `[read]`
- Defaults are **context-sensitive, and the regulated context gets the cautious one**: with
  the HIPAA configuration applied, "the built-in `auto` default doesn't apply. A terminal or
  VS Code session starts in Manual mode when nothing else chooses its starting permission
  mode", and the terminal shows "Auto mode isn't the default for your organization ·
  Shift+Tab to switch". Non-interactive `-p` and Agent SDK sessions default to `default`
  where feature flags are fetched. `[read]`
- Claude Code publishes a **goal→configuration table** rather than a single recommendation —
  rows include "Review every action yourself → Manual mode", "Explore before changing
  anything → `claude --permission-mode plan`", "Run in CI with an exact allowlist →
  `claude -p "run the test suite" --permission-mode dontAsk --allowedTools "Bash(npm test)"
  "Read"`", "Run fully unattended inside a container → `--dangerously-skip-permissions`" with
  the isolation column reading "Required: a container, VM, or the sandbox runtime". `[read]`
- **Codex CLI**: "Auto (the default) lets Codex read, edit, and run commands within your
  working directory but asks before anything outside that scope." — [codex.danielvaughan.com](https://codex.danielvaughan.com/2026/03/26/codex-cli-approval-modes-sandbox-security) `[search-summary]`, third-party
- **Cursor**: the docs reportedly name **Auto-review** "the safest useful setup for most
  people" — note the hedged superlative, i.e. not the safest, the safest that is still
  useful. — [Cursor docs: run modes](https://cursor.com/docs/agent/security/run-modes) `[search-summary]`
- **Replit**: the Autonomy Selector was introduced **reactively**, "after users complained
  that Agent 3 did more work than they wanted", and staff guidance recommends High for new
  projects "because it catches issues immediately" while Low is positioned as the
  back-compat option. Replit also published a cost consequence of autonomy: "You can expect
  to spend around $10/hr while agent is running autonomously (unless you enabled the
  High-Power Model)." — [Replit community](https://replit.discourse.group/t/agent-3-va-variable-autonomy-add-your-feedback/7204) `[search-summary]`
- **Devin 2.1** moved the default from user-configured to **model-confidence-gated**: pauses
  for approval when unsure of its plan, proceeds otherwise. — [Cognition: Devin 2.1](https://cognition.ai/blog/devin-2-1) `[search-summary]`
- **n8n / OpenAI Agents SDK** default to **no approval at all** unless the builder attaches
  one — autonomy is opt-out, per tool, chosen by the workflow author rather than the end
  user. — [n8n docs](https://docs.n8n.io/advanced-ai/human-in-the-loop-tools/); [OpenAI guardrails and human review](https://developers.openai.com/api/docs/guides/agents/guardrails-approvals) `[search-summary]`

### Inferences
- Nobody defaults to the *most* supervised rung for interactive use. The consensus default is
  the second rung: act freely inside a bounded scope, ask outside it. The scope is almost
  always "the working directory" — the analogue in a finance product is "the current
  scenario/sandbox copy of the model", with the published/baseline model outside it.
- The pattern worth importing wholesale is **default + hedge + disclosure + reversible
  consent**: ship the useful default, state in the product that it is not a safety
  guarantee, tell the user once when it first engages, and ask before changing a default
  they had already chosen. For a lender-facing tool that is close to a compliance
  requirement, not a nicety.
- Replit's history is the cautionary case: shipping high autonomy without a selector
  produced complaints, and the selector was retrofitted. Shipping the two modes on the first
  screen, as this project intends, avoids that.
- Regulated-context override (Claude Code's HIPAA behaviour) is directly transferable:
  a project-finance deployment could ship `auto` as the default for exploratory scenario
  work but force the supervised mode whenever the model is flagged as going to an external
  reviewer or lender.

### Gaps
- I found **no vendor engineering blog or published user study giving quantitative data on
  which mode users actually choose** (e.g. share of sessions in each mode, abandonment or
  error rates by mode). This is the largest gap in the research and it was not closable from
  this sandbox. If such data exists it is most likely in conference talks or vendor blogs I
  could not reach.
- Claude Code's docs state the purpose of `auto` ("reducing prompt fatigue") but I found no
  Anthropic engineering post explaining the decision to make it the built-in default.

---

## Documented allowlist patterns: bounded autonomy with escalation outside the bound

### Takeaway
Allowlists are a first-class, documented feature everywhere, and the mature
implementations share four properties: a **four-verdict vocabulary** (allow / ask / deny /
default), **deny outranking everything including the most autonomous mode**, **scope
expressed as a path or directory boundary** rather than a tool name alone, and a
**machine-readable rule file** so the bound can be reviewed and version-controlled.

### Cited Findings

- **Claude Code** layers rules on modes: "Modes set the baseline. Layer permission rules on
  top to pre-approve or block specific tools. Deny rules block in every mode, including
  `bypassPermissions`. … Allow rules have no effect in `bypassPermissions`." `[read]`
- `ask` rules are the **escalation primitive within an autonomous mode**: "To require a human
  checkpoint before these commands while staying in auto mode, add `permissions.ask` rules,
  which match the command as written". The docs point to a page literally called **Common
  boundaries** (`/docs/en/auto-mode-config#common-boundaries`). `[read]`
- Scope-based allowlisting: `acceptEdits` auto-approval "applies only to paths inside your
  working directory or `additionalDirectories`", plus a symlink check so "a write that
  resolves outside that scope isn't auto-approved either". `[read]`
- **Allowlists have documented limits, stated in the docs themselves**: permission rules
  match a Bash command "as written" (the docs link a section titled *Bash rule limits*), and
  critical-path removals are "denied even when an allow rule matches them or a `PreToolUse`
  hook allows them". So the allowlist is not a complete authorisation model and the product
  says so. `[read]`
- **Exact-allowlist CI recipe**, from the docs: `claude -p "run the test suite"
  --permission-mode dontAsk --allowedTools "Bash(npm test)" "Read"`. `dontAsk` makes the
  allowlist **exhaustive and fail-closed**: anything not allowlisted is denied rather than
  queued for a human who isn't there. `[read]`
- **Organisation-level bounds**: `permissions.disableAutoMode: "disable"` and
  `permissions.disableBypassPermissionsMode: "disable"` in managed settings remove rungs
  from the ladder entirely; `disableAutoMode` "removes `auto` from the `Shift+Tab` cycle, and
  a session started with `--permission-mode auto` starts in Manual instead". `[read]`
- **Trusted-infrastructure allowlist as data**: `autoMode.environment` lets an administrator
  "add trusted repos, buckets, and services", and the classifier's categories "depend on
  environment entries, such as sensitive remote targets and protected IaC scopes, that you
  can narrow to concrete names". Allowed-by-default includes "Sending data to the trusted
  domains, buckets, and services you list in `environment`" — with the explicit caveat that
  "This covers data flow only, not destructive or credential operations on the same
  infrastructure." `[read]`
- **Per-command, single-use network allowlist** — the tightest-scoped pattern I found
  anywhere: "Claude names the hosts a command needs on the command itself, the classifier
  reviews them with the command, and an approved list opens those hosts for that one command
  alone." `[read]`
- **Cursor** has a dedicated **Allowlist** run mode where "actions in your allowlist run
  without approval", plus natural-language `allow_instructions` / `block_instructions` that
  steer the Auto-review classifier. — [Cursor docs: run modes](https://cursor.com/docs/agent/security/run-modes) `[search-summary]`
- **VS Code / Copilot**: `chat.tools.terminal.autoApprove` is an object of command names or
  `/regex/` keys mapped to `true` (allow) or `false` (deny), gated by
  `chat.tools.terminal.enableAutoApprove`. — [VS Code docs: Manage approvals and permissions](https://code.visualstudio.com/docs/agents/approvals) `[search-summary]`
- **n8n**: the allowlist is inverted and per-tool — you attach the tools that *need* sign-off
  to a Human review step; everything else runs. — [n8n docs](https://docs.n8n.io/advanced-ai/human-in-the-loop-tools/) `[search-summary]`
- **OpenAI Agents SDK**: approvals are configured per tool (the guide's example marks a
  cancel-order tool as needing approval; "the run pauses until you approve or reject it"),
  with guardrails as a separate argument/result-level check. — [OpenAI: Guardrails and human review](https://developers.openai.com/api/docs/guides/agents/guardrails-approvals) `[search-summary]`
- Secondary sources on the Agents SDK pattern recommend "keeping approval logic outside the
  model, in the application or tool layer". — [Ably](https://ably.com/docs/guides/ai-transport/openai/openai-human-in-the-loop); [hoop.dev](https://hoop.dev/blog/human-in-the-loop-approval-for-the-openai-agents-sdk/) `[search-summary]`, vendor blogs

### Inferences
- The two architectures are **allowlist-first** (IDE agents: a static rule set, evaluated
  before every call, authored by the user) and **classifier-first** (Claude Code `auto`,
  Cursor Auto-review: a model judges each call against a published policy, with the static
  rules as overrides). The classifier approach scales to actions nobody enumerated; the
  allowlist approach is auditable and deterministic. Claude Code ships both and composes
  them, which is the right answer for a tool whose output is externally reviewed: the
  determinism is what you can show a lender.
- **`dontAsk` is the mode a finance product most needs and that the two-mode framing can
  lose.** "Supervised" and "autonomous" both assume a human is present. A scheduled
  revaluation, a nightly tariff refresh or a CI provenance audit needs the third posture:
  run exactly the pre-approved set, deny everything else, never block on a prompt. Consider
  exposing it as a non-interactive execution profile rather than a third user-facing mode.
- A finance-domain allowlist falls out of the Claude Code structure fairly directly:
  *allow* — read inputs, recompute, run the invariant/fuzz suites, write to a scratch
  scenario, draft provenance entries with `basis: 'estimated'` + `verified: false`;
  *ask* — change an engine constant, promote a value to `basis: 'published'`, overwrite a
  baseline scenario, export or email a workbook; *deny in every mode* — write a citation
  that was not fetched, suppress a provenance-audit finding, print an absent input as a
  number. The last group should be deny-class precisely because, per Claude Code's model,
  deny rules survive the most autonomous mode and allow rules do not.

### Gaps
- `https://code.claude.com/docs/en/auto-mode-config` and its *Common boundaries* and
  *Define trusted infrastructure* sections are referenced throughout the page I read but I
  did not fetch them; the exact `autoMode.environment` schema is therefore unverified. URL
  given unverified.
- `https://code.claude.com/docs/en/permissions#manage-permissions` (the full allow/ask/deny
  rule syntax) likewise unread. URL given unverified.

---

## Published user research, postmortems and engineering blogs on which mode users prefer

### Takeaway
I found one directly relevant peer-reviewed-style study and one product postmortem-by-proxy,
and **no quantitative vendor data at all**. The qualitative finding that recurs is that
users object less to autonomy per se than to **unilateral choices among valid options** and
to **unclear hand-offs of control**.

### Cited Findings

- "**Why Johnny Can't Use Agents: Industry Aspirations vs. User Realities with AI Agent
  Software**", Pradyumna Shome, Sashreek Krishnan, Sauvik Das, arXiv September 2025. The
  authors list trust as a barrier, with participants "disinclined to hand over too much
  autonomy over tasks users preferred to handle personally". —
  [arXiv:2509.14528](https://arxiv.org/abs/2509.14528) `[search-summary]`, **arxiv.org
  unreachable from this sandbox; I read only search-result excerpts, not the paper**
- From the same body of work, on Operator: participants "were frustrated when the agent made
  unilateral choices among multiple valid options without consulting them", with a
  participant quoted asking the agent to "tell me what are the top 3 choices, so I can make
  a decision, then confirm". — [arXiv:2509.14528](https://arxiv.org/abs/2509.14528) `[search-summary]`
- Also from the same source: **the control hand-off was misunderstood**. "Users
  misunderstood Take Over, believing it was a request for them to make the slides rather
  than sign in and return control to the agent." — [arXiv:2509.14528](https://arxiv.org/abs/2509.14528) `[search-summary]`
- A related 2025 paper, "Autonomy Reshapes How Personalization Affects Privacy Concerns and
  Trust in LLM Agents" (COLM 2026 per the search result), treats autonomy level as a
  moderating variable on trust — relevant framing, but I retrieved no findings from it. —
  [arXiv:2510.04465](https://arxiv.org/abs/2510.04465) `[search-summary]`, **title/venue
  only; no findings verified**
- **Replit's postmortem-by-proxy**: the Autonomy Selector exists because "users complained
  that Agent 3 did more work than they wanted", and Low was explicitly positioned as "closest
  to Agent v2" — i.e. the fix for over-autonomy was to let users buy back the previous
  product's behaviour by name. A separate thread is titled "Is Replit removing too much
  autonomy from users?", indicating pressure in both directions. —
  [Replit community: Agent 3-va](https://replit.discourse.group/t/agent-3-va-variable-autonomy-add-your-feedback/7204);
  [Replit community: Is Replit removing too much autonomy from users?](https://replit.discourse.group/t/is-replit-removing-too-much-autonomy-from-users/11962) `[search-summary]`
- **Anthropic's own documented concession to prompt fatigue** is the strongest vendor signal
  about revealed preference: the mode whose stated use is "reducing prompt fatigue" was made
  the built-in starting mode for interactive sessions, and the product now *asks users who
  had chosen otherwise* whether to switch. `[read]`
- A relevant adjacent finding, 2025: "Dark Patterns Meet GUI Agents: LLM Agent
  Susceptibility to Manipulative Interfaces and the Role of Human Oversight" —
  [arXiv:2509.10723](https://arxiv.org/abs/2509.10723) `[search-summary]`, **title only,
  no findings verified**

### Inferences
- The two documented failure modes are both **legibility** failures, not autonomy-level
  failures: the agent chose without showing the alternatives, and the user could not tell
  who held control. For a two-mode finance agent that translates into two concrete
  requirements that matter more than the switch itself: (1) when the agent picks among
  defensible alternatives — a discount rate, a tariff vintage, a design-day percentile — it
  should surface the candidate set rather than the chosen value, which is exactly the
  "top 3 choices, then confirm" pattern the participant asked for and exactly what this
  repository's provenance rules already demand; (2) the current mode must be *continuously
  visible*, not discoverable — Claude Code's persistent status-bar string, Cursor's settings
  panel, and Replit's selector are all always-on indicators, and Operator's "Take Over"
  failed because the hand-off was a transient instruction.
- Vendor behaviour (Anthropic raising the default, Codex defaulting to Auto, Replit
  recommending High) and user research (reluctance to delegate) point in opposite
  directions. The most defensible reading is that **users accept high autonomy on
  reversible, scoped work and reject it on irreversible or identity-bearing work** — which
  is precisely the cut the published blocklists encode, and precisely why a finance model's
  published-figure and provenance surfaces should stay supervised even in the autonomous
  mode.

### Gaps
- **No vendor has published mode-choice telemetry** that I could find: no share-of-sessions
  by mode, no task-success or error rate by mode, no abandonment data. Any claim about which
  mode users "actually prefer" is currently unsupported by quantitative evidence I can cite.
- I could not read the full text of arXiv:2509.14528; its participant count, method and
  stated conclusions are unverified. URL given unverified.
- I found no conference talk transcript on this topic from this sandbox.

---

## Sandbox and verification limitations (read this before quoting anything above)

- **One page read in full**: `https://code.claude.com/docs/en/permission-modes.md`
  (≈90 KB, fetched 2026-10-12). Every `[read]` tag in this document refers to that page.
- **Hosts that failed with `getaddrinfo ENOTFOUND`**: `cursor.com`, `docs.devin.ai`,
  `arxiv.org`. Per this repository's CLAUDE.md escalation ladder, the remedy is to widen
  Network access for the environment (cloud environment menu in the session title bar →
  Edit → broader access level or add these hosts), documented at
  https://code.claude.com/docs/en/claude-code-on-the-web. Until then, every non-Claude-Code
  claim here rests on WebSearch result text.
- WebSearch result text is produced server-side and does quote page content, including
  verbatim fragments, but I cannot confirm the quoted fragment's context, date, or that the
  URL carries it. Several `[search-summary]` findings are from community forums
  (`forum.cursor.com`, `replit.discourse.group`) and third-party blogs
  (`codex.danielvaughan.com`, `rapidevelopers.com`, `mehmetbaykar.com`), which are weaker
  sources than vendor docs and are labelled as such inline.
- **Known internal conflicts, left unresolved deliberately**: Devin's plan-approval default
  (Devin 2.1 release notes vs older docs page describing a 30-second wait); Cursor's
  Ask-mode sandboxed execution (reported as a bug, acknowledged by staff, intent unclear);
  Lovable's mode naming (official three-mode Chat/Plan/Build vs older two-mode Chat/Agent
  still present in parts of the docs and in third-party guides).
- **Dated material**: OpenAI Operator findings are from the January 2025 research preview
  and may not describe the current product. Cursor forum threads about allowlist behaviour
  are from versions ~0.47–0.49 (2025). GitHub's mode-comparison blog posts are 2025.
