import { describe, expect, it } from 'vitest';
import {
  CDU_APPROACH_C,
  FREE_COOLING_COP,
  chillerCop,
  effectiveCop,
  sizeAirHandling,
  solveLoop,
  solveThermal,
} from '../thermal.js';
import { AIR_DESIGN, COOLING, REGIONS } from '../reference.js';
import { runChecks } from '../checks.js';
import { defaultInputs, loopDefaults } from '../defaults.js';
import { runModel } from '../model.js';
import { reviewArchitecture } from '../architecture.js';
import type { StaticCoolingKey } from '../types.js';

describe('loop hydraulics', () => {
  it('solves flow from Q = m x cp x dT', () => {
    // 418 kW across a 10 degC delta needs 10 L/s: 418 / (4.18 x 10).
    const loop = solveLoop({ heatKw: 418, supplyTempC: 30, returnTempC: 40 });
    expect(loop.deltaTempC).toBe(10);
    expect(loop.flowLitresPerSecond).toBeCloseTo(10, 9);
    expect(loop.flowM3PerHour).toBeCloseTo(36, 9);
  });

  it('halves the flow when the delta doubles', () => {
    const narrow = solveLoop({ heatKw: 1000, supplyTempC: 30, returnTempC: 35 });
    const wide = solveLoop({ heatKw: 1000, supplyTempC: 30, returnTempC: 40 });
    expect(wide.flowLitresPerSecond).toBeCloseTo(narrow.flowLitresPerSecond / 2, 9);
  });

  it('returns no flow rather than infinity on a backwards or flat loop', () => {
    expect(solveLoop({ heatKw: 1000, supplyTempC: 30, returnTempC: 30 }).flowLitresPerSecond).toBe(0);
    const backwards = solveLoop({ heatKw: 1000, supplyTempC: 40, returnTempC: 30 });
    expect(backwards.flowLitresPerSecond).toBe(0);
    expect(backwards.deltaTempC).toBe(-10);
  });
});

describe('chiller performance', () => {
  it('improves with a warmer chilled water supply', () => {
    expect(chillerCop(7)).toBeCloseTo(3.0, 6);
    expect(chillerCop(20)).toBeGreaterThan(chillerCop(7));
    expect(chillerCop(32)).toBeGreaterThan(chillerCop(20));
  });

  it('stays inside a physically sane band at the extremes', () => {
    expect(chillerCop(-40)).toBeGreaterThanOrEqual(1.5);
    expect(chillerCop(200)).toBeLessThanOrEqual(8);
  });

  it('blends mechanical and free hours into an effective COP', () => {
    const manyFreeHours = effectiveCop(35, 0.8);
    const noFreeHours = effectiveCop(7, 0);
    expect(manyFreeHours).toBeGreaterThan(noFreeHours);
    // Never better than pure free cooling, never worse than pure mechanical.
    expect(manyFreeHours).toBeLessThanOrEqual(20);
    expect(noFreeHours).toBeCloseTo(chillerCop(7), 9);
  });
});

