// An unanswered input must not come back as a number.
//
// `Math.max(1, t.upsEfficiencyPct)` stood in solveAirCooling and read an unset field as a
// 1%-efficient UPS — a machine drawing a hundred times what it delivers. A 10 MW hall
// reported 990,000 kW of UPS loss, a 1,000,000 kW central rejection duty and 16,501
// electrical room CRAHs, in the same formatting as a real answer. At a true 96% the loss
// is 417 kW, so the figure on screen was 2,374x the right one.
//
// Nothing in the suite caught it. Every fixture ran through defaultInputs(), which sets
// 96% and 1.2%, so the branch that fabricated the number was never entered by a test. The
// cases here enter it deliberately.
import { describe, expect, it } from 'vitest';
import { deriveArchitecture } from '../architecture.js';
import { adviseInputs } from '../advice.js';
import { runChecks } from '../checks.js';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import type { ModelInputs } from '../types.js';

function withInputs(mutate: (i: ModelInputs) => void): ModelInputs {
  const i = defaultInputs();
  i.technical.dlcLoadKw = 0;
  i.technical.airLoadKw = 10_000;
  i.technical.liquidCapacityPct = 0;
  i.technical.airCapacityPct = 100;
  i.technical.electricalRoomsOnCentralPlant = true;
  mutate(i);
  return i;
}

const air = (i: ModelInputs) =>
  deriveArchitecture(i.technical, i.energy.gridIntensityKgPerKwh).airCooling;

describe('an unset UPS efficiency', () => {
  it('makes the UPS loss unknown rather than a number', () => {
    expect(air(withInputs((i) => void (i.technical.upsEfficiencyPct = 0))).upsLossKw).toBeNull();
  });

  // The specific catastrophe, pinned by value. If any clamp ever returns, this is the
  // number it will produce on this case.
  it('never reports the 990,000 kW the clamp used to invent', () => {
    const a = air(withInputs((i) => void (i.technical.upsEfficiencyPct = 0)));
    expect(a.upsLossKw).not.toBe(990_000);
    expect(a.centralRejectionKw).not.toBe(1_000_000);
    expect(a.electricalRoomCrahs).toBeNull();
  });

  it('leaves the electrical room heat and the rejection duty unknown', () => {
    const a = air(withInputs((i) => void (i.technical.upsEfficiencyPct = 0)));
    expect(a.electricalRoomHeatKw).toBeNull();
    expect(a.centralRejectionKw).toBeNull();
  });

  // The distinction worth keeping: on dedicated DX the electrical heat never enters the
  // central duty, so an unset efficiency leaves that duty perfectly knowable.
  it('still states the central duty when the rooms are on dedicated DX', () => {
    const a = air(
      withInputs((i) => {
        i.technical.upsEfficiencyPct = 0;
        i.technical.electricalRoomsOnCentralPlant = false;
      }),
    );
    expect(a.upsLossKw).toBeNull();
    expect(a.centralRejectionKw).not.toBeNull();
    expect(a.centralRejectionKw).toBeGreaterThan(0);
  });

  it('computes the loss normally once an efficiency is given', () => {
    const a = air(withInputs((i) => void (i.technical.upsEfficiencyPct = 96)));
    // 10,000 x (1/0.96 - 1) = 416.67
    expect(a.upsLossKw).toBeCloseTo(416.67, 1);
  });

  it('refuses an efficiency above 100%, which is not a machine', () => {
    expect(air(withInputs((i) => void (i.technical.upsEfficiencyPct = 101))).upsLossKw).toBeNull();
  });
});

describe('an unset switchgear loss', () => {
  it('is unknown, not a lossless switchboard', () => {
    const a = air(withInputs((i) => void (i.technical.switchgearLossPct = 0)));
    expect(a.switchgearLossKw).toBeNull();
    expect(a.electricalRoomHeatKw).toBeNull();
  });

  it('carries a prompt telling the reader what to enter', () => {
    const i = withInputs((x) => void (x.technical.switchgearLossPct = 0));
    const found = adviseInputs(i).filter((a) => a.key === 'switchgearLossPct');
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].level).toBe('stop');
  });
});

describe('what the rest of the model does with an unknown duty', () => {
  const unset = withInputs((i) => void (i.technical.upsEfficiencyPct = 0));

  it('does not size or install cooling plant against it', () => {
    const r = runModel(unset);
    expect(r.architecture.coolingLoadTons).toBeNull();
    expect(r.architecture.installedCoolingTons).toBeNull();
  });

  // The failure that matters most. A check comparing null with null is satisfied by any
  // carelessly written equality, and would report a pass on a case nobody can price.
  it('fails the rejection check rather than passing it vacuously', () => {
    const r = runModel(unset);
    const checks = runChecks(unset, r);
    const rejection = checks.find((c) => c.id === 'heat-rejection-at-total-it');
    expect(rejection, 'the rejection check must still be reported').toBeDefined();
    expect(rejection?.status).toBe('fail');
    expect(rejection?.value).toContain('unknown');
  });

  it('fails the electrical room check and names the input that is missing', () => {
    const r = runModel(unset);
    const found = runChecks(unset, r).find((c) => c.id === 'electrical-room-cooling');
    expect(found?.status).toBe('fail');
    expect(found?.detail).toContain('UPS efficiency');
  });

  it('leaves the chiller line unpriced in the bill rather than free', () => {
    const r = runModel({ ...unset, cost: { ...unset.cost, costBasis: 'boq' } });
    const chillers = r.boq?.lines.find((l) => l.id === 'mech.chillers-pumps');
    expect(chillers, 'the chiller line must still appear in the bill').toBeDefined();
    expect(chillers?.total).toBeNull();
  });

  // Everything above is about a case nobody has filled in. A complete case must be
  // entirely unaffected, or the fix has broken the model to protect it.
  it('changes nothing on a case whose inputs are all set', () => {
    const complete = withInputs(() => {});
    const r = runModel(complete);
    expect(r.architecture.coolingLoadTons).not.toBeNull();
    expect(r.architecture.installedCoolingTons).not.toBeNull();
    const a = air(complete);
    expect(a.upsLossKw).toBeCloseTo(416.67, 1);
    expect(a.electricalRoomCrahs).not.toBeNull();
    const rejection = runChecks(complete, r).find((c) => c.id === 'heat-rejection-at-total-it');
    expect(rejection?.status).toBe('pass');
  });
});
