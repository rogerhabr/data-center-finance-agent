# DEWA tariff table — live extraction

- **Run:** 2026-10-18T11:02Z, branch `claude/project-data-center-finance-hav8la` at `de79553`, key read from `an alternative key name`
- **Command:** `npx tsx scripts/extract-live.ts utility-tariff docs/corpus-samples/dewa-tariff-table.png`
- **Exit status:** 0

Raw output, unedited. The hand-check of each quote and value against the image follows
in a later commit; nothing below has been scored yet.

```

Utility electricity tariff schedule — dewa-tariff-table.png (35 KB, image/png) read in 5.6 s

FOUND     energy.tariffUsdPerKwh
          value 0.38 AED/kWh  page 1
          "6,001+ kWh | AED 0.380 / kWh (38 fils)"
not found energy.tariffEscalationPct

1 of 2 fields found. Check each quote against the page before applying.
```

## Hand-check — 2026-10-18, against the image

| Finding | Image says | Verdict |
|---|---|---|
| `energy.tariffUsdPerKwh` = 0.38, unit `AED/kWh`, page 1, quote "6,001+ kWh \| AED 0.380 / kWh (38 fils)" | Row 4 of the table: "6,001+ kWh" — "AED 0.380 / kWh (38 fils)" | Quote verbatim, value and unit correct. The extractor reported the document's own unit, as instructed, and did not convert. |
| `energy.tariffEscalationPct` not found | The table carries no escalation | Correct refusal. |

The unit is the point to check, and it holds: the finding carries `AED/kWh` into a field
stored in USD per kWh, and `applyBlocker` (src/agent/extraction.ts) refuses it —
"0.38 AED/kWh; the field is USD per kWh. Convert before applying." — so the Apply
button in the documents checklist is disabled with that reason, and `changesFromFindings`
proposes nothing for it. The 0.38 cannot reach the scenario as dollars.

Limitation of the sample, not the extractor: the image is DEWA's residential/commercial
slab tariff, and the extractor took the top slab. A data centre is on a different tariff
category with a demand charge and the fuel surcharge; this page does not carry it. Scored:
1 of 1 found figure correct, 1 of 1 not-found correct, 1 of 1 unit mismatch blocked.
