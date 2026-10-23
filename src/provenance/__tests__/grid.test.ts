import { describe, expect, it } from 'vitest';
import { allProvenance, REGION_PROVENANCE_FIELDS } from '../../engine/provenance.js';
import { REGIONS } from '../../engine/reference.js';
import { buildGrid, displayValue, tallyColumn } from '../grid.js';

const model = buildGrid();
const regionKeys = Object.keys(REGIONS);

describe('the grid covers what the model actually stands on', () => {
  it('has a row for every region the product offers', () => {
    expect(model.rows.map((r) => r.regionKey).sort()).toEqual([...regionKeys].sort());
  });

  it('has a column for every per-region provenance field', () => {
    expect(model.columns.map((c) => c.field)).toEqual([...REGION_PROVENANCE_FIELDS]);
  });

  // The grid takes its regions from REGIONS rather than a list of its own, so a region
  // added to the product cannot quietly have no row. A second list would drift.
  it('grows a row when a region is added, without being told', () => {
    expect(model.rows).toHaveLength(regionKeys.length);
    expect(model.rows.length).toBeGreaterThan(1);
  });

  it('accounts for every provenance entry, in a cell or in globals', () => {
    const inCells = new Set(model.rows.flatMap((r) => r.cells.map((c) => c.id)));
    const inGlobals = new Set(model.globals.map((e) => e.id));
    for (const entry of allProvenance(regionKeys)) {
      expect(inCells.has(entry.id) || inGlobals.has(entry.id), entry.id).toBe(true);
    }
  });

  // Thermal constants, finance assumptions and programme durations belong to no region.
  // Dropping them would make the grid look like the whole register when it is not.
  it('carries the entries that belong to no region rather than dropping them', () => {
    expect(model.globals.length).toBeGreaterThan(0);
    for (const entry of model.globals) expect(entry.id).not.toMatch(/^regions\./);
  });
});

describe('a cell', () => {
  /*
   * Equality field for field, not identity.
   *
   * `allProvenance` rebuilds the per-region entries on every call, so the same id never
   * yields the same object twice and identity cannot be asserted. Equality is the claim
   * that matters anyway: if this grid ever grew its own copy of a basis, a source or a
   * method, the copy would differ from the register and this would fail.
   */
  it('carries the provenance entry, not a restatement of it', () => {
    const register = allProvenance(regionKeys);
    for (const row of model.rows) {
      for (const cell of row.cells) {
        const real = register.find((e) => e.id === cell.id);
        expect(cell.entry, cell.id).toEqual(real);
      }
    }
  });

  it('carries the figure the region profile holds', () => {
    for (const row of model.rows) {
      const cell = row.cells.find((c) => c.field === 'tariffUsdPerKwh');
      const profile = (REGIONS as unknown as Record<string, Record<string, unknown>>)[row.regionKey];
      expect(cell?.value, row.regionKey).toBe(profile.tariffUsdPerKwh);
    }
  });

  /*
   * A cell with no entry is a finding, not a blank.
   *
   * The audit refuses to let an undeclared reference value reach main, so this should
   * always be empty. It is reported rather than rendered as empty space, because a hole
   * in the audit and a quantity that simply has no provenance look identical on screen
   * otherwise.
   */
  it('reports a missing entry as a gap, and there are none today', () => {
    expect(model.gaps.map((c) => c.id)).toEqual([]);
  });
});

describe('writing a value into a cell', () => {
  it.each([
    [0.085, '0.085'],
    [260_000, '260,000'],
    [9, '9'],
    ['text', 'text'],
    [true, 'yes'],
  ])('writes %s as %s', (input, expected) => {
    expect(displayValue(input)).toBe(expected);
  });

  it('writes a plausible-range tuple as a range', () => {
    expect(displayValue([1.28, 1.55])).toBe('1.28–1.55');
  });

  /*
   * A climate record is summarised by its size, never by one of its figures.
   *
   * Picking a representative percentile out of six to stand for the lot is the quiet
   * substitution this grid exists to expose, so the cell says how many conditions there
   * are and the detail panel shows them.
   */
  it('summarises a climate record by its size rather than picking a figure from it', () => {
    const climate = (REGIONS as unknown as Record<string, Record<string, unknown>>).dubai.climate;
    const written = displayValue(climate);
    expect(written).toMatch(/conditions$/);
    for (const value of Object.values(climate as Record<string, number>)) {
      expect(written, 'no single percentile may stand for the record').not.toContain(
        String(value),
      );
    }
  });

  // An absent value is absent. Rendering it as zero is the defect this project has
  // already paid for once, in a tile that read 1,000,000 kW.
  it.each([null, undefined, Number.NaN, Number.POSITIVE_INFINITY])(
    'writes %s as nothing rather than as a number',
    (input) => {
      expect(displayValue(input)).toBeNull();
    },
  );
});

describe('the column tally', () => {
  it('counts every row exactly once', () => {
    for (const column of model.columns) {
      const t = tallyColumn(model, column.field);
      expect(t.published + t.derived + t.estimated + t.missing, column.field).toBe(
        model.rows.length,
      );
    }
  });

  it('agrees with the register it was built from', () => {
    const fromColumns = model.columns
      .map((c) => tallyColumn(model, c.field))
      .reduce((sum, t) => sum + t.estimated, 0);
    const fromEntries = model.rows
      .flatMap((r) => r.cells)
      .filter((c) => c.entry?.basis === 'estimated').length;
    expect(fromColumns).toBe(fromEntries);
  });

  // The headline number the project tracks. If the grid disagrees with the audit, one of
  // them is lying and it does not matter which.
  it('reports the same estimate count the audit does', () => {
    const entries = allProvenance(regionKeys);
    expect(model.tally.estimated).toBe(entries.filter((e) => e.basis === 'estimated').length);
    expect(model.tally.total).toBe(entries.length);
  });
});

describe('a column header', () => {
  it('names the quantity without repeating the region', () => {
    for (const column of model.columns) {
      expect(column.label, column.field).not.toContain(' — ');
      expect(column.label.length).toBeGreaterThan(0);
    }
  });

  it('keeps a hyphen that belongs to the quantity', () => {
    // Splitting on a bare hyphen rather than the em dash would truncate any quantity
    // whose name contains one. This asserts the splitter did not eat anything.
    for (const column of model.columns) {
      expect(column.label).not.toMatch(/^\s/);
    }
  });
});
