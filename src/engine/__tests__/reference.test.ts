import { describe, expect, it } from 'vitest';
import { designDayC } from '../climate.js';
import {
  REGIONS,
  REGION_GROUPS,
  COOLING,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  DLC_PUE_OVERHEAD_RATIO,
  pueBandFor,
} from '../reference.js';
import { defaultInputs, derivedCostBasis } from '../defaults.js';
import { runModel } from '../model.js';
import type { RegionKey } from '../types.js';

const keys = Object.keys(REGIONS) as RegionKey[];

describe('region table', () => {
  it('covers the Gulf capitals and the requested markets', () => {
    for (const key of [
      'abu-dhabi',
      'dubai',
      'riyadh',
      'jeddah',
      'dammam',
      'doha',
      'kuwait-city',
      'manama',
      'muscat',
      'salalah',
      'lagos',
      'abuja',
      'casablanca',
      'rabat',
      'kuala-lumpur',
      'johor-bahru',
    ] as RegionKey[]) {
      expect(REGIONS[key]).toBeDefined();
    }
  });

  it('keys every entry to its own record key', () => {
    for (const key of keys) expect(REGIONS[key].key).toBe(key);
  });

  it('states a city and a country for every row', () => {
    for (const key of keys) {
      expect(REGIONS[key].label.length).toBeGreaterThan(2);
      expect(REGIONS[key].country.length).toBeGreaterThan(2);
    }
  });

  it('holds every value inside a physically sane range', () => {
    for (const key of keys) {
      const r = REGIONS[key];
      const where = `${r.label} (${r.country})`;
      expect.soft(r.costIndex, `${where} costIndex`).toBeGreaterThan(0.5);
      expect.soft(r.costIndex, `${where} costIndex`).toBeLessThan(2);
      expect.soft(r.tariffUsdPerKwh, `${where} tariff`).toBeGreaterThan(0.01);
      expect.soft(r.tariffUsdPerKwh, `${where} tariff`).toBeLessThan(0.5);
      expect.soft(r.gridIntensityKgPerKwh, `${where} grid`).toBeGreaterThanOrEqual(0);
      expect.soft(r.gridIntensityKgPerKwh, `${where} grid`).toBeLessThan(1.2);
      expect.soft(r.taxRatePct, `${where} tax`).toBeGreaterThanOrEqual(0);
      expect.soft(r.taxRatePct, `${where} tax`).toBeLessThan(60);
      expect.soft(r.landUsdPerMw, `${where} land`).toBeGreaterThan(0);
      expect.soft(r.priceUsdPerKwMonth, `${where} price`).toBeGreaterThan(50);
      expect.soft(r.priceUsdPerKwMonth, `${where} price`).toBeLessThan(600);
      expect.soft(designDayC(r.climate), `${where} dry bulb`).toBeGreaterThan(15);
      expect.soft(designDayC(r.climate), `${where} dry bulb`).toBeLessThan(55);
      expect.soft(r.waterUsdPerMwYear, `${where} water`).toBeGreaterThan(0);
    }
  });

  it('orders every PUE band low to high and above the physical floor', () => {
    const bestFloor = Math.min(...Object.values(COOLING).map((c) => c.pueFloor));
    for (const key of keys) {
      const [lo, hi] = REGIONS[key].puePlausible;
      expect.soft(lo, `${REGIONS[key].label} band`).toBeLessThan(hi);
      expect.soft(lo, `${REGIONS[key].label} band floor`).toBeGreaterThanOrEqual(bestFloor);
      expect.soft(hi, `${REGIONS[key].label} band ceiling`).toBeLessThan(2.2);
    }
  });

  it('puts hotter markets on a higher PUE band than temperate ones', () => {
    expect(REGIONS['kuwait-city'].puePlausible[0]).toBeGreaterThan(
      REGIONS.dublin.puePlausible[0],
    );
    expect(REGIONS.casablanca.puePlausible[1]).toBeLessThan(REGIONS.lagos.puePlausible[1]);
  });

  /*
   * The band depends on the cooling topology as well as the climate.
   *
   * Read raw, it is an air-cooled anchor being compared against a derived cold-plate
   * figure, and 18 of the 21 shipped regions fell below their own band with none above —
   * a one-sided disagreement across almost the whole set.
   */
  describe('the plausible PUE band for a climate and a cooling topology', () => {
    it('leaves an all-air hall on the published climate band, which is what it describes', () => {
      for (const key of keys) {
        expect(pueBandFor(REGIONS[key], 0), key).toEqual(REGIONS[key].puePlausible);
      }
    });

    it('scales the overhead above 1, never the PUE, so no band can fall below 1', () => {
      for (const key of keys) {
        for (const share of [0, 25, 50, 64, 80, 100]) {
          const [lo, hi] = pueBandFor(REGIONS[key], share);
          // The failure this prevents: subtracting a published gap from the band instead
          // of scaling the overhead gives Dubai 0.89-1.16, and a PUE below 1 is not a
          // building.
          expect.soft(lo, `${key} @ ${share}%`).toBeGreaterThan(1);
          expect.soft(lo, `${key} @ ${share}% ordering`).toBeLessThan(hi);
        }
      }
    });

    it('moves monotonically with the liquid share, and never above the air-cooled band', () => {
      for (const key of keys) {
        const bands = [0, 20, 40, 60, 80, 100].map((p) => pueBandFor(REGIONS[key], p));
        for (let i = 1; i < bands.length; i += 1) {
          expect.soft(bands[i][0], `${key} lo`).toBeLessThan(bands[i - 1][0]);
          expect.soft(bands[i][1], `${key} hi`).toBeLessThan(bands[i - 1][1]);
        }
      }
    });

    it('keeps the ratio the constant states, checkable by hand', () => {
      // A full cold-plate hall keeps DLC_PUE_OVERHEAD_RATIO of the air-cooled overhead.
      const [lo, hi] = pueBandFor(REGIONS.dubai, 100);
      expect(lo - 1).toBeCloseTo((REGIONS.dubai.puePlausible[0] - 1) * DLC_PUE_OVERHEAD_RATIO, 9);
      expect(hi - 1).toBeCloseTo((REGIONS.dubai.puePlausible[1] - 1) * DLC_PUE_OVERHEAD_RATIO, 9);
      // And it is a reduction, not an increase: a liquid hall carries less facility work.
      expect(DLC_PUE_OVERHEAD_RATIO).toBeGreaterThan(0);
      expect(DLC_PUE_OVERHEAD_RATIO).toBeLessThan(1);
    });

    it('clamps a share outside 0 to 100 rather than extrapolating past it', () => {
      expect(pueBandFor(REGIONS.dubai, -10)).toEqual(pueBandFor(REGIONS.dubai, 0));
      expect(pueBandFor(REGIONS.dubai, 140)).toEqual(pueBandFor(REGIONS.dubai, 100));
    });

    /*
     * The band still has to fire. A band wide enough never to disagree is not a check,
     * and this is the measurement that says it kept its teeth.
     */
    it('still rejects a figure no cooling design could produce', () => {
      const [lo, hi] = pueBandFor(REGIONS.dubai, 64);
      expect(1.05).toBeLessThan(lo);
      expect(1.60).toBeGreaterThan(hi);
    });
  });

  /*
   * A topology with no liquid loop must capture no heat to liquid.
   *
   * `loopsNotEnteredFor` leans on this: it carries a density term that is unreachable
   * precisely because the two move together, and that term becomes load-bearing the
   * moment they do not. Pinned here so adding such a topology fails with a pointer to it
   * rather than silently making a guard matter that nothing exercises.
   */
  it('gives a topology with no rack-density ceiling no liquid capture either', () => {
    for (const [key, c] of Object.entries(COOLING)) {
      if (c.maxRackDensityKw <= 0) {
        expect(
          c.defaultHeatToLiquidPct,
          `${key} has no liquid loop but captures heat to one — see loopsNotEnteredFor`,
        ).toBe(0);
      }
    }
  });

  it('groups every region under exactly one country, losing none', () => {
    const grouped = REGION_GROUPS.flatMap((g) => g.keys);
    expect(grouped.sort()).toEqual([...keys].sort());
    expect(new Set(grouped).size).toBe(keys.length);
    for (const group of REGION_GROUPS) {
      for (const key of group.keys) expect(REGIONS[key].country).toBe(group.country);
    }
  });

  it('builds a runnable case for every region without a NaN', () => {
    for (const key of keys) {
      const inputs = defaultInputs(key);
      const r = runModel(inputs);
      expect.soft(Number.isFinite(r.capex.total), `${key} capex`).toBe(true);
      expect.soft(r.capex.total, `${key} capex`).toBeGreaterThan(0);
      expect.soft(Number.isFinite(r.stabilisedEbitda), `${key} ebitda`).toBe(true);
      expect.soft(inputs.finance.taxRatePct, `${key} tax wiring`).toBe(REGIONS[key].taxRatePct);
    }
  });

  it('derives a cost basis for every region and topology pairing', () => {
    for (const key of keys) {
      for (const cooling of Object.keys(COOLING) as Array<keyof typeof COOLING>) {
        for (const e of Object.keys(ELECTRICAL_REDUNDANCY) as Array<
          keyof typeof ELECTRICAL_REDUNDANCY
        >) {
          for (const m of Object.keys(MECHANICAL_REDUNDANCY) as Array<
            keyof typeof MECHANICAL_REDUNDANCY
          >) {
            const basis = derivedCostBasis(key, COOLING[cooling], e, m);
            const where = `${String(key)}/${String(cooling)}/${String(e)}/${String(m)}`;
            expect.soft(basis.electricalUsdPerMw, where).toBeGreaterThan(0);
            expect.soft(basis.mechanicalUsdPerMw, where).toBeGreaterThan(0);
          }
        }
      }
    }
  });
});