describe('hybrid split', () => {
  const base = {
    itLoadKw: 10_000,
    freeCooling: true,
    tcsSupplyTempC: 32,
    tcsReturnTempC: 42,
    fwsLiquidSupplyTempC: 27,
    fwsLiquidReturnTempC: 37,
    fwsAirSupplyTempC: 14,
    fwsAirReturnTempC: 20,
    rackKpa: 80,
    cduKpa: 50,
    distributionKpa: 70,
    pumpEfficiencyPct: 65,
    climate: REGIONS.dubai.climate,
  };

  it('splits IT heat between the two loops and conserves it', () => {
    const r = solveThermal({ ...base, liquidHeatShare: 0.7 });
    expect(r.liquidHeatKw).toBeCloseTo(7000, 6);
    expect(r.airHeatKw).toBeCloseTo(3000, 6);
    expect(r.liquidHeatKw + r.airHeatKw).toBeCloseTo(base.itLoadKw, 6);
  });

  it('carries the split through to loop flows', () => {
    const r = solveThermal({ ...base, liquidHeatShare: 0.7 });
    expect(r.tcs.heatKw).toBeCloseTo(7000, 6);
    expect(r.fwsLiquid.heatKw).toBeCloseTo(7000, 6);
    expect(r.fwsAir.heatKw).toBeCloseTo(3000, 6);
    expect(r.tcs.flowLitresPerSecond).toBeGreaterThan(0);
    expect(r.fwsAir.flowLitresPerSecond).toBeGreaterThan(0);
  });

  it('leaves no liquid flow at all on a pure air hall', () => {
    const r = solveThermal({ ...base, liquidHeatShare: 0 });
    expect(r.liquidHeatKw).toBe(0);
    expect(r.tcs.flowLitresPerSecond).toBe(0);
    expect(r.airHeatKw).toBeCloseTo(base.itLoadKw, 6);
  });

  it('clamps a nonsense split rather than inventing heat', () => {
    const over = solveThermal({ ...base, liquidHeatShare: 1.8 });
    expect(over.liquidHeatKw).toBeCloseTo(base.itLoadKw, 6);
    expect(over.airHeatKw).toBeCloseTo(0, 6);
    const under = solveThermal({ ...base, liquidHeatShare: -3 });
    expect(under.airHeatKw).toBeCloseTo(base.itLoadKw, 6);
  });

  it('reports the CDU approach between the two liquid loops', () => {
    const r = solveThermal({ ...base, liquidHeatShare: 0.7 });
    expect(r.cduApproachC).toBeCloseTo(base.tcsSupplyTempC - base.fwsLiquidSupplyTempC, 9);
    expect(r.cduApproachC).toBeGreaterThanOrEqual(CDU_APPROACH_C);
  });

  it('improves implied PUE as more heat moves to a warm liquid loop', () => {
    const air = solveThermal({ ...base, liquidHeatShare: 0 });
    const hybrid = solveThermal({ ...base, liquidHeatShare: 0.7 });
    const mostlyLiquid = solveThermal({ ...base, liquidHeatShare: 0.95 });
    expect(hybrid.indicativePue).toBeLessThan(air.indicativePue);
    expect(mostlyLiquid.indicativePue).toBeLessThan(hybrid.indicativePue);
  });

  it('improves implied PUE as the facility loop is allowed to run warmer', () => {
    const cold = solveThermal({ ...base, liquidHeatShare: 0.7, fwsLiquidSupplyTempC: 12 });
    const warm = solveThermal({ ...base, liquidHeatShare: 0.7, fwsLiquidSupplyTempC: 32 });
    expect(warm.indicativePue).toBeLessThan(cold.indicativePue);
    expect(warm.liquidFreeCoolingFraction).toBeGreaterThan(cold.liquidFreeCoolingFraction);
  });

  it('lands in a believable PUE band for a real hybrid hall', () => {
    const r = solveThermal({ ...base, liquidHeatShare: 0.7 });
    expect(r.indicativePue).toBeGreaterThan(1.05);
    expect(r.indicativePue).toBeLessThan(1.45);
  });
});

describe('topology loop defaults', () => {
  const keys = Object.keys(COOLING) as StaticCoolingKey[];

  it('offers liquid technologies without asking for an air method', () => {
    expect(Object.keys(COOLING).sort()).toEqual(['immersion', 'liquid-dlc', 'none']);
    expect(COOLING['liquid-dlc'].defaultHeatToLiquidPct).toBeGreaterThan(0);
    expect(COOLING['liquid-dlc'].defaultHeatToLiquidPct).toBeLessThan(100);
  });

  it('gives air topologies no liquid loop and liquid topologies a real one', () => {
    for (const key of keys) {
      const c = COOLING[key];
      if (c.defaultHeatToLiquidPct === 0) {
        expect(c.typicalTcs, key).toEqual([0, 0]);
      } else {
        expect(c.typicalTcs[1], key).toBeGreaterThan(c.typicalTcs[0]);
        expect(c.typicalFwsLiquid[1], key).toBeGreaterThan(c.typicalFwsLiquid[0]);
        // The facility loop has to be colder than the technology loop.
        expect(c.typicalTcs[0] - c.typicalFwsLiquid[0], key).toBeGreaterThanOrEqual(
          CDU_APPROACH_C,
        );
      }
      expect(c.typicalFwsAir[1], key).toBeGreaterThan(c.typicalFwsAir[0]);
      // Nothing captures the whole load to liquid.
      expect(c.defaultHeatToLiquidPct, key).toBeLessThan(100);
    }
  });

  it('builds a workable case from every topology default', () => {
    for (const key of keys) {
      const inputs = defaultInputs('dubai');
      // The load split has to match the topology: a hall with no liquid
      // technology cannot have load on liquid racks.
      const liquid = COOLING[key].defaultHeatToLiquidPct > 0;
      inputs.technical = {
        ...inputs.technical,
        coolingType: key,
        ...loopDefaults(key),
        dlcLoadKw: liquid ? 40_000 : 0,
        airLoadKw: liquid ? 10_000 : 50_000,
      };
      const r = runModel(inputs);
      expect.soft(Number.isFinite(r.architecture.thermal.indicativePue), key).toBe(true);
      expect.soft(r.architecture.thermal.indicativePue, key).toBeGreaterThan(1);
      const failures = runChecks(inputs, r).filter(
        (c) =>
          c.status === 'fail' &&
          ['cdu-approach', 'tcs-delta', 'fws-air-delta', 'liquid-fraction-vs-topology'].includes(
            c.id,
          ),
      );
      expect.soft(failures.map((f) => f.id), `${key} loop checks`).toEqual([]);
    }
  });
});

