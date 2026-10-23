import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultInputs } from '../engine/defaults.js';
import {
  PHASES,
  STAGES,
  deleteModel,
  findSavedModel,
  inputCount,
  listSavedModels,
  reseedFromReference,
  saveModel,
} from '../state.js';

/** Minimal in-memory localStorage so the store can be exercised in node. */
function installStorage(): Map<string, string> {
  const map = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => void map.set(k, v),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  });
  return map;
}

let store: Map<string, string>;
beforeEach(() => {
  store = installStorage();
});

describe('saved models', () => {
  it('starts empty and writes nothing until asked', () => {
    expect(listSavedModels()).toEqual([]);
    expect(store.size).toBe(0);
  });

  it('round-trips a model by name', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical.dlcLoadKw = 34_000;
    inputs.technical.airLoadKw = 8_000;
    const outcome = saveModel('Riyadh phase 1', inputs);
    expect(outcome.ok).toBe(true);

    const models = listSavedModels();
    expect(models).toHaveLength(1);
    expect(models[0].name).toBe('Riyadh phase 1');
    expect(models[0].inputs.technical.itLoadMw).toBe(42);
    expect(findSavedModel(models[0].id)?.name).toBe('Riyadh phase 1');
  });

  // itLoadMw is derived, never entered. A payload carrying one that disagrees
  // with the split behind it put a wrong load on the landing card and in the
  // header while the costs used the right one.
  it('derives the load on save rather than storing a stale one', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical.dlcLoadKw = 8_000;
    inputs.technical.airLoadKw = 2_000;
    inputs.technical.itLoadMw = 0;
    saveModel('Stale', inputs);
    expect(listSavedModels()[0].inputs.technical.itLoadMw).toBe(10);
  });

  it('derives the load on read for a payload already written stale', () => {
    store.set(
      'dcfa.savedModels.v1',
      JSON.stringify([
        {
          id: 'stale',
          name: 'Aleria',
          savedAt: new Date().toISOString(),
          inputs: { technical: { itLoadMw: 0, dlcLoadKw: 8_000, airLoadKw: 2_000 } },
        },
      ]),
    );
    expect(listSavedModels()[0].inputs.technical.itLoadMw).toBe(10);
  });

  it('snapshots the inputs rather than aliasing them', () => {
    const inputs = defaultInputs('dubai');
    saveModel('Snapshot', inputs);
    inputs.technical.itLoadMw = 999;
    expect(listSavedModels()[0].inputs.technical.itLoadMw).not.toBe(999);
  });

  it('overwrites by name instead of accumulating duplicates', () => {
    const a = defaultInputs('dubai');
    a.commercial.priceUsdPerKwMonth = 150;
    saveModel('Case A', a);
    const b = defaultInputs('dubai');
    b.commercial.priceUsdPerKwMonth = 200;
    saveModel('case a', b);

    const models = listSavedModels();
    expect(models).toHaveLength(1);
    expect(models[0].inputs.commercial.priceUsdPerKwMonth).toBe(200);
  });

  it('refuses to save without a name', () => {
    const outcome = saveModel('   ', defaultInputs());
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/name/i);
    expect(listSavedModels()).toEqual([]);
  });

  it('deletes by id', () => {
    saveModel('Keep', defaultInputs());
    const doomed = saveModel('Drop', defaultInputs());
    expect(listSavedModels()).toHaveLength(2);
    deleteModel(doomed.model?.id as string);
    expect(listSavedModels().map((m) => m.name)).toEqual(['Keep']);
  });

  it('fills forward a model saved by an older build', () => {
    const partial = [
      {
        id: 'old',
        name: 'Legacy',
        savedAt: new Date().toISOString(),
        inputs: { technical: { dlcLoadKw: 10_000, airLoadKw: 2_000 } },
      },
    ];
    store.set('dcfa.savedModels.v1', JSON.stringify(partial));
    const loaded = listSavedModels()[0].inputs;
    expect(loaded.technical.itLoadMw).toBe(12);
    // Everything the old payload predates comes from current defaults.
    expect(loaded.commercial.leaseTermYears).toBe(defaultInputs().commercial.leaseTermYears);
    expect(loaded.finance.exitTaxRatePct).toBe(defaultInputs().finance.exitTaxRatePct);
  });

  it('survives a corrupt store rather than throwing', () => {
    store.set('dcfa.savedModels.v1', 'not json');
    expect(listSavedModels()).toEqual([]);
    store.set('dcfa.savedModels.v1', '{"not":"an array"}');
    expect(listSavedModels()).toEqual([]);
  });

  it('reports a blocked write instead of pretending it saved', () => {
    vi.stubGlobal('localStorage', {
      getItem: () => null,
      setItem: () => {
        throw new Error('QuotaExceededError');
      },
      removeItem: () => {},
    });
    const outcome = saveModel('Blocked', defaultInputs());
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/storage/i);
  });
});

