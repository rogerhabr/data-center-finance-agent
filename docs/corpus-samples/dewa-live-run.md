# DEWA tariff table — live extraction

- **Run:** 2026-10-15T07:29Z, branch `claude/project-data-center-finance-hav8la` at `a8f2df6`, key read from `RODGE_API_KEY`
- **Command:** `npx tsx scripts/extract-live.ts utility-tariff docs/corpus-samples/dewa-tariff-table.png`
- **Exit status:** 0

Raw output, unedited. The hand-check of each quote and value against the image follows
in a later commit; nothing below has been scored yet.

```

Utility electricity tariff schedule — dewa-tariff-table.png (35 KB, image/png) read in 5.0 s

FOUND     energy.tariffUsdPerKwh
          value 0.38 AED/kWh  page 1
          "6,001+ kWh | AED 0.380 / kWh (38 fils)"
not found energy.tariffEscalationPct

1 of 2 fields found. Check each quote against the page before applying.
```
