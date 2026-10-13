import { describe, expect, it } from 'vitest';
import {
  COOLING_OPTIONS,
  HYBRID_LABEL,
  coolingProfileFor,
  hybridProfile,
  purePathScalar,
} from '../coolingProfile';
import { defaultInputs, derivedCostBasis, withDerivedInputs } from '../defaults';
import { resolveDeployment } from '../deployment';
import { runChecks } from '../checks';
import { runModel } from '../model';
import { BASE_DIRECT_COST_USD_PER_MW, COOLING, MECHANICAL_REDUNDANCY, liquidPathKey } from '../reference';
import type { ModelInputs, StaticCoolingKey } from '../types';
import { reseedFromReference } from '../../state';

/*
 * The hybrid profile is arithmetic on three estimates, so what can be proven about it is
 * its shape: that it reproduces the profile it is built from at that profile's own
 * capture rate, that it never leaves the band between the two pure paths, and that the
 * figures it produces reach the capex line, the PUE check and the water line rather than
 * only this module. The numbers pinned below are the ones derived by hand for the case
 * this was built for — 10 MW at 70% of racks on DLC, 80% capture, so 56% of heat on
 * liquid — and the derivation is in the module header.
 */

const DLC = COOLING['liquid-dlc'];
const AIR = COOLING.none;
const C = DLC.defaultHeatToLiquidPct / 100;

/** A case with the given rack split, on the hybrid technology. */
function hybridCase(dlcKw: number, airKw: number, mutate?: (i: ModelInputs) => void): ModelInputs {
  const inputs = defaultInputs('abu-dhabi');
  inputs.technical = { ...inputs.technical, coolingType: 'hybrid', dlcLoadKw: dlcKw, airLoadKw: airKw };
  mutate?.(inputs);
  return withDerivedInputs(inputs);
}

describe('purePathScalar', () => {
  it('inverts the hall-level statement exactly', () => {
    // If a hall at capture c is c·L + (1−c)·A, solving for L and recomposing is identity.
    for (const [hall, air, c] of [[1.35, 0.95, 0.8], [0.3, 0.15, 0.8], [0.1, 0.25, 0.95], [2, 1, 0.5]]) {
      const L = purePathScalar(hall, air, c);
      expect(c * L + (1 - c) * air).toBeCloseTo(hall, 12);
    }
  });

  it('refuses a capture outside (0, 1], since dividing by it would be meaningless', () => {
    expect(() => purePathScalar(1, 1, 0)).toThrow(RangeError);
    expect(() => purePathScalar(1, 1, 1.2)).toThrow(RangeError);
    expect(() => purePathScalar(1, 1, -0.1)).toThrow(RangeError);
  });

  /*
   * The donors deconvolve to positive pure-path values. A negative one would mean the
   * table claims a DLC hall is cheaper, drier or more efficient than a fifth of an air
   * hall could account for — a data error this would otherwise propagate silently.
   */
  it('gives every DLC scalar a positive pure liquid-path value', () => {
    expect(purePathScalar(DLC.mechanicalCostFactor, AIR.mechanicalCostFactor, C)).toBeGreaterThan(0);
    expect(purePathScalar(DLC.wueLitresPerKwh, AIR.wueLitresPerKwh, C)).toBeGreaterThan(0);
    expect(purePathScalar(DLC.pueFloor - 1, AIR.pueFloor - 1, C)).toBeGreaterThan(0);
  });
});

