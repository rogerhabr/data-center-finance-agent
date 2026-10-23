import { describe, expect, it } from 'vitest';
import {
  CALIBRATION_DELIVERY_SHARE,
  COOLING_OPTIONS,
  HYBRID_LABEL,
  REJECTION_COST_FACTOR,
  coolingProfileFor,
  deliveryCostFactor,
  deliveryCostSharePct,
  deliveryRatioFor,
  hybridProfile,
  installedDeliveryRatio,
  pureDeliveryFactors,
  purePathScalar,
} from '../coolingProfile.js';
import { mechanicalCapacityFactor, solveCoolingDelivery } from '../coolingDelivery.js';
import { defaultInputs, derivedCostBasis, withDerivedInputs } from '../defaults.js';
import { resolveDeployment } from '../deployment.js';
import { runChecks } from '../checks.js';
import { runModel } from '../model.js';
import { BASE_DIRECT_COST_USD_PER_MW, COOLING, MECHANICAL_REDUNDANCY, liquidPathKey } from '../reference.js';
import type { ModelInputs, StaticCoolingKey } from '../types.js';
import { reseedFromReference } from '../../state.js';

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

  /*
   * Tests the FLOOR, not the check that reads it.
   *
   * This used to enter a PUE of 1.12 — clearing the DLC floor of 1.10 and failing the
   * hybrid's 1.145 — and assert the check caught it. PUE is derived now and the physics
   * will not produce 1.12 on a hybrid case, so that route into the check is closed. The
   * thing the test is named after is the weighting of the floor itself, which is still
   * directly checkable.
   */
  it('holds the PUE floor to the weighted value, not the DLC one', () => {
    const inputs = hybridCase(7000, 3000);
    const profile = coolingProfileFor(inputs.technical, runModel(inputs).architecture.deployment);
    // The weighted floor sits between the two pure-path floors and equals neither.
    expect(profile.pueFloor).toBeGreaterThan(DLC.pueFloor);
    expect(profile.pueFloor).toBeLessThan(AIR.pueFloor);
    // And the check that reads it quotes the weighted figure, not the DLC one.
    const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'pue-vs-topology');
    expect(String(check?.value)).toContain(profile.pueFloor.toFixed(2));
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
    // At exact coverage, so neither technology carries an overlap uplift and the only
    // difference left is the factor the rate was seeded from.
    const exact = (i: ModelInputs) => {
      i.technical.liquidCapacityPct = 56;
      i.technical.airCapacityPct = 44;
    };
    const hybrid = runModel(reseedFromReference(hybridCase(7000, 3000, exact)));
    const dlc = runModel(
      reseedFromReference(withDerivedInputs(hybridCase(7000, 3000, (i) => { exact(i); i.technical.coolingType = 'liquid-dlc'; }))),
    );
    expect(hybrid.capex.mechanical).toBeGreaterThan(0);
    expect(hybrid.capex.mechanical / dlc.capex.mechanical).toBeCloseTo(1.23 / DLC.mechanicalCostFactor, 6);
  });

  it('does not rewrite an entered mechanical rate when the technology changes', () => {
    // The other half of the rule above, pinned so a future "helpful" auto-reseed fails
    // here. The RATE is what must not move; the capex line may, because a hybrid prices
    // its overlap per path and a fixed technology at one blended price.
    const hybrid = hybridCase(7000, 3000);
    const dlc = withDerivedInputs(hybridCase(7000, 3000, (i) => { i.technical.coolingType = 'liquid-dlc'; }));
    expect(hybrid.cost.mechanicalUsdPerMw).toBe(dlc.cost.mechanicalUsdPerMw);
    expect(hybrid.cost.mechanicalDeliverySharePct).toBe(dlc.cost.mechanicalDeliverySharePct);
  });
});


/*
 * The rejection/delivery decomposition. One stored factor per profile, two derived views
 * of it; the anchor is a common rejection factor, labelled an estimate. What can be
 * proven is the shape: the views recompose to the stored factor exactly, the implied
 * delivery shares are the hand-derived ones, and the per-path uplift a hybrid pays
 * collapses to the blended `1 + overlap` precisely when the two paths cost the same.
 */
