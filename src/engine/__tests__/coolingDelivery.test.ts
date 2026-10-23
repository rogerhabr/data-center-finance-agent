import { describe, expect, it } from 'vitest';
import { present } from './present.js';
import { defaultInputs, withDerivedInputs } from '../defaults.js';
import {
  DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT,
  captureBasis,
  heatCapacityFromLoadShares,
  loadSharesFromHeatCapacity,
  mechanicalCapacityFactor,
  solveCoolingDelivery,
} from '../coolingDelivery.js';
import { resolveDeployment } from '../deployment.js';
import { buildCapex, runModel } from '../model.js';
import { runChecks } from '../checks.js';
import type { ModelInputs } from '../types.js';
import { coolingProfileFor, deliveryCostSharePct } from '../coolingProfile.js';
import { COOLING } from '../reference.js';

const at = (liquidPct: number, airPct: number, edit: (i: ModelInputs) => void = () => {}) => {
  const i = structuredClone(defaultInputs('dubai'));
  /*
   * A fixed technology, pinned. The reference case became a hybrid hall, whose overlap
   * is charged per path at each path's delivery cost; these tests are about the blended
   * `1 + overlap` uplift every FIXED technology is calibrated on, and about the
   * capacities themselves, which do not depend on the technology at all.
   */
  i.technical.coolingType = 'liquid-dlc';
  i.technical.liquidCapacityPct = liquidPct;
  i.technical.airCapacityPct = airPct;
  edit(i);
  return i;
};

/*
 * The delivery solver now takes the deployment too, because the duty it measures capacity
 * against is the HEAT each plant carries and only the deployment knows the capture rate
 * that splits it. Wrapped once here rather than at fifteen call sites.
 */
const deliveryT = (t: ModelInputs['technical']) => solveCoolingDelivery(t, resolveDeployment(t));

const verdict = (i: ModelInputs, id: string) => {
  const r = runModel(i);
  return runChecks(i, r).find((c) => c.id === id)?.status ?? 'absent';
};

describe('cooling delivery capacity, and the overlap between the two paths', () => {
  it('allows the two capacities to exceed the hall, which is the whole point', () => {
    const d = deliveryT(at(100, 60).technical);
    expect(d.deliveryCapacityPct).toBeCloseTo(160, 9);
    expect(d.overlapPct).toBeCloseTo(60, 9);
    expect(d.coversHall).toBe(true);
    // 60 points of a 50 MW hall.
    expect(d.overlapKw).toBeCloseTo(30_000, 6);
  });

  it('reports a hall the two paths cannot cover between them', () => {
    const d = deliveryT(at(50, 20).technical);
    expect(d.coversHall).toBe(false);
    expect(d.overlapPct).toBe(0);
    expect(verdict(at(50, 20), 'cooling-capacity-covers-hall')).toBe('fail');
  });

  it('states the hall at its IT load, never at the sum of the two capacities', () => {
    // Up to 100% liquid and up to 60% air: any mix up to the IT load, 60 points spare.
    const i = at(100, 60);
    const r = runModel(i);
    const check = runChecks(i, r).find((c) => c.id === 'cooling-capacity-covers-hall')!;
    const itKw = r.architecture.coolingDelivery.totalItCoolingKw;
    expect(itKw).toBeGreaterThan(0);
    // Said in shares of the LOAD, as a person states them, not the heat shares stored:
    // 100% of heat to liquid at 80% capture is 125% of the load on liquid racks, and the
    // 60% of air delivery less the liquid racks' 25-point residual is 35% of air racks.
    const d = r.architecture.coolingDelivery;
    expect(d.capturePct).toBe(80);
    expect(check.value).toBe(`IT load ${Math.round(itKw).toLocaleString()} kW · liquid up to 125% · air up to 35%`);
    expect(check.value).not.toMatch(/160/);
    expect(check.detail).toMatch(/^Shares of the IT load, as entered\. At the 80% capture rate of the liquid cooling \(the topology default, an estimate\) that is 50,000 kW to the liquid loop and 30,000 kW of air delivery/);
    expect(check.detail).toMatch(/never above it/);
    expect(check.detail).toMatch(/spare delivery plant for the ramp, not load/);
  });

  it('treats an empty case as uncovered-by-nothing rather than as a failure', () => {
    // No load means no requirement to cover, and a hard error on every new model would
    // be worse than useless.
    const empty = structuredClone(defaultInputs('dubai'));
    empty.technical.dlcLoadKw = 0;
    empty.technical.airLoadKw = 0;
    const d = deliveryT(empty.technical);
    expect(d.totalItCoolingKw).toBe(0);
    expect(d.coversHall).toBe(true);
    expect(verdict(empty, 'cooling-capacity-covers-hall')).toBe('absent');
  });

  it('catches a path starved even where the total covers the hall', () => {
    // 110% in total, but the liquid racks have 5% of the hall to cool 80% of it.
    const d = deliveryT(at(5, 105).technical);
    expect(d.coversHall).toBe(true);
    expect(d.liquidShortOfDeployed).toBe(true);
    expect(d.airShortOfDeployed).toBe(false);
    expect(verdict(at(5, 105), 'cooling-capacity-vs-deployed')).toBe('fail');
  });
});

