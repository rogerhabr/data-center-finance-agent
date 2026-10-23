// Every reference value the model stands on, and what each one is standing on.
//
// `npm run audit:provenance` has always known this. It runs in CI, prints a count, and
// nobody outside the build log ever sees it. This puts the same data on screen: regions
// down, reference values across, and in every cell the figure together with whether
// anybody has ever read it in a publication.
//
// The point of the shape is that it makes a *distribution* checkable by eye. A single
// field showing "estimate" tells a reader very little; a column of twenty-one cells where
// three are published and eighteen are estimates tells them exactly where the model is
// weak. The duplicate design-day defect this project already paid for — one quantity
// carried twice and disagreeing for seventeen of twenty-one regions — would have been
// visible at a glance in a grid like this, because the two columns would not have matched.
//
// Nothing here restates provenance. The cells read `allProvenance()`, the same function
// the audit reads, so there is no second and friendlier version of the truth for the UI.
import {
  allProvenance,
  BASIS_LABEL,
  REGION_PROVENANCE_FIELDS,
  tally,
  type Basis,
  type Provenance,
  type ProvenanceTally,
} from '../engine/provenance.js';
import { REGIONS } from '../engine/reference.js';

export interface GridCell {
  /** The provenance id, `regions.<region>.<field>`. */
  id: string;
  regionKey: string;
  field: string;
  /**
   * The entry, or null when no provenance exists for this cell.
   *
   * Null is a finding, not a blank. The audit refuses to let an undeclared value reach
   * main, so a null here means either the audit has a hole or this grid is asking for a
   * field that is not a reference value — and both are worth seeing rather than
   * rendering as empty space.
   */
  entry: Provenance | null;
  /** The figure itself, as the region profile carries it. */
  value: unknown;
  /** The figure written out, or null when the region does not carry this field. */
  display: string | null;
}

export interface GridRow {
  regionKey: string;
  regionLabel: string;
  country: string;
  cells: GridCell[];
}

export interface GridColumn {
  field: string;
  /** The quantity, without the region prefix the per-region entries carry. */
  label: string;
}

export interface ProvenanceGridModel {
  columns: GridColumn[];
  rows: GridRow[];
  /**
   * Entries that belong to no region — thermal constants, finance assumptions, programme
   * durations, vendor requirements. They are part of what the model stands on and would
   * be invisible in a regions-by-fields grid, so they are carried alongside rather than
   * dropped.
   */
  globals: Provenance[];
  tally: ProvenanceTally;
  /** Cells the grid wanted and provenance did not supply. Empty is the expected state. */
  gaps: GridCell[];
}

/** Two words for a basis, and the one wording the whole product uses. */
export const basisLabel = (basis: Basis): string => BASIS_LABEL[basis];

/**
 * A reference value, written for a cell.
 *
 * Objects and tuples get a summary rather than a dump, because a cell is a cell. The
 * summary says how many conditions a climate record carries rather than inventing a
 * representative one — picking a single figure out of six percentiles to stand for the
 * lot is exactly the kind of quiet substitution this grid exists to expose.
 */
export function displayValue(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return null;
    return value.toLocaleString('en-US', { maximumFractionDigits: 4 });
  }
  if (typeof value === 'string') return value;
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (Array.isArray(value)) {
    if (value.length === 2 && value.every((v) => typeof v === 'number')) {
      return `${value[0]}–${value[1]}`;
    }
    return `${value.length} values`;
  }
  if (typeof value === 'object') {
    const keys = Object.keys(value as object);
    return `${keys.length} conditions`;
  }
  return null;
}

/** A column's label, taken from any entry that carries the field. */
function columnLabel(field: string, entries: readonly Provenance[]): string {
  const entry = entries.find((e) => e.id.endsWith(`.${field}`));
  if (!entry) return field;
  // Per-region entries are labelled "<region> — <quantity>"; the column wants the
  // quantity alone. Split on the em dash the region entries use, never on a hyphen,
  // because several quantity names contain one.
  const dash = entry.label.indexOf(' — ');
  return dash >= 0 ? entry.label.slice(dash + 3) : entry.label;
}

/**
 * Build the grid.
 *
 * Region keys are taken from REGIONS rather than passed in, so a region added to the
 * product appears here without anybody remembering to add it — the failure this guards
 * against is a new region quietly having no provenance and no row to show it.
 */
export function buildGrid(): ProvenanceGridModel {
  const regionKeys = Object.keys(REGIONS);
  const entries = allProvenance(regionKeys);
  const byId = new Map(entries.map((e) => [e.id, e]));

  const columns: GridColumn[] = REGION_PROVENANCE_FIELDS.map((field) => ({
    field,
    label: columnLabel(field, entries),
  }));

  const gaps: GridCell[] = [];

  const rows: GridRow[] = regionKeys.map((regionKey) => {
    const profile = (REGIONS as unknown as Record<string, Record<string, unknown>>)[regionKey];
    const cells = columns.map(({ field }) => {
      const id = `regions.${regionKey}.${field}`;
      const value = profile?.[field];
      const cell: GridCell = {
        id,
        regionKey,
        field,
        entry: byId.get(id) ?? null,
        value,
        display: displayValue(value),
      };
      if (!cell.entry) gaps.push(cell);
      return cell;
    });
    return {
      regionKey,
      regionLabel: (profile?.label as string) ?? regionKey,
      country: (profile?.country as string) ?? '',
      cells,
    };
  });

  const regionIds = new Set(rows.flatMap((r) => r.cells.map((c) => c.id)));
  const globals = entries.filter((e) => !regionIds.has(e.id));

  return { columns, rows, globals, tally: tally(entries), gaps };
}

/** How many cells in a column carry each basis. The column header reads this. */
export interface ColumnTally {
  field: string;
  published: number;
  derived: number;
  estimated: number;
  /** Cells with no entry at all. Should be zero; shown when it is not. */
  missing: number;
}

export function tallyColumn(model: ProvenanceGridModel, field: string): ColumnTally {
  const cells = model.rows.map((r) => r.cells.find((c) => c.field === field)).filter(Boolean);
  const count = (basis: Basis) =>
    cells.filter((c) => (c as GridCell).entry?.basis === basis).length;
  return {
    field,
    published: count('published'),
    derived: count('derived'),
    estimated: count('estimated'),
    missing: cells.filter((c) => !(c as GridCell).entry).length,
  };
}