describe('reference re-seed', () => {
  it('pulls region-driven assumptions without touching manual technical edits', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical.region = 'singapore';
    inputs.technical.itLoadMw = 20;
    inputs.commercial.priceUsdPerKwMonth = 1;

    const reseeded = reseedFromReference(inputs);
    expect(reseeded.commercial.priceUsdPerKwMonth).toBeGreaterThan(100);
    expect(reseeded.finance.taxRatePct).toBe(17);
    // The technical case the user configured is left alone.
    expect(reseeded.technical.itLoadMw).toBe(20);
  });
});

describe('input count', () => {
  it('counts every editable assumption, and only those', () => {
    const { procurement, programme, criteria, documents, ledger, ...assumptions } = defaultInputs();
    expect(inputCount(defaultInputs())).toBe(
      Object.values(assumptions).reduce((a, g) => a + Object.keys(g).length, 0),
    );
    // Nor the documents checklist or the ledger, which record files and provenance, not figures.
    expect(Object.keys(documents)).toEqual(['provided']);
    expect(Object.keys(ledger)).toEqual(['entries']);
    // A BOQ, an imported programme and the covenant thresholds are scope,
    // schedule and policy — none of them is a figure the case is driven by, and
    // counting them would inflate the header.
    expect(Object.keys(criteria).length).toBeGreaterThan(0);
    // Adding a package must not move the figure the header reports.
    const withPackages = defaultInputs();
    withPackages.procurement.packages.push({
      id: 'p1', name: 'Chillers', discipline: 'mechanical', phase: 1,
      quantity: 4, unit: 'unit', budgetRate: 250_000, budgetLeadTimeWeeks: 42,
      status: 'notStarted', quotes: [], awardedQuoteId: '', installWeeks: 6, note: '',
    });
    expect(inputCount(withPackages)).toBe(inputCount(defaultInputs()));
    expect(procurement.packages).toEqual([]);
    expect(programme).toBeNull();
  });
});

describe('the stages group into the four movements of a case', () => {
  it('gives every stage exactly one phase', () => {
    for (const s of STAGES) {
      expect(PHASES.map((p) => p.key), s.key).toContain(s.phase);
    }
  });

  /**
   * The rail draws one group per phase in order. If a phase's stages were
   * interleaved with another's the groups would still render, but the numbers
   * inside them would jump — 01, 02, 05 under one heading.
   */
  it('keeps each phase contiguous, so the numbering never jumps', () => {
    const order = STAGES.map((s) => s.phase);
    const seen: string[] = [];
    for (const phase of order) {
      if (seen[seen.length - 1] !== phase) {
        expect(seen, `${phase} appears in two separate runs`).not.toContain(phase);
        seen.push(phase);
      }
    }
    // And every declared phase is actually used.
    expect(seen.sort()).toEqual(PHASES.map((p) => p.key).sort());
  });

  it('numbers the stages in the order they are declared', () => {
    STAGES.forEach((s, i) => {
      expect(s.index).toBe(String(i + 1).padStart(2, '0'));
    });
  });

  it('gives every phase a label and a blurb the rail can show', () => {
    for (const p of PHASES) {
      expect(p.label.trim().length, p.key).toBeGreaterThan(2);
      expect(p.blurb.trim().length, p.key).toBeGreaterThan(20);
    }
  });
});
