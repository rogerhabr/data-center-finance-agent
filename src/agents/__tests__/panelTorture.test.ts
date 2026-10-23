import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { runPanel } from '../panel.js';
import { programmeFromXer } from '../../pmo/programme.js';
import { xerFixture } from '../../pmo/__tests__/fixture.js';
import { standardBoq } from '../../procurement/boq.js';
import type { ModelInputs } from '../../engine/types.js';
import type { AgentReport } from '../types.js';

/**
 * The panel, driven to failure.
 *
 * Five agents write text that reads as fact, and a wrong number in a sentence is
 * worse than a crash: nobody investigates a sentence. So every agent is run over
 * a matrix of degenerate, extreme and contradictory cases, and every string any
 * of them would put on screen is inspected.
 *
 * Two real defects came out of it and both are pinned below. Neither was a
 * throw, which is why none of the existing tests had caught them.
 */

type Case = { name: string; inputs: ModelInputs };

function buildCases(): Case[] {
  const cases: Case[] = [];
  const add = (
    name: string,
    mutate: (i: ModelInputs) => void,
    from: () => ModelInputs = () => defaultInputs('dubai'),
  ) => {
    const i = structuredClone(from());
    mutate(i);
    cases.push({ name, inputs: i });
  };
  cases.push({ name: 'reference', inputs: defaultInputs('dubai') });
  cases.push({ name: 'blank', inputs: blankInputs('dubai') });

  // --- load and topology
  add('zero load', i => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 0; });
  add('air only', i => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 50000; i.technical.coolingType = 'none'; });
  add('liquid only', i => { i.technical.airLoadKw = 0; });
  add('tiny 100kW', i => { i.technical.dlcLoadKw = 80; i.technical.airLoadKw = 20; });
  add('giant 2GW', i => { i.technical.dlcLoadKw = 1_600_000; i.technical.airLoadKw = 400_000; });
  add('negative load', i => { i.technical.dlcLoadKw = -5000; i.technical.airLoadKw = -1000; });
  add('rack density 0', i => { i.technical.dlcRackKw = 0; i.technical.airRackKw = 0; });
  /*
   * PUE cannot be tortured directly any more — it is derived — so the loops are tortured
   * instead and the PUE follows. These reach further than the old `pue = 0 / 1 / 5` cases
   * did, because an absurd loop temperature also drags the COP, the free-cooling hours
   * and the hydraulics with it, which an assigned PUE never touched.
   */
  add('loop at absolute zero', i => { i.technical.fwsLiquidSupplyTempC = -273; i.technical.fwsLiquidReturnTempC = -268; });
  add('loop hotter than the chip', i => { i.technical.fwsLiquidSupplyTempC = 200; i.technical.fwsLiquidReturnTempC = 205; });
  add('inverted loop', i => { i.technical.fwsLiquidSupplyTempC = 40; i.technical.fwsLiquidReturnTempC = 20; });

  // --- phasing / horizon
  add('1 phase', i => { i.technical.phases = 1; });
  add('20 phases', i => { i.technical.phases = 20; });
  add('horizon 1yr', i => { i.technical.horizonYears = 1; });
  add('construction 0', i => { i.technical.constructionMonths = 0; });
  add('construction 120', i => { i.technical.constructionMonths = 120; });
  add('fractional months', i => { i.technical.constructionMonths = 18.5; i.technical.phaseSpacingMonths = 4.3; });

  // --- commercial
  add('price 0', i => { i.commercial.priceUsdPerKwMonth = 0; });
  add('price huge', i => { i.commercial.priceUsdPerKwMonth = 100000; });
  add('yield mode 0 target', i => { i.commercial.pricingMode = 'yield'; i.commercial.targetYieldOnCostPct = 0; });
  add('occupancy 0', i => { i.commercial.targetOccupancyPct = 0; });
  add('churn 100', i => { i.commercial.churnPct = 100; });
  add('lease term 1', i => { i.commercial.leaseTermYears = 1; });

  // --- cost
  add('zero cost basis', i => { i.cost.shellUsdPerMw = 0; i.cost.electricalUsdPerMw = 0; i.cost.mechanicalUsdPerMw = 0; i.cost.fitOutUsdPerMw = 0; i.cost.landUsd = 0; });
  add('cost index 0', i => { i.cost.regionalCostIndex = 0; });
  add('contingency 100pct', i => { i.cost.contingencyPct = 100; });

  // --- finance
  add('ungeared', i => { i.finance.gearingPct = 0; i.finance.debtTenorYears = 0; });
  add('100pct geared', i => { i.finance.gearingPct = 100; });
  add('interest 0', i => { i.finance.interestRatePct = 0; });
  add('interest 50', i => { i.finance.interestRatePct = 50; });
  add('tenor 0', i => { i.finance.debtTenorYears = 0; });
  add('exit year 0', i => { i.finance.exitYear = 0; });
  add('exit year 1', i => { i.finance.exitYear = 1; });
  add('exit past horizon', i => { i.finance.exitYear = 99; });
  add('TV entered 0', i => { i.finance.terminalValueBasis = 'entered'; i.finance.terminalValueUsd = 0; });
  add('TV entered huge', i => { i.finance.terminalValueBasis = 'entered'; i.finance.terminalValueUsd = 1e12; });
  add('tax 100', i => { i.finance.taxRatePct = 100; });

  // --- delivery / procurement
  add('programme loaded', i => { i.programme = programmeFromXer(xerFixture()); });
  add('programme very late', i => { i.programme = programmeFromXer(xerFixture({ scheduledEnd: '2040-01-01', planEnd: '2040-01-01' })); });
  add('BOQ seeded', i => { const r = runModel(i); i.procurement.packages = standardBoq(i, r.capex, r.architecture); });
  add('BOQ + programme', i => { i.programme = programmeFromXer(xerFixture()); const r = runModel(i); i.procurement.packages = standardBoq(i, r.capex, r.architecture); });
  add('BOQ on blank', i => { const r = runModel(i); i.procurement.packages = standardBoq(i, r.capex, r.architecture); }, () => blankInputs('dubai'));

  // --- combined nasties
  add('everything zero', i => {
    i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 0;
    i.commercial.priceUsdPerKwMonth = 0; i.finance.gearingPct = 0; i.finance.exitYear = 0;
  });
  add('negative everything', i => {
    i.commercial.priceUsdPerKwMonth = -50; i.cost.shellUsdPerMw = -1e6;
    i.finance.interestRatePct = -5; i.finance.gearingPct = -10;
  });
  return cases;
}