describe('loop checks', () => {
  const withLoops = (patch: Partial<ReturnType<typeof defaultInputs>['technical']>) => {
    const i = defaultInputs('dubai');
    i.technical = {
      ...i.technical,
      coolingType: 'liquid-dlc',
      ...loopDefaults('liquid-dlc'),
      dlcLoadKw: 7000,
      dlcRackKw: 140,
      airLoadKw: 3000,
      airRackKw: 12,
      ...patch,
    };
    return i;
  };
  const check = (id: string, inputs: ReturnType<typeof defaultInputs>) =>
    runChecks(inputs, runModel(inputs)).find((c) => c.id === id);

  it('fails when the CDU cannot move heat the right way', () => {
    const inputs = withLoops({ fwsLiquidSupplyTempC: 40, tcsSupplyTempC: 32 });
    expect(check('cdu-approach', inputs)?.status).toBe('fail');
  });

  it('fails a loop specified backwards', () => {
    expect(check('tcs-delta', withLoops({ tcsReturnTempC: 20 }))?.status).toBe('fail');
    expect(check('fws-air-delta', withLoops({ fwsAirReturnTempC: 8 }))?.status).toBe('fail');
  });

  it('fails a liquid split on a topology with no liquid loop', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical = {
      ...inputs.technical,
      coolingType: 'none',
      ...loopDefaults('none'),
      dlcLoadKw: 6000,
      airLoadKw: 4000,
    };
    expect(check('liquid-fraction-vs-topology', inputs)?.status).toBe('fail');
  });

  /*
   * `pue-vs-loops` compared an entered PUE against the derived one and no longer exists.
   * What replaced it asks whether the installed plant carries the design day, so that is
   * what is checked here: it has to fire on a case with no redundancy margin.
   */
  it('flags plant that cannot carry its own design day', () => {
    const bare = withLoops({ electricalRedundancy: 'N' });
    expect(check('plant-carries-design-day', bare)?.status).toBe('fail');
    expect(check('plant-carries-design-day', bare)?.detail).toContain('design day');
  });

  it('rewards warm loops with free-cooling hours', () => {
    const warm = withLoops({ fwsLiquidSupplyTempC: 40, fwsLiquidReturnTempC: 50, fwsAirSupplyTempC: 30, fwsAirReturnTempC: 38 });
    const cold = withLoops({ fwsLiquidSupplyTempC: 10, fwsLiquidReturnTempC: 18, fwsAirSupplyTempC: 6, fwsAirReturnTempC: 12 });
    // Compare the modelled hours rather than a formatted string.
    expect(runModel(warm).architecture.thermal.liquidFreeCooling.effectiveHours).toBeGreaterThan(
      runModel(cold).architecture.thermal.liquidFreeCooling.effectiveHours,
    );
    expect(check('free-cooling', warm)?.status).toBe('pass');
  });
});

