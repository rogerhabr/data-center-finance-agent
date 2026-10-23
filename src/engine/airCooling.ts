import type { CoolingDelivery } from './coolingDelivery.js';
import type { TechnicalInputs } from './types.js';

/**
 * The air side, which is two systems and not one.
 *
 * Air cooling in this model used to be a single population of peripheral handlers sized
 * to the air IT load. That is wrong in two directions at once, and both matter on exactly
 * the halls this model is built for:
 *
 *   1. The data hall and the electrical rooms are cooled by different plant against
 *      different loads. A hall is cooled by fan wall arrays sized to the air share of the
 *      IT load. The UPS and switchgear rooms are cooled by their own CRAHs sized to
 *      electrical losses — heat that is not IT load at all, that no amount of liquid
 *      cooling removes, and that this model did not previously count anywhere. A hall
 *      with every rack on direct-to-chip still needs the electrical rooms cooled.
 *   2. The air plant is sized to the air *delivery capacity*, not to today's air load.
 *      On a hall built for a liquid ramp those differ by design, and on an all-air hall
 *      the air capacity has to carry the whole requirement on its own.
 *
 * Keeping them in one solver rather than two is deliberate: the electrical room load is a
 * function of the IT load and the facility load, so splitting them would put the same
 * derivation in two places.
 */
export interface AirUnitBank {
  /** Duty the bank is sized against, kW. */
  dutyKw: number;
  /** Sensible capacity of one unit, kW. */
  unitSensibleKw: number;
  /** Sides the bank is split across. One for a single room. */
  sides: number;
  /** Units each side needs to carry its share of the duty. */
  unitsPerSideRequired: number;
  /** Those plus the redundant unit that side carries. */
  unitsPerSideInstalled: number;
  totalUnits: number;
  installedCapacityKw: number;
  /** What one side still carries with a unit down, kW. */
  capacityPerSideOneDownKw: number;
  /** Load one side actually has to carry, kW — which may be under the duty. */
  loadPerSideKw: number;
  /** True when a unit down still covers the load on that side. */
  holdsOneDown: boolean;
}

/**
 * Size a bank of air units to a duty, with one redundant unit per side.
 *
 * `dutyKw` is what the plant is bought for and `loadKw` is what it has to carry. They are
 * the same number on a hall built to its load and they are not on a hall built for a
 * ramp, which is the whole reason this takes both. Passing only the load is what made the
 * old redundancy check unable to fail: installed was always ceil(load/unit) + 1, so a
 * unit down always covered the load, whatever the inputs said.
 */
export function sizeAirBank(
  dutyKw: number,
  loadKw: number,
  unitSensibleKw: number,
  sides: number,
): AirUnitBank {
  const unit = Math.max(0, unitSensibleKw);
  const sideCount = Math.max(1, Math.round(sides));
  const duty = Math.max(0, dutyKw);
  const load = Math.max(0, loadKw);
  const loadPerSideKw = load / sideCount;

  /*
   * No unit duty entered: the bank is unsized, not populated with tiny units.
   *
   * This clamped the duty with `Math.max(1, unitSensibleKw)`, which turned an unanswered
   * field into a one-kilowatt unit. On a case with 2,875 kW of electrical room heat that
   * produced 2,876 imaginary CRAHs, and because there were units and they covered the
   * load, the redundancy check *passed*. A missing measurement had become a measurement,
   * and a flattering one. Reporting nothing installed against a live load is the honest
   * answer and it is the one the checks can see: `holdsOneDown` is false because nothing
   * is holding anything.
   */
  if (unit <= 0) {
    return {
      dutyKw: duty,
      unitSensibleKw: 0,
      sides: sideCount,
      unitsPerSideRequired: 0,
      unitsPerSideInstalled: 0,
      totalUnits: 0,
      installedCapacityKw: 0,
      capacityPerSideOneDownKw: 0,
      loadPerSideKw,
      holdsOneDown: load <= 0,
    };
  }

  if (duty <= 0 && load <= 0) {
    return {
      dutyKw: 0,
      unitSensibleKw: unit,
      sides: sideCount,
      unitsPerSideRequired: 0,
      unitsPerSideInstalled: 0,
      totalUnits: 0,
      installedCapacityKw: 0,
      capacityPerSideOneDownKw: 0,
      loadPerSideKw: 0,
      holdsOneDown: true,
    };
  }

  const unitsPerSideRequired = Math.ceil(duty / sideCount / unit);
  const unitsPerSideInstalled = unitsPerSideRequired + 1;
  const totalUnits = unitsPerSideInstalled * sideCount;
  const capacityPerSideOneDownKw = (unitsPerSideInstalled - 1) * unit;

  return {
    dutyKw: duty,
    unitSensibleKw: unit,
    sides: sideCount,
    unitsPerSideRequired,
    unitsPerSideInstalled,
    totalUnits,
    installedCapacityKw: totalUnits * unit,
    capacityPerSideOneDownKw,
    loadPerSideKw,
    holdsOneDown: capacityPerSideOneDownKw >= loadPerSideKw,
  };
}

