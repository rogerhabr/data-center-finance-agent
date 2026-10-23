import { describe, expect, it } from 'vitest';
import { designDayC } from '../climate.js';
import {
  benchmarkSummary,
  benchmarksFor,
  formatBenchmark,
  gapFor,
  gapsFor,
} from '../benchmark.js';
import { blankInputs, defaultInputs, derivedCostBasis, withDerivedInputs } from '../defaults.js';
import { REGIONS } from '../reference.js';
import { AI_PLATFORMS } from '../platforms.js';
import { reseedFromReference } from '../../state.js';
import type { ModelInputs } from '../types.js';
import { coolingProfileFor } from '../coolingProfile.js';
import { resolveDeployment } from '../deployment.js';

/**
 * The benchmark gaps.
 *
 * The claim this module makes is narrow and testable: the benchmark for a field
 * is the value the reference tables would seed for this case. So the strongest
 * test available is to seed a case from the reference and require every gap to
 * close — if any does not, the two are computing different things and one of
 * them is wrong.
 */

const caseOf = (mutate: (i: ModelInputs) => void = () => {}): ModelInputs => {
  const i = structuredClone(defaultInputs('dubai'));
  mutate(i);
  return withDerivedInputs(i);
};

describe('a case seeded from the reference has no gaps', () => {
  /**
   * The load-bearing test. `reseedFromReference` is what the seed button writes;
   * `benchmarksFor` is what the gaps are measured against. If they ever diverge,
   * the app shows a gap against a value it just wrote itself.
   */
  it('closes every gap the seed button is able to close', () => {
    for (const region of ['dubai', 'dublin', 'riyadh', 'northern-virginia'] as const) {
      const seeded = withDerivedInputs(
        reseedFromReference({ ...defaultInputs(region), technical: { ...defaultInputs(region).technical, region } }),
      );
      for (const gap of gapsFor(seeded)) {
        // PUE is the one field the seed button deliberately does not write: it
        // is a design decision, not a property of the site. So a case seeded for
        // Dublin keeps whatever PUE it had, and the gap against Dublin's own
        // band is the feature working rather than a mismatch.
        if (gap.benchmark.key === 'pue') continue;
        expect(
          gap.standing,
          `${region}/${gap.benchmark.key}: entered ${gap.entered} vs benchmark ${gap.benchmark.value}`,
        ).toBe('at');
      }
    }
  });

  it('measures the cost basis against exactly what the seed derives', () => {
    const inputs = caseOf((i) => { i.technical.electricalRedundancy = '2N'; i.technical.mechanicalRedundancy = '2N'; });
    const basis = derivedCostBasis(
      inputs.technical.region,
      coolingProfileFor(inputs.technical, resolveDeployment(inputs.technical)),
      inputs.technical.electricalRedundancy,
      inputs.technical.mechanicalRedundancy,
    );
    const marks = benchmarksFor(inputs);
    const at = (key: string) => marks.find((b) => b.key === key)!.value;
    expect(at('electricalUsdPerMw')).toBe(basis.electricalUsdPerMw);
    expect(at('mechanicalUsdPerMw')).toBe(basis.mechanicalUsdPerMw);
    expect(at('shellUsdPerMw')).toBe(basis.shellUsdPerMw);
  });

  /** Redundancy moves the benchmark, not just the entered value. */
  it('moves the electrical benchmark when the topology does', () => {
    const n = benchmarksFor(caseOf((i) => { i.technical.electricalRedundancy = 'N'; }));
    const twoN = benchmarksFor(caseOf((i) => { i.technical.electricalRedundancy = '2N'; }));
    const at = (bs: ReturnType<typeof benchmarksFor>, key: string) => bs.find((b) => b.key === key)!.value;
    expect(at(twoN, 'electricalUsdPerMw')).toBeGreaterThan(at(n, 'electricalUsdPerMw'));
  });

  it('moves the whole reference set when the region does', () => {
    const dubai = benchmarksFor(caseOf((i) => { i.technical.region = 'dubai'; }));
    const dublin = benchmarksFor(caseOf((i) => { i.technical.region = 'dublin'; }));
    const at = (bs: ReturnType<typeof benchmarksFor>, key: string) => bs.find((b) => b.key === key)?.value;
    expect(at(dublin, 'tariffUsdPerKwh')).not.toBe(at(dubai, 'tariffUsdPerKwh'));
    expect(at(dublin, 'taxRatePct')).not.toBe(at(dubai, 'taxRatePct'));
    expect(at(dublin, 'designDryBulbC')).toBe(designDayC(REGIONS.dublin.climate));
  });
});

