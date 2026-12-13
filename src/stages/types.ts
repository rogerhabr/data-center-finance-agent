import type { LedgerEntry, ModelInputs } from '../engine/types.js';

/**
 * The one way a stage writes a field.
 *
 * `origin` is what the ledger records for the write. Left out, the write is a hand edit —
 * no source stated — and recorded as one; a populator, the agent or the extractor passes its
 * own entry so the ledger says who wrote the figure and from what.
 */
export type Patch = <S extends keyof ModelInputs, K extends keyof ModelInputs[S]>(
  section: S,
  key: K,
  value: ModelInputs[S][K],
  origin?: LedgerEntry,
) => void;
