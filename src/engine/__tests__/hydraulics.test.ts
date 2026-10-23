import { describe, expect, it } from 'vitest';
import { deriveArchitecture } from '../architecture.js';
import { defaultInputs } from '../defaults.js';
import { resolvePressureDrop, solveFlows, solveHydraulics, typicalPressureDropKpa } from '../thermal.js';
import type { ModelInputs, PressureBand } from '../types.js';

/**
 * TCS hydraulics.
 *
 * Loop temperatures fix the flow; pressure drops fix how hard it is to move.
 * Before these inputs existed the pump term was a flat 1.5% of liquid heat, so a
 * 600 kW rack on a long header run cost exactly what a 120 kW rack beside its CDU
 * did. These tests hold the physics rather than the numbers: watts are flow times
 * pressure, and nothing else.
 */

const base = defaultInputs('dubai');
const clone = (mutate: (i: ModelInputs) => void): ModelInputs => {
  const copy: ModelInputs = JSON.parse(JSON.stringify(base));
  mutate(copy);
  return copy;
};
const bands = (band: PressureBand) =>
  deriveArchitecture(
    clone((i) => {
      i.technical.rackPressureBand = band;
      i.technical.cduPressureBand = band;
      i.technical.tcsLoopPressureBand = band;
    }).technical,
    0.4,
  );

describe('pump power is flow times head', () => {
  it('solves a case that can be checked by hand', () => {
    // 100 l/s against 200 kPa is 0.1 m3/s x 200,000 Pa = 20 kW of hydraulic work.
    // At 50% wire to water the pumps draw 40 kW.
    const h = solveHydraulics({
      flowLitresPerSecond: 100,
      rackKpa: 100,
      cduKpa: 50,
      distributionKpa: 50,
      pumpEfficiencyPct: 50,
    });
    expect(h.totalHeadKpa).toBe(200);
    expect(h.hydraulicKw).toBeCloseTo(20, 9);
    expect(h.pumpElectricalKw).toBeCloseTo(40, 9);
  });

  it('converts head to metres of water the way a pump curve reads it', () => {
    const h = solveHydraulics({
      flowLitresPerSecond: 10,
      rackKpa: 98.0665,
      cduKpa: 0,
      distributionKpa: 0,
      pumpEfficiencyPct: 70,
    });
    expect(h.totalHeadMetres).toBeCloseTo(10, 6);
  });

  it('scales linearly in both flow and head', () => {
    const one = solveHydraulics({ flowLitresPerSecond: 50, rackKpa: 100, cduKpa: 0, distributionKpa: 0, pumpEfficiencyPct: 65 });
    const twiceFlow = solveHydraulics({ flowLitresPerSecond: 100, rackKpa: 100, cduKpa: 0, distributionKpa: 0, pumpEfficiencyPct: 65 });
    const twiceHead = solveHydraulics({ flowLitresPerSecond: 50, rackKpa: 200, cduKpa: 0, distributionKpa: 0, pumpEfficiencyPct: 65 });
    expect(twiceFlow.pumpElectricalKw).toBeCloseTo(one.pumpElectricalKw * 2, 9);
    expect(twiceHead.pumpElectricalKw).toBeCloseTo(one.pumpElectricalKw * 2, 9);
  });

  it('refuses to divide by an impossible efficiency', () => {
    for (const pumpEfficiencyPct of [0, -20, 1e-9]) {
      const h = solveHydraulics({
        flowLitresPerSecond: 100,
        rackKpa: 200,
        cduKpa: 0,
        distributionKpa: 0,
        pumpEfficiencyPct,
      });
      expect(Number.isFinite(h.pumpElectricalKw)).toBe(true);
      expect(h.pumpElectricalKw).toBeGreaterThan(0);
    }
  });

  it('treats a negative pressure drop as zero rather than a free pump', () => {
    const h = solveHydraulics({
      flowLitresPerSecond: 100,
      rackKpa: -500,
      cduKpa: 60,
      distributionKpa: 40,
      pumpEfficiencyPct: 65,
    });
    expect(h.totalHeadKpa).toBe(100);
  });

  it('draws nothing when there is no flow', () => {
    const h = solveHydraulics({ flowLitresPerSecond: 0, rackKpa: 300, cduKpa: 0, distributionKpa: 0, pumpEfficiencyPct: 65 });
    expect(h.pumpElectricalKw).toBe(0);
  });
});

