import { describe, expect, it } from 'vitest';
import { adviceFor, adviseInputs } from '../advice.js';
import { blankInputs, defaultInputs } from '../defaults.js';
import { COOLING } from '../reference.js';
import { runModel } from '../model.js';
import type { CoolingKey, ModelInputs } from '../types.js';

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

  it('stops shouting about cooling once a liquid technology is chosen', () => {
    // The fixture carries 1,000 kW of air racks, so the hybrid pricing check applies —
    // a "check", never the "stop" an absent liquid loop earns.
    const i = architecture('liquid-dlc', 9_000, 230);
    expect(on(i, 'coolingType')?.level).toBe('check');
    expect(on(i, 'dlcRackKw')).toBeUndefined();
  });

  /*
   * The hybrid pricing check. Air racks under a fixed liquid technology are priced at
   * that technology's whole-hall figures; the advice quotes both figures so the choice
   * is visible, and it is a check because pricing conservatively is a legitimate choice.
   */
  it('offers hybrid, with both figures, when air racks sit under a fixed liquid technology', () => {
    const a = on(architecture('liquid-dlc', 9_000, 230), 'coolingType');
    expect(a?.level).toBe('check');
    expect(a?.recommended).toBeUndefined();
    expect(a?.message).toMatch(/1\.0 MW of air-cooled racks/);
    expect(a?.message).toContain(`factor ${COOLING['liquid-dlc'].mechanicalCostFactor.toFixed(2)}`);
    expect(a?.message).toMatch(/Hybrid weights them/);
    // The weighted figure quoted is strictly between the two paths, not either of them.
    const quoted = Number(a?.message.match(/factor (\d\.\d{3})/)?.[1]);
    expect(quoted).toBeGreaterThan(COOLING.none.mechanicalCostFactor);
    expect(quoted).toBeLessThan(COOLING['liquid-dlc'].mechanicalCostFactor);
  });

  it('is silent about the technology on a hybrid hall carrying both loads', () => {
    expect(on(architecture('hybrid', 9_000, 230), 'coolingType')).toBeUndefined();
  });

  it('says a hybrid with no liquid racks is an air-cooled facility', () => {
    const a = on(architecture('hybrid', 0, 0), 'coolingType');
    expect(a?.level).toBe('check');
    expect(a?.message).toMatch(/Hybrid means air and liquid racks together/);
    expect(a?.message).toMatch(/air-cooled facility, not a hybrid one/);
  });

  it('says a hybrid with every rack on liquid is a liquid-cooled facility', () => {
    const i = architecture('hybrid', 9_000, 120);
    i.technical.airLoadKw = 0;
    const a = on(i, 'coolingType');
    expect(a?.level).toBe('check');
    expect(a?.message).toMatch(/liquid-cooled facility, not a hybrid one/);
    expect(a?.message).not.toMatch(/immersion/i);
    // And a real split raises neither message.
    const split = architecture('hybrid', 9_000, 120);
    expect(on(split, 'coolingType')?.message ?? '').not.toMatch(/not a hybrid one/);
  });

  it('keeps the density warning when the hybrid check also applies', () => {
    // Found by mutation: the first cut put the hybrid check in the density chain and a
    // hall with both conditions lost its density warning.
    const i = architecture('liquid-dlc', 9_000, 400);
    expect(on(i, 'coolingType')?.level).toBe('check');
    expect(on(i, 'dlcRackKw')?.level).toBe('check');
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

  /*
   * The reference case is 40 MW of liquid racks and 10 MW of air racks and is now a
   * hybrid hall, priced at that split. While it was direct-to-chip it carried the hybrid
   * pricing check — its own advice engine telling it the air fifth was mispriced — and
   * moving the default was the decision that cleared it, not silencing the check.
   */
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


/*
 * The coverage stop sits on the path that is short. Roger's screenshot: liquid at 70%,
 * air at 20%, liquid already covering its heat exactly (4,550 kW installed, 4,550
 * deployed) — and the stop sat on the liquid field recommending 70, the value it held.
 */
describe('the cooling coverage stop names the short path', () => {
  const hall = (liquidPct: number, airPct: number): ModelInputs => {
    const i = defaultInputs('abu-dhabi');
    // 5,000 kW of liquid racks at 80% capture: 4,000 kW to liquid, 1,000 kW residual to air.
    i.technical = { ...i.technical, coolingType: 'hybrid', dlcLoadKw: 5_000, airLoadKw: 0, liquidCapacityPct: liquidPct, airCapacityPct: airPct };
    return i;
  };
  const stops = (i: ModelInputs) => adviseInputs(i).filter((a) => a.level === 'stop' && /CapacityPct$/.test(a.key));

  it('puts the stop on the air path when liquid already covers its heat, and never recommends the value held', () => {
    const i = hall(80, 10);
    const s = stops(i);
    expect(s).toHaveLength(1);
    expect(s[0].key).toBe('airCapacityPct');
    expect(s[0].recommended).toBe(20);
    expect(s[0].message).toMatch(/air path is the one built short/);
    // Nothing on the liquid field: it is right already.
    expect(on(i, 'liquidCapacityPct')).toBeUndefined();
    expect(s[0].recommended).not.toBe(i.technical.airCapacityPct);
  });

  it('puts the stop on the liquid path when that is the short one', () => {
    const i = hall(60, 20);
    const s = stops(i);
    expect(s).toHaveLength(1);
    expect(s[0].key).toBe('liquidCapacityPct');
    expect(s[0].recommended).toBe(80);
    expect(on(i, 'airCapacityPct')).toBeUndefined();
  });

  it('with both short, stops on the larger shortfall and checks the other', () => {
    const i = hall(50, 15); // liquid 30 short, air 5 short
    const s = stops(i);
    expect(s[0].key).toBe('liquidCapacityPct');
    expect(on(i, 'airCapacityPct')?.level).toBe('check');
    const j = hall(78, 5); // liquid 2 short, air 15 short
    expect(stops(j)[0].key).toBe('airCapacityPct');
    expect(on(j, 'liquidCapacityPct')?.level).toBe('check');
  });

  it('does not tell the short path twice', () => {
    const all = adviseInputs(hall(80, 10)).filter((a) => a.key === 'airCapacityPct');
    expect(all).toHaveLength(1);
  });

  it('raises nothing on a hall that covers both paths', () => {
    expect(stops(hall(80, 20))).toHaveLength(0);
    expect(stops(hall(90, 40))).toHaveLength(0);
  });
});

describe('an exit past the horizon, counted the way each is counted', () => {
  it('flags an exit that fits the horizon as a number but not once construction is added', () => {
    // Horizon 10 years from closing, 22-month build, exit 9 years from first go-live:
    // model year 11, past the horizon, although 9 is less than 10.
    const i = defaultInputs('dubai');
    i.technical.horizonYears = 10;
    i.finance.exitYear = 9;
    const a = adviseInputs(i).find((x) => x.key === 'exitYear');
    expect(a?.message).toMatch(/falls in model year 11, beyond the 10-year horizon/);
    // The last exit that fits: (120 - 22) / 12, rounded down.
    expect(a?.recommended).toBe(8);
    // And an exit that does fit raises nothing.
    i.finance.exitYear = 8;
    expect(adviseInputs(i).find((x) => x.key === 'exitYear')).toBeUndefined();
  });
});

/*
 * The lease-expiry warning, which was wrong in the sentence an engineer acts on.
 *
 * It reported `leaseTermYears` as the model year of expiry and tested it against the
 * horizon — a duration against a date. On the shipped Dubai case that said a 15-year
 * lease expired in year 15, when the first phase rolls off in 16.8, the last in 19.1 and
 * the building is not wholly empty until 21. Somebody acting on "year 15" sets the exit
 * four years early.
 */
describe('the lease-expiry warning', () => {
  const noExit = (lease: number): ModelInputs => {
    const i = structuredClone(defaultInputs('dubai'));
    i.commercial.leaseTermYears = lease;
    i.finance.exitYear = 0;
    return i;
  };
  const warning = (lease: number) =>
    adviseInputs(noExit(lease)).find((a) => a.key === 'leaseTermYears');

  it('names the years the capacity actually rolls off, not the term', () => {
    const a = warning(15);
    expect(a).toBeDefined();
    // The real dates for a 22-month build in four phases nine months apart.
    expect(a!.message).toContain('year 16.8');
    expect(a!.message).toContain('year 19.1');
    // And it does not claim the lease expires in the term year.
    expect(a!.message).not.toMatch(/expires altogether in year 15\b/);
  });

  it('says why the dates are later than the term, so the figure is checkable', () => {
    expect(warning(15)!.message).toContain("Each phase's lease runs from its own handover");
  });

  /*
   * The recommendation has to clear the condition that produced it. The old one offered
   * the horizon, which worked, but the old CONDITION compared the term with the horizon —
   * so had it offered the true minimum, applying it would have left the warning standing.
   */
  it('recommends a term that actually silences it', () => {
    const a = warning(15)!;
    expect(a.recommended).toBe(21);
    expect(warning(a.recommended as number)).toBeUndefined();
  });

  it('asks for no more term than the horizon needs', () => {
    // 21 years from the last handover clears a 25-year horizon; the horizon itself is
    // four years of term nobody needs.
    expect(warning(15)!.recommended).toBeLessThan(defaultInputs('dubai').technical.horizonYears);
  });

  /*
   * The false positive the category error produced: a term shorter than the horizon can
   * still outlast it, because the last handover is already years into the model.
   */
  it('stays silent on a term shorter than the horizon that still outlasts it', () => {
    expect(warning(21)).toBeUndefined();
    expect(warning(24)).toBeUndefined();
  });

  it('still fires on a term that genuinely leaves the building empty', () => {
    for (const lease of [5, 10, 15, 19]) {
      expect(warning(lease), `${lease}y`).toBeDefined();
    }
  });

  it('says nothing about a rolling book, which never expires', () => {
    expect(warning(0)).toBeUndefined();
  });
});

/*
 * THE BANDS THE RATES NEVER HAD.
 *
 * Driving a real conversation on 30 Dec 2026 answered 999,999 dollars per kW-month to the
 * contract price and 999,999 per MW to two cost rates, and this file said nothing - null and zero
 * were guarded, above was open. Since the agent now voices any advice flag on a field it has just
 * written, an unbanded rate is a figure the model accepts in silence and then reports progress on.
 */
describe('rates far from their reference', () => {
  const dubai = () => defaultInputs('dubai');

  it('stops a contract price an order of magnitude above the market', () => {
    const i = dubai();
    const a = adviceFor(
      adviseInputs({ ...i, commercial: { ...i.commercial, pricingMode: 'price', priceUsdPerKwMonth: 999_999 } }),
      'commercial',
      'priceUsdPerKwMonth',
    );
    expect(a?.level).toBe('stop');
    /* Named as the unit slip it is, and offering the regional figure, so the fix is one phrase. */
    expect(a?.message).toMatch(/per kW per month/);
    expect(a?.recommended).toBe(165);
  });

  it('asks about a price that is high but could be signed', () => {
    const i = dubai();
    const a = adviceFor(
      adviseInputs({ ...i, commercial: { ...i.commercial, pricingMode: 'price', priceUsdPerKwMonth: 165 * 4 } }),
      'commercial',
      'priceUsdPerKwMonth',
    );
    expect(a?.level, 'four times the reference asks, it does not refuse').toBe('check');
    expect(a?.message).toMatch(/term sheet/);
  });

  it('leaves a price inside the band alone', () => {
    const i = dubai();
    for (const price of [165, 165 * 2.5, 165 * 0.5]) {
      const a = adviceFor(
        adviseInputs({ ...i, commercial: { ...i.commercial, pricingMode: 'price', priceUsdPerKwMonth: price } }),
        'commercial',
        'priceUsdPerKwMonth',
      );
      expect(a, `${price} should pass unremarked`).toBeUndefined();
    }
  });

  it('stops a per-kW figure typed into a per-MW cost field', () => {
    const i = dubai();
    const a = adviceFor(
      adviseInputs({ ...i, cost: { ...i.cost, electricalUsdPerMw: 3_940_000 * 12 } }),
      'cost',
      'electricalUsdPerMw',
    );
    expect(a?.level).toBe('stop');
    expect(a?.message).toMatch(/per megawatt/);
  });

  it('asks about a cost rate well off the reference without refusing it', () => {
    const i = dubai();
    const a = adviceFor(adviseInputs({ ...i, cost: { ...i.cost, shellUsdPerMw: 2_100_000 * 4 } }), 'cost', 'shellUsdPerMw');
    expect(a?.level).toBe('check');
    expect(a?.recommended).toBe(2_100_000);
  });

  it('leaves the reference rates themselves alone', () => {
    const list = adviseInputs(dubai());
    for (const key of ['shellUsdPerMw', 'electricalUsdPerMw', 'mechanicalUsdPerMw', 'fitOutUsdPerMw']) {
      expect(adviceFor(list, 'cost', key), `${key} at its default must not be flagged`).toBeUndefined();
    }
  });
});
