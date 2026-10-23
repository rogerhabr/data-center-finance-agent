import { describe, expect, it } from 'vitest';
import { REGIONS } from '../reference.js';
import {
  atSiteDesignCondition,
  designDayC,
  freeCoolingHours,
  hoursBelow,
  meanAmbientAbove,
  HOURS_PER_YEAR,
} from '../climate.js';
import { defaultInputs, withRegion } from '../defaults.js';
import { reseedFromReference } from '../../state.js';
import type { RegionKey } from '../types.js';

/**
 * The site design day, and the one number it is allowed to be.
 *
 * This file exists because of a defect that nothing in the suite could see. The
 * design day was carried twice — once as `climate.cooling04C` inside the ASHRAE
 * station profile and once as a separate `designDryBulbC` field on the region —
 * and the two disagreed for 17 of the 21 regions, by up to 4.5°C at Rabat.
 *
 * The consequence was not cosmetic. `atSiteDesignCondition` translates the whole
 * annual curve so its 0.4% point lands on the entered design day, so a freshly
 * seeded case nobody had touched was already running a shifted climate:
 * Rabat overstated free cooling by 668 h/yr, about 7.6% of the year, straight
 * into the energy line.
 *
 * Nor could the guard catch it. `mech-design-day` compared the entered value
 * against the *same* duplicated field, so on a seeded case the gap read zero
 * while the curve was shifted by 4.5°C. It was watching the wrong pair of
 * numbers.
 *
 * The field is gone. These tests are what keeps it gone.
 */

const ALL = Object.keys(REGIONS) as RegionKey[];

describe('there is one design day per region and the model agrees on it', () => {
  it.each(ALL)('%s seeds its design day from its own ASHRAE 0.4% point', (key) => {
    expect(defaultInputs(key).technical.designDryBulbC).toBe(designDayC(REGIONS[key].climate));
  });

  /**
   * The property that matters, stated as a property rather than as 21 values: a
   * seeded case must apply no translation at all. If the seed and the station
   * ever drift apart again this fails for every region at once.
   */
  it.each(ALL)('%s applies a zero shift to its own curve when seeded', (key) => {
    const climate = REGIONS[key].climate;
    const seeded = defaultInputs(key).technical.designDryBulbC;
    // Not merely equal in value — the same object, which is what
    // atSiteDesignCondition returns when there is nothing to shift.
    expect(atSiteDesignCondition(climate, seeded)).toBe(climate);
  });

  it.each(ALL)('%s re-seeds from the reference to the same single number', (key) => {
    const drifted = defaultInputs(key);
    drifted.technical.designDryBulbC = 12;
    expect(reseedFromReference(drifted).technical.designDryBulbC).toBe(
      designDayC(REGIONS[key].climate),
    );
  });
});

describe('every ASHRAE profile is a usable distribution', () => {
  it.each(ALL)('%s percentiles rise monotonically', (key) => {
    const c = REGIONS[key].climate;
    const ordered = [c.heating996C, c.heating99C, c.meanC, c.cooling2C, c.cooling1C, c.cooling04C];
    for (let i = 1; i < ordered.length; i += 1) {
      expect(ordered[i], `${key} point ${i}`).toBeGreaterThanOrEqual(ordered[i - 1]);
    }
  });

  it.each(ALL)('%s sits in a physically possible range', (key) => {
    const c = REGIONS[key].climate;
    expect(c.cooling04C).toBeGreaterThan(15);
    expect(c.cooling04C).toBeLessThan(55);
    expect(c.heating996C).toBeGreaterThan(-40);
    expect(c.heating996C).toBeLessThan(c.cooling04C);
  });

  /**
   * 21 rows of six numbers are easy to fill in by copying the row above. Two
   * identical profiles would mean a city is running on another city's weather,
   * which no other test in the suite would notice.
   */
  it('gives every region a distinct profile', () => {
    const seen = new Map<string, RegionKey>();
    for (const key of ALL) {
      const signature = JSON.stringify(REGIONS[key].climate);
      const clash = seen.get(signature);
      expect(clash, `${key} has the same climate profile as ${clash}`).toBeUndefined();
      seen.set(signature, key);
    }
  });

  it('is monotonic in its own CDF', () => {
    for (const key of ALL) {
      const c = REGIONS[key].climate;
      let previous = -1;
      for (let t = -45; t <= 60; t += 0.5) {
        const hours = hoursBelow(c, t);
        expect(hours, `${key} at ${t}°C`).toBeGreaterThanOrEqual(previous);
        expect(hours).toBeLessThanOrEqual(HOURS_PER_YEAR);
        previous = hours;
      }
    }
  });
});

