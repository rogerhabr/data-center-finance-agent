import { exitModelYearUncapped } from './exit.js';
import { AIR_COOLING_DESIGN, COOLING_FIELD_LABEL, REGIONS } from './reference.js';
import { DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT } from './coolingDelivery.js';
import { resolveDeployment } from './deployment.js';
import { designDayC } from './climate.js';
import type { ModelInputs } from './types.js';
import { coolingProfileFor, hybridProfile } from './coolingProfile.js';
import { leaseExpiryDates, termToCoverYear } from './leaseExpiry.js';

/**
 * Input-level advice. Every rule here exists because a value in that state
 * produces an output that is either impossible or silently misleading — a
 * stabilised occupancy of zero makes every return n/a however good the price,
 * and a soft cost of 1,500,000 produces an arithmetically perfect answer that is
 * wrong by five orders of magnitude.
 *
 * Nothing here blocks. `stop` means the model cannot produce a meaningful answer
 * until it is dealt with; `check` means the value is legal but sits outside what
 * the market normally shows. Both carry a recommended value the user can take in
 * one click or ignore entirely — an override is a design decision, not an error.
 */

export type AdviceLevel = 'stop' | 'check';
export type AdviceSection = keyof ModelInputs;

export interface Advice {
  section: AdviceSection;
  key: string;
  /** Field label as it appears on screen. */
  label: string;
  level: AdviceLevel;
  /** One line: what is wrong and what it does to the output. */
  message: string;
  /**
   * The value to offer. Absent when the fix is not a number — picking a cooling
   * technology, for instance. Offering "Use 0" for a rack density because the
   * selected topology has no liquid ceiling is worse than offering nothing.
   */
  recommended?: number;
  /** Where the recommendation comes from. */
  basis: string;
}

/** Advice attached to one field, or nothing. */
export function adviceFor(
  list: Advice[],
  section: AdviceSection,
  key: string,
): Advice | undefined {
  return list.find((a) => a.section === section && a.key === key);
}

/*
 * PLAUSIBILITY BANDS FOR RATES, AND WHERE THE NUMBERS COME FROM.
 *
 * Driving a conversation on 30 Dec 2026 answered 999,999 dollars per kW-month to the contract
 * price - roughly six thousand times the Dubai reference - and 999,999 per MW to two cost rates,
 * and nothing in this file objected. The null and zero cases were guarded; above was open. Since
 * the agent now voices any advice flag on a field it writes, an unbanded rate is a figure the
 * model accepts silently and then reports progress on.
 *
 * The thresholds are RELATIVE to the reference each field already carries, never invented
 * absolutes, and they mirror the two-tier shape `regionalCostIndex` has used all along: one band
 * that asks, and one that says the figure is a decimal point rather than a position.
 *
 * They are a judgement, and the comment says so rather than implying measurement. 0.4x to 3x is
 * wide on purpose - a dense liquid-cooled AI hall is not generic colocation and a base rate is
 * entered before the regional index multiplies it, so a genuine case can sit well off the
 * reference. What 3x will not survive is a per-kW figure in a per-MW field or a misplaced
 * decimal, which is the class these catch. At ten times, no specification explains it.
 *
 * They ask; they do not refuse. A rate with a term sheet behind it is stated once and kept.
 */
const RATE_LOW = 0.4;
const RATE_HIGH = 3;
const DECIMAL_SLIP = 10;