/*
 * The three constraints stated as requirements, each asserted directly rather than
 * inferred from a number that happens to come out right.
 */
describe('the constraints the overlap model has to hold', () => {
  it('never lets the hall operate above its own total IT cooling requirement', () => {
    // However much delivery capacity is installed, the heat in the room is the IT load.
    for (const [L, A] of [[80, 20], [100, 60], [120, 80], [200, 200]]) {
      const r = runModel(at(L, A));
      const d = r.architecture.coolingDelivery;
      const operating = r.architecture.thermal.liquidHeatKw + r.architecture.thermal.airHeatKw;
      expect(operating).toBeCloseTo(d.totalItCoolingKw, 6);
      expect(operating).toBeCloseTo(50_000, 6);
    }
  });

  it('keeps heat rejection at the total IT requirement whatever the delivery overlap', () => {
    const tons = [[80, 20], [100, 60], [120, 80], [200, 200]].map(
      ([L, A]) => runModel(at(L, A)).architecture.installedCoolingTons,
    );
    // Every configuration rejects the same heat, so every entry is the first one.
    for (const t of tons) {
      expect(present(t, 'rejection tons')).toBeCloseTo(present(tons[0], 'first tons'), 9);
    }
    // And the check that guards it agrees, on an overlapped case as on a plain one.
    expect(verdict(at(120, 80), 'heat-rejection-at-total-it')).toBe('pass');
  });

  it('applies redundancy to each delivery path on top of its own capacity', () => {
    const n1 = runModel(at(100, 60, (i) => void (i.technical.mechanicalRedundancy = 'N+1')));
    const n = runModel(at(100, 60, (i) => void (i.technical.mechanicalRedundancy = 'N')));
    // Redundancy buys standby units on the capacity bought, so it is still additive
    // over the overlap rather than replaced by it.
    expect(n1.architecture.flows.cduInstalledCount).toBeGreaterThan(
      n.architecture.flows.cduInstalledCount,
    );
    // The air side carries its spare per side regardless.
    expect(n1.architecture.airCooling.fanWalls.unitsPerSideInstalled).toBe(
      n1.architecture.airCooling.fanWalls.unitsPerSideRequired + 1,
    );
  });
});

