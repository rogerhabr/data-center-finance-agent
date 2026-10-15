import { describe, expect, it } from 'vitest';
import { designDayC } from '../climate';
import {
  REGIONS,
  REGION_GROUPS,
  COOLING,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
} from '../reference';
import { defaultInputs, derivedCostBasis } from '../defaults';
import { runModel } from '../model';
import type { RegionKey } from '../types';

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