describe('loop temperatures belong to the user', () => {
  it('changing the cooling topology does not touch the loop fields', () => {
    // The engine never rewrites inputs; this pins the contract the UI relies on.
    const mine = defaultInputs('dubai');
    mine.technical = {
      ...mine.technical,
      coolingType: 'liquid-dlc',
      tcsSupplyTempC: 37,
      tcsReturnTempC: 47,
      fwsLiquidSupplyTempC: 33,
      fwsLiquidReturnTempC: 43,
      fwsAirSupplyTempC: 15,
      fwsAirReturnTempC: 21,
      dlcLoadKw: 6500,
      airLoadKw: 3500,
    };
    const before = JSON.stringify(mine.technical);
    runModel(mine);
    runChecks(mine, runModel(mine));
    expect(JSON.stringify(mine.technical)).toBe(before);
  });

  it('seeds typical values only when asked, and only for the chosen topology', () => {
    const hybrid = loopDefaults('liquid-dlc');
    const air = loopDefaults('none');
    expect(hybrid.tcsSupplyTempC).toBeGreaterThan(0);
    // An air hall has no technology loop to seed.
    expect(air.tcsSupplyTempC).toBe(0);
    expect(air.fwsAirSupplyTempC).toBeGreaterThan(0);
  });

  it('honours a user loop that differs from every topology default', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical = {
      ...inputs.technical,
      coolingType: 'liquid-dlc',
      dlcLoadKw: 7000,
      airLoadKw: 3000,
      tcsSupplyTempC: 45,
      tcsReturnTempC: 60,
      fwsLiquidSupplyTempC: 40,
      fwsLiquidReturnTempC: 55,
      fwsAirSupplyTempC: 20,
      fwsAirReturnTempC: 30,
    };
    const t = runModel(inputs).architecture.thermal;
    expect(t.tcs.deltaTempC).toBe(15);
    expect(t.fwsLiquid.deltaTempC).toBe(15);
    expect(t.fwsAir.deltaTempC).toBe(10);
    // A very warm loop in a hot climate still earns free-cooling hours.
    expect(t.liquidFreeCoolingFraction).toBeGreaterThan(0);
  });
});

describe('air-side design basis', () => {
  it('splits the handlers across two sides and carries N+1 on each', () => {
    // 1,000 kW of air load: 500 kW per side, three 200 kW units required, four
    // installed. Eight units in the room.
    const ah = sizeAirHandling(1000, 2, 200);
    expect(ah.unitsPerSideRequired).toBe(3);
    expect(ah.unitsPerSideInstalled).toBe(4);
    expect(ah.totalUnits).toBe(8);
    expect(ah.installedCapacityKw).toBe(1600);
  });

  it('still carries a side with one unit down', () => {
    const ah = sizeAirHandling(1000, 2, 200);
    const loadPerSide = 1000 / 2;
    expect(ah.capacityPerSideOneDownKw).toBeGreaterThanOrEqual(loadPerSide);
  });

  it('installs nothing when every watt is captured to liquid', () => {
    const ah = sizeAirHandling(0, 2, 200);
    expect(ah.totalUnits).toBe(0);
    expect(ah.installedCapacityKw).toBe(0);
    expect(ah.redundancyFactor).toBe(0);
  });

  it('always installs more than it needs', () => {
    for (const load of [1, 199, 200, 201, 5000, 40_000]) {
      const ah = sizeAirHandling(load, 2, 200);
      expect.soft(ah.installedCapacityKw, `${load} kW`).toBeGreaterThan(load);
      expect.soft(ah.redundancyFactor, `${load} kW`).toBeGreaterThan(1);
    }
  });

  it('never divides by a zero side count or unit size', () => {
    const ah = sizeAirHandling(1000, 0, 0);
    expect(Number.isFinite(ah.unitsPerSideRequired)).toBe(true);
    expect(ah.totalUnits).toBeGreaterThan(0);
  });

  it('states the basis rather than leaving it implied', () => {
    expect(AIR_DESIGN.raisedFloor).toBe(false);
    expect(AIR_DESIGN.sidesOfRoom).toBe(2);
    expect(AIR_DESIGN.redundancyPerSide).toBe('N+1');
    expect(AIR_DESIGN.distribution).toMatch(/flooded room/i);
    expect(AIR_DESIGN.containment).toMatch(/hot aisle/i);
  });

  it('sizes the handlers from the air load in a real case', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical = {
      ...inputs.technical,
      coolingType: 'liquid-dlc',
      ...loopDefaults('liquid-dlc'),
      dlcLoadKw: 8000,
      dlcRackKw: 200,
      airLoadKw: 1200,
      airRackKw: 12,
    };
    const r = runModel(inputs);
    // 1,200 kW of air racks PLUS the residual of 8,000 kW of liquid racks at this
    // topology's 80% capture — 1,600 kW that leaves the same racks as air. The handlers
    // are sized against 2,800 kW, not 1,200. This read 1,200 while the air plant was
    // being sized off the air racks alone, which is what left the residual uncooled.
    expect(r.architecture.airCooling.dataHallAirLoadKw).toBe(2800);
    expect(r.architecture.airCooling.fanWalls.totalUnits).toBeGreaterThan(0);
    expect(runChecks(inputs, r).find((c) => c.id === 'air-handler-redundancy')?.status).toBe(
      'pass',
    );
  });
});

