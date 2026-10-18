# Live run status: how the Anthropic key reaches this session

- **UTC timestamp:** 2026-10-15T03:24Z
- **Branch:** `claude/project-data-center-finance-hav8la` (at `984dd0f` when checked)
- **Verdict:** the key reaches the process **neither as a variable nor through the proxy**.
  Steps 2 and 3 (live extraction, live Rodge conversation) were not run. Nothing below
  is a value; only variable names and HTTP status codes are recorded.

## Step 1 measurements

### 1. Is `ANTHROPIC_API_KEY` an environment variable?

```
$ printenv | grep -c '^ANTHROPIC_API_KEY='
0
```

Not set. `api/agent/[action].ts` reads `process.env.ANTHROPIC_API_KEY` before every
model call (lines 156, 192, 221) and answers 501 when it is empty, and
`scripts/extract-live.ts` exits 2 on the same check (line 25), so both would refuse.

### 2. Does a proxy inject the credential?

```
$ curl -sS -o /dev/null -w '%{http_code}\n' https://api.anthropic.com/v1/models \
    -H 'anthropic-version: 2023-06-01'
401
```

A 401 with no key header means nothing on the path supplied one. Two further probes,
both 401: the same request against `$ANTHROPIC_BASE_URL/v1/models` (that variable
points at `api.anthropic.com` itself, no userinfo, no query string), and the same
request with a placeholder `x-api-key: proxy` header, which rules out the proxy
overwriting a header it is given.

The agent proxy's status endpoint (`$HTTPS_PROXY/__agentproxy/status`) explains why:
`api.anthropic.com` is in its `noProxy` list, so traffic to the Anthropic API never
passes through the egress proxy at all. There is no component on the path that could
inject a credential. Relevant fields from the status output:

```
"enabled": true,
"noProxy": "localhost,127.0.0.1,...,api.anthropic.com,api-staging.anthropic.com,
            api-pr-preview.anthropic.com,mcp-proxy.anthropic.com,...",
"selective": false,
"recentRelayFailures": []
```

### 3. Variable names present that mention anthropic / claude / api / secret / token

```
$ printenv | grep -oE '^[A-Z_]+=' | grep -iE 'anthropic|claude|api|secret|token' | sort
```

| Name | Note |
|---|---|
| `ANTHROPIC_BASE_URL` | Points at `api.anthropic.com`; carries no credential |
| `AWS_SECRET_ACCESS_KEY` | Not an Anthropic credential |
| `CLAUDE_CODE_MESSAGING_TOKEN` | Harness-internal |
| `CLAUDE_SESSION_INGRESS_TOKEN_FILE` | Harness-internal |
| `CLOUDSDK_AUTH_ACCESS_TOKEN` | Google Cloud SDK |
| `GH_TOKEN`, `GITHUB_TOKEN` | GitHub |
| `CCR_PRELOAD_CLAUDE`, `CLAUDECODE`, `CLAUDE_*`, `CLAUDE_CODE_*` (c. 50 names) | Claude Code harness configuration; none is an API key |

No name resembles `ANTHROPIC_API_KEY` or an alias of it.

## What this means

The environment secret described as "added" has not reached this session. A secret
added to the cloud environment reaches new sessions only, and this session shows no
trace of one. This is the same outcome recorded on 2026-10-14 in `dewa-live-run.md`
at commit `db18d1e`.

## Remedy

1. In the cloud environment's settings, confirm a secret named exactly
   `ANTHROPIC_API_KEY` exists for this environment (not another one).
2. Start a fresh session on this branch so the secret is present at process start.
3. In that session, `printenv | grep -c '^ANTHROPIC_API_KEY='` must print `1` before
   steps 2 and 3 of the run are attempted.

Until then the extraction and the Rodge language layer have not been exercised live on
this branch; `dewa-live-run.md` records no findings and there is no `rodge-live-run.md`.

## Run 2 — 2026-10-15T04:18Z

- **Branch:** `claude/project-data-center-finance-hav8la` at `48eaa7e` (fresh session, started
  after the key was reported as added to the environment)
- **Verdict:** the key still does not reach a fresh session. Steps 2 and 3 were not attempted.

```
$ printenv | grep -c '^ANTHROPIC_API_KEY='
0
```

The only variable whose name contains `ANTHROPIC` is `ANTHROPIC_BASE_URL`, as in Run 1. The
unauthenticated probe of `https://api.anthropic.com/v1/models` again returned `401`, so nothing
on the path injects a credential either. Variable names only were inspected; no value was
printed or recorded.

The remedy in the section above still stands: confirm a secret named exactly `ANTHROPIC_API_KEY`
exists on *this* environment (the one the session is started from), then start another fresh
session and check the count prints `1` before running the extraction or the Rodge test.

## Run 3 — 2026-10-15, what the documentation and a user-started session established

Three facts, each from a primary source, replace the remedy above:

1. **A network secret cannot carry this key.** The cloud-environments documentation
   (code.claude.com/docs/en/cloud-environments, "Requests that never get the secret") lists
   `api.anthropic.com` among the hosts the agent proxy never attaches a secret to, and its
   credentials table says a key the proxy cannot attach "stays in an environment variable".
   The environment's Network secrets list read "No secrets yet" in any case.
