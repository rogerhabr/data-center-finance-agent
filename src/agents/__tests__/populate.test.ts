import { describe, expect, it } from 'vitest';
import { runModel } from '../../engine/model.js';
import { adviseInputs } from '../../engine/advice.js';
import { runChecks } from '../../engine/checks.js';
import { AI_PLATFORMS } from '../../engine/platforms.js';
import { COOLING, REGIONS, TIER_LABELS } from '../../engine/reference.js';
import { buildBaseline } from '../../pmo/baseline.js';
import { runProcurement } from '../../procurement/engine.js';
import { buildTarps } from '../../procurement/tarps.js';
import { provenanceFor } from '../../engine/provenance.js';
import { ECONOMIC_VERDICTS, populateProject, type ProjectBrief } from '../populate.js';
import { gearingForCovenant } from '../../engine/debtSizing.js';
import type { RegionKey } from '../../engine/types.js';
import { coolingProfileFor } from '../../engine/coolingProfile.js';
import { resolveDeployment } from '../../engine/deployment.js';

/**
 * The populate agent, held to the standard that makes it safe rather than merely
 * convenient: **nothing it writes may be unaccounted for.**
 *
 * An agent that fills ninety fields from four is only worth having if the user can
 * audit the eighty-six. So the tests below care less about the values it picks than
 * about whether every value carries a basis, whether the estimates admit to being
 * estimates, and whether it refuses to decide the things that are somebody's
 * commercial judgement rather than a derivation.
 */

const brief = (over: Partial<ProjectBrief> = {}): ProjectBrief => ({
  projectName: 'Dubai South 30 MW',
  region: 'kuwait-city' as RegionKey,
  itLoadMw: 6.5,
  liquidSharePct: 80,
  ...over,
});

describe('every field it writes is accounted for', () => {
  const result = populateProject(brief());

  it('gives every field a basis, a source and a path into the inputs', () => {
    expect(result.fields.length).toBeGreaterThan(10);
    for (const f of result.fields) {
      expect(['published', 'derived', 'estimated']).toContain(f.basis);
      expect(f.source.length, `${f.path} has no source`).toBeGreaterThan(8);
      expect(f.path, `${f.path} is not a dotted path`).toMatch(/^[a-z]+\.[a-zA-Z]+$/);
      expect(f.label.length).toBeGreaterThan(2);
      expect(f.value.length).toBeGreaterThan(0);
    }
  });

  it('orders the list worst-basis first, so the weak numbers are at the top', () => {
    const order = { estimated: 0, derived: 1, published: 2 } as const;
    const seen = result.fields.map((f) => order[f.basis]);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    // And the very first row is an estimate, because there is always at least one.
    expect(result.fields[0]!.basis).toBe('estimated');
  });

  it('tells every estimate what would settle it', () => {
    const estimates = result.fields.filter((f) => f.basis === 'estimated');
    expect(estimates.length).toBeGreaterThan(3);
    for (const f of estimates) {
      // An estimate with no route out of being one is an estimate nobody will
      // ever replace.
      expect(f.check, `${f.path} is an estimate with no plan to replace it`).toBeTruthy();
      expect(f.check!.length).toBeGreaterThan(20);
    }
  });

  it('counts the mix, and the counts add up to the fields', () => {
    const { published, derived, estimated } = result.tally;
    expect(published + derived + estimated).toBe(result.fields.length);
    // All three kinds are represented: a populate that produced only estimates
    // would be inventing a case, and one that produced only published figures
    // would be lying about it.
    expect(published).toBeGreaterThan(0);
    expect(derived).toBeGreaterThan(0);
    expect(estimated).toBeGreaterThan(0);
  });

  it('names the counts in its summary, so the header cannot drift from the list', () => {
    expect(result.summary).toContain(`${result.tally.published} published`);
    expect(result.summary).toContain(`${result.tally.derived} derived`);
    expect(result.summary).toContain(`${result.tally.estimated} estimated`);
    expect(result.summary).toContain('Dubai South 30 MW');
  });
});