export interface AirCoolingResult {
  /** Air share of the IT load, %. 100 on a hall with no liquid cooling at all. */
  airShareOfItPct: number;
  /** True when no rack sends heat to a liquid loop. */
  allAir: boolean;
  /** Air IT heat in the data hall today, kW. */
  dataHallAirLoadKw: number;
  /** Air delivery capacity the hall is built with, kW. */
  dataHallAirCapacityKw: number;
  /** Fan wall arrays serving the data hall. */
  fanWalls: AirUnitBank;

  /**
   * UPS conversion losses at the design load, kW. Null when the efficiency is not set.
   *
   * Null rather than a number, because an unanswered efficiency makes this unknown and not
   * zero — and because the alternative shipped a catastrophe. This was clamped with
   * `Math.max(1, upsEfficiencyPct)`, so an unset field read as a 1%-efficient UPS: one
   * drawing a hundred times its output. A 10 MW hall reported 990,000 kW of UPS loss, a
   * 1,000,000 kW rejection duty and 16,501 electrical room CRAHs, all with the confident
   * formatting of a real answer. The true figure at 96% is 417 kW.
   */
  upsLossKw: number | null;
  /**
   * Transformer, switchgear and distribution losses, kW. Null when the loss is not set.
   *
   * Zero is not a reading. There is no transformer that dissipates nothing, so an unset
   * field here means the loss has not been taken off the transformer schedule yet.
   */
  switchgearLossKw: number | null;
  /** The two together: the heat the electrical rooms have to reject, kW. Null if either is. */
  electricalRoomHeatKw: number | null;
  /** CRAHs serving the UPS and switchgear rooms. Null when the duty they carry is unknown. */
  electricalRoomCrahs: AirUnitBank | null;
  /** True when the electrical rooms are served by the central chilled water plant. */
  electricalRoomsOnCentralPlant: boolean;

  /**
   * Heat the central plant has to reject, kW.
   *
   * The IT cooling requirement plus the electrical room heat when those rooms are on the
   * central plant. It does not include the delivery overlap and never will: the overlap
   * buys delivery plant, and the heat in the building is what the building makes.
   *
   * Null only when the electrical rooms are on the central plant AND their heat is
   * unknown. On dedicated DX the electrical heat never enters this figure, so an unset
   * UPS efficiency leaves the central duty perfectly knowable — a distinction worth
   * keeping rather than nulling the whole thing on principle.
   */
  centralRejectionKw: number | null;
}

/**
 * The air side of a case: fan walls for the hall, CRAHs for the electrical rooms.
 *
 * `facilityLoadKw` is passed in rather than derived here because PUE is settled upstream
 * in the architecture, and deriving it twice is how two parts of a model come to quote
 * different consumption.
 */