const cases = buildCases();

/**
 * Every panel, once.
 *
 * Each `runPanel` now solves three downside break-evens by re-running the whole
 * model, so a panel costs about thirty model runs. Rebuilding them inside every
 * assertion turned this suite into thirty thousand of them and it timed out
 * rather than failed, which is the least useful way for a test to go red.
 */
const panels = cases.map((c) => ({ name: c.name, report: runPanel(c.inputs, runModel(c.inputs)) }));

/** Text that should never reach a screen. */
const BAD = /NaN|Infinity|undefined|null|\[object|%%/;

/**
 * Quantities that cannot be negative in the physical world.
 *
 * The plain text checks walked straight past "-49.87 MW is the cooling design's
 * own draw", because a minus sign is not a NaN. A negative megawatt of cooling
 * is the harder failure of the two: it reads as a measurement.
 */
const IMPOSSIBLE =
  /(?<![\d\w])-\s*[\d,]+(?:\.\d+)?\s*(MW|MVA|kW|tons?|MWh|kWh|racks?|sqm|hours?|weeks?|months?|activities|packages)\b/i;

/** Every string an agent would put in front of someone. */
function visibleText(a: AgentReport): Array<[string, string]> {
  const out: Array<[string, string]> = [
    ['summary', a.summary],
    ['brief', a.brief],
    ['role', a.role],
    ['name', a.name],
  ];
  a.headline.forEach((h, n) => {
    out.push([`headline[${n}].label`, h.label], [`headline[${n}].value`, h.value]);
    if (h.note) out.push([`headline[${n}].note`, h.note]);
  });
  a.findings.forEach((f) => {
    out.push(
      [`finding(${f.id}).label`, f.label],
      [`finding(${f.id}).value`, f.value],
      [`finding(${f.id}).detail`, f.detail],
    );
  });
  [...a.consumes, ...a.produces].forEach((h) => {
    out.push([`edge(${h.id}).label`, h.label], [`edge(${h.id}).value`, h.value], [`edge(${h.id}).why`, h.why]);
  });
  return out;
}

describe('the detectors themselves', () => {
  it('catch the strings they exist to catch', () => {
    // A test suite whose detector does not fire proves only that it ran.
    expect(BAD.test('$NaN/yr')).toBe(true);
    expect(BAD.test('covers undefined MW')).toBe(true);
    expect(IMPOSSIBLE.test('of which -49.87 MW is the draw')).toBe(true);
    expect(IMPOSSIBLE.test('-3 tons rejected')).toBe(true);
    expect(IMPOSSIBLE.test('16.00 MW of cooling')).toBe(false);
    // A hyphenated range is not a negative. "40-60 week leads" fired this and
    // failed a string that was correct, which is the other way a detector can
    // be wrong and the harder one to notice.
    expect(IMPOSSIBLE.test('$299.2M behind 40-60 week leads')).toBe(false);
    expect(IMPOSSIBLE.test('18-24 months to build')).toBe(false);
    // Still catches a real one directly after a word boundary.
    expect(IMPOSSIBLE.test('carries -3 tons')).toBe(true);
  });
});

describe('every agent, over every degenerate case', () => {
  it('runs all of them without throwing', () => {
    // Building `panels` above already ran every one of them; if any had thrown
    // this file would not have loaded. This pins the count and the fact.
    expect(cases.length).toBeGreaterThan(40);
    expect(panels).toHaveLength(cases.length);
    for (const { name, report } of panels) {
      expect(report.agents, name).toHaveLength(5);
    }
  });

  it('never writes a number it could not have measured', () => {
    for (const { name: caseName, report } of panels) {
      for (const a of report.agents) {
        for (const [where, text] of visibleText(a)) {
          expect(BAD.test(text), `${caseName} · ${a.discipline} · ${where}: ${text}`).toBe(false);
          expect(
            IMPOSSIBLE.test(text),
            `${caseName} · ${a.discipline} · ${where}: ${text}`,
          ).toBe(false);
        }
      }
    }
  });

  /**
   * A headline tile is a claim, and a claim of zero is a measurement. With no
   * tariff entered there is no bill, so the difference between two bills of
   * nothing is not "$0/yr" — it is a figure the case cannot produce yet, and
   * printing it as zero told the reader the question was settled and the answer
   * was "free". The same for a "-0%" fall and an "n/a" tile: they report a gap
   * in the case as a gap in the tool, and none of them tells anyone what to do.
   *
   * This is the defect class the panel was criticised for, so it is pinned
   * across every degenerate case rather than fixed once where it was spotted.
   */
  const DEAD_OUTPUT = [
    { pattern: /\$0(?:\.0+)?\s*(?:\/yr|a year|per\b)/i, why: 'a money figure of zero presented as a rate' },
    { pattern: /(?<![\d.])-0(?:\.0+)?%/, why: 'a signed zero percentage' },
    { pattern: /\bn\/a\b/i, why: 'an "n/a" that names neither the missing input nor where to enter it' },
  ];

  it('never presents an unmeasurable quantity as a measurement of zero', () => {
    for (const { name: caseName, report } of panels) {
      for (const a of report.agents) {
        for (const [where, text] of visibleText(a)) {
          for (const { pattern, why } of DEAD_OUTPUT) {
            expect(
              pattern.test(text),
              `${caseName} · ${a.discipline} · ${where}: ${why} — "${text}"`,
            ).toBe(false);
          }
        }
      }
    }
  });

  /** The detectors above have to be able to fail, or they prove nothing. */
  it('has detectors that catch the strings they are named for', () => {
    expect(DEAD_OUTPUT[0].pattern.test('$0/yr per 0.01 PUE')).toBe(true);
    expect(DEAD_OUTPUT[0].pattern.test('$0 a year')).toBe(true);
    expect(DEAD_OUTPUT[1].pattern.test('equity gone at -0%')).toBe(true);
    expect(DEAD_OUTPUT[2].pattern.test('n/a')).toBe(true);
    // And not to fire on the legitimate neighbours.
    expect(DEAD_OUTPUT[0].pattern.test('$12k/yr per 0.01 PUE')).toBe(false);
    expect(DEAD_OUTPUT[1].pattern.test('equity gone at -56%')).toBe(false);
    expect(DEAD_OUTPUT[1].pattern.test('0% of the year')).toBe(false);
    expect(DEAD_OUTPUT[1].pattern.test('down 10%')).toBe(false);
    expect(DEAD_OUTPUT[2].pattern.test('needs an exit')).toBe(false);
  });

  it('leaves no agent silent, and no label blank', () => {
    for (const { name: caseName, report } of panels) {
      for (const a of report.agents) {
        expect(a.findings.length, `${caseName} · ${a.discipline} reported nothing`).toBeGreaterThan(0);
        expect(a.headline.length, `${caseName} · ${a.discipline} has no headline`).toBeGreaterThan(0);
        for (const [where, text] of visibleText(a)) {
          expect(text.trim(), `${caseName} · ${a.discipline} · ${where} is blank`).not.toBe('');
        }
      }
    }
  });

  it('keeps every finding id unique, so the cards can be keyed', () => {
    for (const { name: caseName, report } of panels) {
      for (const a of report.agents) {
        const ids = a.findings.map((f) => f.id);
        expect(new Set(ids).size, `${caseName} · ${a.discipline}: ${ids.join()}`).toBe(ids.length);
      }
    }
  });

  it('never passes a case one of its own findings failed', () => {
    for (const { name: caseName, report } of panels) {
      for (const a of report.agents) {
        const failing = a.findings.some((f) => f.status === 'fail');
        if (failing) expect(a.verdict, `${caseName} · ${a.discipline}`).not.toBe('clear');
        if (!failing) expect(a.verdict, `${caseName} · ${a.discipline}`).not.toBe('blocked');
      }
    }
  });

  it('keeps both ends of every hand-off, so the graph cannot lie', () => {
    for (const { name: caseName, report: r } of panels) {
      for (const h of r.handoffs) {
        if (h.from !== 'brief') {
          const src = r.agents.find((a) => a.discipline === h.from);
          expect(src?.produces.some((x) => x.id === h.id), `${caseName}: ${h.id}`).toBe(true);
        }
        if (h.to !== 'result') {
          const dst = r.agents.find((a) => a.discipline === h.to);
          expect(dst?.consumes.some((x) => x.id === h.id), `${caseName}: ${h.id}`).toBe(true);
        }
      }
    }
  });
});

/**
 * The two defects the matrix found. Both are arithmetic that reads as fact, and
 * both survived every existing test because neither throws.
 */
describe('the defects it caught', () => {
  it('reads IT load from the same place the facility load came from', () => {
    // The panel subtracted the *stored* itLoadMw from a *derived* facility
    // load. A 100 kW hall carrying a stale 50 MW in that field reported the
    // cooling draw as minus 49.87 MW, in the agent's summary, as a fact.
    const i = structuredClone(defaultInputs('dubai'));
    i.technical.dlcLoadKw = 80;
    i.technical.airLoadKw = 20;
    // Deliberately left stale, which is exactly the state that broke it.
    i.technical.itLoadMw = 50;
    const panel = runPanel(i, runModel(i));
    const electrical = panel.agents.find((a) => a.discipline === 'electrical');
    expect(electrical?.summary).not.toMatch(IMPOSSIBLE);
    const edge = panel.handoffs.find((h) => h.id === 'mechanical-to-electrical');
    expect(edge?.value).not.toMatch(IMPOSSIBLE);
  });

  /*
   * The impossible-PUE branch, and why this no longer tries to reach it.
   *
   * It used to be reached by entering a PUE below one, which is where the defect came
   * from: the edge printed "-50.00 MW at PUE 0.00" and stated an impossibility as a
   * measured fact. There is no PUE to enter now, and the derived one cannot go below one —
   * it is one plus the electrical loss, plus the auxiliary fraction, plus a cooling term,
   * all of them positive. So the branch is unreachable through the engine.
   *
   * Asserting it anyway would have been the easy mistake: the first version of this test
   * drove the loop to -40°C, got PUE 1.62, and checked for "below 1" in a string that
   * could never contain it. What is measured instead is the premise — that the derived
   * figure stays above one across a range far outside anything designable — and the branch
   * is kept as a guard for the one way it could return: the stale-field divergence the
   * test above covers, where the facility load and the IT load come from different places.
   */
  it('cannot derive a PUE below one, which is why that branch stays a guard', () => {
    for (const supply of [-40, -20, 0, 10, 30, 60]) {
      const i = structuredClone(defaultInputs('dubai'));
      i.technical.fwsLiquidSupplyTempC = supply;
      i.technical.fwsLiquidReturnTempC = supply + 6;
      i.technical.fwsAirSupplyTempC = supply;
      i.technical.fwsAirReturnTempC = supply + 6;
      const r = runModel(i);
      expect(r.architecture.thermal.indicativePue, `supply ${supply}`).toBeGreaterThan(1);
      // The facility load is therefore never beneath the IT load it carries, which is the
      // condition the branch tests.
      expect(r.architecture.facilityLoadMw, `supply ${supply}`).toBeGreaterThan(
        r.architecture.deployment.totalItKw / 1000,
      );
      // And whatever the loop, the edge never prints an impossible number.
      const edge = runPanel(i, r).handoffs.find((h) => h.id === 'mechanical-to-electrical');
      expect(edge?.value, `supply ${supply}`).not.toMatch(IMPOSSIBLE);
    }
  });
});
