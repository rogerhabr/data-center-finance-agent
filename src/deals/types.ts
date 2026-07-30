import type { ModelInputs } from '../engine/types';

/**
 * A third-party or internally circulated deal analysis, carried into the
 * generated workbook alongside the model's own output so the two can be compared
 * on one page.
 *
 * Deal files are commercially sensitive. They live in `src/deals/private/`, which
 * is gitignored — see the README in that directory. Nothing in this file or in
 * the loader contains deal data.
 */
export interface DealAnalysis {
  id: string;
  /** Short label for the picker, e.g. "Counterparty — 8 MW power shell". */
  label: string;
  /** Where the numbers came from: document name and date. Written onto the sheet. */
  source: string;
  /** Handling marking carried from the source document, e.g. "CONFIDENTIAL". */
  classification: string;
  /** One line on what the opportunity is. */
  summary: string;
  variants: DealVariant[];
  /** Methodology differences between the source analysis and this model. */
  reconciliation: string[];
}

export interface DealVariant {
  id: string;
  /** e.g. "Solution 1 — vendor A". */
  label: string;
  note?: string;
  /** Assumptions as stated in the source document. */
  assumptions: DealLine[];
  /** Outputs as stated in the source document. */
  outputs: DealLine[];
  /**
   * The same case expressed in this model's inputs, so the engine can compute a
   * comparable answer. Approximations must be listed in `mappingNotes`.
   */
  inputs: ModelInputs;
  mappingNotes: string[];
  sensitivities: DealSensitivity[];
}

export interface DealLine {
  label: string;
  value: number | string;
  unit: string;
  /** Excel number format. Defaults to a plain integer when omitted. */
  fmt?: string;
}

/** A two-axis sensitivity grid as printed in the source document. */
export interface DealSensitivity {
  metric: string;
  /** Axis label for the columns, e.g. "Lease price ($/kW/mo)". */
  columnAxis: string;
  columns: number[];
  /** Axis label for the rows, e.g. "Lease tenor". */
  rowAxis: string;
  rows: Array<{ label: string; values: number[] }>;
}
