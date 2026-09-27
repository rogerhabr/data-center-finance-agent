import { describe, expect, it } from 'vitest';
import { chillerCop, effectiveCop, CONDENSER_APPROACH_C, FREE_COOLING_COP } from '../thermal';
import { designDayC, freeCoolingHours, meanAmbientAbove } from '../climate';
import { REGIONS } from '../reference';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import type { RegionKey } from '../types';

/**
 * Chiller COP against ambient.
 *
 * It used to be a function of chilled water temperature alone —
 * `3.0 x (1 + 0.025 x (T_chw - 7))` — which returns the same COP for a machine in
 * Dublin and the same machine in Kuwait. A chiller rejects its heat into ambient
 * air, so its condensing temperature, its lift and therefore its COP are set by
 * what that air is doing. For a 48°C site that omission is not survivable in
 * review whatever its magnitude turns out to be.
 *
 * The replacement is Carnot scaled by the fraction of Carnot the AHRI rating
 * implies, plus the share of input that does not scale with lift. The tests below
 * are about the three things that make it trustworthy rather than merely
 * different: it reproduces the rating point exactly, it moves the right way in
 * both variables, and it does not saturate.
 */

const ALL = Object.keys(REGIONS) as RegionKey[];

describe('the curve is anchored to a published rating point', () => {
  /**
   * AHRI 550/590: 7°C leaving chilled water, 35°C entering condenser air. The
   * whole curve has one free parameter and this is what pins it, so if this
   * moves, nothing downstream can be trusted.
   */
  it('returns exactly the AHRI rated COP at the AHRI conditions', () => {
    expect(chillerCop(7, 35)).toBeCloseTo(3.0, 6);
  });

  it('defaults to the rating ambient when none is given', () => {
    expect(chillerCop(7)).toBeCloseTo(chillerCop(7, 35), 12);
  });

  /**
   * The calibration has to be physical, not just arithmetic. Carnot at the rating
   * point is 280.15 / 40 = 7.00, so a machine achieving COP 3.0 there sits at 43%
   * of Carnot overall. Splitting that into a compressor at ~61% of Carnot and a
   * tenth of input in parasitics keeps both halves inside what real machines do.
   */
  it('implies a whole-machine efficiency in the band real chillers reach', () => {
    const carnotAtAhri = (7 + 273.15) / (35 + CONDENSER_APPROACH_C - 7);
    expect(carnotAtAhri).toBeCloseTo(7.004, 2);
    const fractionOfCarnot = chillerCop(7, 35) / carnotAtAhri;
    expect(fractionOfCarnot).toBeGreaterThan(0.35);
    expect(fractionOfCarnot).toBeLessThan(0.55);
  });
});

describe('it moves the right way, in both variables', () => {
  it('falls as ambient rises, at every supply temperature', () => {
    for (let chw = 0; chw <= 45; chw += 5) {
      let previous = Infinity;
      for (let ambient = 0; ambient <= 55; ambient += 1) {
        const cop = chillerCop(chw, ambient);
        expect(cop, `chw ${chw}, ambient ${ambient}`).toBeLessThanOrEqual(previous + 1e-9);
        previous = cop;
      }
    }
  });

  it('rises as the chilled water gets warmer, at every ambient', () => {
    for (let ambient = 15; ambient <= 55; ambient += 5) {
      let previous = -Infinity;
      for (let chw = 0; chw <= 45; chw += 1) {
        const cop = chillerCop(chw, ambient);
        expect(cop, `ambient ${ambient}, chw ${chw}`).toBeGreaterThanOrEqual(previous - 1e-9);
        previous = cop;
      }
    }
  });

  /** The headline consequence: the same plant is worse in Kuwait than in Dublin. */
  it('gives a Gulf site a worse COP than a maritime one on identical loops', () => {
    const at = (key: RegionKey) => {
      const climate = REGIONS[key].climate;
      const fc = freeCoolingHours(climate, 32, 45);
      return chillerCop(32, meanAmbientAbove(climate, fc.fullThresholdC));
    };
    expect(at('kuwait-city')).toBeLessThan(at('dublin'));
    expect(at('kuwait-city')).toBeLessThan(at('frankfurt'));
    expect(at('dubai')).toBeLessThan(at('northern-virginia'));
    // And the spread is worth having: this is the discrimination the old
    // supply-temperature-only curve could not express at all.
    expect(at('dublin') / at('kuwait-city')).toBeGreaterThan(1.2);
  });

  it('orders every region by the ambient its compressors see', () => {
    const rows = ALL.map((key) => {
      const climate = REGIONS[key].climate;
      const fc = freeCoolingHours(climate, 32, 45);
      const ambient = meanAmbientAbove(climate, fc.fullThresholdC);
      return { key, ambient, cop: chillerCop(32, ambient) };
    }).sort((a, b) => a.ambient - b.ambient);

    // Cooler compressor ambient must never mean a worse COP.
    for (let i = 1; i < rows.length; i += 1) {
      expect(rows[i].cop, `${rows[i].key} vs ${rows[i - 1].key}`).toBeLessThanOrEqual(
        rows[i - 1].cop + 1e-9,
      );
    }
  });
});