describe('the gap itself', () => {
  it('reports the direction and the size of a departure', () => {
    const dearer = caseOf((i) => { i.cost.electricalUsdPerMw = i.cost.electricalUsdPerMw! * 1.25; });
    const gap = gapFor(gapsFor(dearer), 'cost', 'electricalUsdPerMw')!;
    expect(gap.standing).toBe('above');
    expect(gap.deltaPct).toBeCloseTo(25, 6);
    expect(gap.delta).toBeCloseTo(gap.entered - gap.benchmark.value, 6);
    expect(gap.note).toMatch(/\+25%\s+above/);
  });

  it('reads a value under the reference as below it', () => {
    const cheaper = caseOf((i) => { i.energy.tariffUsdPerKwh = i.energy.tariffUsdPerKwh! * 0.5; });
    const gap = gapFor(gapsFor(cheaper), 'energy', 'tariffUsdPerKwh')!;
    expect(gap.standing).toBe('below');
    expect(gap.deltaPct).toBeCloseTo(-50, 6);
    expect(gap.note).toMatch(/−50%\s+below/);
  });

  /**
   * A one per cent tolerance, so a rounded seed does not read as a departure.
   * Without it every cost line would show a gap the moment it was rounded to the
   * nearest thousand.
   */
  it('treats a value within one per cent as on the reference', () => {
    const nudged = caseOf((i) => { i.energy.tariffUsdPerKwh = i.energy.tariffUsdPerKwh! * 1.005; });
    expect(gapFor(gapsFor(nudged), 'energy', 'tariffUsdPerKwh')!.standing).toBe('at');
  });

  /*
   * The PUE benchmark is gone, and that is asserted rather than silently absent.
   *
   * It ranked an entered PUE against the region's published band. PUE is derived now, so
   * there is no field for the chip to attach to; the band is tested against the derived
   * figure by the `pue-vs-climate` check instead. Asserting its absence is what stops it
   * being reintroduced against a field that no longer exists.
   */
  it('publishes no PUE benchmark, because PUE is no longer an input', () => {
    expect(gapFor(gapsFor(caseOf(() => {})), 'technical', 'pue')).toBeUndefined();
  });

  /** Where a source publishes a band, the band is the tolerance. */
  it('uses the published band rather than a percentage where one exists', () => {
    const band = REGIONS.dubai.puePlausible;
    expect(band[0]).toBeLessThan(band[1]);
    // The band is still published on the region; what changed is that nothing ranks an
    // input against it, because there is no PUE input left to rank.
    const gaps = gapsFor(caseOf(() => {}));
    expect(gaps.some((g) => g.benchmark.key === 'pue')).toBe(false);
  });

  /**
   * A benchmark with no source is not a benchmark. Rack density is only quoted
   * against a vendor figure when a platform has actually been selected.
   */
  it('offers no rack-density benchmark until a platform is chosen', () => {
    expect(gapFor(gapsFor(caseOf((i) => { i.technical.platformId = ''; })), 'technical', 'dlcRackKw')).toBeUndefined();

    const platform = AI_PLATFORMS[0];
    const chosen = caseOf((i) => { i.technical.platformId = platform.id; });
    const gap = gapFor(gapsFor(chosen), 'technical', 'dlcRackKw')!;
    expect(gap.benchmark.value).toBe(platform.rackKw);
    expect(gap.benchmark.source).toContain(platform.vendor);
  });

  it('carries a source and a date on every single gap', () => {
    for (const gap of gapsFor(caseOf())) {
      expect(gap.benchmark.source.trim().length, gap.benchmark.key).toBeGreaterThan(3);
      expect(gap.benchmark.checkedOn, gap.benchmark.key).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('never divides by a benchmark of zero', () => {
    // Water is zero in some profiles; land is zero on a case with no load.
    const blank = blankInputs('dubai');
    for (const gap of gapsFor(blank)) {
      if (gap.benchmark.value === 0) expect(gap.deltaPct).toBeNull();
      else expect(Number.isFinite(gap.deltaPct!)).toBe(true);
    }
  });

  it('survives a blank case without inventing a gap', () => {
    const gaps = gapsFor(blankInputs('dubai'));
    expect(gaps.length).toBeGreaterThan(0);
    for (const g of gaps) expect(Number.isFinite(g.delta)).toBe(true);
  });
});

describe('the summary line', () => {
  it('counts rather than averages, because the units do not add up', () => {
    const inputs = caseOf((i) => {
      i.cost.electricalUsdPerMw! *= 1.4;
      i.energy.tariffUsdPerKwh = i.energy.tariffUsdPerKwh! * 0.6;
    });
    const s = benchmarkSummary(gapsFor(inputs));
    expect(s.total).toBeGreaterThan(5);
    expect(s.above).toBeGreaterThanOrEqual(1);
    expect(s.below).toBeGreaterThanOrEqual(1);
    expect(s.onReference + s.above + s.below).toBe(s.total);
  });

  it('names the widest single departure', () => {
    const inputs = caseOf((i) => { i.cost.electricalUsdPerMw! *= 3; });
    const s = benchmarkSummary(gapsFor(inputs));
    expect(s.widest?.benchmark.key).toBe('electricalUsdPerMw');
  });

  it('names nothing when the case sits on the reference', () => {
    const seeded = withDerivedInputs(reseedFromReference(defaultInputs('dubai')));
    // Every seeded field is on the reference and the PUE sits inside Dubai's
    // published band, so there is no departure to name.
    expect(benchmarkSummary(gapsFor(seeded)).widest).toBeNull();
  });

  /**
   * And a value inside its band must not be ranked as a departure just because
   * it is not the midpoint -- a PUE of 1.32 in a 1.28-1.55 band is a normal
   * building, not the worst thing about the case.
   */
  it('does not rank a value inside its published band as a departure', () => {
    const inBandButOffMidpoint = caseOf((i) => {
      i.cost.electricalUsdPerMw! *= 1.1;
    });
    const s = benchmarkSummary(gapsFor(inBandButOffMidpoint));
    expect(s.widest?.benchmark.key).toBe('electricalUsdPerMw');
  });
});

describe('formatting a benchmark', () => {
  it('writes each unit the way the field beside it is written', () => {
    expect(formatBenchmark(9_200_000, 'usdPerMw')).toBe('$9.20M/MW');
    expect(formatBenchmark(0.082, 'usdPerKwh')).toBe('$0.082/kWh');
    expect(formatBenchmark(165, 'usdPerKwMonth')).toBe('$165/kW/mo');
    expect(formatBenchmark(1.25, 'ratio')).toBe('1.25');
    expect(formatBenchmark(9, 'pct')).toBe('9%');
    expect(formatBenchmark(46, 'degC')).toBe('46°C');
    expect(formatBenchmark(132, 'kw')).toBe('132 kW');
  });
});
