import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../engine/defaults.js';
import { isBlank } from '../engine/defaults.js';
import type { ModelInputs } from '../engine/types.js';
import type { SavedModel } from '../state.js';
import {
  DRAFT_KEY,
  HISTORY_BUDGET_CHARS,
  HISTORY_KEY,
  HISTORY_PER_MODEL,
  agoInWords,
  changedFields,
  clearDraft,
  forgetVersions,
  listVersions,
  pushVersion,
  readDraft,
  recoveryOf,
  sectionsTouched,
  versionId,
  writeDraft,
  type Draft,
  type Store,
  type Version,
} from '../autosave.js';

/**
 * A store with a quota that can actually be reached.
 *
 * The point of injecting the store is this class. A real `localStorage` cannot be
 * made to refuse a write on demand, so the pruning path — the one that decides which
 * of somebody's versions is lost — would otherwise be the only part of this module
 * that never ran in a test.
 */
class FakeStore implements Store {
  private data = new Map<string, string>();
  public writes = 0;

  constructor(private readonly capacity = Number.POSITIVE_INFINITY) {}

  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }

  setItem(key: string, value: string): void {
    this.writes += 1;
    const others = [...this.data.entries()]
      .filter(([k]) => k !== key)
      .reduce((n, [k, v]) => n + k.length + v.length, 0);
    if (others + key.length + value.length > this.capacity) {
      const error = new Error('quota');
      error.name = 'QuotaExceededError';
      throw error;
    }
    this.data.set(key, value);
  }

  removeItem(key: string): void {
    this.data.delete(key);
  }

  size(): number {
    return [...this.data.entries()].reduce((n, [k, v]) => n + k.length + v.length, 0);
  }
}

/** A store that refuses everything, like a browser with site data blocked. */
const deadStore: Store = {
  getItem: () => {
    throw new Error('blocked');
  },
  setItem: () => {
    throw new Error('blocked');
  },
  removeItem: () => {
    throw new Error('blocked');
  },
};

const at = (iso: string) => new Date(iso);

const draftOf = (inputs: ModelInputs, over: Partial<Draft> = {}): Draft => ({
  modelId: null,
  name: 'Dubai phase 1',
  stage: 'architecture',
  savedAt: '2026-10-12T09:00:00.000Z',
  baseSavedAt: null,
  inputs,
  ...over,
});

const savedOf = (inputs: ModelInputs, over: Partial<SavedModel> = {}): SavedModel => ({
  id: 'm1',
  name: 'Dubai phase 1',
  savedAt: '2026-10-12T08:00:00.000Z',
  inputs,
  ...over,
});

const versionOf = (over: Partial<Version> = {}): Version => ({
  vid: 'v1',
  modelId: 'm1',
  name: 'Dubai phase 1',
  savedAt: '2026-10-12T09:00:00.000Z',
  reason: 'autosave',
  inputs: withDerivedInputs(defaultInputs()),
  ...over,
});

