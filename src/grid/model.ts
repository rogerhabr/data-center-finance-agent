/**
 * The case grid: every input on the case as a row, with where it came from beside it.
 *
 * The shape is a spreadsheet's because the question it answers is a spreadsheet's —
 * "what is this number and why do I believe it" — asked a hundred times down one page
 * rather than once per form. Rows are the inputs, in the order a greenfield project
 * decides them: the fields each lifecycle step's documents settle come first, grouped by
 * step, and the inputs no document settles follow, grouped by the section that holds
 * them. The columns are the value, its basis, its source, the document that would settle
 * it and the agent that wrote it. Each comes from one place:
 *
 *  - the value from the inputs themselves, never copied;
 *  - the basis, source and agent from the case ledger, or UNRECORDED when the ledger has
 *    no entry — a state of its own, because a missing record is not an estimate;
 *  - the document from the registry in `agent/documents.ts`, with its status on this case.
 *
 * The one input the engine derives on the way in, the IT load, is shown as derived
 * whatever the ledger says, because the ledger records writes and nobody writes it.
 *
 * Nothing here computes a figure. It is a view of the case, built fresh from the case.
 */
import { DOCUMENTS, LIFECYCLE, documentStatus, type DocumentStatus, type LifecycleStep } from '../agent/documents.js';
import { COOLING_OPTIONS } from '../engine/coolingProfile.js';
import { entryFor, FIELD_SECTIONS, type FieldSection } from '../engine/ledger.js';
import { AI_PLATFORMS } from '../engine/platforms.js';
import { ELECTRICAL_REDUNDANCY, MECHANICAL_REDUNDANCY, REGIONS } from '../engine/reference.js';
import type { LedgerEntry, ModelInputs } from '../engine/types.js';
import { fieldLabel } from './labels.js';

/** What a cell is standing on. The three bases, or no record at all. */
export type CellState = 'published' | 'derived' | 'estimated' | 'unrecorded';

/** How the value is edited: a number, free text, one of a fixed set, or not from the grid. */
export type CellKind = 'number' | 'text' | 'option' | 'flag' | 'other';

export interface RowDocument {
  id: string;
  name: string;
  status: DocumentStatus;
}

export interface GridRow {
  path: string;
  section: FieldSection;
  key: string;
  label: string;
  unit: string;
  group: GridGroupId;
  value: unknown;
  /** The value written out, or null when it cannot be. */
  display: string | null;
  kind: CellKind;
  /** The fixed choices, for an option cell. */
  options: ReadonlyArray<{ value: string; label: string }> | null;
  entry: LedgerEntry | null;
  state: CellState;
  /** Why the state is what it is, in one line a reviewer can act on. */
  standing: string;
  /** The documents that would settle this field, with their status on the case. */
  documents: RowDocument[];
}

export type GridGroupId = LifecycleStep | `section:${FieldSection}`;

export interface GridGroup {
  id: GridGroupId;
  label: string;
  rows: GridRow[];
}

export interface CaseGrid {
  groups: GridGroup[];
  rows: GridRow[];
  tally: Record<CellState, number>;
  /** Fields the grid wanted a name for and neither registry supplied. Empty is the expected state. */
  unnamed: string[];
}

/** Labels for the groups of fields no document settles. */
const SECTION_LABEL: Record<FieldSection, string> = {
  technical: 'Architecture — other inputs',
  cost: 'Cost basis — other inputs',
  commercial: 'Commercial — other inputs',
  energy: 'Energy — other inputs',
  opex: 'Operating cost — other inputs',
  finance: 'Financing — other inputs',
  criteria: 'Criteria',
};

/**
 * The inputs the engine derives on the way in rather than anybody writing. Shown as
 * derived whatever the ledger says, with the derivation.
 */
const DERIVED_INPUTS: Readonly<Record<string, string>> = Object.freeze({
  'technical.itLoadMw': 'The liquid and air loads summed; never typed and never recorded as a write.',
});

const OPTION_TABLES: Readonly<Record<string, ReadonlyArray<{ value: string; label: string }>>> = Object.freeze({
  'technical.region': Object.values(REGIONS).map((r) => ({ value: r.key, label: `${r.label} — ${r.country}` })),
  'technical.coolingType': COOLING_OPTIONS,
  'technical.electricalRedundancy': Object.values(ELECTRICAL_REDUNDANCY).map((r) => ({ value: r.key, label: r.label })),
  'technical.mechanicalRedundancy': Object.values(MECHANICAL_REDUNDANCY).map((r) => ({ value: r.key, label: r.label })),
  'technical.platformId': [
    { value: '', label: 'Not stated' },
    ...AI_PLATFORMS.map((p) => ({ value: p.id, label: `${p.vendor} ${p.label}` })),
  ],
  'technical.capexCurve': [
    { value: 'even', label: 'Even' },
    { value: 'sCurve', label: 'S-curve' },
  ],
  'technical.energyBasis': [
    { value: 'entered', label: 'Entered PUE' },
    { value: 'loops', label: 'From the loops' },
  ],
  'technical.rackPressureBand': pressureBands(),
  'technical.cduPressureBand': pressureBands(),
  'technical.tcsLoopPressureBand': pressureBands(),
  'cost.costBasis': [
    { value: 'rates', label: 'Rates per MW' },
    { value: 'boq', label: 'Bill of quantities' },
  ],
  'commercial.pricingMode': [
    { value: 'price', label: 'Contract price' },
    { value: 'yield', label: 'Target yield on cost' },
  ],
  'commercial.leaseUpMode': [
    { value: 'rentFree', label: 'Rent-free period' },
    { value: 'absorption', label: 'Absorption' },
  ],
  'commercial.energyRecharge': [
    { value: 'net', label: 'Net' },
    { value: 'gross', label: 'Gross' },
  ],
  'finance.discountRateBasis': [
    { value: 'wacc', label: 'WACC' },
    { value: 'entered', label: 'Entered' },
  ],
  'finance.coverDenominator': [
    { value: 'atPeriodStart', label: 'Debt at period start' },
    { value: 'includingDrawdown', label: 'Including drawdown' },
  ],
  'finance.terminalValueBasis': [
    { value: 'multiple', label: 'EBITDA multiple' },
    { value: 'entered', label: 'Entered' },
  ],
});