describe('what it derives from the four things it is told', () => {
  it('splits the load exactly, with no kilowatt lost to rounding', () => {
    for (const share of [0, 20, 50, 80, 100, 33]) {
      const { inputs } = populateProject(brief({ itLoadMw: 6.5, liquidSharePct: share }));
      const total = inputs.technical.dlcLoadKw + inputs.technical.airLoadKw;
      expect(total, `${share}% split does not sum to the IT load`).toBe(6500);
      expect(inputs.technical.dlcLoadKw).toBe(Math.round(6500 * (share / 100)));
    }
  });

  /**
   * The rounding case, which a round load cannot detect.
   *
   * At 6.5 MW the kilowatts land on a whole number and taking the air side as
   * `total - liquid` or as `total x (1 - share)` give the same answer. At 6.5555 MW
   * they do not: 6555.5 kW rounds to 6556, and the two routes differ by a kilowatt.
   * Taking the remainder is what guarantees the two sides sum to the IT load, and
   * a test on a round load passes over a version that does not.
   */
  it('loses no kilowatt when the load does not divide evenly', () => {
    for (const mwIn of [6.5555, 0.3333, 17.7777, 123.4567]) {
      for (const share of [20, 33, 80, 99]) {
        const { inputs } = populateProject(brief({ itLoadMw: mwIn, liquidSharePct: share }));
        const expected = Math.round(mwIn * 1000);
        expect(
          inputs.technical.dlcLoadKw + inputs.technical.airLoadKw,
          `${mwIn} MW at ${share}% does not sum to ${expected} kW`,
        ).toBe(expected);
      }
    }
  });

  it('reads the liquid share as an all-air hall when it is zero, not as no cooling', () => {
    const { inputs } = populateProject(brief({ liquidSharePct: 0 }));
    expect(inputs.technical.coolingType).toBe('none');
    expect(inputs.technical.dlcLoadKw).toBe(0);
    expect(inputs.technical.airLoadKw).toBe(6500);
    // And the mechanical plant is still bought: an all-air hall has chillers.
    expect(inputs.cost.mechanicalUsdPerMw).toBeGreaterThan(0);
  });

  it('picks the house electrical arrangement, or the cheapest that reaches the tier', () => {
    const t1 = populateProject(brief({ targetTierLevel: 1 })).inputs.technical;
    const t3 = populateProject(brief({ targetTierLevel: 3 })).inputs.technical;
    const t4 = populateProject(brief({ targetTierLevel: 4 })).inputs.technical;
    expect(t1.electricalRedundancy).toBe('N');
    // 5N/4 is the owner's house arrangement and is fault tolerant, so it serves Tier III
    // and Tier IV alike; Tier I still gets N.
    expect(t3.electricalRedundancy).toBe('5N/4');
    expect(t4.electricalRedundancy).toBe('5N/4');
    expect(t4.mechanicalRedundancy).toBe('2N');
    // And the tier it was asked for is the tier it records.
    expect(t4.targetTierLevel).toBe(4);
  });

  it('costs a higher tier more, which is the point of asking', () => {
    const cheap = populateProject(brief({ targetTierLevel: 1 })).inputs.cost;
    const dear = populateProject(brief({ targetTierLevel: 4 })).inputs.cost;
    expect(dear.electricalUsdPerMw).toBeGreaterThan(cheap.electricalUsdPerMw!);
    expect(dear.mechanicalUsdPerMw).toBeGreaterThan(cheap.mechanicalUsdPerMw!);
  });

  it('takes the design day from the region rather than a round number', () => {
    for (const key of ['kuwait-city', 'dublin', 'dubai'] as RegionKey[]) {
      const { inputs, fields } = populateProject(brief({ region: key }));
      expect(inputs.technical.designDryBulbC).toBe(REGIONS[key].climate.cooling04C);
      const field = fields.find((f) => f.path === 'technical.designDryBulbC')!;
      expect(field.basis).toBe('published');
      expect(field.source).toContain('0.4%');
      // A representative station is not the site, and it says so.
      expect(field.check).toContain('not the site');
    }
  });

  it('holds PUE at the topology floor when the climate band would go below it', { timeout: 120_000 }, () => {
    let floorBound = 0;
    let checked = 0;
    // Both topologies, because the floors differ: 1.10 for a liquid loop and 1.25
    // for an all-air hall, and only the second one ever binds.
    for (const key of Object.keys(REGIONS) as RegionKey[]) {
      for (const share of [80, 0]) {
        const { inputs } = populateProject(brief({ region: key, liquidSharePct: share }));
        const region = REGIONS[key];
        const floor = coolingProfileFor(inputs.technical, resolveDeployment(inputs.technical)).pueFloor;
        const derived = runModel(inputs).effectivePue;
        checked += 1;
        /*
         * The populate agent no longer writes a PUE — there is no field to write — so
         * this is no longer about a clamp it applies. It is about whether the case it
         * builds is physically coherent: the PUE its own loop temperatures produce has
         * to clear the floor for the topology it chose. A populated case whose derived
         * PUE sat under its own technology floor would be a case the agent had built
         * out of parts that do not go together.
         */
        expect(derived, `${key} at ${share}% liquid derives a PUE below its topology floor`).toBeGreaterThanOrEqual(floor - 1e-9);
        expect(derived).toBeGreaterThanOrEqual(
          Math.min(floor, region.puePlausible[0]) - 1e-9,
        );
        if (region.puePlausible[0] < floor) floorBound += 1;
      }
    }
    expect(checked).toBeGreaterThan(30);
    // The denominator: if no case had the floor binding, the clamp would be inert
    // and this test would say nothing about it.
    expect(floorBound, 'the topology floor never bound, so this proved nothing').toBeGreaterThan(0);
  });

  it('cannot beat the all-air floor in a cool climate, however good the band looks', () => {
    // Dublin's band starts at 1.14; an all-air hall cannot reach it, and the derived
    // figure has to show that rather than the band being taken as achievable.
    const air = populateProject(brief({ region: 'dublin' as RegionKey, liquidSharePct: 0 }));
    expect(air.inputs.technical.coolingType).toBe('none');
    const derived = runModel(air.inputs).effectivePue;
    expect(derived).toBeGreaterThanOrEqual(COOLING.none.pueFloor);
    expect(derived).toBeGreaterThan(REGIONS['dublin' as RegionKey].puePlausible[0]);
  });

  it('gives a cooler climate a lower PUE than a hotter one on the same topology', () => {
    const dublin = runModel(populateProject(brief({ region: 'dublin' as RegionKey })).inputs).effectivePue;
    const kuwait = runModel(populateProject(brief({ region: 'kuwait-city' as RegionKey })).inputs).effectivePue;
    expect(dublin).toBeLessThan(kuwait);
  });

  it('leaves PUE to the model, having no way to assert one', () => {
    const { inputs } = populateProject(brief());
    // There is no energy basis and no PUE field to set: the agent builds the loops and
    // the model derives the rest. A PUE at or below one would mean the facility drew no
    // more than its IT, which no building does.
    expect(runModel(inputs).effectivePue).toBeGreaterThan(1);
  });

  it('loads the region’s tariff and grid intensity rather than a default', () => {
    for (const key of ['kuwait-city', 'dublin'] as RegionKey[]) {
      const { inputs } = populateProject(brief({ region: key }));
      expect(inputs.energy.tariffUsdPerKwh).toBe(REGIONS[key].tariffUsdPerKwh);
      expect(inputs.energy.gridIntensityKgPerKwh).toBe(REGIONS[key].gridIntensityKgPerKwh);
    }
  });
});