describe('what the overlap does to the plant and to the cost', () => {
  it('counts CDUs off the liquid capacity, not off today’s liquid heat', () => {
    const plain = runModel(at(80, 20)).architecture.flows.cduInstalledCount;
    const ramped = runModel(at(120, 20)).architecture.flows.cduInstalledCount;
    expect(ramped).toBeGreaterThan(plain);
  });

  it('counts air handlers off the air capacity', () => {
    const plain = runModel(at(80, 20)).architecture.airCooling.fanWalls.totalUnits;
    const ramped = runModel(at(80, 80)).architecture.airCooling.fanWalls.totalUnits;
    expect(ramped).toBeGreaterThan(plain);
  });

  it('keeps the flow one CDU is selected against independent of the overlap', () => {
    // The selection figure is the unit's rated flow. Dividing today's loop flow by a
    // count bought for the end state would make it fall as more units are bought, and
    // no CDU could be selected from it.
    const plain = runModel(at(80, 20)).architecture.flows.perCduLitresPerSecond;
    const ramped = runModel(at(160, 20)).architecture.flows.perCduLitresPerSecond;
    expect(ramped).toBeCloseTo(plain, 6);
  });

  it('charges the overlap on the delivery share of mechanical plant alone', () => {
    const d = deliveryT(at(100, 60).technical);
    expect(mechanicalCapacityFactor(d, DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT)).toBeCloseTo(
      1 + (DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT / 100) * 0.6,
      12,
    );
    // Through the model, at the share the case itself carries — seeded per technology
    // now, so the test reads it off the case rather than assuming the calibration figure.
    const plain = buildCapex(at(80, 20)).mechanical;
    const ramped = buildCapex(at(100, 60)).mechanical;
    const share = at(100, 60).cost.mechanicalDeliverySharePct / 100;
    expect(share).toBeGreaterThan(0);
    expect(ramped / plain).toBeCloseTo(1 + share * 0.6, 9);
  });

  it('leaves shell, electrical and fit-out alone, because the overlap buys cooling', () => {
    const plain = buildCapex(at(80, 20));
    const ramped = buildCapex(at(120, 80));
    expect(ramped.shell).toBeCloseTo(plain.shell, 6);
    expect(ramped.electrical).toBeCloseTo(plain.electrical, 6);
    expect(ramped.fitOut).toBeCloseTo(plain.fitOut, 6);
    expect(ramped.mechanical).toBeGreaterThan(plain.mechanical);
  });

  it('carries the cost through to the commercial result', () => {
    const plain = runModel(at(80, 20));
    const ramped = runModel(at(120, 80));
    // `results.capex.total`, read off the result rather than rebuilt. A first draft of
    // this read `totalFundedCostUsd`, which does not exist on the result, so the `??`
    // fallback beside it was carrying the entire assertion — the field could have been
    // renamed or deleted and this would still have passed.
    expect(ramped.capex.total).toBeGreaterThan(plain.capex.total);
    // More capital for the same earnings is a lower development yield. If this ever
    // stops being true the overlap has stopped reaching the commercial model.
    expect(ramped.developmentYieldPct!).toBeLessThan(plain.developmentYieldPct!);
  });
});

/*
 * Neutrality. The feature has to be invisible to every case that does not use it, or it
 * silently reprices work that is already in front of a lender.
 */
describe('a hall built to its load prices exactly as it did before capacity was an input', () => {
  it('has a mechanical factor of exactly one at and below full coverage', () => {
    for (const [L, A] of [[80, 20], [90, 10], [50, 50], [30, 20], [0, 0]]) {
      expect(
        mechanicalCapacityFactor(
          deliveryT(at(L, A).technical),
          DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT,
        ),
      ).toBe(1);
    }
  });

  it('never makes an undercovered hall cheaper', () => {
    // Buying less cooling than the hall needs is an error, not a saving. Written as a
    // symmetrical scaling this came out at 0.55 and took 45% off the mechanical plant.
    const full = buildCapex(at(80, 20)).mechanical;
    for (const [L, A] of [[50, 20], [10, 10], [0, 0]]) {
      expect(buildCapex(at(L, A)).mechanical).toBeCloseTo(full, 6);
    }
  });

  it('reconstructs the deployed split for a case that never had the input', () => {
    // A fixture or a saved model: loads entered, capacities never touched.
    const legacy = at(0, 0, (i) => {
      i.technical.dlcLoadKw = 36_000;
      i.technical.airLoadKw = 4_000;
    });
    const derived = withDerivedInputs(legacy).technical;
    // The deployed HEAT split, which is what these percentages are shares of: 36,000 kW
    // of liquid racks at 80% capture put 28,800 into the loop and leave 7,200 on air,
    // beside the 4,000 of air racks. It reconstructed 90/10 — the LOAD split — which
    // rebuilt a legacy case with 7.2 MW of air duty it had no plant for.
    expect(derived.liquidCapacityPct).toBeCloseTo(72, 9);
    expect(derived.airCapacityPct).toBeCloseTo(28, 9);
    // Which is a hall built exactly to its load: covered, no overlap, no uplift.
    const d = deliveryT(derived);
    expect(d.coversHall).toBe(true);
    expect(d.overlapPct).toBe(0);
    expect(mechanicalCapacityFactor(d, DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT)).toBe(1);
  });

  it('does not fill in the second capacity when the first has been entered', () => {
    // Half-entered must stay half-entered, or a partial specification reads as complete.
    const half = at(140, 0);
    const derived = withDerivedInputs(half).technical;
    expect(derived.liquidCapacityPct).toBe(140);
    expect(derived.airCapacityPct).toBe(0);
    expect(deliveryT(derived).coversHall).toBe(true);
  });
});

/*
 * The delivery share is the project's figure, from its bill of quantities. These hold it
 * to being an input rather than a constant with an input-shaped wrapper.
 */