/*
 * The installed-capacity multiples, and the module count they were struck on.
 *
 * Two defects lived here. `4N/3` carried 1.333 while the table's own comment said the
 * family is derived exactly as x/(x-1) — and the provenance printed both figures side by
 * side, "= 1.3333. Value carried: 1.333". And `N+1` at 1.25 is not a property of the
 * name: one spare on four modules installs 1.25x, on two it installs 1.5x. The count was
 * nowhere, so the multiple could not be checked by hand or argued with.
 */
describe('installed capacity multiples', () => {
  const tables = [
    ['electrical', ELECTRICAL_REDUNDANCY as Record<string, { factor: number; assumedModules: number | null }>],
    ['mechanical', MECHANICAL_REDUNDANCY as Record<string, { factor: number; assumedModules: number | null }>],
  ] as const;

  /** What each arrangement installs, as a function of the module count it assumes. */
  const EXPECTED: Record<string, (n: number) => number> = {
    'N+1': (n) => (n + 1) / n,
    'N+2': (n) => (n + 2) / n,
    '2N+1': (n) => (2 * n + 1) / n,
    '2(N+1)': (n) => (2 * (n + 1)) / n,
    block: (n) => (n + 1) / n,
  };

  it.each(tables)('derives every %s multiple from its stated module count', (_name, table) => {
    for (const [key, profile] of Object.entries(table)) {
      if (profile.assumedModules === null) continue;
      const formula = EXPECTED[key];
      expect(formula, `${key} has a module count but no stated formula`).toBeDefined();
      expect(profile.factor, `${key} on ${profile.assumedModules} modules`).toBeCloseTo(
        formula(profile.assumedModules),
        12,
      );
    }
  });

  /*
   * The x/(x-1) family, exact rather than rounded. 1.333 understates installed plant by
   * 0.025%, which is small — and it is also a derived value carried as a literal that
   * disagrees with its own derivation, which is how the 17-region design-day divergence
   * started.
   */
  it.each([
    ['6N/5', 6, 5],
    ['5N/4', 5, 4],
    ['4N/3', 4, 3],
    ['3N/2', 3, 2],
  ])('carries %s as the exact ratio, not a rounded decimal', (key, num, den) => {
    const factor = (ELECTRICAL_REDUNDANCY as Record<string, { factor: number }>)[key].factor;
    // Exact: multiplying back by the denominator returns the numerator to the last bit.
    expect(factor * den).toBe(num);
  });

  it('fixes the ratio by name wherever no module count is needed', () => {
    for (const [, table] of tables) {
      for (const [key, profile] of Object.entries(table)) {
        if (/^\d?N\/\d$/.test(key) || key === 'N' || key === '2N') {
          expect(profile.assumedModules, `${key} should need no module count`).toBeNull();
        }
      }
    }
  });

  /*
   * Every arrangement that needs a module count is struck on the same one.
   *
   * `block` was struck on three working blocks while `N+1` and `N+2` were struck on four,
   * which nothing stated until `assumedModules` existed. The owner decided to align it,
   * so block now installs what four blocks plus a catcher installs — the same multiple as
   * N+1, differing in topology rather than capacity.
   *
   * This test is the one that stops them drifting apart again: a module count is a
   * house assumption, and two arrangements quoting different ones is how the inconsistency
   * arose in the first place.
   */
  it('strikes every module-count arrangement on the same N', () => {
    const counts = new Set<number>();
    for (const [, table] of tables) {
      for (const profile of Object.values(table)) {
        if (profile.assumedModules !== null) counts.add(profile.assumedModules);
      }
    }
    expect([...counts], 'arrangements disagree about how many modules make up N').toEqual([4]);
  });

  it('installs block redundancy at the same multiple as N+1, differing in topology', () => {
    const e = ELECTRICAL_REDUNDANCY as Record<
      string,
      { assumedModules: number | null; factor: number; faultTolerant: boolean; costFactor: number }
    >;
    expect(e.block.assumedModules).toBe(4);
    expect(e.block.factor).toBeCloseTo(e['N+1'].factor, 12);
    // What actually separates them: the catcher is a whole spare block, so it rides
    // through a failure where N+1's shared spare does not — and that is paid for in
    // switchgear and paths rather than in plant.
    expect(e.block.faultTolerant).toBe(true);
    expect(e['N+1'].faultTolerant).toBe(false);
    expect(e.block.costFactor).toBeGreaterThan(e['N+1'].costFactor);
  });

  it('keeps the electrical and mechanical N+1 on the same assumption', () => {
    expect((MECHANICAL_REDUNDANCY as Record<string, { assumedModules: number | null }>)['N+1'].assumedModules).toBe(
      (ELECTRICAL_REDUNDANCY as Record<string, { assumedModules: number | null }>)['N+1'].assumedModules,
    );
  });
});