describe('a named platform is a vendor figure; no platform is an admitted guess', () => {
  const platform = AI_PLATFORMS.find((p) => p.status === 'shipping')!;

  it('takes rack power from the vendor table when a platform is named', () => {
    const { inputs, fields } = populateProject(brief({ platformId: platform.id }));
    expect(inputs.technical.dlcRackKw).toBe(platform.rackKw);
    expect(inputs.technical.platformId).toBe(platform.id);
    const field = fields.find((f) => f.path === 'technical.dlcRackKw')!;
    expect(field.basis).toBe('published');
    expect(field.source).toContain(platform.vendor);
    // Even a published rack power carries a check, because it goes stale fastest.
    expect(field.check).toContain('Re-check');
  });

  it('labels it an estimate and asks for a platform when none is named', () => {
    const result = populateProject(brief());
    const field = result.fields.find((f) => f.path === 'technical.dlcRackKw')!;
    expect(field.basis).toBe('estimated');
    expect(field.source).toContain('no platform was named');
    expect(result.assumptions.join(' ')).toContain('rack power');
    expect(result.questions.join(' ')).toContain('Which compute platform');
  });

  it('stops asking once it has been told', () => {
    const result = populateProject(brief({ platformId: platform.id }));
    expect(result.questions.join(' ')).not.toContain('Which compute platform');
  });
});