describe('the delivery share of mechanical plant is a project input', () => {
  const withShare = (sharePct: number, liquid = 100, air = 60) => {
    const i = at(liquid, air);
    i.cost.mechanicalDeliverySharePct = sharePct;
    return i;
  };

  it('scales the overlap uplift with the entered share, linearly', () => {
    const base = buildCapex(withShare(0)).mechanical;
    // At a zero delivery share no part of the mechanical package is delivery, so an
    // overlap buys nothing extra — which is the right answer, not a degenerate one.
    expect(base).toBeCloseTo(buildCapex(at(80, 20)).mechanical, 6);
    for (const share of [20, 45, 80, 100]) {
      const factor = buildCapex(withShare(share)).mechanical / base;
      expect(factor).toBeCloseTo(1 + (share / 100) * 0.6, 9);
    }
  });

  it('reaches the whole mechanical rate at a share of 100', () => {
    // 60 points of overlap against a wholly-delivery package is a 60% uplift.
    expect(buildCapex(withShare(100)).mechanical / buildCapex(withShare(0)).mechanical).toBeCloseTo(1.6, 9);
  });

  it('ignores a share outside nought to a hundred rather than inverting the cost', () => {
    // A negative share would make an overlap reduce the cost of the plant it buys, and
    // above a hundred it is not a share of anything.
    expect(mechanicalCapacityFactor(deliveryT(at(100, 60).technical), -50)).toBe(1);
    expect(
      mechanicalCapacityFactor(deliveryT(at(100, 60).technical), 400),
    ).toBeCloseTo(1.6, 9);
  });

  it('cannot move a case with no overlap, whatever the share is set to', () => {
    // The neutrality guarantee has to survive the share becoming an input: a project
    // that does not use the capacity feature must price identically at any share.
    const flat = buildCapex(at(80, 20)).mechanical;
    for (const share of [0, 45, 100]) {
      const i = at(80, 20);
      i.cost.mechanicalDeliverySharePct = share;
      expect(buildCapex(i).mechanical).toBeCloseTo(flat, 6);
    }
  });

  it('seeds the share per technology from its own cost factor, never a round half', () => {
    // 45 is the calibration point the hall factors are decomposed at, not any hall's
    // share: an air hall is 42% delivery, direct-to-chip 59%, immersion 66%, and the
    // hybrid reference hall takes its own figure from its weighted factor. None is 50.
    const seeded = defaultInputs('dubai').cost.mechanicalDeliverySharePct;
    const reference = defaultInputs('dubai').technical;
    const expected = deliveryCostSharePct(
      coolingProfileFor(reference, resolveDeployment(reference)).mechanicalCostFactor,
    );
    expect(seeded).toBeCloseTo(expected, 1);
    expect(seeded).not.toBe(50);
    expect(seeded).not.toBe(DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT);
    expect(deliveryCostSharePct(COOLING['liquid-dlc'].mechanicalCostFactor)).toBeCloseTo(59.3, 1);
    expect(deliveryCostSharePct(COOLING.none.mechanicalCostFactor)).toBeCloseTo(42.1, 1);
  });
});

describe('the air-handler redundancy check, which used to be unable to fail', () => {
  it('fails where the air path is built under the air heat deployed on it', () => {
    // Unreachable while the handler count was derived from the load it served:
    // installed = required + 1 made one-down capacity at least the load for every
    // positive load. It means something now that the capacity is entered.
    expect(verdict(at(100, 2), 'air-handler-redundancy')).toBe('fail');
  });

  it('passes where the air path carries its load with a spare', () => {
    // Air capacity has to clear the air HEAT, which on the reference case's 40,000 kW of
    // liquid racks is 36% of the hall and not the 20% its air racks draw. At 20% this now
    // fails, correctly: the handlers would be one-down against a duty that includes every
    // liquid rack's residual.
    expect(verdict(at(64, 40), 'air-handler-redundancy')).toBe('pass');
    expect(verdict(at(64, 60), 'air-handler-redundancy')).toBe('pass');
  });
});

/*
 * The one conversion between the shares a person states (of the load) and the shares
 * the plant is sized on (of the heat). Both directions, and the round trip, against the
 * owner's case: 6.5 MW, 70% on liquid, 70% on air, at an 80% capture rate.
 */