2. **The Environment variables box was empty** when the user opened the environment's Edit
   dialog, so Runs 1 and 2 measured an environment that had never held the variable. They
   were not evidence about spawned sessions.
3. **After the user saved `ANTHROPIC_API_KEY` in that box, a session the user started from
   claude.ai/code on this branch still printed `0`** for
   `printenv | grep -c '^ANTHROPIC_API_KEY='`.

Fact 3 leaves two causes, not yet separated: the save did not persist, or the host withholds
that one name at launch. The second is plausible because Claude Code reads `ANTHROPIC_API_KEY`
as "bill this session to the key instead of the subscription" (env-vars reference), and a cloud
session's provider is managed by the host (`CLAUDE_CODE_PROVIDER_MANAGED_BY_HOST` is set).

The test that separates them: save two more lines in the same box, `RODGE_PROBE=1` and
`RODGE_ANTHROPIC_KEY=<the key>`, then in a fresh session count all three names. Probe 0 means
saves do not persist. Probe 1 with `ANTHROPIC_API_KEY` 0 means the name is withheld, and the
live scripts now read `RODGE_ANTHROPIC_KEY` as a fallback for exactly that case.

## Run 3 result — 2026-10-15T06:50Z

Fresh session on `claude/project-data-center-finance-hav8la` at `0711e31`. Names counted only;
no value was printed or recorded.

| Variable name | `printenv \| grep -c '^NAME='` |
|---|---|
| `RODGE_PROBE` | 0 |
| `ANTHROPIC_API_KEY` | 0 |
| `RODGE_ANTHROPIC_KEY` | 0 |

| Outcome | Verdict |
|---|---|
| Probe 0 | **Saves do not persist.** The three lines saved in the environment's Environment variables box did not reach this session, so the box is not holding what was entered. The withheld-name hypothesis is untested, because the probe that would have separated it never arrived. |

Stages 2 and 3 (live extraction, live Rodge) were not attempted: neither key name is present.
`dewa-live-run.md` is unchanged and there is still no `rodge-live-run.md`.

## Run 3b result — 2026-10-15T06:58Z (session started after the user saved all three lines)

Fresh session on `claude/project-data-center-finance-hav8la` at `41bb0bf`. Names counted only;
no value was printed or recorded.

| Variable name | `printenv \| grep -c '^NAME='` |
|---|---|
| `RODGE_PROBE` | 0 |
| `ANTHROPIC_API_KEY` | 0 |
| `RODGE_ANTHROPIC_KEY` | 0 |

| Outcome | Verdict |
|---|---|
| Probe 0 | **Saves do not persist.** This session was started after all three lines were saved in the environment's Environment variables box, and none of the three names reached it. Run 3 is reproduced, not explained away by timing. The withheld-name hypothesis remains untested, because the probe that would separate it never arrived. |

Stages 2 and 3 (live extraction, live Rodge) were not attempted: neither key name is present.
`dewa-live-run.md` is unchanged and there is still no `rodge-live-run.md`.

## Run 4 result — 2026-10-15T07:03Z (box holds RODGE_ANTHROPIC_KEY only; the product's own notice says ANTHROPIC_API_KEY 'won't be used to authenticate requests')

Fresh session on `claude/project-data-center-finance-hav8la` at `5b00abc`. Names counted and
one byte length measured; no value was printed or recorded.

| Measurement | Result |
|---|---|
| `printenv \| grep -c '^ANTHROPIC_API_KEY='` | 0 |
| `printenv \| grep -c '^RODGE_ANTHROPIC_KEY='` | 0 |
| `printenv RODGE_ANTHROPIC_KEY \| wc -c` | 0 bytes |
| `curl … /v1/models -H "x-api-key: $RODGE_ANTHROPIC_KEY"` | HTTP 401 |

| Outcome | Verdict |
|---|---|
| Count 0, 0 bytes | **RODGE_ANTHROPIC_KEY absent.** The box was saved with only this one name and it still did not reach a fresh session. The 401 is not evidence about the key: the variable is empty, so the probe sent an empty `x-api-key` header and the public API rejected it as it rejects any missing key. |

Four fresh sessions (3, 3b, 4, and the earlier Run 2) have now reproduced the same result under
three different box contents. Whatever is entered in the environment's Environment variables box
is not reaching the container. The withheld-name hypothesis is still untested, and cannot be
tested until some saved name arrives at all.

Stages 2 and 3 (live extraction, live Rodge) were not attempted: the key is absent.
`dewa-live-run.md` is unchanged and there is still no `rodge-live-run.md`.

## Run 5 — 2026-10-15T07:1xZ, a session the user started from claude.ai/code

Started by hand from the web app with the Default environment preselected, after the box was
saved holding `RODGE_ANTHROPIC_KEY` alone. `scripts/live-run.sh` printed:

```
no key: ANTHROPIC_API_KEY count 0, RODGE_ANTHROPIC_KEY count 0
```