export function adviseInputs(inputs: ModelInputs): Advice[] {
  const { technical: t, cost: c, commercial: k, energy: e, opex: o, finance: f } = inputs;
  const region = REGIONS[t.region];
  const cooling = coolingProfileFor(t, resolveDeployment(t));
  const out: Advice[] = [];
  const add = (a: Advice) => out.push(a);

  // ------------------------------------------------------------- architecture
  const totalKw = t.dlcLoadKw + t.airLoadKw;
  /*
   * The heats, for every warning about a cooling PATH.
   *
   * The capacity percentages are shares of the hall's cooling requirement, so what they
   * have to cover is the heat each plant carries — not the draw of the racks on that side.
   * They differ by the liquid racks' air residual, and comparing a capacity against a draw
   * told a hall its air path was adequate while that residual had nowhere to go.
   */
  const deployed = resolveDeployment(t);
  if (totalKw <= 0) {
    add({
      section: 'technical', key: 'dlcLoadKw', label: 'DLC racks — total load', level: 'stop',
      message: 'With no IT load the model has nothing to size, cost or earn from. Loads are in kW: a 10 MW hall is 9,000 here and 1,000 on the air side.',
      recommended: 9_000, basis: 'a 10 MW pilot split 90/10 liquid to air',
    });
  }
  /*
   * Cooling delivery capacity. Only advised once there is a load to be a share of,
   * because the percentages are struck on the total IT cooling requirement and an
   * empty case has none.
   */
  if (totalKw > 0) {
    const deliveryPct = Math.max(0, t.liquidCapacityPct) + Math.max(0, t.airCapacityPct);
    /*
     * The shortfall on each path, in points of the hall's requirement. A total under 100%
     * always means at least one path is short — if both covered their own heat the total
     * would be at least 100 — so the stop goes on the SHORT path and recommends that
     * path's share. It used to sit on the liquid field regardless and recommend the
     * liquid share, which on a hall whose liquid path already covered its heat exactly
     * recommended the value the field already held: a "stop" that could not be cleared.
     */
    const liquidSharePct = (deployed.liquidHeatKw / totalKw) * 100;
    const airSharePct = (deployed.airHeatKw / totalKw) * 100;
    const liquidShort = Math.max(0, liquidSharePct - Math.max(0, t.liquidCapacityPct));
    const airShort = Math.max(0, airSharePct - Math.max(0, t.airCapacityPct));
    let stopOn: 'liquidCapacityPct' | 'airCapacityPct' | null = null;
    if (deliveryPct < 100) {
      stopOn = airShort > liquidShort ? 'airCapacityPct' : 'liquidCapacityPct';
      const onAir = stopOn === 'airCapacityPct';
      add({
        section: 'technical', key: stopOn, label: onAir ? 'Air cooling capacity' : 'Liquid cooling capacity', level: 'stop',
        message: `Liquid and air delivery capacity total ${deliveryPct.toFixed(0)}% of the hall's cooling requirement, so ${(100 - deliveryPct).toFixed(0)}% of the load has nothing to cool it. The ${onAir ? 'air' : 'liquid'} path is the one built short of its heat. Each is a share of the total IT cooling requirement, and the two together may exceed 100% — that overlap is what lets liquid ramp up and air ramp down as racks deploy.`,
        recommended: Math.round(onAir ? airSharePct : liquidSharePct),
        basis: onAir
          ? 'the deployed air heat share, residual included, which covers that path exactly once'
          : 'the deployed liquid heat share, which covers that path exactly once with no ramp headroom',
      });
    }
    // Capacity on the wrong path does not help, so the split is advised separately
    // from the total. A hall can cover 100% and still starve one of its loops. The path
    // already carrying the stop is not told twice.
    if (stopOn !== 'liquidCapacityPct' && Math.max(0, t.liquidCapacityPct) * totalKw < deployed.liquidHeatKw * 100) {
      add({
        section: 'technical', key: 'liquidCapacityPct', label: 'Liquid cooling capacity', level: 'check',
        message: `The liquid path is built below the ${Math.round(deployed.liquidHeatKw).toLocaleString()} kW its cold plates already make. Air capacity cannot cool a cold plate, so the total covering the hall does not rescue this.`,
        recommended: Math.round((deployed.liquidHeatKw / totalKw) * 100),
        basis: 'the liquid heat already deployed',
      });
    }
    if (stopOn !== 'airCapacityPct' && Math.max(0, t.airCapacityPct) * totalKw < deployed.airHeatKw * 100) {
      add({
        section: 'technical', key: 'airCapacityPct', label: 'Air cooling capacity', level: 'check',
        message: `The air path is built below the ${Math.round(deployed.airHeatKw).toLocaleString()} kW it has to reject — the air racks plus the share of every liquid rack that still breathes. The air side is small but it is not optional.`,
        recommended: Math.round((deployed.airHeatKw / totalKw) * 100),
        basis: 'the air heat already deployed, residual included',
      });
    }
  }
  /*
   * An overlap bought for nothing.
   *
   * The delivery share is zero on a case nobody has filled in, and zero makes the
   * mechanical uplift zero however much overlap is entered — so a hall built to 160%
   * would carry 160% of the delivery plant and none of its cost, which overstates the
   * return. The model will not assume a share on the user's behalf, so it asks for one
   * the moment there is an overlap to price.
   */
  {
    const overlapPct = Math.max(
      0,
      Math.max(0, t.liquidCapacityPct) + Math.max(0, t.airCapacityPct) - 100,
    );
    if (totalKw > 0 && overlapPct > 0 && c.mechanicalDeliverySharePct <= 0) {
      add({
        section: 'cost', key: 'mechanicalDeliverySharePct', label: 'Mechanical — delivery share', level: 'check',
        message: `There are ${overlapPct.toFixed(0)} points of cooling capacity overlap and no delivery share to price them against, so the extra CDUs and air handlers are costing nothing. Enter the share of your mechanical rate that is cooling delivery rather than heat rejection — from the bill of quantities, where the two packages are priced separately.`,
        recommended: DEFAULT_MECHANICAL_DELIVERY_SHARE_PCT,
        basis: 'an estimate, labelled as one, until the BOQ replaces it',
      });
    }
  }
  /*
   * The air side. Only once there is an air load or an electrical load to cool, since an
   * empty case has neither and a blank model should not be covered in prompts.
   */
  if (totalKw > 0) {
    if (Math.max(0, t.airLoadKw) > 0 && t.fanWallUnitKw <= 0) {
      add({
        section: 'technical', key: 'fanWallUnitKw', label: 'Fan wall unit — sensible duty', level: 'stop',
        message: `There are ${Math.round(t.airLoadKw).toLocaleString()} kW of air-cooled racks and no fan wall duty to size the hall's air plant from, so the model cannot count fan walls and will not invent a unit size. Take it from a vendor selection at your supply and return air temperatures.`,
        recommended: AIR_COOLING_DESIGN.fanWallUnitKw,
        basis: 'an ordinary fan wall unit duty, labelled as an estimate',
      });
    }
    // UPS efficiency drives a load that exists on every case, liquid or air, so it is
    // asked for whenever there is any IT load at all.
    if (t.upsEfficiencyPct <= 0) {
      add({
        section: 'technical', key: 'upsEfficiencyPct', label: 'UPS efficiency', level: 'stop',
        message: 'Without a UPS efficiency the model cannot work out the heat the UPS rooms reject, which is produced whatever the racks are cooled by. Take it from the vendor efficiency curve at your design load factor, not the nameplate figure at full load.',
        recommended: AIR_COOLING_DESIGN.upsEfficiencyPct,
        basis: 'mid-nineties for a modern double-conversion unit, labelled as an estimate',
      });
    }
    /*
     * The switchgear loss had no advice at all, which is how it came to be the quieter
     * half of the same defect: an unset field read as a lossless switchboard and
     * understated every rejection duty on the project with nothing flagging it. It is
     * now null in the engine, so it needs a prompt telling the reader what to enter.
     */
    if (t.switchgearLossPct <= 0) {
      add({
        section: 'technical', key: 'switchgearLossPct', label: 'Switchgear and distribution loss', level: 'stop',
        message: 'Without a switchgear and distribution loss the model cannot work out the electrical room heat, which is unknown rather than zero — no transformer dissipates nothing. Take the no-load and load losses off the transformer schedule and apply them at your loading.',
        recommended: AIR_COOLING_DESIGN.switchgearLossPct,
        basis: 'a cast-resin transformer at the loading this model assumes — an estimate, not a selection',
      });
    }
    if (t.upsEfficiencyPct >= 100) {
      add({
        section: 'technical', key: 'upsEfficiencyPct', label: 'UPS efficiency', level: 'check',
        message: 'A UPS at 100% efficiency dissipates nothing, which no equipment does. The UPS rooms then carry no cooling load and the rejection duty is understated by the losses.',
        recommended: AIR_COOLING_DESIGN.upsEfficiencyPct,
        basis: 'a physically achievable efficiency',
      });
    }
    // The electrical room heat is computed from the losses above; if it exists and there
    // is no CRAH duty, that heat is being produced and rejected by nothing.
    const upsEff = Math.min(100, Math.max(1, t.upsEfficiencyPct)) / 100;
    const elecHeatKw = totalKw * (1 / upsEff - 1);
    if (t.upsEfficiencyPct > 0 && elecHeatKw > 0 && t.electricalRoomCrahKw <= 0) {
      add({
        section: 'technical', key: 'electricalRoomCrahKw', label: 'Electrical room CRAH — sensible duty', level: 'stop',
        message: `There are at least ${Math.round(elecHeatKw).toLocaleString()} kW of UPS loss and no CRAH duty to cool the electrical rooms with. That heat is produced by the electrical topology whatever the racks are cooled by, so it cannot be left uncooled.`,
        recommended: AIR_COOLING_DESIGN.electricalRoomCrahKw,
        basis: 'an ordinary downflow CRAH for an electrical room, labelled as an estimate',
      });
    }
  }
  if (t.dlcLoadKw > 0 && t.dlcRackKw <= 0) {
    add({
      section: 'technical', key: 'dlcRackKw', label: 'DLC rack density', level: 'stop',
      message: 'Without a rack density the liquid load cannot be turned into a rack count or a white-space area.',
      recommended: 140, basis: 'AMD Helios MI455X / NVIDIA GB300 class',
    });
  }
  // A liquid load with no liquid technology selected is a mismatch in the
  // topology, not in the density. The ceiling for "air only" is zero, so testing
  // the density against it produced advice to set the density to zero — which
  // would delete the rack count rather than fix anything.
  if (t.dlcLoadKw > 0 && cooling.maxRackDensityKw <= 0) {
    add({
      section: 'technical', key: 'coolingType', label: COOLING_FIELD_LABEL, level: 'stop',
      message: `${(t.dlcLoadKw / 1000).toFixed(1)} MW is on liquid-cooled racks but the topology is "${cooling.label}", which captures no heat to water. Choose a liquid technology, or move that load to the air-cooled total.`,
      basis: 'the DLC load needs a liquid loop to reject into',
    });
  } else if (cooling.maxRackDensityKw > 0 && t.dlcRackKw > cooling.maxRackDensityKw) {
    add({
      section: 'technical', key: 'dlcRackKw', label: 'DLC rack density', level: 'check',
      message: `${cooling.label} tops out around ${cooling.maxRackDensityKw} kW per rack; above that the heat cannot be captured to water.`,
      recommended: cooling.maxRackDensityKw, basis: `${cooling.label} envelope`,
    });
  }
  /*
   * Air racks under a fixed liquid technology are priced, floored and watered at that
   * technology's whole-hall figures. Hybrid weights the three by the heat split; the
   * difference is quoted so the user can see what the choice is worth before making it.
   * "check", not "stop": a hall deliberately priced at the liquid figures as a
   * conservative case is a legitimate position, it just has to be a chosen one.
   *
   * Its own block, on purpose. The first cut put it in the density chain above, and a
   * hall with air racks AND a rack over the ceiling lost its density warning — two
   * advices on two different fields must not compete for one branch.
   */
  if (
    t.coolingType !== 'hybrid' &&
    cooling.defaultHeatToLiquidPct > 0 &&
    t.dlcLoadKw > 0 &&
    t.airLoadKw > 0
  ) {
    const weighted = hybridProfile(deployed.liquidHeatKw / totalKw, t.dlcLoadKw / totalKw);
    add({
      section: 'technical', key: 'coolingType', label: COOLING_FIELD_LABEL, level: 'check',
      message: `${(t.airLoadKw / 1000).toFixed(1)} MW of air-cooled racks are priced at ${cooling.label}'s whole-hall figures (mechanical cost factor ${cooling.mechanicalCostFactor.toFixed(2)}, PUE floor ${cooling.pueFloor.toFixed(2)}). Hybrid weights them by the heat split: factor ${weighted.mechanicalCostFactor.toFixed(3)}, floor ${weighted.pueFloor.toFixed(3)}.`,
      basis: 'the entered loads, through the capture rate',
    });
  } else if (t.coolingType === 'hybrid' && t.dlcLoadKw <= 0 && t.airLoadKw > 0) {
    add({
      section: 'technical', key: 'coolingType', label: COOLING_FIELD_LABEL, level: 'check',
      message: 'Hybrid means air and liquid racks together. With nothing on liquid racks this is an air-cooled facility, not a hybrid one: choose "None — all heat to air".',
      basis: 'no liquid load to weight by',
    });
  } else if (t.coolingType === 'hybrid' && t.airLoadKw <= 0 && t.dlcLoadKw > 0) {
    // The mirror case (owner, 2026-10-16): with no air racks there is no hybrid.
    add({
      section: 'technical', key: 'coolingType', label: COOLING_FIELD_LABEL, level: 'check',
      message: 'Hybrid means air and liquid racks together. With every rack on liquid cooling this is a liquid-cooled facility, not a hybrid one: choose "Liquid cooling — cold plate (DLC)".',
      basis: 'no air racks',
    });
  }
  if (t.airLoadKw > 0 && t.airRackKw <= 0) {
    add({
      section: 'technical', key: 'airRackKw', label: 'Air rack density', level: 'stop',
      message: 'Air racks need a density before they can be counted.',
      recommended: 12, basis: 'a starting figure for network, storage and management racks; your own layout decides it',
    });
  }
  if (t.horizonYears <= 0) {
    add({
      section: 'technical', key: 'horizonYears', label: 'Model horizon', level: 'stop',
      message: 'A horizon of zero means there are no periods to model, so every schedule and every return is empty.',
      recommended: 20, basis: 'a starting figure — the hold period is the owner\'s decision, not a market fact',
    });
  } else if (t.horizonYears < 5 || t.horizonYears > 40) {
    add({
      section: 'technical', key: 'horizonYears', label: 'Model horizon', level: 'check',
      message: 'Horizons under 5 or over 40 years rarely reflect how these assets are held, and short ones cut off the stabilised period entirely.',
      recommended: 20, basis: 'a starting figure — the hold period is the owner\'s decision',
    });
  }
  if (t.constructionMonths <= 0) {
    add({
      section: 'technical', key: 'constructionMonths', label: 'Construction duration per phase', level: 'stop',
      message: 'With zero construction duration no capex is drawn, so there is no debt, no equity and no return.',
      recommended: 24, basis: 'a starting figure for notice-to-proceed to COD; your programme decides it',
    });
  } else if (t.constructionMonths < 9 || t.constructionMonths > 48) {
    add({
      section: 'technical', key: 'constructionMonths', label: 'Construction duration per phase', level: 'check',
      message: 'Under 9 months is faster than a hyperscale shell normally builds; over 48 pushes interest during construction well above market.',
      recommended: 24, basis: 'a starting figure for a single-phase programme; your programme decides it',
    });
  }
  if (t.phases <= 0) {
    add({
      section: 'technical', key: 'phases', label: 'Delivery phases', level: 'stop',
      message: 'The build must have at least one phase.',
      recommended: 1, basis: 'single-phase delivery',
    });
  }
  /*
   * There is no PUE advice any more, and there is no PUE field to attach it to.
   *
   * Three entries lived here — zero PUE, below the topology floor, above the climate band
   * — each offering a `recommended` value to type into the Design PUE box. PUE is derived
   * from the loop temperatures and the climate now, so there is no box: recommending a
   * number for a field nobody can edit is advice that cannot be taken.
   *
   * The same three conditions are still tested, against the derived figure, as the
   * `pue-vs-topology` and `pue-vs-climate` checks. That is the right home for them: a
   * check reports on the case, and advice asks for an input.
   */
  if (t.itUtilisationPct <= 0) {
    add({
      section: 'technical', key: 'itUtilisationPct', label: 'Average IT utilisation', level: 'stop',
      message: 'At zero utilisation the halls draw no energy, so the entire operating cost base is understated.',
      recommended: 80, basis: 'a starting figure for average draw against contracted capacity; the tenant decides it',
    });
  } else if (t.itUtilisationPct > 100) {
    add({
      section: 'technical', key: 'itUtilisationPct', label: 'Average IT utilisation', level: 'check',
      message: 'Average draw cannot exceed contracted capacity for long without breaching the contract.',
      recommended: 85, basis: 'the highest sustained draw this model will accept without warning',
    });
  }
  if (t.designDryBulbC <= 0 || t.designDryBulbC > 60) {
    add({
      section: 'technical', key: 'designDryBulbC', label: 'Design ambient dry-bulb', level: 'check',
      message: 'Design ambient drives free-cooling hours and chiller sizing; outside 0–60 °C it is almost certainly a typing slip.',
      recommended: designDayC(region.climate),
      basis: `${region.label} ASHRAE 0.4% cooling dry bulb`,
    });
  }

  // ---------------------------------------------------------------- cost basis
  const directRates: Array<[string, number | null, number, string]> = [
    ['shellUsdPerMw', c.shellUsdPerMw, 2_100_000, 'Shell and civil'],
    ['electricalUsdPerMw', c.electricalUsdPerMw, 3_940_000, 'Electrical plant'],
    ['mechanicalUsdPerMw', c.mechanicalUsdPerMw, 3_100_000, 'Mechanical plant'],
    ['fitOutUsdPerMw', c.fitOutUsdPerMw, 850_000, 'Fit-out and commissioning'],
  ];
  for (const [key, value, reference, label] of directRates) {
    // An absent rate and a rate of zero are different faults. Zero is somebody saying this
    // discipline is free; null is nobody having said anything. Both understate the funded
    // cost and both stop, but only one of them is a position somebody took.
    if (value === null) {
      add({
        section: 'cost', key, label, level: 'stop',
        message: 'No rate has been entered, so this discipline contributes nothing to the funded cost and the capex, the gearing sized against it and every return are struck on a build missing part of itself.',
        recommended: reference, basis: 'regional reference rate',
      });
    } else if (value <= 0) {
      add({
        section: 'cost', key, label, level: 'stop',
        message: 'A direct cost of zero removes this discipline from the build entirely and understates the funded cost.',
        recommended: reference, basis: 'regional reference rate',
      });
    } else if (value > reference * DECIMAL_SLIP) {
      /*
       * Nothing above ten times the reference is a specification premium; it is a decimal
       * point, or a per-kW rate typed into a per-MW field, which is the same slip a thousand
       * times over. Said as a stop because a build priced an order of magnitude above the
       * market does not produce a case anybody can read - the capex, the debt sized against
       * it and every return are wrong together, and consistently so, which is what makes it
       * hard to spot downstream.
       */
      add({
        section: 'cost', key, label, level: 'stop',
        message: `This rate is per megawatt. At ${value.toLocaleString()} it is ${Math.round(value / reference)} times the regional reference, which is a decimal point or a per-kW figure in a per-MW field rather than a premium.`,
        recommended: reference, basis: 'regional reference rate',
      });
    } else if (value > reference * RATE_HIGH || value < reference * RATE_LOW) {
      add({
        section: 'cost', key, label, level: 'check',
        message: `${value.toLocaleString()} is ${(value / reference).toFixed(1)}× the regional reference for this discipline. Base rates are entered before the regional index is applied, so a figure this far out is usually either an already-indexed rate or a different scope — confirm which before it leaves the room.`,
        recommended: reference, basis: 'regional reference rate',
      });
    }
  }
  if (c.regionalCostIndex <= 0) {
    add({
      section: 'cost', key: 'regionalCostIndex', label: 'Regional cost index', level: 'stop',
      message: 'An index of zero multiplies every direct cost to nothing.',
      recommended: 1, basis: 'as-entered basis with no regional adjustment',
    });
  } else if (c.regionalCostIndex > 10) {
    // The same fat-finger as a percentage field holding an amount, in the field
    // where it does the most damage: this one multiplies *every* direct line, so
    // 120 for a 1.20 index inflates the whole build a hundredfold. Every market
    // in the reference table sits between 0.78 and 1.38; nothing above 10 is a
    // regional premium, it is a decimal point.
    add({
      section: 'cost', key: 'regionalCostIndex', label: 'Regional cost index', level: 'stop',
      message: `This field is a multiplier, not a percentage. At ${c.regionalCostIndex.toLocaleString()}× every direct cost is ${c.regionalCostIndex.toLocaleString()} times the rate above — a 1.2 index is entered as 1.2, not 120.`,
      recommended: region.costIndex, basis: `${region.label} reference index`,
    });
  } else if (c.regionalCostIndex > 2.5 || c.regionalCostIndex < 0.4) {
    add({
      section: 'cost', key: 'regionalCostIndex', label: 'Regional cost index', level: 'check',
      message: `Every market in the reference table sits between 0.78× and 1.38×. ${c.regionalCostIndex.toLocaleString()}× is outside anything the data supports — confirm the basis before this leaves the room.`,
      recommended: region.costIndex, basis: `${region.label} reference index`,
    });
  }
  // The single most damaging entry in the model: a percentage field holding an
  // amount produces a total that is arithmetically correct and wildly wrong.
  const pctRules: Array<[string, number, string, number]> = [
    ['softCostPct', c.softCostPct, "Design, PM and owner's cost", 15],
    ['contingencyPct', c.contingencyPct, 'Contingency', 6],
  ];
  for (const [key, value, label, reference] of pctRules) {
    if (value > 100) {
      add({
        section: 'cost', key, label, level: 'stop',
        message: `This field is a percentage of cost, not an amount. ${value.toLocaleString()}% turns a normal build into a figure in the billions per MW.`,
        recommended: reference, basis: 'a starting allowance, unpriced — a bill of quantities replaces it',
      });
    } else if (value > 40) {
      add({
        section: 'cost', key, label, level: 'check',
        message: 'Above 40% of direct cost is high for a turnkey build — confirm the basis before this leaves the room.',
        recommended: reference, basis: 'a starting allowance, unpriced — a bill of quantities replaces it',
      });
    }
  }

  // ---------------------------------------------------------------- commercial
  // Only when the rate is the input. Under a yield-on-cost basis the rate is the
  // *answer* — it is solved from the target and the funded cost, and the entered
  // rate is deliberately left at zero and ignored. Reading it anyway flagged a
  // perfectly good case as producing no usable output, and offered a fix that
  // patched a field the engine does not consult.
  if (k.pricingMode === 'price') {
   if (k.priceUsdPerKwMonth === null) {
    add({
      section: 'commercial', key: 'priceUsdPerKwMonth', label: 'Contract price', level: 'stop',
      message: 'No contract rate has been entered, so there is no revenue and the margin, the cover ratios, every return and the whole sensitivity grid are measuring a hall that earns nothing.',
      recommended: region.priceUsdPerKwMonth, basis: `${region.label} market reference`,
    });
   } else if (k.priceUsdPerKwMonth <= 0) {
    add({
      section: 'commercial', key: 'priceUsdPerKwMonth', label: 'Contract price', level: 'stop',
      message: 'With no contract price there is no revenue, so every return and the whole sensitivity grid read n/a.',
      recommended: region.priceUsdPerKwMonth, basis: `${region.label} market reference`,
    });
   } else if (k.priceUsdPerKwMonth > region.priceUsdPerKwMonth * DECIMAL_SLIP) {
    /*
     * Revenue is the one input where being wrong high is more dangerous than being wrong low:
     * it clears every covenant and every return at once, so nothing downstream objects. A rate
     * ten times the market is a per-MW-month figure in a per-kW-month field, or a decimal point.
     */
    add({
      section: 'commercial', key: 'priceUsdPerKwMonth', label: 'Contract price', level: 'stop',
      message: `This rate is per kW per month. At ${k.priceUsdPerKwMonth.toLocaleString()} it is ${Math.round(k.priceUsdPerKwMonth / region.priceUsdPerKwMonth)} times the ${region.label} market reference, which clears every covenant and every return at once rather than failing visibly.`,
      recommended: region.priceUsdPerKwMonth, basis: `${region.label} market reference`,
    });
   } else if (
     k.priceUsdPerKwMonth > region.priceUsdPerKwMonth * RATE_HIGH
     || k.priceUsdPerKwMonth < region.priceUsdPerKwMonth * RATE_LOW
   ) {
    add({
      section: 'commercial', key: 'priceUsdPerKwMonth', label: 'Contract price', level: 'check',
      message: `${k.priceUsdPerKwMonth.toLocaleString()} is ${(k.priceUsdPerKwMonth / region.priceUsdPerKwMonth).toFixed(1)}× the ${region.label} market reference. A signed rate can sit there — a dense AI hall is not generic colocation — but it carries the whole case, so it needs a term sheet behind it and not an assumption.`,
      recommended: region.priceUsdPerKwMonth, basis: `${region.label} market reference`,
    });
   }
  }
  // The yield-mode equivalent: what breaks the solve is a target of zero, not a
  // rate of zero.
  if (k.pricingMode === 'yield' && k.targetYieldOnCostPct <= 0) {
    add({
      section: 'commercial', key: 'targetYieldOnCostPct', label: 'Target yield on cost', level: 'stop',
      message: 'The contract rate is solved from this target, so at zero there is no rate, no revenue and every return reads n/a.',
      recommended: 12, basis: 'a starting figure for development yield; it is a target, not a market reading',
    });
  }
  if (k.targetOccupancyPct <= 0) {
    add({
      section: 'commercial', key: 'targetOccupancyPct', label: 'Stabilised occupancy', level: 'stop',
      message: 'At zero occupancy the case earns nothing however high the price — this is the usual reason a whole sensitivity grid reads n/a.',
      recommended: 90, basis: 'a starting figure for stabilised occupancy; the lease-up decides it',
    });
  } else if (k.targetOccupancyPct > 100) {
    add({
      section: 'commercial', key: 'targetOccupancyPct', label: 'Stabilised occupancy', level: 'check',
      message: 'You cannot let more capacity than you built.',
      recommended: 95, basis: 'the highest this model will accept without warning',
    });
  }
  /*
   * Tested as a date against a date, and reported as one.
   *
   * This compared `leaseTermYears` — a duration — against `horizonYears`, a model year,
   * and then printed the duration as the year of expiry. A lease does not start when the
   * model does; it starts when its phase is handed over. On the shipped Dubai case that
   * told the reader a 15-year lease expired in year 15, when the first phase rolls off in
   * year 16.8, the last in 19.1, and the building is not wholly empty until year 21 —
   * wrong by six years, in the sentence an engineer would act on by setting an exit.
   *
   * The category error also made it cry wolf: a term shorter than the horizon can still
   * outlast it, because the last handover is already years into the model. A 21-year
   * lease covers this 25-year horizon, and the old test warned about it anyway.
   */
  const expiry = leaseExpiryDates(inputs);
  if (expiry !== null && expiry.lastYear < t.horizonYears && f.exitYear < 1) {
    const rolls = expiry.firstYear.toFixed(1);
    const empty = expiry.lastYear.toFixed(1);
    add({
      section: 'commercial', key: 'leaseTermYears', label: 'Lease term', level: 'check',
      message:
        `Each phase's lease runs from its own handover, so a ${k.leaseTermYears}-year term ` +
        `starts rolling capacity off in year ${rolls} and expires altogether in year ${empty}. ` +
        `The model runs to ${t.horizonYears} with no exit, so from then the building sits empty ` +
        'paying opex and the returns collapse to n/a. Set an exit, or lengthen the term.',
      recommended: termToCoverYear(inputs, t.horizonYears),
      basis: 'the shortest term that keeps the last phase let to the horizon',
    });
  }

  // -------------------------------------------------------------------- energy
  /*
   * Two different faults, and they deserve different sentences.
   *
   * `null` is nobody having entered a tariff, which is an unanswered question. `0` is
   * somebody stating that power is free, which a captive generation case could genuinely
   * be and which is therefore a position rather than a gap. Both overstate EBITDA by the
   * largest operating line in the model, so both stop — but telling somebody they have
   * claimed free power when they have simply not filled the field in sends them looking
   * for a decision they never made.
   */
  if (e.tariffUsdPerKwh === null) {
    add({
      section: 'energy', key: 'tariffUsdPerKwh', label: 'Delivered tariff', level: 'stop',
      message:
        'No tariff has been entered, so energy is priced at nothing and EBITDA, every cover ratio and every return are overstated by the whole energy line. The workbook will say so rather than exporting a zero.',
      recommended: region.tariffUsdPerKwh, basis: `${region.label} delivered tariff`,
    });
  } else if (e.tariffUsdPerKwh <= 0) {
    add({
      section: 'energy', key: 'tariffUsdPerKwh', label: 'Delivered tariff', level: 'stop',
      message: 'Free power overstates EBITDA by the entire energy line, which is the largest operating cost in the model.',
      recommended: region.tariffUsdPerKwh, basis: `${region.label} delivered tariff`,
    });
  }

  // --------------------------------------------------------------------- opex
  if (o.fixedOpexUsdPerMwYear <= 0) {
    add({
      section: 'opex', key: 'fixedOpexUsdPerMwYear', label: 'Site operations staff', level: 'check',
      message: 'No operations staff means the facility runs unattended; EBITDA is overstated.',
      recommended: 140_000, basis: 'the shift team per MW per year, before FM and security',
    });
  }
  // The operating cost stack carries five percentage fields and had no guard on
  // any of them, while the two on the cost basis page did. The error is the same
  // in both places — a percentage field holding an amount — and it is quieter
  // here, because an absurd opex rate still produces a clean-looking P&L rather
  // than a funded cost in the billions.
  const opexPctRules: Array<[string, number, string, number, string]> = [
    ['maintenancePctOfCapex', o.maintenancePctOfCapex, 'Planned maintenance', 1.6, 'of deployed capex per year'],
    ['insurancePctOfCapex', o.insurancePctOfCapex, 'Insurance', 0.35, 'of deployed capex per year'],
    ['sustainingCapexPctOfCapex', o.sustainingCapexPctOfCapex, 'Sustaining capex', 0.5, 'of deployed capex per year'],
    ['sgaPctOfRevenue', o.sgaPctOfRevenue, 'Corporate overhead', 3, 'of earned revenue'],
    ['managementFeePctOfRevenue', o.managementFeePctOfRevenue, 'Management fee', 2, 'of earned revenue'],
  ];
  for (const [key, value, label, reference, basis] of opexPctRules) {
    if (value > 100) {
      add({
        section: 'opex', key, label, level: 'stop',
        message: `This field is a percentage ${basis}, not an amount. At ${value.toLocaleString()}% the charge exceeds the base it is struck on every year.`,
        recommended: reference, basis: `typical allowance, ${basis}`,
      });
    } else if (value > 25) {
      add({
        section: 'opex', key, label, level: 'check',
        message: `${value.toLocaleString()}% ${basis} is an order of magnitude above what this line normally runs at — confirm the basis before this leaves the room.`,
        recommended: reference, basis: `typical allowance, ${basis}`,
      });
    }
  }

  // ------------------------------------------------------------------ finance
  if (f.gearingPct > 0) {
    if (f.interestRatePct <= 0) {
      add({
        section: 'finance', key: 'interestRatePct', label: 'Interest rate', level: 'stop',
        message: 'Debt is drawn but costs nothing, which flatters both the equity return and every DSCR.',
        recommended: 6.5, basis: 'all-in cost of senior debt',
      });
    }
    if (f.debtTenorYears <= 0) {
      add({
        section: 'finance', key: 'debtTenorYears', label: 'Debt tenor', level: 'stop',
        message: 'Debt with no repayment period cannot be amortised, so DSCR cannot be computed.',
        recommended: 10, basis: 'a starting figure for senior tenor; the lender sets it',
      });
    }
  }
  if (f.gearingPct > 90) {
    add({
      section: 'finance', key: 'gearingPct', label: 'Debt / equity', level: 'check',
      message: 'Above 90% gearing is beyond what a lender will fund against a contracted colocation asset.',
      recommended: 65, basis: 'a starting figure for gearing; the lender sets it against the cover test',
    });
  }
  // A zero life is not a choice, it is a hole. It silently switches off the tax
  // shield — overstating tax and understating the return — and in the exported
  // workbook it divides by zero and carries #DIV/0! through tax, net income and
  // every return below it. That is how it was found, in a colleague's review.
  if (f.taxRatePct > 0 && f.shellDepreciationYears <= 0) {
    add({
      section: 'finance', key: 'shellDepreciationYears', label: 'Shell depreciation life', level: 'stop',
      message: 'A zero life charges no depreciation at all, so the case pays tax on EBITDA with no shield and the exported workbook divides by zero.',
      recommended: 40, basis: 'a starting life for structure and land improvements; the tax code and your auditor set it',
    });
  }
  if (f.taxRatePct > 0 && f.meDepreciationYears <= 0) {
    add({
      section: 'finance', key: 'meDepreciationYears', label: 'M&E depreciation life', level: 'stop',
      message: 'A zero life charges no depreciation at all, so the case pays tax on EBITDA with no shield and the exported workbook divides by zero.',
      recommended: 15, basis: 'a starting life for M&E and fit-out; the tax code and your auditor set it',
    });
  }
  // On a WACC basis the cost of equity is the only term the model cannot see for
  // itself, so a zero there collapses the whole rate to the debt leg — a 10%
  // case would discount at 4%, and every NPV in the workbook would be wrong.
  if (f.discountRateBasis === 'wacc' && f.costOfEquityPct <= 0) {
    add({
      section: 'finance', key: 'costOfEquityPct', label: 'Cost of equity', level: 'stop',
      message: 'The WACC is built from this, so at zero the discount rate collapses to the after-tax cost of debt and every NPV is overstated.',
      recommended: 15, basis: 'a starting figure for the equity requirement; your own cost of capital decides it',
    });
  }
  if (f.discountRateBasis === 'entered' && f.discountRatePct <= 0) {
    add({
      section: 'finance', key: 'discountRatePct', label: 'Discount rate', level: 'check',
      message: 'A zero discount rate makes NPV a plain sum of undiscounted cash, which is not a valuation.',
      recommended: 10, basis: 'a starting figure for the hurdle; the committee sets it',
    });
  }
  // The exit counts from the first phase going live and the horizon from contract
  // closing, so the comparison is made in model years, construction included.
  const exitModel = exitModelYearUncapped(inputs);
  if (exitModel > t.horizonYears) {
    const lastExit = Math.max(1, Math.floor((t.horizonYears * 12 - Math.max(0, t.constructionMonths)) / 12));
    add({
      section: 'finance', key: 'exitYear', label: 'Exit year', level: 'check',
      message: `Exit year ${f.exitYear}, counted from the first phase going live, falls in model year ${exitModel}, beyond the ${t.horizonYears}-year horizon, which is counted from contract closing and includes construction. The model holds to the horizon instead, so the exit year you entered is never reached.`,
      recommended: lastExit, basis: 'the last exit year inside the horizon, after construction',
    });
  }
  // A tenor that cannot amortise inside the horizon leaves a balance nothing
  // ever settles, which flatters the equity return.
  if (f.gearingPct > 0 && f.debtTenorYears > t.horizonYears) {
    add({
      section: 'finance', key: 'debtTenorYears', label: 'Debt tenor', level: 'check',
      message: `A ${f.debtTenorYears}-year tenor does not repay inside the ${t.horizonYears}-year horizon; the leftover balance is never settled and the levered return reads high.`,
      recommended: Math.max(1, t.horizonYears - 5), basis: 'amortised well inside the modelled horizon',
    });
  }
  // What a long lease-up means depends entirely on the basis. Under absorption
  // the hall never fills; under a rent-free concession it is fully committed and
  // simply unpaid for that long, which is a commercial giveaway rather than a
  // modelling artefact. Both are worth flagging, for different reasons.
  const leaseMonthsTotal = k.leaseTermYears * 12;
  if (k.leaseTermYears > 0 && k.leaseUpMonths > leaseMonthsTotal * 0.5) {
    add({
      section: 'commercial',
      key: 'leaseUpMonths',
      label: k.leaseUpMode === 'rentFree' ? 'Free rent conceded' : 'Lease-up period',
      level: 'check',
      message:
        k.leaseUpMode === 'rentFree'
          ? `${k.leaseUpMonths} months of free rent against a ${k.leaseTermYears}-year term gives away more than half the lease. The capacity is committed and running the whole time, so cost accrues from handover against no revenue.`
          : `${k.leaseUpMonths} months to let up against a ${k.leaseTermYears}-year term means the hall is still filling for most of the contract. Capacity arrives late, so the levelised cost divides the whole capex by very few billed kW-months.`,
      recommended: Math.max(1, Math.round(leaseMonthsTotal * (k.leaseUpMode === 'rentFree' ? 0.04 : 0.15))),
      basis:
        k.leaseUpMode === 'rentFree'
          ? 'a concession of a few months, not years'
          : 'let up inside the first sixth of the term',
    });
  }
  if (k.leaseTermYears > 0 && k.leaseUpMonths >= k.leaseTermYears * 12) {
    add({
      section: 'commercial', key: 'leaseUpMonths', label: 'Lease-up period', level: 'stop',
      message: `Letting up over ${k.leaseUpMonths} months against a ${k.leaseTermYears}-year term means the building never fills before the contract expires, so every stabilised figure describes a half-let case.`,
      recommended: Math.max(1, Math.round(k.leaseTermYears * 12 * 0.25)),
      basis: 'let up inside the first quarter of the term',
    });
  }
  // Only the basis actually in use. Asking for a multiple on a case that is
  // carrying an entered valuation would be asking for a number the model has
  // been told not to use.
  if (f.exitYear >= 1 && f.terminalValueBasis === 'multiple' && f.exitEbitdaMultiple <= 0) {
    add({
      section: 'finance', key: 'exitEbitdaMultiple', label: 'Exit EBITDA multiple', level: 'stop',
      message: 'An exit is set but the multiple is zero, so the asset is sold for nothing and every "with TV" return is understated.',
      recommended: 18, basis: 'a starting figure for the exit multiple; a transaction comparable replaces it',
    });
  }
  if (f.exitYear >= 1 && f.terminalValueBasis === 'entered' && f.terminalValueUsd <= 0) {
    add({
      section: 'finance', key: 'terminalValueUsd', label: 'Terminal value', level: 'stop',
      message:
        'The exit is set to use an entered terminal value, but none has been entered — so the asset ' +
        'is sold for nothing and every "with TV" return is understated.',
      basis: 'a terminal value is required when the basis is an entered figure',
    });
  }

  return out;
}

/** Which stage a piece of advice belongs to, for the gate on Continue. */
export const SECTION_STAGE: Record<
  AdviceSection,
  'architecture' | 'cost' | 'boq' | 'assumptions' | 'programme' | 'procurement' | 'financing' | 'populate' | 'grid'
> = {
  // The documents a case rests on live on the new-project page, where they are listed.
  documents: 'populate',
  // The ledger records where fields came from; it raises no advice of its own and is
  // shown on the grid, where the case is read as a whole.
  ledger: 'grid',
  technical: 'architecture',
  cost: 'cost',
  commercial: 'assumptions',
  energy: 'assumptions',
  opex: 'assumptions',
  finance: 'assumptions',
  // Each now has its own stage rather than sharing a delivery page, and neither
  // raises field-level advice today — the procurement alerts and the PMO findings
  // do that job on their own surface.
  criteria: 'financing',
  procurement: 'procurement',
  boq: 'boq',
  programme: 'programme',
};
