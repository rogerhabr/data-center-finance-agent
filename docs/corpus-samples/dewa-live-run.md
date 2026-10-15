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

## Hand-check against the image

| Finding | Quote verbatim | Value matches | Note |
|---|---|---|---|
| `energy.tariffUsdPerKwh` = 0.38 AED/kWh, page 1 | yes, with one insertion | yes | "6,001+ kWh" and "AED 0.380 / kWh (38 fils)" are the last row of the table as printed. The pipe between them is the model's column separator, not ink on the page. The document's own unit was reported, as the prompt instructs. |
| `energy.tariffEscalationPct` = not found | — | — | Correct. The image carries four consumption slabs and nothing about escalation. No figure was invented. |

Two things the output does not say:

- **The slab was chosen silently.** Four rates are on the page. The top slab is the right one
  for a load far above six thousand kilowatt hours a month, but the finding records one row
  and no reason the other three were passed over.
- **The unit does not match the field, and nothing stops Apply.** The field is stored in USD
  per kWh. `changesFromFindings` (src/agent/extraction.ts) copies `f.value` and ignores
  `f.unit`, so pressing Apply writes 0.38 into a USD field: against 0.1035 USD/kWh at the
  3.6725 AED/USD peg that is an overstatement of 3.67×, recorded in the ledger as published
  with a correct quote. The extractor did what it was told; the gate that should refuse a
  unit mismatch does not exist yet.
