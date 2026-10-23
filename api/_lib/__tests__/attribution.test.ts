import { describe, expect, it } from 'vitest';
import { lastEditByField } from '../attribution.js';

const v = (email: string, name: string, at: string, inputs: Record<string, Record<string, unknown>>) => ({
  owner_email: email,
  owner_name: name,
  saved_at: at,
  inputs,
});

describe('field attribution derived from the version history', () => {
  it('attributes nothing on a first save', () => {
    // Everything would be "changed by" whoever created the model, which tells a
    // reader nothing.
    const edits = lastEditByField([v('a@x.ae', 'A', '2026-08-01T00:00:00Z', { technical: { pue: 1.3 } })]);
    expect(Object.keys(edits)).toHaveLength(0);
  });

  it('names who changed a field and what it moved between', () => {
    const edits = lastEditByField([
      v('a@x.ae', 'Ann', '2026-08-01T00:00:00Z', { technical: { pue: 1.3 } }),
      v('b@x.ae', 'Ben', '2026-08-02T00:00:00Z', { technical: { pue: 1.45 } }),
    ]);
    expect(edits['technical.pue']).toMatchObject({
      email: 'b@x.ae',
      name: 'Ben',
      from: '1.3',
      to: '1.45',
    });
  });

  it('keeps only the most recent edit to a field', () => {
    const edits = lastEditByField([
      v('a@x.ae', 'Ann', '2026-08-01T00:00:00Z', { technical: { pue: 1.3 } }),
      v('b@x.ae', 'Ben', '2026-08-02T00:00:00Z', { technical: { pue: 1.4 } }),
      v('c@x.ae', 'Cy', '2026-08-03T00:00:00Z', { technical: { pue: 1.5 } }),
    ]);
    expect(edits['technical.pue'].name).toBe('Cy');
  });

  it('reports untouched fields as untouched', () => {
    const edits = lastEditByField([
      v('a@x.ae', 'Ann', '2026-08-01T00:00:00Z', { technical: { pue: 1.3, phases: 1 } }),
      v('b@x.ae', 'Ben', '2026-08-02T00:00:00Z', { technical: { pue: 1.4, phases: 1 } }),
    ]);
    expect(edits['technical.pue']).toBeDefined();
    expect(edits['technical.phases']).toBeUndefined();
  });

  it('ignores the derived IT load, which moves whenever the split does', () => {
    const edits = lastEditByField([
      v('a@x.ae', 'Ann', '2026-08-01T00:00:00Z', { technical: { dlcLoadKw: 1000, itLoadMw: 1 } }),
      v('b@x.ae', 'Ben', '2026-08-02T00:00:00Z', { technical: { dlcLoadKw: 9000, itLoadMw: 9 } }),
    ]);
    // One edit, reported once, on the field the user actually typed into.
    expect(edits['technical.dlcLoadKw']).toBeDefined();
    expect(edits['technical.itLoadMw']).toBeUndefined();
  });

  it('tracks fields across every section', () => {
    const edits = lastEditByField([
      v('a@x.ae', 'Ann', '2026-08-01T00:00:00Z', { cost: { softCostPct: 9 }, finance: { gearingPct: 65 } }),
      v('b@x.ae', 'Ben', '2026-08-02T00:00:00Z', { cost: { softCostPct: 12 }, finance: { gearingPct: 80 } }),
    ]);
    expect(edits['cost.softCostPct'].name).toBe('Ben');
    expect(edits['finance.gearingPct'].to).toBe('80');
  });
});