describe('the mean ambient a compressor actually sees', () => {
  it.each(ALL)('%s rises with the threshold and stays inside the year', (key) => {
    const c = REGIONS[key].climate;
    let previous = -Infinity;
    for (let t = -30; t <= 55; t += 1) {
      const mean = meanAmbientAbove(c, t);
      expect(mean, `${key} at ${t}°C`).toBeGreaterThanOrEqual(previous - 1e-9);
      // Never outside the curve's own support, tails included.
      expect(mean).toBeGreaterThanOrEqual(c.heating996C - 6.001);
      expect(mean).toBeLessThanOrEqual(c.cooling04C + 4.001);
      previous = mean;
    }
  });

  /**
   * The definition, pinned. Averaging over the whole year must reproduce the
   * distribution's own mean, and the warm tail must be warmer than the year.
   */
  it.each(ALL)('%s averages the whole year to near its published mean', (key) => {
    const c = REGIONS[key].climate;
    const wholeYear = meanAmbientAbove(c, Number.NEGATIVE_INFINITY);
    // meanC is carried as the 50th percentile, so the distribution mean differs
    // from it by construction — a skewed year pulls the two apart, and the gap
    // reaches 0.7°C at Northern Virginia. Two degrees is ample room for that and
    // far too little for a sign or scale error to hide in.
    expect(Math.abs(wholeYear - c.meanC), `${key} mean ${wholeYear}`).toBeLessThan(2);
  });

  it('is warmer over the warm tail than over the whole year', () => {
    for (const key of ALL) {
      const c = REGIONS[key].climate;
      expect(meanAmbientAbove(c, c.cooling2C)).toBeGreaterThan(
        meanAmbientAbove(c, Number.NEGATIVE_INFINITY),
      );
    }
  });

  it('returns the top of the curve when no hours are above the threshold', () => {
    const c = REGIONS.dublin.climate;
    expect(meanAmbientAbove(c, 99)).toBeCloseTo(c.cooling04C + 4, 6);
  });
});

describe('changing the site', () => {
  it('carries a seeded design day to the new station', () => {
    const before = defaultInputs('kuwait-city');
    const after = withRegion(before, 'dublin');
    expect(after.technical.region).toBe('dublin');
    expect(after.technical.designDryBulbC).toBe(designDayC(REGIONS.dublin.climate));
    // And so the curve is untranslated at the new site, exactly as if seeded there.
    expect(atSiteDesignCondition(REGIONS.dublin.climate, after.technical.designDryBulbC)).toBe(
      REGIONS.dublin.climate,
    );
  });

  /**
   * The other half of the rule, and the reason it is not simply "always
   * overwrite": somebody who has entered a design day for their actual plot must
   * not have it silently replaced by an airport's.
   */
  it('leaves a hand-entered design day alone', () => {
    const before = defaultInputs('dubai');
    before.technical.designDryBulbC = 49.5; // a plot inland of the station
    const after = withRegion(before, 'abu-dhabi');
    expect(after.technical.region).toBe('abu-dhabi');
    expect(after.technical.designDryBulbC).toBe(49.5);
  });

  it('is stable: moving away and back returns the original case', () => {
    const before = defaultInputs('kuwait-city');
    const round = withRegion(withRegion(before, 'dublin'), 'kuwait-city');
    expect(round.technical.designDryBulbC).toBe(before.technical.designDryBulbC);
    expect(round.technical.region).toBe(before.technical.region);
  });

  it('moves every region to every other without leaving a shifted curve', () => {
    for (const from of ALL) {
      for (const to of ALL) {
        const after = withRegion(defaultInputs(from), to);
        const climate = REGIONS[to].climate;
        expect(
          atSiteDesignCondition(climate, after.technical.designDryBulbC),
          `${from} -> ${to}`,
        ).toBe(climate);
      }
    }
  });

  it('changes nothing else about the case', () => {
    const before = defaultInputs('dubai');
    const after = withRegion(before, 'dublin');
    expect({ ...after.technical, region: '', designDryBulbC: 0 }).toEqual({
      ...before.technical,
      region: '',
      designDryBulbC: 0,
    });
    expect(after.cost).toEqual(before.cost);
    expect(after.finance).toEqual(before.finance);
    expect(after.energy).toEqual(before.energy);
    // And it does not mutate what it was given.
    expect(before.technical.region).toBe('dubai');
  });
});

describe('a design day left behind from another region', () => {
  /**
   * The error the cascade now prevents, kept here as the measurement of what was
   * at stake rather than as a description of it.
   */
  it('was worth about half the free-cooling hours in Dublin', () => {
    const dublin = REGIONS.dublin.climate;
    const own = freeCoolingHours(
      atSiteDesignCondition(dublin, designDayC(dublin)),
      32,
      45,
    ).effectiveHours;
    const carryingKuwait = freeCoolingHours(
      atSiteDesignCondition(dublin, designDayC(REGIONS['kuwait-city'].climate)),
      32,
      45,
    ).effectiveHours;

    expect(own).toBeGreaterThan(8000);
    expect(carryingKuwait).toBeLessThan(own * 0.6);
  });

  /**
   * And why a large shift is not merely inaccurate but meaningless: a rigid
   * translation moves the winter with the summer.
   */
  it('translates the winter design point too, into somewhere that does not exist', () => {
    const dublin = REGIONS.dublin.climate;
    const shifted = atSiteDesignCondition(dublin, designDayC(REGIONS['kuwait-city'].climate));
    expect(dublin.heating996C).toBeLessThan(0);
    // Dublin's 99.6% winter point, translated onto Kuwait's design day, becomes
    // a winter minimum above 20°C.
    expect(shifted.heating996C).toBeGreaterThan(20);
  });
});