describe('stated shares of the load against stored shares of heat', () => {
  it('turns 70/70 of the load into 56/84 of the heat, and back', () => {
    const heat = heatCapacityFromLoadShares(70, 70, 80);
    expect(heat.liquidCapacityPct).toBeCloseTo(56, 9);
    expect(heat.airCapacityPct).toBeCloseTo(84, 9);
    const back = loadSharesFromHeatCapacity(heat.liquidCapacityPct, heat.airCapacityPct, 80);
    expect(back.liquidLoadPct).toBeCloseTo(70, 9);
    expect(back.airLoadPct).toBeCloseTo(70, 9);
  });

  it('leaves the two statements equal with no liquid loop', () => {
    expect(heatCapacityFromLoadShares(0, 100, 0)).toEqual({ liquidCapacityPct: 0, airCapacityPct: 100 });
    expect(loadSharesFromHeatCapacity(0, 100, 0)).toEqual({ liquidLoadPct: 0, airLoadPct: 100 });
  });

  it('reads the reference case as an 80/20 hall', () => {
    const i = structuredClone(defaultInputs('dubai'));
    const d = solveCoolingDelivery(i.technical, resolveDeployment(i.technical));
    expect(d.liquidShareOfLoadPct).toBeCloseTo(80, 6);
    expect(d.airShareOfLoadPct).toBeCloseTo(20, 6);
    expect(d.liquidShareOfLoadPct + d.airShareOfLoadPct).toBeCloseTo(100, 6);
  });

  it('names where the capture rate came from', () => {
    const i = structuredClone(defaultInputs('dubai'));
    expect(captureBasis(i.technical)).toBe('the topology default, an estimate');
    i.technical.platformId = 'nvidia-gb200-nvl72';
    expect(captureBasis(i.technical)).toMatch(/^NVIDIA .* datasheet$/);
  });

  it('a stated capacity never becomes a negative air share', () => {
    const back = loadSharesFromHeatCapacity(80, 10, 80);
    expect(back.airLoadPct).toBe(0);
  });
});

/*
 * Owner rules of 2026-10-18 on what the overlap means and where free cooling applies.
 */
describe('the overlap is an operating range inside the halls, and free cooling follows the loop', () => {
  const hall = (coolingType: 'none' | 'hybrid' | 'liquid-dlc', region = 'dublin') => {
    const i = structuredClone(defaultInputs(region as never));
    i.technical.coolingType = coolingType;
    i.technical.dlcLoadKw = coolingType === 'none' ? 0 : coolingType === 'hybrid' ? 4550 : 6500;
    i.technical.airLoadKw = coolingType === 'liquid-dlc' ? 0 : coolingType === 'hybrid' ? 1950 : 6500;
    const heat = heatCapacityFromLoadShares(coolingType === 'none' ? 0 : 70, coolingType === 'liquid-dlc' ? 30 : coolingType === 'hybrid' ? 70 : 100, coolingType === 'none' ? 0 : 80);
    i.technical.liquidCapacityPct = heat.liquidCapacityPct;
    i.technical.airCapacityPct = heat.airCapacityPct;
    return withDerivedInputs(i);
  };

  it('says the range the overlap allows: liquid 30% to 70%, air 30% to 70%, always summing to the IT load', () => {
    const i = hall('hybrid');
    const check = runChecks(i, runModel(i)).find((c) => c.id === 'cooling-capacity-covers-hall')!;
    expect(check.value).toBe('IT load 6,500 kW · liquid up to 70% · air up to 70%');
    expect(check.detail).toContain('liquid anywhere from 30% to 70% of it and air from 30% to 70%, moved by hand');
    expect(check.detail).toContain('never extra load or extra rejection');
  });

  it('a strictly air-cooled facility rejects on compressors all year; a hybrid or liquid one has free cooling', () => {
    const air = runModel(hall('none')).architecture.thermal;
    expect(air.airFreeCooling.fraction).toBe(0);
    expect(air.airFreeCooling.mechanicalHours).toBe(8760);
    expect(air.indicativePue).toBeCloseTo(air.pueNoEconomiser, 9);
    const hybrid = runModel(hall('hybrid')).architecture.thermal;
    expect(hybrid.airFreeCooling.fraction).toBeGreaterThan(0.3);
    expect(hybrid.liquidFreeCooling.fraction).toBeGreaterThan(0.9);
    expect(hybrid.indicativePue).toBeLessThan(hybrid.pueNoEconomiser);
    const liquid = runModel(hall('liquid-dlc')).architecture.thermal;
    expect(liquid.liquidFreeCooling.fraction).toBeGreaterThan(0.9);
  });

  it('heat rejection is the IT load whatever the overlap', () => {
    const tight = hall('hybrid');
    const wide = structuredClone(tight);
    wide.technical.airCapacityPct = 100;
    expect(runModel(wide).architecture.coolingLoadTons).toBeCloseTo(runModel(tight).architecture.coolingLoadTons!, 9);
  });
});