function pressureBands(): ReadonlyArray<{ value: string; label: string }> {
  return [
    { value: 'low', label: 'Low' },
    { value: 'typical', label: 'Typical' },
    { value: 'high', label: 'High' },
    { value: 'custom', label: 'Custom' },
  ];
}

/** The fixed choices for a field, or null when it is not an option field. */
export function optionsFor(path: string): ReadonlyArray<{ value: string; label: string }> | null {
  return OPTION_TABLES[path] ?? null;
}

/** A value written for a cell. Objects are not inputs a cell can show. */
export function displayValue(value: unknown, options: ReadonlyArray<{ value: string; label: string }> | null): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') return Number.isFinite(value) ? value.toLocaleString('en-US', { maximumFractionDigits: 4 }) : null;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (typeof value === 'string') return options?.find((o) => o.value === value)?.label ?? (value === '' ? null : value);
  return null;
}

function kindOf(value: unknown, options: ReadonlyArray<{ value: string; label: string }> | null): CellKind {
  if (options) return 'option';
  if (typeof value === 'number') return 'number';
  if (typeof value === 'boolean') return 'flag';
  if (typeof value === 'string') return 'text';
  return 'other';
}

/** The state of a cell and the line that explains it. */
function standingOf(path: string, entry: LedgerEntry | null): { state: CellState; standing: string } {
  const derived = DERIVED_INPUTS[path];
  if (derived) return { state: 'derived', standing: derived };
  if (!entry) {
    return {
      state: 'unrecorded',
      standing: 'No record of where this came from. A case written before the ledger existed, or a reference default never written through it. State the source, or let a document settle it.',
    };
  }
  return { state: entry.basis, standing: entry.source };
}

/** The dotted paths of every field in the sections the grid shows, in section order. */
export function fieldPaths(inputs: ModelInputs): string[] {
  const out: string[] = [];
  for (const section of FIELD_SECTIONS) {
    const block = inputs[section] as unknown as Record<string, unknown>;
    for (const key of Object.keys(block)) out.push(`${section}.${key}`);
  }
  return out;
}

function rowFor(inputs: ModelInputs, path: string, group: GridGroupId, unnamed: string[]): GridRow {
  const [section, key] = path.split('.') as [FieldSection, string];
  const value = (inputs[section] as unknown as Record<string, unknown>)[key];
  const named = fieldLabel(path);
  if (!named) unnamed.push(path);
  const options = optionsFor(path);
  const entry = entryFor(inputs, path);
  const { state, standing } = standingOf(path, entry);
  return {
    path,
    section,
    key,
    label: named?.label ?? path,
    unit: named?.unit ?? '',
    group,
    value,
    display: displayValue(value, options),
    kind: kindOf(value, options),
    options,
    entry,
    state,
    standing,
    documents: DOCUMENTS.filter((d) => d.settles.includes(path)).map((d) => ({ id: d.id, name: d.name, status: documentStatus(inputs, d.id) })),
  };
}

/**
 * Build the grid for a case.
 *
 * A field a document settles sits under that document's lifecycle step, once, under the
 * first document that names it. Every other field in the figure-bearing sections follows
 * under its section, so the grid is the whole case and not the documented part of it: a
 * field with no document is still a field somebody has to defend.
 */
export function buildCaseGrid(inputs: ModelInputs): CaseGrid {
  const unnamed: string[] = [];
  const placed = new Set<string>();
  const groups: GridGroup[] = [];

  for (const step of LIFECYCLE) {
    const rows: GridRow[] = [];
    for (const doc of DOCUMENTS.filter((d) => d.step === step.id)) {
      for (const path of doc.settles) {
        if (placed.has(path)) continue;
        placed.add(path);
        rows.push(rowFor(inputs, path, step.id, unnamed));
      }
    }
    if (rows.length) groups.push({ id: step.id, label: step.label, rows });
  }

  for (const section of FIELD_SECTIONS) {
    const rows: GridRow[] = [];
    for (const path of fieldPaths(inputs).filter((p) => p.startsWith(`${section}.`))) {
      if (placed.has(path)) continue;
      placed.add(path);
      rows.push(rowFor(inputs, path, `section:${section}`, unnamed));
    }
    if (rows.length) groups.push({ id: `section:${section}`, label: SECTION_LABEL[section], rows });
  }

  const rows = groups.flatMap((g) => g.rows);
  const tally: Record<CellState, number> = { published: 0, derived: 0, estimated: 0, unrecorded: 0 };
  for (const r of rows) tally[r.state] += 1;
  return { groups, rows, tally, unnamed };
}