describe('hybridProfile', () => {
  it('collapses to the DLC profile exactly at DLC\'s own capture rate', () => {
    // This is the whole justification for deconvolving: at h = c nothing should move.
    const p = hybridProfile(C, 1);
    expect(p.mechanicalCostFactor).toBeCloseTo(DLC.mechanicalCostFactor, 12);
    expect(p.pueFloor).toBeCloseTo(DLC.pueFloor, 12);
    expect(p.wueLitresPerKwh).toBeCloseTo(DLC.wueLitresPerKwh, 12);
    expect(p.kwPerSqm).toBeCloseTo(DLC.kwPerSqm, 12);
  });

  it('is the air profile when no heat is on liquid', () => {
    const p = hybridProfile(0, 0);
    expect(p.mechanicalCostFactor).toBeCloseTo(AIR.mechanicalCostFactor, 12);
    expect(p.pueFloor).toBeCloseTo(AIR.pueFloor, 12);
    expect(p.wueLitresPerKwh).toBeCloseTo(AIR.wueLitresPerKwh, 12);
    expect(p.kwPerSqm).toBeCloseTo(AIR.kwPerSqm, 12);
  });

  it('is the pure liquid path when every unit of heat is on liquid', () => {
    const p = hybridProfile(1, 1);
    expect(p.mechanicalCostFactor).toBeCloseTo(purePathScalar(DLC.mechanicalCostFactor, AIR.mechanicalCostFactor, C), 12);
    expect(p.pueFloor - 1).toBeCloseTo(purePathScalar(DLC.pueFloor - 1, AIR.pueFloor - 1, C), 12);
  });

  it('stays between the two pure paths at every share, and moves monotonically', () => {
    const L = {
      f: purePathScalar(DLC.mechanicalCostFactor, AIR.mechanicalCostFactor, C),
      w: purePathScalar(DLC.wueLitresPerKwh, AIR.wueLitresPerKwh, C),
      o: purePathScalar(DLC.pueFloor - 1, AIR.pueFloor - 1, C),
    };
    let prev = hybridProfile(0, 0);
    for (let h = 0.01; h <= 1.0001; h += 0.01) {
      const p = hybridProfile(h, h);
      const between = (v: number, a: number, b: number) =>
        v >= Math.min(a, b) - 1e-12 && v <= Math.max(a, b) + 1e-12;
      expect(between(p.mechanicalCostFactor, AIR.mechanicalCostFactor, L.f), `f at ${h}`).toBe(true);
      expect(between(p.wueLitresPerKwh, AIR.wueLitresPerKwh, L.w), `w at ${h}`).toBe(true);
      expect(between(p.pueFloor - 1, AIR.pueFloor - 1, L.o), `o at ${h}`).toBe(true);
      // Liquid is dearer and drier with a lower floor, so each moves one way only.
      expect(p.mechanicalCostFactor).toBeGreaterThanOrEqual(prev.mechanicalCostFactor - 1e-12);
      expect(p.wueLitresPerKwh).toBeGreaterThanOrEqual(prev.wueLitresPerKwh - 1e-12);
      expect(p.pueFloor).toBeLessThanOrEqual(prev.pueFloor + 1e-12);
      prev = p;
    }
  });

  it('blends floor density harmonically by rack load, because areas add', () => {
    const r = 0.7;
    const expected = 1 / (r / DLC.kwPerSqm + (1 - r) / AIR.kwPerSqm);
    expect(hybridProfile(0.56, r).kwPerSqm).toBeCloseTo(expected, 12);
    // The arithmetic mean would overstate density — and understate floor area — for a
    // hall that is mostly the denser type.
    expect(expected).toBeLessThan(r * DLC.kwPerSqm + (1 - r) * AIR.kwPerSqm);
  });

  it('keeps the ceiling, capture rate and loops from the liquid path', () => {
    const p = hybridProfile(0.3, 0.3);
    expect(p.maxRackDensityKw).toBe(DLC.maxRackDensityKw);
    expect(p.defaultHeatToLiquidPct).toBe(DLC.defaultHeatToLiquidPct);
    expect(p.typicalTcs).toEqual(DLC.typicalTcs);
    expect(p.key).toBe('hybrid');
    expect(p.label).toBe(HYBRID_LABEL);
  });

  it('pins the hand-derived figures for the 56% case', () => {
    // f_L = (1.35 − 0.2·0.95)/0.8 = 1.45; f = 0.56·1.45 + 0.44·0.95 = 1.230
    // o_L = (0.10 − 0.2·0.25)/0.8 = 0.0625; floor = 1 + 0.56·0.0625 + 0.44·0.25 = 1.145
    // w_L = (0.30 − 0.2·0.15)/0.8 = 0.3375; w = 0.56·0.3375 + 0.44·0.15 = 0.255
    const p = hybridProfile(0.56, 0.7);
    expect(p.mechanicalCostFactor).toBeCloseTo(1.23, 10);
    expect(p.pueFloor).toBeCloseTo(1.145, 10);
    expect(p.wueLitresPerKwh).toBeCloseTo(0.255, 10);
  });

  it('clamps a share outside [0, 1] rather than extrapolating past a pure path', () => {
    expect(hybridProfile(1.5, 1.5).mechanicalCostFactor).toBeCloseTo(hybridProfile(1, 1).mechanicalCostFactor, 12);
    expect(hybridProfile(-1, -1).mechanicalCostFactor).toBeCloseTo(hybridProfile(0, 0).mechanicalCostFactor, 12);
    expect(hybridProfile(Number.NaN, Number.NaN).mechanicalCostFactor).toBeCloseTo(AIR.mechanicalCostFactor, 12);
  });
});