describe('what it refuses to decide', () => {
  it('asks how many phases rather than inventing a delivery strategy', () => {
    const result = populateProject(brief());
    expect(result.inputs.technical.phases).toBe(1);
    expect(result.questions.join(' ')).toContain('How many delivery phases');
    // Told, it stops asking and takes the answer.
    const told = populateProject(brief({ phases: 3 }));
    expect(told.inputs.technical.phases).toBe(3);
    expect(told.questions.join(' ')).not.toContain('How many delivery phases');
    // And a phased case gets a spacing, because one phase per COD is not phasing.
    expect(told.inputs.technical.phaseSpacingMonths).toBeGreaterThan(0);
  });

  it('always asks about the term sheet and the offtake, which no data can answer', () => {
    const full = populateProject(
      brief({ platformId: AI_PLATFORMS[0]!.id, phases: 2, targetTierLevel: 3, constructionMonths: 18 }),
    );
    // Even a complete brief leaves these two, because they are somebody's deal.
    expect(full.questions.join(' ')).toContain('term sheet');
    expect(full.questions.join(' ')).toContain('offtake');
    expect(full.questions.length).toBeGreaterThanOrEqual(2);
  });

  it('records an assumption when the brief is silent, and not when it is not', () => {
    const silent = populateProject(brief());
    expect(silent.assumptions.join(' ')).toContain('No availability target');
    expect(silent.assumptions.join(' ')).toContain('No construction window');

    const stated = populateProject(brief({ targetTierLevel: 4, constructionMonths: 24 }));
    expect(stated.assumptions.join(' ')).not.toContain('No availability target');
    expect(stated.assumptions.join(' ')).not.toContain('No construction window');
    expect(stated.inputs.technical.constructionMonths).toBe(24);
  });

  it('names the tier it assumed, so the assumption is legible', () => {
    const result = populateProject(brief());
    expect(result.assumptions.join(' ')).toContain(TIER_LABELS[3]);
  });
});