describe('the curve does not saturate where the plant actually runs', () => {
  /**
   * The failure mode of the first attempt at this, kept as a test.
   *
   * A pure Carnot-fraction model with no parasitic term returns 13 at the small
   * lifts a 32°C liquid loop operates at, so the 8.0 ceiling clamped 20 of the 21
   * regions to exactly the same number and the model could no longer tell one
   * climate from another. Anything that reintroduces that fails here.
   */
  it('gives distinct COPs across regions on a warm liquid loop', () => {
    const cops = new Set(
      ALL.map((key) => {
        const climate = REGIONS[key].climate;
        const fc = freeCoolingHours(climate, 32, 45);
        return chillerCop(32, meanAmbientAbove(climate, fc.fullThresholdC)).toFixed(3);
      }),
    );
    // 21 regions, and at least most of them distinguishable.
    expect(cops.size).toBeGreaterThan(15);
  });

  it('stays below the free-cooling COP at every condition', () => {
    for (let chw = 0; chw <= 45; chw += 3) {
      for (let ambient = -10; ambient <= 55; ambient += 3) {
        // A compressor must never look better than rejecting heat with fans
        // alone, or the economiser would be a liability.
        expect(chillerCop(chw, ambient), `chw ${chw}, ambient ${ambient}`).toBeLessThan(
          FREE_COOLING_COP,
        );
      }
    }
  });

  it('never returns a non-finite or non-positive COP, including at zero lift', () => {
    for (let chw = -10; chw <= 60; chw += 1) {
      for (let ambient = -40; ambient <= 60; ambient += 1) {
        const cop = chillerCop(chw, ambient);
        expect(Number.isFinite(cop), `chw ${chw}, ambient ${ambient}`).toBe(true);
        expect(cop).toBeGreaterThan(1);
      }
    }
  });
});

describe('blending free-cooling hours', () => {
  it('is the mechanical COP with no free hours and the free COP with all of them', () => {
    expect(effectiveCop(32, 0, 40)).toBeCloseTo(chillerCop(32, 40), 9);
    expect(effectiveCop(32, 1, 40)).toBeCloseTo(FREE_COOLING_COP, 9);
  });

  it('sits between the two for any partial year, and rises with the free share', () => {
    let previous = -Infinity;
    for (const share of [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1]) {
      const blended = effectiveCop(32, share, 40);
      expect(blended).toBeGreaterThanOrEqual(chillerCop(32, 40) - 1e-9);
      expect(blended).toBeLessThanOrEqual(FREE_COOLING_COP + 1e-9);
      expect(blended).toBeGreaterThanOrEqual(previous - 1e-9);
      previous = blended;
    }
  });

  /**
   * Harmonic, not arithmetic. Energy is hours divided by COP, so averaging the
   * COPs directly would overstate the saving — the arithmetic mean of 5 and 20 is
   * 12.5 where the honest blend at an even split is 8.
   */
  it('blends harmonically rather than arithmetically', () => {
    const mechanical = chillerCop(32, 40);
    const arithmetic = (mechanical + FREE_COOLING_COP) / 2;
    const blended = effectiveCop(32, 0.5, 40);
    expect(blended).toBeLessThan(arithmetic);
    expect(blended).toBeCloseTo(1 / (0.5 / mechanical + 0.5 / FREE_COOLING_COP), 9);
  });

  it('clamps a free share outside 0 to 1 rather than extrapolating', () => {
    expect(effectiveCop(32, -5, 40)).toBeCloseTo(effectiveCop(32, 0, 40), 9);
    expect(effectiveCop(32, 5, 40)).toBeCloseTo(effectiveCop(32, 1, 40), 9);
  });
});