describe('coolingProfileFor', () => {
  it('passes a static technology through untouched', () => {
    for (const key of Object.keys(COOLING) as StaticCoolingKey[]) {
      const inputs = defaultInputs('dubai');
      inputs.technical = { ...inputs.technical, coolingType: key };
      expect(coolingProfileFor(inputs.technical, resolveDeployment(inputs.technical))).toBe(COOLING[key]);
    }
  });

  it('weights a hybrid by the heat the deployed racks put on each path', () => {
    const inputs = hybridCase(7000, 3000);
    const d = resolveDeployment(inputs.technical);
    expect(d.liquidHeatSharePct).toBeCloseTo(56, 6);
    const p = coolingProfileFor(inputs.technical, d);
    expect(p.mechanicalCostFactor).toBeCloseTo(1.23, 6);
    expect(p.pueFloor).toBeCloseTo(1.145, 6);
  });

  it('is the air profile for a hybrid with nothing on liquid racks', () => {
    const inputs = hybridCase(0, 10_000);
    const p = coolingProfileFor(inputs.technical, resolveDeployment(inputs.technical));
    expect(p.mechanicalCostFactor).toBeCloseTo(AIR.mechanicalCostFactor, 12);
  });

  it('lists hybrid as a selectable technology after the fixed ones', () => {
    expect(COOLING_OPTIONS.map((o) => o.value)).toEqual([...Object.keys(COOLING), 'hybrid']);
    expect(liquidPathKey('hybrid')).toBe('liquid-dlc');
  });
});

/*
 * The wiring. Each of these would pass with the resolver correct and a consumer still
 * reading the static table — which it cannot do any more, since the table's type refuses
 * the key, but a `as never` could put it back. So the figure is checked where it lands.
 */
describe('a hybrid hall reaches the lines that price, check and water it', () => {
  it('seeds the mechanical rate from the weighted factor', () => {
    const inputs = hybridCase(7000, 3000);
    const d = resolveDeployment(inputs.technical);
    const basis = derivedCostBasis(inputs.technical.region, coolingProfileFor(inputs.technical, d), 'N+1', 'N+1');
    const expected = Math.round((BASE_DIRECT_COST_USD_PER_MW.mechanical * 1.23 * MECHANICAL_REDUNDANCY['N+1'].costFactor) / 1000) * 1000;
    expect(basis.mechanicalUsdPerMw).toBe(expected);
    // And it is not the whole-hall DLC figure the same split used to be priced at.
    const dlcBasis = derivedCostBasis(inputs.technical.region, COOLING['liquid-dlc'], 'N+1', 'N+1');
    expect(basis.mechanicalUsdPerMw!).toBeLessThan(dlcBasis.mechanicalUsdPerMw!);
  });

  it('holds the PUE check to the weighted floor, not the DLC one', () => {
    // 1.12 clears DLC's 1.10 floor and fails the hybrid's 1.145.
    const inputs = hybridCase(7000, 3000, (i) => {
      i.technical.pue = 1.12;
      i.technical.energyBasis = 'entered';
    });
    const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'pue-vs-topology');
    expect(check?.status).toBe('fail');
    expect(String(check?.value)).toContain('1.15');
  });

  it('waters the hall at the weighted WUE', () => {
    const a = runModel(hybridCase(7000, 3000)).architecture;
    expect(a.wueLitresPerKwh).toBeCloseTo(0.255, 6);
    // And the volume follows it, not the DLC figure.
    const dlc = runModel(withDerivedInputs(hybridCase(7000, 3000, (i) => { i.technical.coolingType = 'liquid-dlc'; }))).architecture;
    expect(a.waterM3PerYear / dlc.waterM3PerYear).toBeCloseTo(0.255 / DLC.wueLitresPerKwh, 6);
  });

  /*
   * The mechanical rate is a seeded INPUT, by design: changing the technology never
   * rewrites a cost line behind the user's back, and the stage shows the seed beside the
   * entered figure so an override is visible as one. So the factor reaches capex through
   * the reseed, which is the product's path — and this test was first written without
   * it, got a ratio of exactly 1, and that is how the fact above was found.
   */
  it('prices mechanical capex below the same split on whole-hall DLC, once reseeded', () => {
    const hybrid = runModel(reseedFromReference(hybridCase(7000, 3000)));
    const dlc = runModel(
      reseedFromReference(withDerivedInputs(hybridCase(7000, 3000, (i) => { i.technical.coolingType = 'liquid-dlc'; }))),
    );
    // Same loads, same overlap, same redundancy: the only difference is the factor.
    expect(hybrid.capex.mechanical).toBeGreaterThan(0);
    expect(hybrid.capex.mechanical / dlc.capex.mechanical).toBeCloseTo(1.23 / DLC.mechanicalCostFactor, 6);
  });

  it('does not rewrite an entered mechanical rate when the technology changes', () => {
    // The other half of the rule above, pinned so a future "helpful" auto-reseed fails here.
    const entered = runModel(hybridCase(7000, 3000));
    const dlc = runModel(withDerivedInputs(hybridCase(7000, 3000, (i) => { i.technical.coolingType = 'liquid-dlc'; })));
    expect(entered.capex.mechanical).toBeCloseTo(dlc.capex.mechanical, 6);
  });
});