describe('recommendations follow rack density', () => {
  it('gets more restrictive as the racks get denser', () => {
    for (const component of ['rack', 'cdu', 'distribution'] as const) {
      const light = typicalPressureDropKpa(component, 120);
      const dense = typicalPressureDropKpa(component, 600);
      expect(dense).toBeGreaterThan(light);
      expect(light).toBeGreaterThan(0);
    }
  });

  it('orders the bands low, typical, high', () => {
    const at = (band: PressureBand) => resolvePressureDrop(band, 0, 'rack', 200);
    expect(at('low')).toBeLessThan(at('typical'));
    expect(at('typical')).toBeLessThan(at('high'));
  });

  it('hands the field to the user on the custom band, and ignores it otherwise', () => {
    expect(resolvePressureDrop('custom', 275, 'rack', 200)).toBe(275);
    expect(resolvePressureDrop('typical', 275, 'rack', 200)).toBeCloseTo(
      typicalPressureDropKpa('rack', 200),
      9,
    );
    // A negative override is not a suction pump.
    expect(resolvePressureDrop('custom', -40, 'rack', 200)).toBe(0);
  });

  it('lands in the range a TCS loop actually runs at', () => {
    // Rack, CDU and distribution together, for densities in the deployed range.
    for (const rackKw of [120, 200, 230]) {
      const total = (['rack', 'cdu', 'distribution'] as const).reduce(
        (a, c) => a + typicalPressureDropKpa(c, rackKw),
        0,
      );
      expect(total).toBeGreaterThan(150);
      expect(total).toBeLessThan(350);
    }
  });
});

describe('the loop reaches PUE', () => {
  it('costs more PUE as the loop gets more restrictive', () => {
    const low = bands('low');
    const high = bands('high');
    expect(high.thermal.hydraulics.totalHeadKpa).toBeGreaterThan(
      low.thermal.hydraulics.totalHeadKpa,
    );
    expect(high.thermal.hydraulics.pumpElectricalKw).toBeGreaterThan(
      low.thermal.hydraulics.pumpElectricalKw,
    );
    // The whole point: this used to be a constant that no input could move.
    expect(high.thermal.indicativePue).toBeGreaterThan(low.thermal.indicativePue);
  });

  it('lands the pump draw where a liquid loop actually sits', () => {
    // Secondary pumping on a well-designed TCS loop is well under two percent of
    // the heat it carries. A figure outside that says the physics is wrong, not
    // that the design is unusual.
    const fraction = bands('typical').thermal.hydraulics.pumpFractionOfHeat;
    expect(fraction).toBeGreaterThan(0.003);
    expect(fraction).toBeLessThan(0.02);
  });

  it('moves with the loop delta, because the delta sets the flow', () => {
    // A wider delta carries the same heat with less water, so the pumps do less
    // work. That link did not exist while the pump term was a flat allowance.
    const narrow = deriveArchitecture(
      clone((i) => {
        i.technical.tcsSupplyTempC = 32;
        i.technical.tcsReturnTempC = 37;
      }).technical,
      0.4,
    );
    const wide = deriveArchitecture(
      clone((i) => {
        i.technical.tcsSupplyTempC = 32;
        i.technical.tcsReturnTempC = 47;
      }).technical,
      0.4,
    );
    expect(wide.thermal.tcs.flowLitresPerSecond).toBeLessThan(
      narrow.thermal.tcs.flowLitresPerSecond,
    );
    expect(wide.thermal.hydraulics.pumpElectricalKw).toBeLessThan(
      narrow.thermal.hydraulics.pumpElectricalKw,
    );
  });

  it('is dwarfed by the compressor term, as it should be', () => {
    // A sanity anchor. If pumping ever rivals the chillers, the head or the
    // efficiency is wrong by an order of magnitude.
    const a = bands('typical');
    expect(a.thermal.hydraulics.pumpElectricalKw).toBeLessThan(a.thermal.liquidHeatKw * 0.05);
  });
});

/**
 * Flow, expressed the four ways a design review asks for it. They are one number
 * in four costumes, so the tests that matter are the conversions closing and the
 * whole thing tracking the loop delta.
 */
