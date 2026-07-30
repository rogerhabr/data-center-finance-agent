# Private deal analyses

Files matching `*.deal.ts` in this directory are **gitignored** and never committed.

They hold commercially sensitive third-party numbers — lease rates, vendor capex, counterparty
returns — transcribed from proposal documents. Keeping them out of version control means:

- a clone of this repo contains no deal data;
- the single-file artifact build (`npm run build:artifact`) cannot publish deal data to a hosted URL,
  because there is nothing to inline;
- CI builds and the GitHub Pages deployment ship the generic model only.

The app degrades cleanly: with no deal files present, `availableDeals()` returns `[]`, the deal picker
does not render, and the generated workbook has its usual nine sheets.

## Adding one

Create `<name>.deal.ts` here with a default export satisfying `DealAnalysis` from `../types`:

```ts
import type { DealAnalysis } from '../types';

const deal: DealAnalysis = {
  id: 'unique-slug',
  label: 'Counterparty — 8 MW',
  source: 'Proposal document name and date',
  classification: 'CONFIDENTIAL',
  summary: 'One line on the opportunity.',
  variants: [/* one per costed solution */],
  reconciliation: [/* how the source methodology differs from this model */],
};

export default deal;
```

Two rules that matter:

1. **Carry the source document's handling marking into `classification`.** It is printed on the
   workbook sheet, so an exported file inherits the marking of the document it came from.
2. **Every approximation in `variants[].inputs` goes in `mappingNotes`.** The source analysis and this
   model are different models; the workbook prints both answers side by side, and the notes are what
   stop that comparison being misleading.