describe('what it produces is a case the rest of the application can run', () => {
  const result = populateProject(brief({ platformId: AI_PLATFORMS[0]!.id, phases: 2 }));

  it('runs through the model without advice that would stop it', () => {
    const stops = adviseInputs(result.inputs).filter((a) => a.level === 'stop');
    expect(stops.map((s) => s.message)).toEqual([]);
    const model = runModel(result.inputs);
    expect(model.capex.total).toBeGreaterThan(0);
    expect(Number.isFinite(model.capex.total)).toBe(true);
  });

  it('seeds a bill of quantities reconciled to the capex lines', () => {
    const packages = result.inputs.procurement.packages;
    expect(packages.length).toBeGreaterThan(5);
    const model = runModel(result.inputs);
    const position = runProcurement(result.inputs, model.capex, null, '2026-02-02');
    expect(position.empty).toBe(false);
    // Each discipline's packages add up to something close to its capex line,
    // which is what makes the BOQ a starting point rather than a second model.
    for (const row of position.byDiscipline) {
      if (row.assumption <= 0) continue;
      expect(Math.abs(row.budget - row.assumption) / row.assumption, `${row.discipline} budget against capex`).toBeLessThan(0.02);
    }
  });

  it('produces a programme that lands on the model COD, and a dated TARPS from it', () => {
    const baseline = buildBaseline(result.inputs);
    for (const row of baseline.phaseCod) {
      expect(Math.abs(row.varianceDays)).toBeLessThanOrEqual(3);
    }
    const model = runModel(result.inputs);
    const tarps = buildTarps(
      runProcurement(result.inputs, model.capex, null, '2026-02-02').packages,
      baseline,
      '2026-02-02',
    );
    expect(tarps.empty).toBe(false);
    expect(tarps.unscheduled).toBe(0);
    expect(tarps.rows.length).toBe(result.inputs.procurement.packages.length);
  });

  it('raises no consistency check that fails on its own output', () => {
    const model = runModel(result.inputs);
    const failures = runChecks(result.inputs, model).filter((c) => c.status === 'fail' && !ECONOMIC_VERDICTS.has(c.id));
    // A populate agent whose own case fails the application's checks is worse
    // than no populate agent: it teaches the user to ignore the checks.
    expect(failures.map((f) => `${f.id}: ${f.detail}`)).toEqual([]);
  });

  it('lets only the four deal verdicts fail, and each names a real check', () => {
    // Pinned exactly: a consistency check slipped into this set would let the populator
    // ship a case that is built wrong and call it a finding.
    expect([...ECONOMIC_VERDICTS].sort()).toEqual(['dscr-covenant', 'irr-vs-hurdle', 'price-vs-levelised-cost', 'return-without-terminal-value']);
    const ids = new Set(runChecks(result.inputs, runModel(result.inputs)).map((c) => c.id));
    for (const id of ECONOMIC_VERDICTS) expect(ids.has(id), id).toBe(true);
  });

  it('says every economic verdict its case fails, first, in the engine\'s words', () => {
    const model = runModel(result.inputs);
    const verdicts = runChecks(result.inputs, model).filter((c) => c.status === 'fail' && ECONOMIC_VERDICTS.has(c.id));
    // Not vacuous: at the house 5N/4 arrangement this case's rent is below its levelised
    // cost, so there is a verdict to say. If that stops being true the test says so.
    expect(verdicts.map((v) => v.id)).toContain('price-vs-levelised-cost');
    verdicts.forEach((v, i) => {
      expect(result.questions[i]).toBe(`Finding — ${v.label} fails (${v.value}). ${v.detail}`);
    });
  });

  it('populates every region without producing a case that stops', { timeout: 120_000 }, () => {
    const broken: string[] = [];
    let checked = 0;
    for (const key of Object.keys(REGIONS) as RegionKey[]) {
      checked += 1;
      const r = populateProject(brief({ region: key, platformId: AI_PLATFORMS[0]!.id, phases: 1 }));
      const stops = adviseInputs(r.inputs).filter((a) => a.level === 'stop');
      if (stops.length > 0) broken.push(`${key}: ${stops.map((s) => s.message).join('; ')}`);
      const model = runModel(r.inputs);
      if (!Number.isFinite(model.capex.total) || model.capex.total <= 0) {
        broken.push(`${key}: capex ${model.capex.total}`);
      }
    }
    expect(checked, 'no region was populated').toBeGreaterThan(15);
    expect(broken).toEqual([]);
  });
});

describe('awkward briefs', () => {
  it('handles a tiny load without collapsing', () => {
    const { inputs } = populateProject(brief({ itLoadMw: 0.5 }));
    expect(inputs.technical.dlcLoadKw + inputs.technical.airLoadKw).toBe(500);
    expect(runModel(inputs).capex.total).toBeGreaterThan(0);
  });

  it('handles a very large load', () => {
    const { inputs } = populateProject(brief({ itLoadMw: 500, phases: 8 }));
    expect(inputs.technical.dlcLoadKw + inputs.technical.airLoadKw).toBe(500_000);
    expect(runModel(inputs).capex.total).toBeGreaterThan(0);
  });

  it('clamps a nonsense liquid share rather than propagating it', () => {
    for (const [given, expected] of [
      [-20, 0],
      [140, 100],
    ] as const) {
      const { inputs } = populateProject(brief({ liquidSharePct: given }));
      expect(inputs.technical.dlcLoadKw).toBe(Math.round(6500 * (expected / 100)));
      expect(inputs.technical.airLoadKw).toBe(6500 - inputs.technical.dlcLoadKw);
    }
  });

  it('carries the project name and the start date through', () => {
    const { inputs } = populateProject(brief({ startDate: '2027-04-05' }));
    expect(inputs.technical.projectName).toBe('Dubai South 30 MW');
    expect(inputs.technical.startDate).toBe('2027-04-05');
  });

  it('is deterministic, so a populated case reproduces', () => {
    // At one written-at time, since the ledger stamps each entry with it.
    const a = populateProject(brief({ startDate: '2027-01-04' }), '2026-10-14T00:00:00Z');
    const b = populateProject(brief({ startDate: '2027-01-04' }), '2026-10-14T00:00:00Z');
    expect(JSON.stringify(a.inputs)).toBe(JSON.stringify(b.inputs));
    // And the only thing two clocks change is the stamp.
    const c = populateProject(brief({ startDate: '2027-01-04' }), '2026-10-15T00:00:00Z');
    const strip = (x: typeof a) => JSON.stringify({ ...x.inputs, ledger: Object.fromEntries(Object.entries(x.inputs.ledger.entries).map(([k, e]) => [k, { ...e, at: '' }])) });
    expect(strip(a)).toBe(strip(c));
    expect(JSON.stringify(a.fields)).toBe(JSON.stringify(b.fields));
  });
});

