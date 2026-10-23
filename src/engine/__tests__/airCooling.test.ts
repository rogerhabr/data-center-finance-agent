import { describe, expect, it } from 'vitest';
import { present } from './present.js';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import { runChecks } from '../checks.js';
import { sizeAirBank } from '../airCooling.js';
import type { ModelInputs } from '../types.js';
import { improvePueInPlace, worsenPueInPlace } from '../../testing/pue.js';

const base = (edit: (i: ModelInputs) => void = () => {}): ModelInputs => {
  const i = structuredClone(defaultInputs('dubai'));
  edit(i);
  return i;
};

/** An all-air hall: no rack sends heat to a liquid loop. */
const allAir = (edit: (i: ModelInputs) => void = () => {}) =>
  base((i) => {
    i.technical.airLoadKw = i.technical.dlcLoadKw + i.technical.airLoadKw;
    i.technical.dlcLoadKw = 0;
    i.technical.liquidCapacityPct = 0;
    i.technical.airCapacityPct = 100;
    edit(i);
  });

const air = (i: ModelInputs) => runModel(i).architecture.airCooling;
const verdict = (i: ModelInputs, id: string) => {
  const r = runModel(i);
  return runChecks(i, r).find((c) => c.id === id)?.status ?? 'absent';
};

describe('a hall with no liquid cooling at all', () => {
  it('puts the whole IT load on air and says so', () => {
    const a = air(allAir());
    expect(a.allAir).toBe(true);
    expect(a.airShareOfItPct).toBeCloseTo(100, 9);
    expect(a.dataHallAirLoadKw).toBeCloseTo(50_000, 6);
  });

  it('needs the air path alone to cover the hall', () => {
    // 100% air and nothing liquid covers it exactly.
    expect(verdict(allAir(), 'cooling-capacity-covers-hall')).toBe('pass');
    // 80% air and no liquid cannot: there is no second path to make up the difference,
    // which is the case the coverage check exists for and the one an all-air hall is
    // most easily specified wrong in.
    expect(verdict(allAir((i) => void (i.technical.airCapacityPct = 80)), 'cooling-capacity-covers-hall')).toBe('fail');
  });

  it('sizes the fan walls for the whole load, not a fraction of it', () => {
    const mixed = air(base()).fanWalls.totalUnits;
    const whole = air(allAir()).fanWalls.totalUnits;
    expect(whole).toBeGreaterThan(mixed);
    // 50 MW over two sides at 250 kW a unit is 100 required a side, plus one spare.
    expect(air(allAir()).fanWalls.unitsPerSideRequired).toBe(100);
    expect(air(allAir()).fanWalls.unitsPerSideInstalled).toBe(101);
    expect(air(allAir()).fanWalls.totalUnits).toBe(202);
  });

  /*
   * This used to assert the two were IDENTICAL, on the grounds that electrical room heat
   * is not IT load. The grounds were right and the conclusion was an artefact: the
   * switchgear loss is taken on the FACILITY load, which includes the mechanical plant, so
   * it moves with the PUE. While PUE was a flat entered number both halls carried the same
   * facility load and the figures agreed to nine decimals. Derived, they do not — and they
   * should not, because an all-liquid hall runs a better PUE, draws less, and therefore
   * loses less in its transformers.
   *
   * What the test is for survives intact: liquid cooling does not make the electrical
   * rooms go away. So the assertions are that both are real, that they are the same order
   * of magnitude rather than scaled by the air share, and that the residual difference
   * points the way the physics says.
   */
  it('still cools the electrical rooms, which liquid cooling never touched anyway', () => {
    const allLiquid = base((i) => {
      i.technical.dlcLoadKw = i.technical.dlcLoadKw + i.technical.airLoadKw;
      i.technical.airLoadKw = 0;
      i.technical.liquidCapacityPct = 100;
      i.technical.airCapacityPct = 0;
    });
    const onAir = present(air(allAir()).electricalRoomHeatKw, 'all-air electrical room heat');
    const onLiquid = present(air(allLiquid).electricalRoomHeatKw, 'all-liquid electrical room heat');
    expect(onLiquid).toBeGreaterThan(0);
    // Within a few percent of each other: the load is still there in full, not reduced in
    // proportion to an air share that went from 100% to nothing.
    expect(Math.abs(onAir - onLiquid) / onAir).toBeLessThan(0.05);
    // And the better-cooled hall is the one that loses less, because it draws less.
    expect(onLiquid).toBeLessThan(onAir);
    expect(
      present(air(allLiquid).electricalRoomCrahs, 'all-liquid electrical room CRAHs').totalUnits,
    ).toBeGreaterThan(0);
  });
});