describe('the draft', () => {
  it('round-trips the work and where the reader was standing', () => {
    const store = new FakeStore();
    const inputs = withDerivedInputs(defaultInputs());
    expect(writeDraft(store, draftOf(inputs, { stage: 'financing', modelId: 'm7' }))).toBe(true);

    const back = readDraft(store);
    expect(back?.stage).toBe('financing');
    expect(back?.modelId).toBe('m7');
    expect(back?.inputs.technical.itLoadMw).toBe(inputs.technical.itLoadMw);
    expect(back?.inputs.finance.gearingPct).toBe(inputs.finance.gearingPct);
  });

  it('does not write into the saved models key', () => {
    const store = new FakeStore();
    writeDraft(store, draftOf(withDerivedInputs(defaultInputs())));
    // The one guarantee that makes it safe to run this continuously.
    expect(store.getItem('dcfa.savedModels.v1')).toBeNull();
    expect(store.getItem(DRAFT_KEY)).not.toBeNull();
  });

  it('reports a refusal rather than pretending to have kept the work', () => {
    expect(writeDraft(deadStore, draftOf(withDerivedInputs(defaultInputs())))).toBe(false);
    expect(writeDraft(null, draftOf(withDerivedInputs(defaultInputs())))).toBe(false);
    expect(readDraft(deadStore)).toBeNull();
    expect(readDraft(null)).toBeNull();
  });

  it('survives a draft written by an older build', () => {
    const store = new FakeStore();
    // No `procurement`, no `boq`, no `finance.terminalValueBasis`: exactly the shape a
    // payload from an earlier version of this app has.
    store.setItem(
      DRAFT_KEY,
      JSON.stringify({
        modelId: 'm1',
        name: 'old',
        savedAt: '2026-01-01T00:00:00.000Z',
        inputs: { technical: { itLoadMw: 40, dlcLoadKw: 32_000, airLoadKw: 8_000 } },
      }),
    );
    const back = readDraft(store);
    expect(back).not.toBeNull();
    // Hydrated, not partial: the thing that used to take the page to black.
    expect(back?.inputs.procurement.packages).toEqual([]);
    expect(back?.inputs.boq.entries).toEqual([]);
    expect(back?.inputs.finance.terminalValueBasis).toBe('multiple');
    // And the fallback for a draft with no stage recorded.
    expect(back?.stage).toBe('architecture');
    expect(back?.baseSavedAt).toBeNull();
  });

  it('refuses junk rather than returning half a model', () => {
    const store = new FakeStore();
    for (const junk of ['', 'not json', '{}', 'null', '[]', '{"savedAt":"x"}', '{"inputs":{}}']) {
      store.setItem(DRAFT_KEY, junk);
      expect(readDraft(store), junk).toBeNull();
    }
  });

  it('clears', () => {
    const store = new FakeStore();
    writeDraft(store, draftOf(withDerivedInputs(defaultInputs())));
    clearDraft(store);
    expect(readDraft(store)).toBeNull();
    // And a store that throws on remove does not take the caller with it.
    expect(() => clearDraft(deadStore)).not.toThrow();
    expect(() => clearDraft(null)).not.toThrow();
  });
});