describe('flow requirements', () => {
  it('converts between the four units without drift', () => {
    const f = solveFlows({
      liquidHeatKw: 1000,
      flowLitresPerSecond: 24,
      dlcRacks: 4,
      cduCapacityKw: 500,
      mechanicalRedundancyFactor: 1,
    });
    expect(f.totalM3PerHour).toBeCloseTo(24 * 3.6, 9);
    expect(f.litresPerMinutePerKw).toBeCloseTo((24 * 60) / 1000, 9);
    // Four racks share the flow and the heat equally.
    expect(f.perRackLitresPerMinute).toBeCloseTo((24 / 4) * 60, 9);
    expect(f.perRackHeatKw).toBeCloseTo(250, 9);
    // 1000 kW over 500 kW units is two on duty, each passing half the flow.
    expect(f.cduDutyCount).toBe(2);
    expect(f.perCduLitresPerSecond).toBeCloseTo(12, 9);
    expect(f.perCduM3PerHour).toBeCloseTo(12 * 3.6, 9);
  });

  it('lands on the rule of thumb a cold plate is quoted against', () => {
    // Water carries about 1.4 l/min per kW at a 10 degC delta, and half that at
    // 20 degC. If this drifts, the specific heat or the units are wrong.
    const a = deriveArchitecture(
      clone((i) => {
        i.technical.tcsSupplyTempC = 32;
        i.technical.tcsReturnTempC = 42;
      }).technical,
      0.4,
    );
    expect(a.flows.litresPerMinutePerKw).toBeGreaterThan(1.3);
    expect(a.flows.litresPerMinutePerKw).toBeLessThan(1.5);

    const wide = deriveArchitecture(
      clone((i) => {
        i.technical.tcsSupplyTempC = 32;
        i.technical.tcsReturnTempC = 52;
      }).technical,
      0.4,
    );
    expect(wide.flows.litresPerMinutePerKw).toBeCloseTo(a.flows.litresPerMinutePerKw / 2, 6);
  });

  it('adds a standby unit for redundancy without changing the duty flow', () => {
    const n = deriveArchitecture(
      clone((i) => (i.technical.mechanicalRedundancy = 'N')).technical,
      0.4,
    );
    const nPlus1 = deriveArchitecture(
      clone((i) => (i.technical.mechanicalRedundancy = '2N')).technical,
      0.4,
    );
    expect(nPlus1.flows.cduInstalledCount).toBeGreaterThan(n.flows.cduInstalledCount);
    // The duty units still pass the same water; redundancy buys spares.
    expect(nPlus1.flows.cduDutyCount).toBe(n.flows.cduDutyCount);
    expect(nPlus1.flows.perCduM3PerHour).toBeCloseTo(n.flows.perCduM3PerHour, 9);
  });

  it('asks for a CDU duty rather than inventing a count', () => {
    const f = solveFlows({
      liquidHeatKw: 1000,
      flowLitresPerSecond: 24,
      dlcRacks: 4,
      cduCapacityKw: 0,
      mechanicalRedundancyFactor: 1.5,
    });
    expect(f.cduDutyCount).toBe(0);
    expect(f.cduInstalledCount).toBe(0);
    expect(f.perCduM3PerHour).toBe(0);
    // Everything that does not depend on a CDU still resolves.
    expect(f.perRackLitresPerMinute).toBeGreaterThan(0);
  });

  it('survives a hall with no racks and no heat', () => {
    const f = solveFlows({
      liquidHeatKw: 0,
      flowLitresPerSecond: 0,
      dlcRacks: 0,
      cduCapacityKw: 1300,
      mechanicalRedundancyFactor: 1,
    });
    for (const value of Object.values(f)) expect(Number.isFinite(value)).toBe(true);
    expect(f.perRackHeatKw).toBe(0);
    expect(f.litresPerMinutePerKw).toBe(0);
  });

  it('reconciles per-rack and per-CDU flow back to the loop', () => {
    const a = deriveArchitecture(base.technical, 0.4);
    expect(a.flows.perRackLitresPerMinute * a.deployment.dlcRacks).toBeCloseTo(
      a.flows.totalLitresPerSecond * 60,
      6,
    );
    expect(a.flows.perCduLitresPerSecond * a.flows.cduDutyCount).toBeCloseTo(
      a.flows.totalLitresPerSecond,
      6,
    );
  });
});