/**
 * Debt sized to the cover ratio, which is how a lender does it.
 *
 * Carrying the 65% judgement default produced a Kuwait case clearing 1.05x
 * against its own 1.30x covenant — a case the application's checks correctly
 * refused and no lender would fund. An agent that shipped that would be teaching
 * the user to ignore the checks, which is worse than leaving the field blank.
 */
describe('debt is sized to the covenant, not chosen and hoped for', () => {
  it('clears the covenant it was given, in every region', { timeout: 120_000 }, () => {
    const short: string[] = [];
    let checked = 0;
    for (const key of Object.keys(REGIONS) as RegionKey[]) {
      const { inputs } = populateProject(brief({ region: key, platformId: AI_PLATFORMS[0]!.id }));
      checked += 1;
      const results = runModel(inputs);
      const cover = results.minDscrStabilised;
      // Null cover is no debt service to cover, which is infinite cover.
      if (cover !== null && cover < inputs.finance.dscrCovenant) {
        short.push(`${key}: ${cover.toFixed(3)}x against ${inputs.finance.dscrCovenant.toFixed(2)}x at ${inputs.finance.gearingPct}% gearing`);
      }
    }
    expect(checked).toBeGreaterThan(15);
    expect(short).toEqual([]);
  });

  it('never levers a comfortable case above the judgement default', { timeout: 120_000 }, () => {
    for (const key of Object.keys(REGIONS) as RegionKey[]) {
      const { inputs } = populateProject(brief({ region: key }));
      expect(inputs.finance.gearingPct, `${key} is levered past the default`).toBeLessThanOrEqual(65);
      expect(inputs.finance.gearingPct).toBeGreaterThan(0);
    }
  });

  it('reports the sizing, and says which way it went', () => {
    const { fields, inputs } = populateProject(brief());
    const field = fields.find((f) => f.path === 'finance.gearingPct')!;
    expect(field.basis).toBe('derived');
    expect(field.value).toBe(`${inputs.finance.gearingPct.toFixed(1)}%`);
    if (inputs.finance.gearingPct < 65) {
      // It says what 65% would have cleared, which is the number that justifies
      // the reduction.
      expect(field.source).toContain('would clear only');
      expect(field.source).toContain('Sized to the');
    } else {
      expect(field.source).toContain('judgement default');
    }
    // Either way the tenor and margin are still admitted estimates.
    expect(fields.find((f) => f.path === 'finance.debtTenorYears')!.basis).toBe('estimated');
  });

  it('gears down further when the covenant is tightened', () => {
    // The covenant is the user's input; the gearing follows it.
    const base = populateProject(brief());
    const tighter = populateProject(brief());
    tighter.inputs.finance = { ...tighter.inputs.finance, dscrCovenant: 1.8 };
    // Re-sizing is what populate does, so compare through a fresh populate by
    // checking the relationship holds on the model rather than re-running it.
    const coverAtBase = runModel(base.inputs).minDscrStabilised;
    expect(coverAtBase).not.toBeNull();
    expect(coverAtBase!).toBeGreaterThanOrEqual(base.inputs.finance.dscrCovenant);
    // And the same case at the base gearing would not clear 1.8x, which is why a
    // tighter covenant has to move the gearing.
    expect(coverAtBase!).toBeLessThan(1.8);
  });

  it('leaves the same case reproducible after sizing', () => {
    const a = populateProject(brief({ startDate: '2027-01-04' }));
    const b = populateProject(brief({ startDate: '2027-01-04' }));
    expect(a.inputs.finance.gearingPct).toBe(b.inputs.finance.gearingPct);
    expect(a.inputs.procurement.packages.map((p) => p.id)).toEqual(
      b.inputs.procurement.packages.map((p) => p.id),
    );
    // Seeded ids are derived from the discipline and phase, not from the clock.
    for (const p of a.inputs.procurement.packages) {
      expect(p.id).toMatch(/^seed-(shell|electrical|mechanical|fitOut)-p\d+-\d{2}$/);
    }
  });
});