describe('what changed', () => {
  it('names the field, not just that something moved', () => {
    const a = withDerivedInputs(defaultInputs());
    const b = withDerivedInputs({ ...a, finance: { ...a.finance, gearingPct: a.finance.gearingPct + 5 } });
    const changes = changedFields(a, b);
    expect(changes).toHaveLength(1);
    expect(changes[0].path).toBe('finance.gearingPct');
    expect(changes[0].from).toBe(a.finance.gearingPct);
    expect(changes[0].to).toBe(a.finance.gearingPct + 5);
  });

  it('finds nothing between a model and itself', () => {
    const a = withDerivedInputs(defaultInputs());
    expect(changedFields(a, structuredClone(a))).toEqual([]);
  });

  it('treats a missing key and an undefined one as the same thing', () => {
    // Because the store does. A key absent from an older payload must not be
    // reported as a change, or every recovered draft would claim to differ.
    const a = withDerivedInputs(defaultInputs());
    const b = structuredClone(a) as ModelInputs & { technical: { spare?: number } };
    b.technical.spare = undefined;
    expect(changedFields(a, b)).toEqual([]);
  });

  it('reports a collection as one change rather than a hundred', () => {
    const a = withDerivedInputs(defaultInputs());
    const b = withDerivedInputs({
      ...a,
      boq: {
        entries: [
          { id: 'x', rate: 1, manualQuantity: null, quantityOverride: null, basis: null, source: '', pricedOn: '', note: '' },
          { id: 'y', rate: 2, manualQuantity: null, quantityOverride: null, basis: null, source: '', pricedOn: '', note: '' },
        ],
      },
    });
    const changes = changedFields(a, b);
    expect(changes.map((c) => c.path)).toEqual(['boq.entries']);
  });

  it('reports an imported programme as one change, and null is not an object', () => {
    const a = withDerivedInputs(defaultInputs());
    const b = {
      ...a,
      programme: { importedAt: '2026-10-12', activities: [] } as unknown as ModelInputs['programme'],
    };
    const changes = changedFields(a, b);
    expect(changes.map((c) => c.path)).toEqual(['programme']);
    // And back the other way, so a null on either side is handled.
    expect(changedFields(b, a).map((c) => c.path)).toEqual(['programme']);
  });

  /*
   * Order, asserted exactly rather than by membership.
   *
   * The first version of this test used `toContain` for each path, and a mutation that
   * reversed the key ordering inside a section survived it — the set was right and the
   * sequence was wrong, which is precisely what a membership assertion cannot see. The
   * list is read by a person deciding whether to restore, so it reordering itself
   * between renders is a real defect, not a cosmetic one.
   */
  it('lists every changed field once, sections then keys, both alphabetical', () => {
    const a = withDerivedInputs(defaultInputs());
    const b = withDerivedInputs({
      ...a,
      finance: { ...a.finance, gearingPct: 71, debtTenorYears: 9, taxRatePct: 11 },
      energy: { ...a.energy, tariffUsdPerKwh: 0.0712 },
    });
    expect(changedFields(a, b).map((c) => c.path)).toEqual([
      'energy.tariffUsdPerKwh',
      'finance.debtTenorYears',
      'finance.gearingPct',
      'finance.taxRatePct',
    ]);
  });

  it('orders keys within a single section too', () => {
    const a = withDerivedInputs(defaultInputs());
    const b = withDerivedInputs({
      ...a,
      finance: { ...a.finance, gearingPct: 71, debtTenorYears: 9, taxRatePct: 11 },
    });
    expect(changedFields(a, b).map((c) => c.path)).toEqual([
      'finance.debtTenorYears',
      'finance.gearingPct',
      'finance.taxRatePct',
    ]);
  });

  it('names the sections a change set touches', () => {
    expect(
      sectionsTouched([
        { path: 'finance.gearingPct', from: 1, to: 2 },
        { path: 'finance.debtTenorYears', from: 1, to: 2 },
        { path: 'energy.tariffUsdPerKwh', from: 1, to: 2 },
      ]),
    ).toEqual(['energy', 'finance']);
    expect(sectionsTouched([])).toEqual([]);
  });
});

