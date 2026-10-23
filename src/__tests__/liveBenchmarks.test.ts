import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_LIVE, liveValueFor, loadLiveBenchmarks, type LiveBenchmarkSet } from '../liveBenchmarks.js';
import { applyLive, benchmarksFor, gapsFor, gapFor } from '../engine/benchmark.js';
import { defaultInputs, withDerivedInputs } from '../engine/defaults.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * The live benchmark layer, and the one promise it makes.
 *
 * **A source may fail; the model may not.** Every way the outside world can let
 * this down — no network, a 500, HTML where JSON was promised, a body missing
 * the fields it should have, an empty cache — has to end in the same place: the
 * bundled reference values, a label saying so, and a model that still runs.
 * Each of those is a separate test here because each is a separate code path,
 * and the one that is not covered is the one that will take the page down.
 */

const stubFetch = (impl: () => unknown) => {
  vi.stubGlobal('fetch', vi.fn(async () => impl()));
};
const response = (body: unknown, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

afterEach(() => vi.unstubAllGlobals());

const caseIn = (region: ModelInputs['technical']['region']): ModelInputs => {
  const base = defaultInputs(region);
  return withDerivedInputs({ ...base, technical: { ...base.technical, region } });
};

const liveSet = (values: LiveBenchmarkSet['values']): LiveBenchmarkSet => ({
  live: true,
  values,
  sources: [],
  note: null,
});

const emberUae = {
  metric: 'gridIntensityKgPerKwh' as const,
  scope: 'country' as const,
  scopeId: 'ARE',
  value: 0.4675,
  unit: 'kg/kWh',
  asOf: '2024',
  source: 'Ember — Yearly Electricity Data, via Our World in Data',
  sourceUrl: 'https://raw.githubusercontent.com/owid/energy-data/master/owid-energy-data.csv',
  fetchedAt: '2026-09-26T00:00:00.000Z',
};

describe('nothing the network does can fail a model', () => {
  it('falls back when the request throws', async () => {
    stubFetch(() => { throw new Error('Failed to fetch'); });
    const set = await loadLiveBenchmarks();
    expect(set.live).toBe(false);
    expect(set.values).toEqual([]);
    expect(set.note).toContain('Failed to fetch');
  });

  it('falls back on a server error', async () => {
    stubFetch(() => response({ error: 'boom' }, 500));
    const set = await loadLiveBenchmarks();
    expect(set.live).toBe(false);
    expect(set.note).toContain('500');
  });

  it('falls back when the body is not JSON', async () => {
    stubFetch(() => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token <'); } }));
    const set = await loadLiveBenchmarks();
    expect(set.live).toBe(false);
    expect(set.values).toEqual([]);
  });

  it('falls back when the body is JSON of the wrong shape', async () => {
    stubFetch(() => response({ live: true, values: 'not an array', sources: null }));
    const set = await loadLiveBenchmarks();
    expect(set.values).toEqual([]);
    expect(set.sources).toEqual([]);
  });

  /**
   * The subtle one. A server that answers cleanly with an empty cache has not
   * given us live data, and saying `live: true` over nothing would put a LIVE
   * badge on a bundled number.
   */
  it('does not call an empty cache live', async () => {
    stubFetch(() => response({ live: true, values: [], sources: [] }));
    expect((await loadLiveBenchmarks()).live).toBe(false);
  });

  it('treats an aborted request as no data, not as an error', async () => {
    const abort = new AbortController();
    abort.abort();
    stubFetch(() => { throw new DOMException('Aborted', 'AbortError'); });
    expect(await loadLiveBenchmarks(abort.signal)).toEqual(EMPTY_LIVE);
  });

  /** And the model still produces every gap it did before. */
  it('leaves the gaps intact with no live data at all', () => {
    const inputs = caseIn('dubai');
    const withoutLive = gapsFor(inputs);
    const overlaid = gapsFor(inputs, applyLive(benchmarksFor(inputs), 'dubai', () => undefined));
    expect(overlaid).toEqual(withoutLive);
    expect(overlaid.length).toBeGreaterThan(8);
  });
});

describe('a live value replaces the bundled one', () => {
  const inputs = caseIn('dubai');
  const marks = applyLive(benchmarksFor(inputs), 'dubai', (metric) => {
    const v = liveValueFor(liveSet([emberUae]), metric, 'dubai');
    return v ? { value: v.value, asOf: v.asOf, source: v.source, sourceUrl: v.sourceUrl, scope: v.scope } : undefined;
  });

  it('takes the published figure and its own period', () => {
    const grid = marks.find((b) => b.key === 'gridIntensityKgPerKwh')!;
    expect(grid.provenance).toBe('live');
    expect(grid.value).toBeCloseTo(0.4675, 6);
    expect(grid.checkedOn).toBe('2024');
    expect(grid.source).toMatch(/Ember/);
    expect(grid.sourceUrl).toMatch(/^https:/);
  });

  it('measures the gap against the live figure, not the bundled one', () => {
    /**
     * The benchmark is the live figure. That is what this asserts, and it needs the
     * entered value to sit visibly away from it.
     *
     * The entered value here is Dubai's bundled figure, which used to be 0.42 —
     * comfortably below the live 0.4675 — because it was a judgement number near
     * the published one. It is now 0.468, read off the OWID dataset the live source
     * also draws on, so the two agree to within the 1% tolerance and the standing
     * is correctly 'at'. Asserting 'below' would now be asserting that the bundled
     * table is wrong, which is the opposite of what anybody wants.
     */
    const gap = gapFor(gapsFor(inputs, marks), 'energy', 'gridIntensityKgPerKwh')!;
    expect(gap.benchmark.value).toBeCloseTo(0.4675, 6);
    expect(gap.standing).toBe('at');

    // And the property the test is really for, shown where it cannot be confused
    // with agreement: an entered value away from the live figure is measured
    // against the live figure rather than against the bundled one.
    const hotter = { ...inputs, energy: { ...inputs.energy, gridIntensityKgPerKwh: 0.7 } };
    const away = gapFor(gapsFor(hotter, marks), 'energy', 'gridIntensityKgPerKwh')!;
    expect(away.benchmark.value).toBeCloseTo(0.4675, 6);
    expect(away.standing).toBe('above');
    expect(away.delta).toBeCloseTo(0.7 - 0.4675, 6);
  });

  it('leaves every other benchmark bundled', () => {
    for (const b of marks) {
      if (b.key !== 'gridIntensityKgPerKwh') expect(b.provenance, b.key).toBe('bundled');
    }
  });

  /*
   * Tested directly, because no shipped benchmark carries a band any more.
   *
   * `technical.pue` was the only one that did — the region's plausible climate band — and
   * it went when PUE stopped being a field. This used to be driven through it: the PUE
   * benchmark has no live source, so its band survived, and the grid-intensity benchmark
   * next to it lost its own when a live figure displaced it.
   *
   * Driving it through a benchmark that no longer exists is how the assertion became
   * `undefined.band`. Driving it through one that has no band would have been worse: it
   * would have passed, because `undefined` is what it asserts, and the rule would have
   * gone untested while reading as covered.
   */
  it('drops a band when a live figure displaces the bundled value, and keeps it otherwise', () => {
    const banded = benchmarksFor(inputs).map((b) =>
      b.key === 'gridIntensityKgPerKwh' || b.key === 'taxRatePct'
        ? { ...b, band: [0.1, 0.9] as [number, number] }
        : b,
    );
    // A live figure only for the grid; the tax rate has none in this set.
    const applied = applyLive(banded, 'dubai', (metric) => {
      const v = liveValueFor(liveSet([emberUae]), metric, 'dubai');
      return v ? { value: v.value, asOf: v.asOf, source: v.source, sourceUrl: v.sourceUrl, scope: v.scope } : undefined;
    });
    const grid = applied.find((b) => b.key === 'gridIntensityKgPerKwh')!;
    const tax = applied.find((b) => b.key === 'taxRatePct')!;
    // Displaced: the band described the bundled value and does not travel with the live one.
    expect(grid.provenance).toBe('live');
    expect(grid.band).toBeUndefined();
    // Not displaced: the bundled value is still the benchmark, so its band still describes it.
    expect(tax.provenance).toBe('bundled');
    expect(tax.band).toEqual([0.1, 0.9]);
  });
});

describe('a coarser live value never displaces local knowledge', () => {
  /**
   * Abu Dhabi's grid carries Barakah. Ember publishes one figure for the whole
   * UAE, which is a broader measurement rather than a newer one, so the local
   * value stays the benchmark and the country figure is shown beside it.
   */
  const inputs = caseIn('abu-dhabi');
  const marks = applyLive(benchmarksFor(inputs), 'abu-dhabi', (metric) => {
    const v = liveValueFor(liveSet([emberUae]), metric, 'abu-dhabi');
    return v ? { value: v.value, asOf: v.asOf, source: v.source, sourceUrl: v.sourceUrl, scope: v.scope } : undefined;
  });
  const grid = marks.find((b) => b.key === 'gridIntensityKgPerKwh')!;

  it('keeps the local figure as the benchmark', () => {
    expect(grid.provenance).toBe('bundled');
    expect(grid.value).toBeCloseTo(0.36, 6);
  });

  it('records the wider figure and the reason it is not used', () => {
    expect(grid.supersededBy?.value).toBeCloseTo(0.4675, 6);
    expect(grid.supersededBy?.asOf).toBe('2024');
    expect(grid.supersededBy?.why).toMatch(/Barakah/);
  });

  /** Dubai has no such override, so the same country value does apply there. */
  it('applies the same country figure to a region with no local override', () => {
    const dubai = applyLive(benchmarksFor(caseIn('dubai')), 'dubai', (metric) => {
      const v = liveValueFor(liveSet([emberUae]), metric, 'dubai');
      return v ? { value: v.value, asOf: v.asOf, source: v.source, sourceUrl: v.sourceUrl, scope: v.scope } : undefined;
    });
    expect(dubai.find((b) => b.key === 'gridIntensityKgPerKwh')!.provenance).toBe('live');
  });

  /**
   * A value measured for the region itself is not coarser, so it applies even
   * where a country figure would not.
   */
  it('lets a region-scoped measurement through the override', () => {
    const regionScoped = {
      ...emberUae,
      scope: 'region' as const,
      scopeId: 'abu-dhabi',
      value: 0.31,
      source: 'A grid operator disclosure for Abu Dhabi',
    };
    const applied = applyLive(benchmarksFor(inputs), 'abu-dhabi', (metric) => {
      const v = liveValueFor(liveSet([regionScoped]), metric, 'abu-dhabi');
      return v ? { value: v.value, asOf: v.asOf, source: v.source, sourceUrl: v.sourceUrl, scope: v.scope } : undefined;
    });
    const g = applied.find((b) => b.key === 'gridIntensityKgPerKwh')!;
    expect(g.provenance).toBe('live');
    expect(g.value).toBeCloseTo(0.31, 6);
  });
});

describe('choosing between a region and a country measurement', () => {
  it('prefers the narrower one', () => {
    const set = liveSet([
      emberUae,
      { ...emberUae, scope: 'region', scopeId: 'dubai', value: 0.39, source: 'DEWA disclosure' },
    ]);
    expect(liveValueFor(set, 'gridIntensityKgPerKwh', 'dubai')!.value).toBeCloseTo(0.39, 6);
  });

  it('finds nothing for a region it has no country mapping for', () => {
    expect(liveValueFor(liveSet([emberUae]), 'gridIntensityKgPerKwh', 'atlantis')).toBeUndefined();
  });

  it('finds nothing for a metric nobody published', () => {
    expect(liveValueFor(liveSet([emberUae]), 'taxRatePct', 'dubai')).toBeUndefined();
  });
});