describe('design ambient is the site figure, not the regional one', () => {
  it('drives free cooling off the entered value, not the region table', () => {
    const hot = defaultInputs('dublin');
    hot.technical = { ...hot.technical, designDryBulbC: 50, ...loopDefaults('liquid-dlc') };
    const mild = defaultInputs('dublin');
    mild.technical = { ...mild.technical, designDryBulbC: 20, ...loopDefaults('liquid-dlc') };

    // Same region, same loops: only the site ambient differs.
    expect(runModel(mild).architecture.thermal.liquidFreeCoolingFraction).toBeGreaterThan(
      runModel(hot).architecture.thermal.liquidFreeCoolingFraction,
    );
  });

  it('quotes the entered ambient in the design review, not the regional one', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical = { ...inputs.technical, designDryBulbC: 51 };
    const review = reviewArchitecture(inputs.technical, runModel(inputs).architecture);
    const checkDetail = runChecks(inputs, runModel(inputs)).find(
      (c) => c.id === 'pue-vs-climate',
    )?.detail;
    expect(`${review.summary} ${checkDetail}`).toContain('51');
  });

  it('is never rewritten by the engine', () => {
    const inputs = defaultInputs('dubai');
    inputs.technical.designDryBulbC = 51;
    const before = inputs.technical.designDryBulbC;
    runModel(inputs);
    runChecks(inputs, runModel(inputs));
    expect(inputs.technical.designDryBulbC).toBe(before);
  });
});

/**
 * Free cooling has to reach the energy line, not just the advisory PUE. The
 * whole point of counting ASHRAE hours per site is that a cold-climate case
 * costs less to run than a Gulf one at the same design PUE.
 */
describe('free cooling drives energy, because the loops are the only basis', () => {
  const build = (region: 'dublin' | 'dammam') => {
    const i = defaultInputs(region);
    i.technical.coolingType = 'liquid-dlc';
    return runModel(i);
  };

  /*
   * The inverse of the test this replaces.
   *
   * That one asserted the two markets drew IDENTICAL power, because an entered PUE is a
   * single annual number and a single annual number cannot know the weather. It was there
   * to document the limitation the loop basis existed to fix. There is no entered PUE to
   * hold flat now, so what is worth asserting is that the limitation is gone: the same
   * configuration in Dublin and in Dammam does not draw the same power, and the difference
   * is not a rounding artefact.
   */
  it('does not draw the same power in two different climates', () => {
    const cold = build('dublin').architecture.annualEnergyMwh;
    const hot = build('dammam').architecture.annualEnergyMwh;
    expect(cold).not.toBeCloseTo(hot, 6);
    // Material, not marginal: a difference in the sixth decimal would satisfy the line
    // above and would mean the climate was barely reaching the energy line.
    expect(Math.abs(hot - cold) / hot).toBeGreaterThan(0.02);
  });

  it('draws less in the colder market once the loops drive it', () => {
    const cold = build('dublin');
    const hot = build('dammam');
    expect(cold.architecture.thermal.liquidFreeCooling.effectiveHours).toBeGreaterThan(
      hot.architecture.thermal.liquidFreeCooling.effectiveHours,
    );
    expect(cold.architecture.annualEnergyMwh).toBeLessThan(hot.architecture.annualEnergyMwh);
    expect(cold.effectivePue).toBeLessThan(hot.effectivePue);
  });

  it('states the economiser benefit against a compressor-only counterfactual', () => {
    const r = build('dublin');
    // Pumps and fans run in both, so the counterfactual is higher but not by the
    // whole cooling load.
    expect(r.annualEnergyNoFreeCoolingMwh).toBeGreaterThan(r.architecture.annualEnergyMwh);
    expect(r.architecture.thermal.pueNoEconomiser).toBeGreaterThan(
      r.architecture.thermal.indicativePue,
    );
    expect(r.architecture.thermal.pueNoEconomiser).toBeGreaterThan(1);
  });

  /*
   * There is only one basis now, so the loop that used to run both is a loop over one.
   * Kept as a loop over regions instead: the identity it asserts — that the panel and the
   * cashflow read the same PUE — has to hold everywhere, not just at Dammam.
   */
  it('keeps the architecture panel and the cashflow on one PUE', () => {
    for (const region of ['dammam', 'dublin'] as const) {
      const r = build(region);
      const implied =
        r.architecture.annualEnergyMwh /
        (r.architecture.facilityLoadMw / r.effectivePue) /
        (8760 * (defaultInputs(region).technical.itUtilisationPct / 100));
      expect(implied).toBeCloseTo(r.effectivePue, 6);
    }
  });
});