describe('the recovery offer', () => {
  it('is not made when there is no draft', () => {
    expect(recoveryOf(null, [], isBlank)).toBeNull();
  });

  it('is not made for a draft of an empty case', () => {
    // Otherwise every visit that bounced off the landing page would end with a
    // prompt offering to restore nothing, and the prompt would stop being read.
    const draft = draftOf(withDerivedInputs(blankInputs()));
    expect(recoveryOf(draft, [], isBlank)).toBeNull();
  });

  it('is not made when the draft matches its saved model', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const saved = savedOf(inputs);
    const draft = draftOf(structuredClone(inputs), { modelId: 'm1' });
    expect(recoveryOf(draft, [saved], isBlank)).toBeNull();
  });

  it('is made for work that was never saved, with no save to compare against', () => {
    const draft = draftOf(withDerivedInputs(defaultInputs()), { modelId: null });
    const recovery = recoveryOf(draft, [], isBlank);
    expect(recovery).not.toBeNull();
    expect(recovery?.against).toBeNull();
    expect(recovery?.changed).toEqual([]);
    expect(recovery?.stale).toBe(false);
  });

  it('is made for a draft of a model that has since been deleted', () => {
    const draft = draftOf(withDerivedInputs(defaultInputs()), { modelId: 'gone' });
    const recovery = recoveryOf(draft, [savedOf(withDerivedInputs(defaultInputs()))], isBlank);
    expect(recovery).not.toBeNull();
    expect(recovery?.against).toBeNull();
  });

  it('says what restoring would change', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const saved = savedOf(inputs);
    const moved = withDerivedInputs({ ...inputs, finance: { ...inputs.finance, gearingPct: 71 } });
    const recovery = recoveryOf(draftOf(moved, { modelId: 'm1' }), [saved], isBlank);
    expect(recovery?.changed.map((c) => c.path)).toEqual(['finance.gearingPct']);
    expect(recovery?.against?.name).toBe('Dubai phase 1');
  });

  it('flags a draft that predates a later save of the same model', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const moved = withDerivedInputs({ ...inputs, finance: { ...inputs.finance, gearingPct: 71 } });
    // Saved at 10:00 from another machine; the draft was taken against the 08:00 copy.
    const saved = savedOf(inputs, { savedAt: '2026-10-12T10:00:00.000Z' });
    const draft = draftOf(moved, { modelId: 'm1', baseSavedAt: '2026-10-12T08:00:00.000Z' });
    expect(recoveryOf(draft, [saved], isBlank)?.stale).toBe(true);
  });

  it('does not flag a draft taken against the current save', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const moved = withDerivedInputs({ ...inputs, finance: { ...inputs.finance, gearingPct: 71 } });
    const saved = savedOf(inputs, { savedAt: '2026-10-12T08:00:00.000Z' });
    const draft = draftOf(moved, { modelId: 'm1', baseSavedAt: '2026-10-12T08:00:00.000Z' });
    expect(recoveryOf(draft, [saved], isBlank)?.stale).toBe(false);
  });

  it('cannot be stale when the draft records no base', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const moved = withDerivedInputs({ ...inputs, finance: { ...inputs.finance, gearingPct: 71 } });
    const saved = savedOf(inputs, { savedAt: '2026-10-12T23:00:00.000Z' });
    expect(recoveryOf(draftOf(moved, { modelId: 'm1' }), [saved], isBlank)?.stale).toBe(false);
  });
});