describe('rejection and delivery, decomposed from one factor', () => {
  it('recomposes the stored hall factor exactly from the two views', () => {
    for (const key of Object.keys(COOLING) as StaticCoolingKey[]) {
      const f = COOLING[key].mechanicalCostFactor;
      const recomposed = (1 - CALIBRATION_DELIVERY_SHARE) * REJECTION_COST_FACTOR + CALIBRATION_DELIVERY_SHARE * deliveryCostFactor(f);
      expect(recomposed, key).toBeCloseTo(f, 12);
    }
  });

  it('pins the hand-derived delivery factors and cost shares', () => {
    // f_del = (f − 0.55·1)/0.45: 0.889 / 1.778 / 2.333; share = 0.45·f_del/f.
    expect(deliveryCostFactor(COOLING.none.mechanicalCostFactor)).toBeCloseTo(0.8889, 3);
    expect(deliveryCostFactor(COOLING['liquid-dlc'].mechanicalCostFactor)).toBeCloseTo(1.7778, 3);
    expect(deliveryCostFactor(COOLING.immersion.mechanicalCostFactor)).toBeCloseTo(2.3333, 3);
    expect(deliveryCostSharePct(COOLING.none.mechanicalCostFactor)).toBeCloseTo(42.1, 1);
    expect(deliveryCostSharePct(COOLING['liquid-dlc'].mechanicalCostFactor)).toBeCloseTo(59.3, 1);
    expect(deliveryCostSharePct(COOLING.immersion.mechanicalCostFactor)).toBeCloseTo(65.6, 1);
    // The calibration point is nobody's share: every technology's differs from it.
    for (const key of Object.keys(COOLING) as StaticCoolingKey[]) {
      expect(Math.abs(deliveryCostSharePct(COOLING[key].mechanicalCostFactor) - 100 * CALIBRATION_DELIVERY_SHARE), key).toBeGreaterThan(1);
    }
  });

  it('deconvolves the pure liquid delivery factor from DLC\'s 80/20 delivery mix', () => {
    // (1.778 − 0.2·0.889)/0.8 = 2.000
    const f = pureDeliveryFactors();
    expect(f.liquid).toBeCloseTo(2.0, 6);
    expect(f.air).toBeCloseTo(0.8889, 3);
    expect(f.liquid).toBeGreaterThan(f.air);
  });

  it('falls back to the calibration share when the factor is not positive', () => {
    expect(deliveryCostSharePct(0)).toBe(100 * CALIBRATION_DELIVERY_SHARE);
    expect(deliveryCostSharePct(Number.NaN)).toBe(100 * CALIBRATION_DELIVERY_SHARE);
  });

  /** The 10 MW case at a given pair of capacities, on the hybrid technology. */
  const deliveryAt = (liquidPct: number, airPct: number) => {
    const inputs = hybridCase(7000, 3000, (i) => {
      i.technical.liquidCapacityPct = liquidPct;
      i.technical.airCapacityPct = airPct;
    });
    return solveCoolingDelivery(inputs.technical, resolveDeployment(inputs.technical));
  };

  it('charges nothing at or below exact coverage on both paths', () => {
    expect(installedDeliveryRatio(deliveryAt(56, 44))).toBeCloseTo(1, 12);
    expect(installedDeliveryRatio(deliveryAt(40, 30))).toBe(1);
    expect(installedDeliveryRatio(deliveryAt(0, 0))).toBe(1);
  });

  it('charges each path\'s excess at that path\'s delivery cost', () => {
    // Heats 56/44. Capacities 56/70: the 26 surplus points are all air handlers, priced
    // at 0.889 against a need of 0.56·2.0 + 0.44·0.889 = 1.511: 1 + 0.26·0.889/1.511.
    expect(installedDeliveryRatio(deliveryAt(56, 70))).toBeCloseTo(1 + (0.26 * 0.8889) / 1.5111, 3);
    // 70/70: 14 points of surplus CDUs at 2.0 and 26 of air at 0.889.
    expect(installedDeliveryRatio(deliveryAt(70, 70))).toBeCloseTo(1 + (0.14 * 2 + 0.26 * 0.8889) / 1.5111, 3);
    // Both are below the blended charge, because the surplus is mostly the cheap path.
    expect(installedDeliveryRatio(deliveryAt(56, 70))).toBeLessThan(1.26);
    expect(installedDeliveryRatio(deliveryAt(70, 70))).toBeLessThan(1.4);
    // And a liquid-heavy surplus is dearer than the same points of air surplus.
    expect(installedDeliveryRatio(deliveryAt(82, 44))).toBeGreaterThan(installedDeliveryRatio(deliveryAt(56, 70)));
  });

  it('collapses to the blended 1 + overlap when both paths cost the same and neither is short', () => {
    const equal = { liquid: 1.3, air: 1.3 };
    for (const [l, a] of [[56, 70], [70, 70], [100, 60], [56, 44]]) {
      const d = deliveryAt(l, a);
      expect(installedDeliveryRatio(d, equal), `${l}/${a}`).toBeCloseTo(1 + d.overlapPct / 100, 9);
    }
  });

  it('does not credit a shortfall on one path against a surplus on the other', () => {
    // 64/36 against 56/44 heats: liquid 8 points long, air 8 points short, overlap 0.
    // The blended form charges nothing; the per-path form charges the surplus CDUs and
    // forgives nothing for the missing air handlers.
    const d = deliveryAt(64, 36);
    expect(d.overlapPct).toBe(0);
    expect(installedDeliveryRatio(d)).toBeCloseTo(1 + (0.08 * 2) / 1.5111, 3);
  });

  it('routes a fixed technology to the blended ratio and a hybrid to the per-path one', () => {
    const d = deliveryAt(56, 70);
    expect(deliveryRatioFor('liquid-dlc', d)).toBeCloseTo(1.26, 9);
    expect(deliveryRatioFor('none', d)).toBeCloseTo(1.26, 9);
    expect(deliveryRatioFor('hybrid', d)).toBeCloseTo(installedDeliveryRatio(d), 12);
  });

  it('feeds the uplift as a ratio, with the blended form as its default', () => {
    const d = deliveryAt(56, 70);
    expect(mechanicalCapacityFactor(d, 50)).toBeCloseTo(1 + 0.5 * 0.26, 12);
    expect(mechanicalCapacityFactor(d, 50, 1.1529)).toBeCloseTo(1 + 0.5 * 0.1529, 9);
    // A ratio below one is a shortfall, never a saving.
    expect(mechanicalCapacityFactor(d, 50, 0.8)).toBe(1);
  });

  it('reaches the capex line: the same hybrid hall costs less at 56/70 than at the blended charge', () => {
    const inputs = reseedFromReference(hybridCase(7000, 3000, (i) => {
      i.technical.liquidCapacityPct = 56;
      i.technical.airCapacityPct = 70;
    }));
    const exact = reseedFromReference(hybridCase(7000, 3000, (i) => {
      i.technical.liquidCapacityPct = 56;
      i.technical.airCapacityPct = 44;
    }));
    const d = solveCoolingDelivery(inputs.technical, resolveDeployment(inputs.technical));
    const share = inputs.cost.mechanicalDeliverySharePct / 100;
    const expectedUplift = 1 + share * (installedDeliveryRatio(d) - 1);
    const actual = runModel(inputs).capex.mechanical / runModel(exact).capex.mechanical;
    expect(actual).toBeCloseTo(expectedUplift, 9);
    expect(actual).toBeLessThan(1 + share * 0.26);
  });

  it('seeds the delivery share per technology through the cost basis', () => {
    const t = defaultInputs('abu-dhabi').technical;
    const dlc = derivedCostBasis('abu-dhabi', COOLING['liquid-dlc'], 'N+1', 'N+1').mechanicalDeliverySharePct;
    const air = derivedCostBasis('abu-dhabi', COOLING.none, 'N+1', 'N+1').mechanicalDeliverySharePct;
    const hyb = derivedCostBasis('abu-dhabi', coolingProfileFor({ ...t, coolingType: 'hybrid', dlcLoadKw: 7000, airLoadKw: 3000 }, resolveDeployment({ ...t, dlcLoadKw: 7000, airLoadKw: 3000 })), 'N+1', 'N+1').mechanicalDeliverySharePct;
    expect(dlc).toBeCloseTo(59.3, 1);
    expect(air).toBeCloseTo(42.1, 1);
    expect(hyb).toBeGreaterThan(air);
    expect(hyb).toBeLessThan(dlc);
  });
});