So the result is not about spawned sessions: a session the user starts gets nothing from the
box either. The box has never been seen after a reopen, so "the save does not persist" and
"the saved value is not delivered" are still not separated. Either way the cloud environment
is not a route to the key today. Stage 2 runs on a machine that holds the key: a local clone
and `RODGE_ANTHROPIC_KEY=… bash scripts/live-run.sh`, which pushes the raw output to this branch.

## Live run — 2026-10-15T07:18Z (scripts/live-run.sh, branch `claude/project-data-center-finance-hav8la` at `507e2b4`)

| Measurement | Result |
|---|---|
| `ANTHROPIC_API_KEY` count | 0 |
| `RODGE_ANTHROPIC_KEY` count | 0 |
| `RODGE_API_KEY` count | 1 |
| key read from | `RODGE_API_KEY`, 106 bytes |
| `GET /v1/models` with the key | HTTP 200 |

Stage 2 ran: extraction exit 1; Rodge goals run: 5.
Raw output is in `dewa-live-run.md` and `rodge-live-run.md`, unscored.

### What the 07:18 run established

- **The box persists and delivers.** On reopen it held `RODGE_API_KEY=…` (the name saved, not the
  `RODGE_ANTHROPIC_KEY` the scripts were reading), and this session's VM, restored after an idle
  pause, re-read the environment and found it: 106 bytes. Runs 4 and 5 counted the wrong name.
- **`ANTHROPIC_API_KEY` is withheld by the platform.** A fresh session (Run 3b) counted 0 while the
  box held that line, and the dialog's own notice says the name "won't be used to authenticate
  requests". Saving the key under any other name is the documented route in practice.
- **The key authenticates: `GET /v1/models` returned 200.**
- **The organisation behind the key has no credit.** All six Messages calls (one extraction,
  five Rodge goals) returned HTTP 400 `invalid_request_error`: "Your credit balance is too low
  to access the Anthropic API." Nothing was spent and nothing was extracted; the raw-output
  files hold these six errors until the next run overwrites them.

Remaining step, outside this repository: add credit to that organisation at
console.anthropic.com, Plans & Billing, then `bash scripts/live-run.sh` from a session that holds
the key. The three scripts now accept `RODGE_API_KEY` as well.

## Live run — 2026-10-15T07:29Z (scripts/live-run.sh, branch `claude/project-data-center-finance-hav8la` at `a8f2df6`)

| Measurement | Result |
|---|---|
| `ANTHROPIC_API_KEY` count | 0 |
| `RODGE_ANTHROPIC_KEY` count | 0 |
| `RODGE_API_KEY` count | 1 |
| key read from | `RODGE_API_KEY`, 106 bytes |
| `GET /v1/models` with the key | HTTP 200 |

Stage 2 ran: extraction exit 0; Rodge goals run: 5.
Raw output is in `dewa-live-run.md` and `rodge-live-run.md`, unscored.

## Stage 2 ran and is scored — 2026-10-15T07:29Z, pushed as c870a57

Credit added; one five-token Messages call returned 200 first. Extraction: one of two fields
found, quote and value correct against the image, unit reported as AED. Rodge: three of five
goals finished, none could cite a figure, two failed on transcript shape. Verdicts and the
three stepper defects are in `rodge-live-run.md`; the Apply unit-mismatch defect is in
`dewa-live-run.md`. Nothing in the five runs rendered an uncited digit.

## Fixes and re-run — 2026-10-15, through de38c71

Six defects from the live run are fixed, each with a test that fails before the change and
a mutation that proves the test bites (thirteen mutations in all, every one caught):

1. Refs may name a tool (`run_model`) or `latest`, not only a tool_use id.
2. A prose-only turn is answered, so the transcript never ends on the assistant.
3. Tool calls past the per-turn cap get a refusal result instead of silence.
4. Apply refuses a finding whose unit is not the field's, and says so on the row.
5. Numbers written as words are linted, with the exclusions stated in the source.
6. A derived field (`technical.itLoadMw`) is refused on both write paths, naming the two
   fields that move it.
7. A tool result too long to show keeps every top-level figure and names what it omits.

Re-run results and their reproduction from the engine are in `rodge-live-run.md`. The
extraction defect is fixed in code; the extraction itself was not re-run, since the reading
was correct and only Apply was wrong.

## Confined autonomy — 2026-10-15, 4cebeea

Autonomous set_inputs is confined to what the goal or a steer names; the rest parks. Six
mutations caught. Three live runs stayed inside the goal and said so; figures reproduce
exactly. Details in `rodge-live-run.md`.

## Live run — 2026-10-18T11:02Z (scripts/live-run.sh, branch `claude/project-data-center-finance-hav8la` at `de79553`)

| Measurement | Result |
|---|---|
| `ANTHROPIC_API_KEY` count | 0 |
| `RODGE_ANTHROPIC_KEY` count | 0 |
| `RODGE_API_KEY` count | 1 |
| key read from | `RODGE_API_KEY`, 106 bytes |
| `GET /v1/models` with the key | HTTP 200 |

Stage 2 ran: extraction exit 0; Rodge goals run: 5.
Raw output is in `dewa-live-run.md` and `rodge-live-run.md`, unscored.