export function solveAirCooling(
  t: TechnicalInputs,
  delivery: CoolingDelivery,
  facilityLoadKw: number,
): AirCoolingResult {
  /*
   * The HEATS the two plants carry, taken from the delivery solver.
   *
   * `t.airLoadKw` is the draw of the air racks and nothing else. Sizing the air plant
   * from it left out the liquid racks' own residual — power supplies, memory, network —
   * which on a direct-to-chip hall is ten to twenty percent of a much larger number than
   * the air racks themselves.
   */
  const dataHallAirLoadKw = Math.max(0, delivery.deployedAirKw);
  const liquidKw = Math.max(0, delivery.deployedLiquidKw);
  const totalItKw = dataHallAirLoadKw + liquidKw;
  const airShareOfItPct = totalItKw > 0 ? (dataHallAirLoadKw / totalItKw) * 100 : 0;

  /*
   * UPS loss from efficiency, taken on the load the UPS actually carries.
   *
   * The UPS supports the IT load, so its throughput is the IT load and its input is that
   * over its efficiency: loss = IT x (1/eff - 1). Not IT x (1 - eff), which is the
   * loss as a share of the *input* and understates the heat by a factor of eff — about
   * 4% on a 96% unit, which sounds small until it is the difference between sizing the
   * UPS room CRAHs right and sizing them 4% short.
   *
   * There is no clamp. `Math.max(1, t.upsEfficiencyPct)` stood here and turned an unset
   * field into a 1%-efficient UPS, which is not a conservative floor but a machine that
   * draws a hundred times what it delivers. It priced a 10 MW hall at 990,000 kW of loss
   * and 16,501 CRAHs. A clamp cannot rescue an unanswered question: the honest output is
   * that there is not one.
   */
  const upsEfficiencyUsable = t.upsEfficiencyPct > 0 && t.upsEfficiencyPct <= 100;
  const upsLossKw = upsEfficiencyUsable
    ? totalItKw * (1 / (t.upsEfficiencyPct / 100) - 1)
    : null;

  /*
   * Transformer, switchgear and distribution losses, taken on the facility load.
   *
   * On the facility load rather than the IT load because the switchgear carries
   * everything the site draws — the mechanical plant included — not just the racks.
   *
   * Unset is unknown, not zero, for the same reason as the UPS above: no transformer
   * dissipates nothing, so a zero here means the figure has not been taken off the
   * transformer schedule yet. It used to read as a lossless switchboard and quietly
   * understate every rejection duty on the project, with no advice flagging it.
   */
  const switchgearLossKw =
    t.switchgearLossPct > 0
      ? Math.max(0, facilityLoadKw) * (t.switchgearLossPct / 100)
      : null;
  // Unknown plus known is unknown. Summing through a null would report the half that
  // happens to be answered as if it were the whole electrical room load.
  const electricalRoomHeatKw =
    upsLossKw === null || switchgearLossKw === null ? null : upsLossKw + switchgearLossKw;

  const fanWalls = sizeAirBank(
    delivery.airCapacityKw,
    dataHallAirLoadKw,
    t.fanWallUnitKw,
    // Fan walls sit on two sides of the hall so a unit lost on one side is covered by
    // that side's spare rather than by borrowing air across a contained aisle.
    2,
  );

  /*
   * Electrical room CRAHs are sized to the duty and the load alike, because there is no
   * capacity overlap on this side: nobody builds spare UPS-room cooling against a ramp
   * that does not change the losses. The two arguments are the same figure, which keeps
   * the redundancy check meaningful without inventing a capacity input nobody would set.
   *
   * No duty, no bank. Sizing against an unknown heat load is what produced 16,501 CRAHs,
   * and sizing against zero would be just as wrong in the other direction — it would
   * report a hall needing no electrical room cooling at all.
   */
  const electricalRoomCrahs =
    electricalRoomHeatKw === null
      ? null
      : sizeAirBank(electricalRoomHeatKw, electricalRoomHeatKw, t.electricalRoomCrahKw, 1);

  const electricalRoomsOnCentralPlant = t.electricalRoomsOnCentralPlant;

  return {
    airShareOfItPct,
    allAir: liquidKw <= 0 && dataHallAirLoadKw > 0,
    dataHallAirLoadKw,
    dataHallAirCapacityKw: delivery.airCapacityKw,
    fanWalls,
    upsLossKw,
    switchgearLossKw,
    electricalRoomHeatKw,
    electricalRoomCrahs,
    electricalRoomsOnCentralPlant,
    // Only the central-plant case depends on the electrical room heat. On dedicated DX
    // that heat is rejected outside the chiller duty, so an unset UPS efficiency leaves
    // this figure fully knowable and it would be wrong to null it.
    centralRejectionKw: !electricalRoomsOnCentralPlant
      ? delivery.totalItCoolingKw
      : electricalRoomHeatKw === null
        ? null
        : delivery.totalItCoolingKw + electricalRoomHeatKw,
  };
}