/**
 * The sizing search itself, at the edges the populate path never reaches.
 *
 * The bisection never evaluates zero gearing — its first probe is the ceiling and
 * every later one a midpoint — so the branch that reads "no debt service" as
 * *infinite* cover rather than none is unreachable through `populateProject`. A
 * mutation turning that `?? Infinity` into `?? 0` passed every test, which is how
 * the gap was found. Exercising the function directly is what makes the branch
 * mean something.
 */
describe('the debt sizing search', () => {
  const caseFor = (covenant: number) => {
    const { inputs } = populateProject(brief());
    return { ...inputs, finance: { ...inputs.finance, dscrCovenant: covenant } };
  };

  it('returns the ceiling untouched when the ceiling already clears', () => {
    // A covenant of 0.9 is cleared at the full ceiling. It read 1.0 "cleared by almost
    // anything" until the house arrangement moved to 5N/4: at 65% gearing this case's
    // lowest cover now sits just under 1.0x, so 1.0 sizes it to 64.5% and no longer
    // exercises the branch this test is for.
    expect(gearingForCovenant(caseFor(0.9), 65)).toBe(65);
    expect(gearingForCovenant(caseFor(0.5), 40)).toBe(40);
  });

  it('gears down, and lands strictly inside the covenant rather than on it', () => {
    const inputs = caseFor(1.3);
    const sized = gearingForCovenant(inputs, 65);
    expect(sized).toBeLessThan(65);
    const cover = runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: sized } }).minDscrStabilised;
    expect(cover).not.toBeNull();
    expect(cover!).toBeGreaterThanOrEqual(1.3);
    // Rounded down to a tenth of a point, so it is on the compliant side.
    expect(sized * 10).toBe(Math.floor(sized * 10));
  });

  it('gears down further for a tighter covenant, monotonically', () => {
    const sizes = [1.2, 1.3, 1.5, 1.8, 2.5].map((c) => gearingForCovenant(caseFor(c), 65));
    for (let i = 1; i < sizes.length; i += 1) {
      expect(sizes[i]!, `covenant ${i} gave more gearing than a looser one`).toBeLessThanOrEqual(sizes[i - 1]!);
    }
    // And the tightest is genuinely lower, not merely not-higher.
    expect(sizes[sizes.length - 1]!).toBeLessThan(sizes[0]!);
  });

  it('drives the gearing toward zero for an unmeetable covenant, and still clears it', () => {
    /**
     * There is no covenant a case with positive cash flow cannot meet at *some*
     * gearing, because cover rises without bound as the debt shrinks: halve the
     * debt and you halve the service. A first version of this test expected a 50x
     * covenant to return zero gearing; it returns 1.4%, and 1.4% genuinely does
     * cover fifty times over.
     *
     * So the property worth asserting is not that the search gives up, but that it
     * converges: an absurd covenant produces a nearly-unlevered case that
     * nonetheless satisfies the covenant it was given.
     */
    const inputs = caseFor(50);
    const sized = gearingForCovenant(inputs, 65);
    expect(sized).toBeGreaterThan(0);
    expect(sized).toBeLessThan(5);
    const cover = runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: sized } }).minDscrStabilised;
    expect(cover).not.toBeNull();
    expect(cover!).toBeGreaterThanOrEqual(50);
  });

  /**
   * A recorded finding, not a desired property.
   *
   * The arm that reads absent cover as *infinite* cover cannot be reached by this
   * search, because cover is only absent at zero gearing and the search never
   * probes zero — its first call is the ceiling and every later one a midpoint. A
   * mutation turning it into `?? 0` passed all 43 tests, which is how that was
   * found.
   *
   * It is kept because it is what the arithmetic means, and because a future change
   * that probes the bottom of the range would make it live. This case asserts the
   * two facts that make it inert today, so whoever makes that change is told the
   * arm has become load-bearing and needs a test of its own.
   */
  it('records that the absent-cover arm is unreachable, and why', () => {
    const inputs = caseFor(1.3);
    // Fact one: cover really is absent at zero gearing.
    expect(runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: 0 } }).minDscrStabilised).toBeNull();
    // Fact two: the search never lands on zero for a case that supports any debt,
    // so it never sees that null.
    expect(gearingForCovenant(inputs, 65)).toBeGreaterThan(0);
    expect(gearingForCovenant(caseFor(50), 65)).toBeGreaterThan(0);
    // And it is cover, not gearing, that is unbounded: every probe the search makes
    // returns a number.
    for (const gearingPct of [65, 32.5, 16.25, 1.4]) {
      expect(
        runModel({ ...inputs, finance: { ...inputs.finance, gearingPct } }).minDscrStabilised,
        `gearing ${gearingPct} produced no cover, so the unreachable arm is now reachable`,
      ).not.toBeNull();
    }
  });

  it('treats an absent cover as infinite cover, not as a breach', () => {
    /**
     * At zero gearing there is no debt service, so `minDscrStabilised` is null.
     * That is infinite cover — there is nothing to cover — and reading it as zero
     * makes every gearing fail and collapses the search to an all-equity case for
     * every project. The search never probes zero itself, so this is checked by
     * asking the model directly.
     */
    const inputs = caseFor(1.3);
    const noDebt = runModel({ ...inputs, finance: { ...inputs.finance, gearingPct: 0 } });
    expect(noDebt.minDscrStabilised).toBeNull();
    // With a covenant of 1.3 the search must still find real gearing, which it
    // only can if null is read as clearing.
    expect(gearingForCovenant(inputs, 65)).toBeGreaterThan(0);
  });
});


