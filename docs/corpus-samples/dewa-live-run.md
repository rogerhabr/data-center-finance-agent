# Live extraction run: DEWA tariff table

- **UTC timestamp:** 2026-10-14T07:47:41Z
- **Git commit:** `db18d1e18047c95877251064df54c9f9a78c3e2b`
- **Branch:** `claude/project-data-center-finance-hav8la`
- **`ANTHROPIC_API_KEY`:** not set (length 0)

## Command (not executed)

```
npx tsx scripts/extract-live.ts utility-tariff docs/corpus-samples/dewa-tariff-table.png
```

## Outcome

`ANTHROPIC_API_KEY` was not present in the session environment. Per the run
instructions, the check stopped at step 1: `npm ci`, `npm run typecheck` and the
live extraction were not run. There is no extraction output to record and no
FOUND lines to hand-check against `dewa-tariff-table.png`.

The fixture `docs/corpus-samples/dewa-tariff-table.png` was present on disk at
the time of the run.

## Remedy

Set `ANTHROPIC_API_KEY` as an environment secret for this cloud environment and
re-run the check. The extraction has not been exercised live on this branch.