describe('a hall with the two paths overlapping', () => {
  it('sizes fan walls to the air capacity, not to the air load', () => {
    const plain = air(base()).fanWalls;
    const ramped = air(base((i) => void (i.technical.airCapacityPct = 60))).fanWalls;
    // The load has not moved; only the capacity has.
    expect(ramped.loadPerSideKw).toBeCloseTo(plain.loadPerSideKw, 6);
    expect(ramped.totalUnits).toBeGreaterThan(plain.totalUnits);
  });

  it('leaves the electrical rooms untouched by the overlap', () => {
    // The overlap is a data hall delivery decision. It changes no electrical loss, so it
    // must change neither the electrical room heat nor its CRAH count.
    const plain = air(base());
    const ramped = air(base((i) => {
      i.technical.liquidCapacityPct = 120;
      i.technical.airCapacityPct = 80;
    }));
    expect(present(ramped.electricalRoomHeatKw, 'ramped electrical room heat')).toBeCloseTo(
      present(plain.electricalRoomHeatKw, 'plain electrical room heat'),
      9,
    );
    expect(present(ramped.electricalRoomCrahs, 'ramped CRAHs').totalUnits).toBe(
      present(plain.electricalRoomCrahs, 'plain CRAHs').totalUnits,
    );
  });

  it('leaves the central rejection duty untouched by the overlap', () => {
    // The invariant, restated against the figure that now includes the electrical rooms.
    const duties = [
      [80, 20],
      [100, 60],
      [120, 80],
      [200, 200],
    ].map(([L, A]) =>
      air(base((i) => {
        i.technical.liquidCapacityPct = L;
        i.technical.airCapacityPct = A;
      })).centralRejectionKw,
    );
    for (const d of duties) {
      expect(present(d, 'central rejection duty')).toBeCloseTo(present(duties[0], 'first duty'), 6);
    }
  });
});

describe('the electrical rooms, whose load is not IT load', () => {
  it('takes the UPS loss on throughput, not on input', () => {
    // IT x (1/eff - 1), not IT x (1 - eff). The two differ by a factor of the efficiency
    // itself — about 4% on a 96% unit, which is the UPS room sized 4% short.
    const a = air(base((i) => void (i.technical.upsEfficiencyPct = 96)));
    expect(a.upsLossKw).toBeCloseTo(50_000 * (1 / 0.96 - 1), 6);
    expect(a.upsLossKw).not.toBeCloseTo(50_000 * (1 - 0.96), 1);
  });

  it('makes a worse UPS a bigger cooling problem', () => {
    const good = air(base((i) => void (i.technical.upsEfficiencyPct = 98)));
    const poor = air(base((i) => void (i.technical.upsEfficiencyPct = 92)));
    expect(present(poor.upsLossKw, 'poor UPS loss')).toBeGreaterThan(
      present(good.upsLossKw, 'good UPS loss'),
    );
    expect(present(poor.electricalRoomCrahs, 'poor CRAHs').totalUnits).toBeGreaterThan(
      present(good.electricalRoomCrahs, 'good CRAHs').totalUnits,
    );
  });

  it('takes switchgear loss on the facility load, not the IT load', () => {
    // The switchgear carries the mechanical plant too, so a worse PUE means more
    // switchgear loss at the same IT load.
    const tight = air(base((i) => { improvePueInPlace(i); }));
    const loose = air(base((i) => { worsenPueInPlace(i, 2); }));
    expect(present(loose.switchgearLossKw, 'loose switchgear loss')).toBeGreaterThan(
      present(tight.switchgearLossKw, 'tight switchgear loss'),
    );
    // And the UPS loss does not move, because the UPS carries only the IT load.
    expect(present(loose.upsLossKw, 'loose UPS loss')).toBeCloseTo(
      present(tight.upsLossKw, 'tight UPS loss'),
      6,
    );
  });

  it('puts the heat in the chiller duty only when the rooms are on the central plant', () => {
    const central = air(base((i) => void (i.technical.electricalRoomsOnCentralPlant = true)));
    const dx = air(base((i) => void (i.technical.electricalRoomsOnCentralPlant = false)));
    expect(present(central.centralRejectionKw, 'central rejection')).toBeCloseTo(
      50_000 + present(central.electricalRoomHeatKw, 'central electrical room heat'),
      6,
    );
    expect(present(dx.centralRejectionKw, 'DX rejection')).toBeCloseTo(50_000, 6);
    // Either way the rooms are cooled; what changes is what rejects it.
    expect(present(dx.electricalRoomCrahs, 'DX CRAHs').totalUnits).toBe(
      present(central.electricalRoomCrahs, 'central CRAHs').totalUnits,
    );
  });

  it('carries the duty through to the installed plant on screen', () => {
    const central = runModel(base((i) => void (i.technical.electricalRoomsOnCentralPlant = true)));
    const dx = runModel(base((i) => void (i.technical.electricalRoomsOnCentralPlant = false)));
    expect(
      present(central.architecture.installedCoolingTons, 'central installed tons'),
    ).toBeGreaterThan(present(dx.architecture.installedCoolingTons, 'DX installed tons'));
  });

  it('fails the check when the losses have no cooling against them', () => {
    expect(verdict(base((i) => void (i.technical.electricalRoomCrahKw = 0)), 'electrical-room-cooling')).toBe('fail');
    expect(verdict(base(), 'electrical-room-cooling')).toBe('pass');
  });
});