describe('the engine actually uses the compressor ambient', () => {
  /**
   * The wiring, not the pieces.
   *
   * Every other test here exercises `chillerCop` and `meanAmbientAbove` directly,
   * which leaves the question of whether `solveCooling` passes the right ambient
   * into the right function. A mutation that priced compressors at the design day
   * instead of at the mean over the hours they run passed every one of them.
   */
  it('prices each loop at the mean ambient above its own economiser threshold', () => {
    const inputs = defaultInputs('kuwait-city');
    inputs.technical.energyBasis = 'loops';
    const th = runModel(inputs).architecture.thermal;
    const climate = REGIONS['kuwait-city'].climate;

    expect(th.liquidCompressorAmbientC).toBeCloseTo(
      meanAmbientAbove(climate, th.liquidFreeCooling.fullThresholdC),
      9,
    );
    expect(th.airCompressorAmbientC).toBeCloseTo(
      meanAmbientAbove(climate, th.airFreeCooling.fullThresholdC),
      9,
    );

    // And that the COP reported is the one that ambient implies, rather than a
    // COP computed at some other condition and reported beside it.
    expect(th.liquidChillerCop).toBeCloseTo(
      chillerCop(inputs.technical.fwsLiquidSupplyTempC, th.liquidCompressorAmbientC),
      9,
    );
    expect(th.airChillerCop).toBeCloseTo(
      chillerCop(inputs.technical.fwsAirSupplyTempC, th.airCompressorAmbientC),
      9,
    );

    // The air loop runs colder, so its economiser threshold is lower, so its
    // compressors see more of the year and a cooler average than the liquid
    // loop's do. If these ever came back equal the two thresholds have been
    // crossed somewhere.
    expect(th.airCompressorAmbientC).toBeLessThan(th.liquidCompressorAmbientC);
  });

  /** Two different sites must not come back with the same compressor ambient. */
  it('gives a maritime site a cooler compressor ambient than a Gulf one', () => {
    const at = (key: RegionKey) => {
      const inputs = defaultInputs(key);
      inputs.technical.energyBasis = 'loops';
      return runModel(inputs).architecture.thermal;
    };
    const kuwait = at('kuwait-city');
    const dublin = at('dublin');
    expect(dublin.liquidCompressorAmbientC).toBeLessThan(kuwait.liquidCompressorAmbientC);
    expect(dublin.liquidChillerCop).toBeGreaterThan(kuwait.liquidChillerCop);
  });
});

describe('the design day is not what the compressors are priced at', () => {
  /**
   * Using the design day would charge every compressor hour at the worst 35 hours
   * of the year; using the annual mean would charge them at weather during which
   * the economiser has them switched off. The honest ambient is between the two,
   * and for a Gulf site it must be well below the design day.
   */
  it.each(['kuwait-city', 'dubai', 'riyadh'] as const)(
    '%s prices compressors below its design day and above its annual mean',
    (key) => {
      const climate = REGIONS[key].climate;
      const fc = freeCoolingHours(climate, 32, 45);
      const compressorAmbient = meanAmbientAbove(climate, fc.fullThresholdC);
      const annualMean = meanAmbientAbove(climate, Number.NEGATIVE_INFINITY);

      expect(compressorAmbient).toBeLessThan(designDayC(climate));
      expect(compressorAmbient).toBeGreaterThan(annualMean);
    },
  );

  /**
   * And the case that looks like a bug and is not, pinned so nobody clamps it.
   *
   * On a cool site the economiser threshold can sit above the 0.4% design day, so
   * the few compressor hours left are drawn from the very top of the distribution
   * and their mean is *hotter* than the design day. That is what the design day
   * is: a percentile exceeded for about 35 hours a year, not an annual maximum.
   * Dublin with a 30°C loop frees the compressors below 25°C against a 23.5°C
   * design day, and the handful of remaining hours average about 26°C.
   */
  it('may exceed the design day on a cool site, because a percentile is not a maximum', () => {
    const climate = REGIONS.dublin.climate;
    const fc = freeCoolingHours(climate, 30, 40);
    const compressorAmbient = meanAmbientAbove(climate, fc.fullThresholdC);

    expect(fc.fullThresholdC).toBeGreaterThan(designDayC(climate) - 1);
    expect(compressorAmbient).toBeGreaterThan(designDayC(climate));
    // But never outside the distribution's own warm tail.
    expect(compressorAmbient).toBeLessThanOrEqual(designDayC(climate) + 4.001);
    // And it is a vanishing number of hours, so it barely reaches the energy line.
    expect(fc.fraction).toBeGreaterThan(0.99);
  });
});
