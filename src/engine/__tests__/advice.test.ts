import { describe, expect, it } from 'vitest';
import { adviceFor, adviseInputs } from '../advice';
import { blankInputs, defaultInputs } from '../defaults';
import { COOLING } from '../reference';
import { runModel } from '../model';
import type { CoolingKey, ModelInputs } from '../types';

const architecture = (cooling: CoolingKey, dlcLoadKw: number, dlcRackKw: number): ModelInputs => {
  const i = blankInputs('dammam');
  i.technical = {
    ...i.technical,
    coolingType: cooling,
    dlcLoadKw,
    dlcRackKw,
    airLoadKw: 1_000,
    airRackKw: 12,
    horizonYears: 20,
    constructionMonths: 24,
    phases: 1,
    pue: 1.3,
    itUtilisationPct: 80,
  };
  return i;
};
const on = (i: ModelInputs, key: string) => adviseInputs(i).find((a) => a.key === key);

describe('advice never recommends a value that breaks the model', () => {
  it('offers no recommendation it cannot justify', () => {
    // A rack density of zero deletes the rack count and the white space with it.
    // Any advice carrying a number has to be usable as typed.
    for (const region of ['dammam', 'dublin', 'singapore'] as const) {
      for (const a of adviseInputs(blankInputs(region))) {
        if (a.recommended !== undefined) expect(a.recommended, `${a.key}`).toBeGreaterThan(0);
      }
    }
  });

  it('blames the topology, not the density, when there is no liquid loop', () => {
    // "Air only" has a ceiling of zero, so testing a density against it used to
    // produce "Use 0" — advice that would have removed the racks entirely.
    const i = architecture('none', 9_000, 230);
    expect(COOLING.none.maxRackDensityKw).toBe(0);
    expect(on(i, 'dlcRackKw')).toBeUndefined();
    const cooling = on(i, 'coolingType');
    expect(cooling?.level).toBe('stop');
    expect(cooling?.recommended).toBeUndefined();
    expect(cooling?.message).toMatch(/no heat to water|liquid technology/i);
  });

  it('says nothing about cooling once a liquid technology is chosen', () => {
    const i = architecture('liquid-dlc', 9_000, 230);
    expect(on(i, 'coolingType')).toBeUndefined();
    expect(on(i, 'dlcRackKw')).toBeUndefined();
  });

  it('still flags a density above a real liquid envelope', () => {
    const i = architecture('liquid-dlc', 9_000, 400);
    const a = on(i, 'dlcRackKw');
    expect(a?.level).toBe('check');
    expect(a?.recommended).toBe(COOLING['liquid-dlc'].maxRackDensityKw);
  });

  it('says nothing about cooling when there is no liquid load to place', () => {
    expect(on(architecture('none', 0, 0), 'coolingType')).toBeUndefined();
  });

  it('raises nothing at all on the reference case', () => {
    expect(adviseInputs(defaultInputs('dammam'))).toHaveLength(0);
  });
});

/**
 * Pricing-mode awareness. Both directions of the price/yield toggle leave the
 * other field at zero on purpose, so a rule that reads the field without reading
 * the mode condemns a perfectly sound case — and offers a fix that patches an
 * input the engine never consults.
 */
describe('the price basis in use', () => {
  const yieldCase = (mutate: (i: ModelInputs) => void = () => {}): ModelInputs => {
    const i: ModelInputs = JSON.parse(JSON.stringify(defaultInputs('abu-dhabi')));
    i.commercial.pricingMode = 'yield';
    i.commercial.targetYieldOnCostPct = 17.8;
    i.commercial.priceUsdPerKwMonth = 0;
    mutate(i);
    return i;
  };

  it('does not demand a contract rate when the rate is the solved output', () => {
    const list = adviseInputs(yieldCase());
    expect(adviceFor(list, 'commercial', 'priceUsdPerKwMonth')).toBeUndefined();
  });

  it('and the case really does price itself, so the warning was false', () => {
    const r = runModel(yieldCase());
    expect(r.effectivePriceUsdPerKwMonth).toBeGreaterThan(0);
    expect(r.equityIrrWithTvPct).not.toBeNull();
  });

  it('flags the target instead, which is what actually breaks the solve', () => {
    const list = adviseInputs(yieldCase((i) => (i.commercial.targetYieldOnCostPct = 0)));
    const a = adviceFor(list, 'commercial', 'targetYieldOnCostPct');
    expect(a?.level).toBe('stop');
    expect(a?.recommended).toBeGreaterThan(0);
    expect(adviceFor(list, 'commercial', 'priceUsdPerKwMonth')).toBeUndefined();
  });

  it('still demands a rate when the rate is the input', () => {
    const i: ModelInputs = JSON.parse(JSON.stringify(defaultInputs('abu-dhabi')));
    i.commercial.pricingMode = 'price';
    i.commercial.priceUsdPerKwMonth = 0;
    expect(adviceFor(adviseInputs(i), 'commercial', 'priceUsdPerKwMonth')?.level).toBe('stop');
  });
});