describe('sizing a bank of air units', () => {
  it('separates the duty it is bought for from the load it carries', () => {
    // Bought for 1,000, carrying 400, one side: four units plus a spare, and one down
    // still covers the load comfortably.
    const bank = sizeAirBank(1_000, 400, 250, 1);
    expect(bank.unitsPerSideRequired).toBe(4);
    expect(bank.unitsPerSideInstalled).toBe(5);
    expect(bank.holdsOneDown).toBe(true);
  });

  it('reports a bank built under its load as not holding one down', () => {
    // Bought for 200, carrying 1,000: one unit plus a spare, and one down leaves 250
    // against 1,000. This is the configuration the old model could not express.
    const bank = sizeAirBank(200, 1_000, 250, 1);
    expect(bank.capacityPerSideOneDownKw).toBe(250);
    expect(bank.loadPerSideKw).toBe(1_000);
    expect(bank.holdsOneDown).toBe(false);
  });

  it('splits across sides so a side covers its own share', () => {
    const one = sizeAirBank(1_000, 1_000, 250, 1);
    const two = sizeAirBank(1_000, 1_000, 250, 2);
    expect(one.unitsPerSideRequired).toBe(4);
    expect(two.unitsPerSideRequired).toBe(2);
    // Two sides carry a spare each, so splitting costs a unit and buys independence.
    expect(two.totalUnits).toBe(6);
    expect(one.totalUnits).toBe(5);
  });

  it('is empty rather than undefined on a case with no load and no duty', () => {
    const bank = sizeAirBank(0, 0, 250, 2);
    expect(bank.totalUnits).toBe(0);
    expect(bank.holdsOneDown).toBe(true);
  });

  it('reports nothing installed when no unit duty has been entered', () => {
    /*
     * The unit duty used to be clamped with Math.max(1, ...), which turned an unanswered
     * field into a one-kilowatt unit: 2,875 kW of electrical room heat produced 2,876
     * imaginary CRAHs, and because they covered the load the redundancy check passed. A
     * missing measurement had become a flattering measurement.
     */
    const bank = sizeAirBank(2_875, 2_875, 0, 1);
    expect(bank.totalUnits).toBe(0);
    expect(bank.installedCapacityKw).toBe(0);
    expect(bank.holdsOneDown).toBe(false);
    // And with no load either, nothing is wrong: nothing to cool, nothing installed.
    expect(sizeAirBank(0, 0, 0, 1).holdsOneDown).toBe(true);
  });
});
