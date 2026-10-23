import { describe, expect, it } from 'vitest';
import {
  DRY_COOLER_APPROACH_C,
  HOURS_PER_YEAR,
  atSiteDesignCondition,
  freeCoolingHours,
  hoursBelow,
} from '../climate.js';
import { REGIONS } from '../reference.js';
import { defaultInputs, loopDefaults } from '../defaults.js';
import { runModel } from '../model.js';
import type { RegionKey } from '../types.js';

const dubai = REGIONS.dubai.climate;
const dublin = REGIONS.dublin.climate;
const keys = Object.keys(REGIONS) as RegionKey[];

describe('ASHRAE bin hours', () => {
  it('places the published percentiles where ASHRAE defines them', () => {
    // The 0.4% cooling figure is exceeded about 35 hours a year.
    expect(HOURS_PER_YEAR - hoursBelow(dubai, dubai.cooling04C)).toBeCloseTo(
      HOURS_PER_YEAR * 0.004,
      6,
    );
    expect(HOURS_PER_YEAR - hoursBelow(dubai, dubai.cooling1C)).toBeCloseTo(
      HOURS_PER_YEAR * 0.01,
      6,
    );
    expect(HOURS_PER_YEAR - hoursBelow(dubai, dubai.cooling2C)).toBeCloseTo(
      HOURS_PER_YEAR * 0.02,
      6,
    );
    // Only 0.4% of the year is below the 99.6% heating figure.
    expect(hoursBelow(dubai, dubai.heating996C)).toBeCloseTo(HOURS_PER_YEAR * 0.004, 6);
    // Half the year sits below the annual mean.
    expect(hoursBelow(dubai, dubai.meanC)).toBeCloseTo(HOURS_PER_YEAR * 0.5, 6);
  });

  it('rises monotonically and saturates at both ends', () => {
    let previous = -1;
    for (let t = -40; t <= 60; t += 0.5) {
      const hours = hoursBelow(dubai, t);
      expect.soft(hours, `${t}C`).toBeGreaterThanOrEqual(previous);
      expect.soft(hours, `${t}C`).toBeLessThanOrEqual(HOURS_PER_YEAR);
      previous = hours;
    }
    expect(hoursBelow(dubai, -50)).toBe(0);
    expect(hoursBelow(dubai, 80)).toBe(HOURS_PER_YEAR);
  });

  it('gives a temperate climate far more cold hours than a Gulf one', () => {
    expect(hoursBelow(dublin, 20)).toBeGreaterThan(hoursBelow(dubai, 20));
  });
});