describe('the version history', () => {
  it('keeps a version and reads it back newest first', () => {
    const store = new FakeStore();
    expect(pushVersion(store, versionOf({ vid: 'a', savedAt: '2026-10-12T09:00:00.000Z' })).ok).toBe(true);
    const moved = withDerivedInputs({
      ...withDerivedInputs(defaultInputs()),
      finance: { ...defaultInputs().finance, gearingPct: 71 },
    });
    expect(
      pushVersion(store, versionOf({ vid: 'b', savedAt: '2026-10-12T10:00:00.000Z', inputs: moved })).ok,
    ).toBe(true);

    const versions = listVersions(store);
    expect(versions.map((v) => v.vid)).toEqual(['b', 'a']);
  });

  it('does not keep a second copy of an unchanged model', () => {
    // The autosave timer would otherwise fill the history with one state.
    const store = new FakeStore();
    pushVersion(store, versionOf({ vid: 'a', savedAt: '2026-10-12T09:00:00.000Z' }));
    const outcome = pushVersion(store, versionOf({ vid: 'b', savedAt: '2026-10-12T09:30:00.000Z' }));
    expect(outcome.ok).toBe(true);
    expect(listVersions(store).map((v) => v.vid)).toEqual(['a']);
  });

  it('keeps an identical state under a different model, which is a different history', () => {
    const store = new FakeStore();
    pushVersion(store, versionOf({ vid: 'a', modelId: 'm1' }));
    pushVersion(store, versionOf({ vid: 'b', modelId: 'm2', savedAt: '2026-10-12T09:30:00.000Z' }));
    expect(listVersions(store, 'm1').map((v) => v.vid)).toEqual(['a']);
    expect(listVersions(store, 'm2').map((v) => v.vid)).toEqual(['b']);
  });

  it('filters by model, and an explicit null asks for unsaved work', () => {
    const store = new FakeStore();
    pushVersion(store, versionOf({ vid: 'a', modelId: 'm1' }));
    pushVersion(store, versionOf({ vid: 'u', modelId: null, savedAt: '2026-10-12T09:30:00.000Z' }));
    expect(listVersions(store, null).map((v) => v.vid)).toEqual(['u']);
    expect(listVersions(store, 'm1').map((v) => v.vid)).toEqual(['a']);
    expect(listVersions(store).map((v) => v.vid)).toEqual(['u', 'a']);
  });

  it('drops the oldest once the per-model limit is reached, never the newest', () => {
    const store = new FakeStore();
    // One more than the limit, each genuinely different so none is deduped.
    const base = defaultInputs();
    for (let i = 0; i <= HISTORY_PER_MODEL; i += 1) {
      pushVersion(
        store,
        versionOf({
          vid: `v${i}`,
          savedAt: new Date(Date.UTC(2026, 9, 12, 0, i)).toISOString(),
          inputs: withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 40 + i } }),
        }),
      );
    }
    const versions = listVersions(store, 'm1');
    expect(versions).toHaveLength(HISTORY_PER_MODEL);
    // The newest survived and the oldest did not.
    expect(versions[0].vid).toBe(`v${HISTORY_PER_MODEL}`);
    expect(versions.map((v) => v.vid)).not.toContain('v0');
  });

  it('prunes when the store refuses the write, and keeps what just happened', () => {
    // A capacity that holds about three of these, so the quota path is the one taken
    // rather than the count limit.
    const one = JSON.stringify([versionOf()]).length;
    const store = new FakeStore(HISTORY_KEY.length + one * 3);
    const base = defaultInputs();
    let last = '';
    for (let i = 0; i < 12; i += 1) {
      last = `v${i}`;
      pushVersion(
        store,
        versionOf({
          vid: last,
          savedAt: new Date(Date.UTC(2026, 9, 12, 0, i)).toISOString(),
          inputs: withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 40 + i } }),
        }),
      );
    }
    const versions = listVersions(store, 'm1');
    expect(versions.length).toBeGreaterThan(0);
    expect(versions.length).toBeLessThan(12);
    // The thing that must never happen: the newest version being the one sacrificed.
    expect(versions[0].vid).toBe(last);
    expect(store.size()).toBeLessThanOrEqual(HISTORY_KEY.length + one * 3);
  });

  it('reports which versions it dropped', () => {
    const store = new FakeStore();
    const base = defaultInputs();
    for (let i = 0; i < HISTORY_PER_MODEL; i += 1) {
      pushVersion(
        store,
        versionOf({
          vid: `v${i}`,
          savedAt: new Date(Date.UTC(2026, 9, 12, 0, i)).toISOString(),
          inputs: withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 40 + i } }),
        }),
      );
    }
    const outcome = pushVersion(
      store,
      versionOf({
        vid: 'new',
        savedAt: '2026-10-12T23:00:00.000Z',
        inputs: withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 77 } }),
      }),
    );
    expect(outcome.ok).toBe(true);
    expect(outcome.pruned.map((v) => v.vid)).toEqual(['v0']);
  });

  it('stays inside the character budget', () => {
    const store = new FakeStore();
    const base = defaultInputs();
    for (let i = 0; i < 400; i += 1) {
      pushVersion(
        store,
        versionOf({
          vid: `v${i}`,
          modelId: `m${i % 7}`,
          savedAt: new Date(Date.UTC(2026, 9, 12, 0, i)).toISOString(),
          inputs: withDerivedInputs({ ...base, finance: { ...base.finance, gearingPct: 40 + (i % 50) } }),
        }),
      );
    }
    const stored = store.getItem(HISTORY_KEY) ?? '';
    expect(stored.length).toBeLessThanOrEqual(HISTORY_BUDGET_CHARS);
    // And the denominator: a budget respected by storing nothing is not a pass.
    expect(listVersions(store).length).toBeGreaterThan(0);
  });

  it('says so when there is no room for even one version', () => {
    const store = new FakeStore(10);
    const outcome = pushVersion(store, versionOf());
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toMatch(/no room/i);
    expect(listVersions(store)).toEqual([]);
  });

  it('reports a store it does not have, rather than succeeding silently', () => {
    const outcome = pushVersion(null, versionOf());
    expect(outcome.ok).toBe(false);
    expect(outcome.error).toBeTruthy();
    expect(listVersions(null)).toEqual([]);
  });

  it('ignores junk in the history rather than losing the readable versions', () => {
    const store = new FakeStore();
    store.setItem(
      HISTORY_KEY,
      JSON.stringify([
        null,
        { vid: 'good', modelId: 'm1', savedAt: '2026-10-12T09:00:00.000Z', inputs: { technical: { itLoadMw: 10 } } },
        { vid: 'no inputs', savedAt: '2026-10-12T10:00:00.000Z' },
        'nonsense',
      ]),
    );
    const versions = listVersions(store);
    expect(versions.map((v) => v.vid)).toEqual(['good']);
    // And hydrated, like a draft.
    expect(versions[0].inputs.boq.entries).toEqual([]);
  });

  it('survives a history that is not an array', () => {
    const store = new FakeStore();
    store.setItem(HISTORY_KEY, '{"not":"an array"}');
    expect(listVersions(store)).toEqual([]);
    // And still accepts a push, rather than being wedged by the bad value.
    expect(pushVersion(store, versionOf()).ok).toBe(true);
    expect(listVersions(store)).toHaveLength(1);
  });

  it('forgets one model’s versions and leaves the others', () => {
    const store = new FakeStore();
    pushVersion(store, versionOf({ vid: 'a', modelId: 'm1' }));
    pushVersion(store, versionOf({ vid: 'b', modelId: 'm2', savedAt: '2026-10-12T09:30:00.000Z' }));
    expect(forgetVersions(store, 'm1')).toBe(true);
    expect(listVersions(store).map((v) => v.vid)).toEqual(['b']);
    expect(forgetVersions(deadStore, 'm1')).toBe(false);
    expect(forgetVersions(null, 'm1')).toBe(false);
  });

  it('gives every version a distinct id within one moment', () => {
    const moment = at('2026-10-12T09:00:00.000Z');
    const ids = new Set(Array.from({ length: 200 }, () => versionId(moment)));
    // Not a proof of uniqueness, a check that the id is not the timestamp alone —
    // which would collide for every version written inside the same millisecond.
    expect(ids.size).toBeGreaterThan(190);
  });
});

describe('how long ago it was', () => {
  const now = at('2026-10-12T12:00:00.000Z');

  it('does not imply precision it does not have', () => {
    expect(agoInWords('2026-10-12T11:59:40.000Z', now)).toBe('moments ago');
  });

  it('counts minutes, hours and days, and gets the singular right', () => {
    expect(agoInWords('2026-10-12T11:59:00.000Z', now)).toBe('1 minute ago');
    expect(agoInWords('2026-10-12T11:43:00.000Z', now)).toBe('17 minutes ago');
    expect(agoInWords('2026-10-12T11:00:00.000Z', now)).toBe('1 hour ago');
    expect(agoInWords('2026-10-12T04:00:00.000Z', now)).toBe('8 hours ago');
    expect(agoInWords('2026-10-11T12:00:00.000Z', now)).toBe('1 day ago');
    expect(agoInWords('2026-10-09T12:00:00.000Z', now)).toBe('3 days ago');
  });

  it('says it does not know rather than printing a number for a bad timestamp', () => {
    expect(agoInWords('not a date', now)).toBe('at an unknown time');
  });

  it('does not print a negative age for a clock that has gone backwards', () => {
    expect(agoInWords('2026-10-12T13:00:00.000Z', now)).toBe('moments ago');
  });
});