describe('a percentage field holding an amount', () => {
  const inputs = (mutate: (i: ModelInputs) => void): ModelInputs => {
    const i: ModelInputs = JSON.parse(JSON.stringify(defaultInputs('abu-dhabi')));
    mutate(i);
    return i;
  };

  it('catches 900 typed for 9 on the cost percentages', () => {
    for (const key of ['softCostPct', 'contingencyPct'] as const) {
      const a = adviceFor(adviseInputs(inputs((i) => (i.cost[key] = 900))), 'cost', key);
      expect(a?.level, key).toBe('stop');
      // The fix is one click, so the corrected value has to come with it.
      expect(a?.recommended, key).toBeGreaterThan(0);
      expect(a?.recommended, key).toBeLessThan(100);
    }
  });

  it('catches 120 typed for 1.20 on the regional index', () => {
    // The worst field for this error and previously the only unguarded one: the
    // index multiplies every direct line, so a misplaced decimal point inflates
    // the whole build a hundredfold.
    const a = adviceFor(adviseInputs(inputs((i) => (i.cost.regionalCostIndex = 120))), 'cost', 'regionalCostIndex');
    expect(a?.level).toBe('stop');
    expect(a?.recommended).toBeCloseTo(defaultInputs('abu-dhabi').cost.regionalCostIndex, 6);
  });

  it('flags an index outside anything the reference table supports', () => {
    const high = adviceFor(adviseInputs(inputs((i) => (i.cost.regionalCostIndex = 4))), 'cost', 'regionalCostIndex');
    const low = adviceFor(adviseInputs(inputs((i) => (i.cost.regionalCostIndex = 0.2))), 'cost', 'regionalCostIndex');
    expect(high?.level).toBe('check');
    expect(low?.level).toBe('check');
  });

  it('leaves every real market index alone', () => {
    // 0.78 to 1.38 across the 21 markets. A guard that fires on the shipped
    // reference data is a guard nobody will read.
    for (const index of [0.78, 1, 1.38]) {
      expect(
        adviceFor(adviseInputs(inputs((i) => (i.cost.regionalCostIndex = index))), 'cost', 'regionalCostIndex'),
      ).toBeUndefined();
    }
  });

  it('catches the same error on the operating cost percentages', () => {
    const keys = [
      'maintenancePctOfCapex',
      'insurancePctOfCapex',
      'sustainingCapexPctOfCapex',
      'sgaPctOfRevenue',
      'managementFeePctOfRevenue',
    ] as const;
    for (const key of keys) {
      const a = adviceFor(adviseInputs(inputs((i) => (i.opex[key] = 160))), 'opex', key);
      expect(a?.level, key).toBe('stop');
      expect(a?.recommended, key).toBeGreaterThan(0);
    }
  });

  it('says nothing about the shipped reference case', () => {
    // Every guard added here has to be silent on the defaults, or the model
    // opens shouting about its own opening position.
    const quiet = adviseInputs(defaultInputs('abu-dhabi')).filter(
      (a) => a.section === 'opex' || a.key === 'regionalCostIndex',
    );
    expect(quiet).toEqual([]);
  });
});

/*
 * The capacity warnings are struck against HEAT, not against the rack draws.
 *
 * These exist because a mutation went unnoticed: reverting the air-capacity comparison to
 * `t.airLoadKw` left the whole suite green. Nothing tested the one threshold that decides
 * whether a hall is told its air path is short, which is precisely the warning that stayed
 * silent while the reference case carried 8 MW of air plant it did not have.
 */
describe('cooling capacity advice is measured against the heat each path rejects', () => {
  /** A hall whose air capacity covers its air RACKS exactly, and not the air heat. */
  const coversRacksOnly = (): ModelInputs => {
    const i = defaultInputs('dubai');
    i.technical = {
      ...i.technical,
      coolingType: 'liquid-dlc',
      platformId: '',
      dlcLoadKw: 40_000,
      airLoadKw: 10_000,
      dlcRackKw: 140,
      airRackKw: 12,
      // 80% covers the 40,000 kW of liquid racks; 20% covers the 10,000 kW of air racks.
      // At this topology's 80% capture the loop only takes 32,000 and the air plant has
      // to reject 18,000, so the air path is short by 8,000 kW and the liquid path has
      // 8,000 kW spare.
      liquidCapacityPct: 80,
      airCapacityPct: 20,
    };
    return i;
  };

  it('warns that the air path is short of the heat, not of the racks', () => {
    const advice = adviseInputs(coversRacksOnly());
    const air = advice.find((a) => a.key === 'airCapacityPct');
    expect(air, 'no advice on the air path at all').toBeDefined();
    // The figure quoted is the duty, which includes every liquid rack's residual.
    expect(air!.message).toContain('18,000');
    expect(air!.message).toMatch(/still breathes|residual/i);
    // And it recommends a share that would actually cover it.
    expect(air!.recommended).toBe(36);
  });

  it('does not warn about the liquid path, which has room to spare', () => {
    // The same case: 80% of the hall against 32,000 kW of liquid heat is generous. A
    // comparison against the 40,000 kW of liquid racks would have called this short, which
    // is the mirror image of the defect.
    const advice = adviseInputs(coversRacksOnly());
    expect(advice.find((a) => a.key === 'liquidCapacityPct')).toBeUndefined();
  });

  it('is silent once each path covers the heat it rejects', () => {
    const i = coversRacksOnly();
    i.technical = { ...i.technical, liquidCapacityPct: 64, airCapacityPct: 36 };
    const advice = adviseInputs(i);
    expect(advice.find((a) => a.key === 'airCapacityPct')).toBeUndefined();
    expect(advice.find((a) => a.key === 'liquidCapacityPct')).toBeUndefined();
  });
});