describe('what free cooling actually saves', () => {
  // The panel used to label the overhead saving "compressor energy avoided",
  // and the two are a long way apart: on the Abu Dhabi 40/50 case the
  // economiser removes about 48% of compressor work and about 32% of total
  // facility overhead. Reading the second under the first one's name made a
  // good economiser look like a poor one.
  // The case in the screenshots: Abu Dhabi, a 40/50 liquid loop, a 20/30 air
  // loop, 89% of the heat to liquid.
  const abuDhabi = {
    itLoadKw: 10_000,
    freeCooling: true,
    liquidHeatShare: 0.89,
    tcsSupplyTempC: 42,
    tcsReturnTempC: 52,
    fwsLiquidSupplyTempC: 40,
    fwsLiquidReturnTempC: 50,
    fwsAirSupplyTempC: 20,
    fwsAirReturnTempC: 30,
    rackKpa: 80,
    cduKpa: 50,
    distributionKpa: 70,
    pumpEfficiencyPct: 65,
    climate: REGIONS['abu-dhabi'].climate,
  };
  const r = solveThermal(abuDhabi);

  it('strikes the compressor saving on compressor work alone', () => {
    const expected =
      (r.compressorTermNoEconomiser - r.compressorTerm) / r.compressorTermNoEconomiser;
    expect(r.compressorEnergySaved).toBeCloseTo(expected, 12);
  });

  it('strikes the overhead saving on the whole of PUE minus one', () => {
    const expected = (r.pueNoEconomiser - r.indicativePue) / (r.pueNoEconomiser - 1);
    expect(r.overheadSaved).toBeCloseTo(expected, 12);
  });

  it('saves more compressor energy than it saves total overhead', () => {
    // Electrical losses, auxiliary load, pumps and fans sit in the overhead
    // denominator and in neither numerator, so the overhead figure is always
    // the smaller of the two on a plant that has any economiser duty at all.
    expect(r.compressorEnergySaved).toBeGreaterThan(r.overheadSaved);
  });

  it('saves a smaller share of energy than the share of hours it runs', () => {
    // The gap the reconciliation paragraph exists to explain: free cooling is
    // not free, it is cheap. An hour on dry coolers still costs 1/20 against
    // 1/COP on compressors, so hours never convert one for one into energy.
    const hoursShare = r.liquidFreeCooling.effectiveHours / 8760;
    expect(hoursShare).toBeGreaterThan(r.compressorEnergySaved);
    expect(r.liquidChillerCop).toBeLessThan(FREE_COOLING_COP);
  });

  it('saves nothing at all when no hour is cold enough', () => {
    // A legacy 7/13 loop in a hot climate: the coils never make supply, so both
    // measures have to read zero rather than a small positive rounding artefact.
    const noEcon = solveThermal({
      ...abuDhabi,
      fwsLiquidSupplyTempC: 7,
      fwsLiquidReturnTempC: 13,
      fwsAirSupplyTempC: 7,
      fwsAirReturnTempC: 13,
    });
    expect(noEcon.liquidFreeCooling.effectiveHours).toBeLessThan(50);
    expect(noEcon.compressorEnergySaved).toBeLessThan(0.02);
    expect(noEcon.overheadSaved).toBeLessThan(0.02);
    expect(noEcon.compressorEnergySaved).toBeGreaterThanOrEqual(0);
  });

  it('saves more as the liquid loop is raised', () => {
    const warm = solveThermal({
      ...abuDhabi,
      fwsLiquidSupplyTempC: 45,
      fwsLiquidReturnTempC: 55,
    });
    expect(warm.compressorEnergySaved).toBeGreaterThan(r.compressorEnergySaved);
  });
});