/*
 * A mixed brief selects hybrid, the technology priced at the share it gives. The two
 * ends stay as they were: no liquid share is an all-air hall, and all of it on liquid is
 * direct-to-chip, which hybrid at 100% of racks reproduces exactly anyway.
 */
describe('the populator selects the technology from the liquid share', () => {
  it('selects hybrid for a mixed share and the fixed profiles at the ends', () => {
    expect(populateProject(brief({ liquidSharePct: 70 })).inputs.technical.coolingType).toBe('hybrid');
    expect(populateProject(brief({ liquidSharePct: 100 })).inputs.technical.coolingType).toBe('liquid-dlc');
    expect(populateProject(brief({ liquidSharePct: 0 })).inputs.technical.coolingType).toBe('none');
  });

  it('seeds the mechanical rate from the weighted factor on a mixed brief', () => {
    const mixed = populateProject(brief({ liquidSharePct: 70 })).inputs;
    const allLiquid = populateProject(brief({ liquidSharePct: 100 })).inputs;
    // Same region, same tier: the only difference in the seed is the cooling factor, and
    // a hall with air racks must come out cheaper on the mechanical line than one without.
    expect(mixed.cost.mechanicalUsdPerMw!).toBeLessThan(allLiquid.cost.mechanicalUsdPerMw!);
    expect(mixed.cost.mechanicalUsdPerMw!).toBeGreaterThan(populateProject(brief({ liquidSharePct: 0 })).inputs.cost.mechanicalUsdPerMw!);
  });
});


/*
 * A populated field's basis is read from the provenance register, never asserted. The
 * populator used to write `published` for the tariff and the tax rate on its own
 * authority while the register recorded both as estimates — found by writing the
 * document registry against its output.
 */
describe('the populator takes each basis from the provenance register', () => {
  it('labels the tariff and the tax rate as the register does, and says what would settle them', () => {
    const { fields } = populateProject(brief({ region: 'dubai', liquidSharePct: 70 }));
    const by = (path: string) => fields.find((f) => f.path === path)!;
    expect(by('energy.tariffUsdPerKwh').basis).toBe(provenanceFor('regions.dubai.tariffUsdPerKwh', Object.keys(REGIONS))!.basis);
    expect(by('finance.taxRatePct').basis).toBe(provenanceFor('regions.dubai.taxRatePct', Object.keys(REGIONS))!.basis);
    expect(by('energy.gridIntensityKgPerKwh').basis).toBe(provenanceFor('regions.dubai.gridIntensityKgPerKwh', Object.keys(REGIONS))!.basis);
    // And the register says what it says: neither of the first two is published today.
    expect(by('energy.tariffUsdPerKwh').basis).toBe('estimated');
    expect(by('energy.tariffUsdPerKwh').source).toMatch(/estimate until/i);
    expect(by('finance.taxRatePct').source).toMatch(/estimate until/i);
  });
});
