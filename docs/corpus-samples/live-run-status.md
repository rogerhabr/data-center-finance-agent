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