describe('free-cooling hours on a chiller bank', () => {
  it('splits the year into full, partial and mechanical with nothing lost', () => {
    const r = freeCoolingHours(dubai, 30, 40);
    expect(r.fullHours + r.partialHours + r.mechanicalHours).toBeCloseTo(HOURS_PER_YEAR, 6);
    expect(r.effectiveHours).toBeGreaterThanOrEqual(r.fullHours);
    expect(r.effectiveHours).toBeLessThanOrEqual(r.fullHours + r.partialHours);
  });

  it('takes both loop temperatures, not just the supply', () => {
    // Same supply, wider delta: the economiser keeps helping further up the year.
    const narrow = freeCoolingHours(dubai, 30, 35);
    const wide = freeCoolingHours(dubai, 30, 45);
    expect(wide.partialHours).toBeGreaterThan(narrow.partialHours);
    expect(wide.effectiveHours).toBeGreaterThan(narrow.effectiveHours);
    // The full-off hours depend on supply alone and are unchanged.
    expect(wide.fullHours).toBeCloseTo(narrow.fullHours, 9);
  });

  it('switches the chillers off below supply less the dry cooler approach', () => {
    const r = freeCoolingHours(dubai, 32, 42);
    expect(r.fullThresholdC).toBe(32 - DRY_COOLER_APPROACH_C);
    expect(r.partialThresholdC).toBe(42 - DRY_COOLER_APPROACH_C);
    expect(r.fullHours).toBeCloseTo(hoursBelow(dubai, 32 - DRY_COOLER_APPROACH_C), 9);
  });

  it('buys hours as the loop is allowed to run warmer', () => {
    let previous = -1;
    for (const supply of [10, 15, 20, 25, 30, 35, 40]) {
      const hours = freeCoolingHours(dubai, supply, supply + 10).effectiveHours;
      expect.soft(hours, `${supply}C supply`).toBeGreaterThanOrEqual(previous);
      previous = hours;
    }
  });

  it('gives a Gulf site almost no free cooling on a 7C loop', () => {
    const r = freeCoolingHours(dubai, 7, 13);
    expect(r.effectiveHours).toBeLessThan(200);
  });

  it('gives a warm DLC loop most of the year in the Gulf', () => {
    // 35/45 degC facility water is what a direct-to-chip loop makes possible.
    const r = freeCoolingHours(dubai, 35, 45);
    expect(r.effectiveHours).toBeGreaterThan(HOURS_PER_YEAR * 0.5);
  });

  it('never returns a negative or impossible band', () => {
    // Return below supply is a specification error elsewhere; here it must not
    // produce negative partial hours.
    const backwards = freeCoolingHours(dubai, 40, 30);
    expect(backwards.partialHours).toBeGreaterThanOrEqual(0);
    expect(backwards.effectiveHours).toBeLessThanOrEqual(HOURS_PER_YEAR);
  });

  it('produces a sane result for every region on the same loop', () => {
    for (const key of keys) {
      const r = freeCoolingHours(REGIONS[key].climate, 32, 42);
      expect.soft(r.effectiveHours, key).toBeGreaterThanOrEqual(0);
      expect.soft(r.effectiveHours, key).toBeLessThanOrEqual(HOURS_PER_YEAR);
    }
    // A Mediterranean site free-cools more than the hottest Gulf one.
    expect(freeCoolingHours(REGIONS.casablanca.climate, 32, 42).effectiveHours).toBeGreaterThan(
      freeCoolingHours(REGIONS['kuwait-city'].climate, 32, 42).effectiveHours,
    );
  });
});

describe('site design condition', () => {
  it('translates the station curve onto the entered design day', () => {
    const shifted = atSiteDesignCondition(dubai, 48);
    expect(shifted.cooling04C).toBe(48);
    // Shape is preserved: every gap between percentiles is unchanged.
    expect(shifted.cooling04C - shifted.meanC).toBeCloseTo(dubai.cooling04C - dubai.meanC, 9);
    expect(shifted.meanC - shifted.heating996C).toBeCloseTo(dubai.meanC - dubai.heating996C, 9);
  });

  it('uses the station as published when no design day is entered', () => {
    expect(atSiteDesignCondition(dubai, 0)).toEqual(dubai);
  });

  it('costs free-cooling hours when the site runs hotter than the station', () => {
    const cooler = freeCoolingHours(atSiteDesignCondition(dubai, 42), 32, 42);
    const hotter = freeCoolingHours(atSiteDesignCondition(dubai, 50), 32, 42);
    expect(hotter.effectiveHours).toBeLessThan(cooler.effectiveHours);
  });

  it('carries the entered ambient through the whole model', () => {
    const build = (ambient: number) => {
      const i = defaultInputs('dubai');
      i.technical = {
        ...i.technical,
        designDryBulbC: ambient,
        ...loopDefaults('liquid-dlc'),
      };
      return runModel(i).architecture.thermal;
    };
    const mild = build(38);
    const harsh = build(50);
    expect(mild.liquidFreeCooling.effectiveHours).toBeGreaterThan(
      harsh.liquidFreeCooling.effectiveHours,
    );
    // And a harsher site costs PUE, because the chillers run more of the year.
    expect(harsh.indicativePue).toBeGreaterThan(mild.indicativePue);
  });
});
