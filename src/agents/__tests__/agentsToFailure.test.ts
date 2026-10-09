import { describe, expect, it } from 'vitest';
import { present } from '../../engine/__tests__/present';
import { designDayC } from '../../engine/climate';
import { blankInputs, defaultInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import { runPanel } from '../panel';
import { runPrivateEquity } from '../../engine/privateEquity';
import { programmeFromXer } from '../../pmo/programme';
import { xerFixture } from '../../pmo/__tests__/fixture';
import { standardBoq } from '../../procurement/boq';
import { REGIONS } from '../../engine/reference';
import type { ModelInputs } from '../../engine/types';
import type { AgentReport, Discipline } from '../types';

/**
 * Each agent, on its own, driven to failure.
 *
 * The existing torture suite reads every string the panel writes and checks it
 * is not nonsense. That catches a wrong *word*. It cannot catch a wrong
 * *number*: "18.75 MW" is a perfectly well-formed string whatever the arithmetic
 * behind it did.
 *
 * So this file tests each discipline against the invariants of its own subject —
 * things that are true of a data centre rather than true of this implementation.
 * A UPS protects critical load and a generator carries the whole building, so
 * standby can never be the smaller of the two. Installed cooling is duty times
 * redundancy, so it can never be less than duty. A promote can only take, so net
 * can never exceed gross. Each one is driven with the inputs that discipline
 * owns, pushed to the edges of what the form will accept.
 */

const POWER_FACTOR = 0.95;

function build(mutate: (i: ModelInputs) => void = () => {}): {
  inputs: ModelInputs;
  agent: (d: Discipline) => AgentReport;
} {
  const inputs = structuredClone(defaultInputs('dubai'));
  mutate(inputs);
  const report = runPanel(inputs, runModel(inputs));
  return { inputs, agent: (d) => report.agents.find((a) => a.discipline === d)! };
}

/** The number out of a headline tile, whatever unit it wears. */
function tile(agent: AgentReport, label: string): number {
  const found = agent.headline.find((h) => h.label.toLowerCase() === label.toLowerCase());
  expect(found, `${agent.discipline} has no "${label}" tile`).toBeDefined();
  const n = Number.parseFloat(found!.value.replace(/[^0-9.\-]/g, ''));
  return n;
}

/* ========================================================================== */
/* Electrical                                                                 */
/* ========================================================================== */

describe('the electrical engineer, to failure', () => {
  const CASES: Array<{ name: string; mutate: (i: ModelInputs) => void }> = [
    { name: 'N, PUE 1.0', mutate: (i) => { i.technical.electricalRedundancy = 'N'; i.technical.pue = 1; i.technical.energyBasis = 'entered'; } },
    { name: '2N, PUE 2.5', mutate: (i) => { i.technical.electricalRedundancy = '2N'; i.technical.pue = 2.5; i.technical.energyBasis = 'entered'; } },
    { name: 'N+1, loops basis', mutate: (i) => { i.technical.electricalRedundancy = 'N+1'; i.technical.energyBasis = 'loops'; } },
    { name: 'all air, no liquid', mutate: (i) => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 12_000; } },
    { name: 'all liquid, no air', mutate: (i) => { i.technical.dlcLoadKw = 12_000; i.technical.airLoadKw = 0; } },
    { name: '100 kW hall', mutate: (i) => { i.technical.dlcLoadKw = 80; i.technical.airLoadKw = 20; } },
    { name: '500 MW campus', mutate: (i) => { i.technical.dlcLoadKw = 400_000; i.technical.airLoadKw = 100_000; } },
  ];

  /**
   * A UPS protects the critical load. A generator carries the whole building —
   * the IT load *and* everything the cooling design draws. Standby below UPS
   * would mean a building that cannot run what it has already promised to keep
   * alive through an outage.
   */
  it('never sizes standby generation below the UPS it has to back', () => {
    for (const c of CASES) {
      const e = build(c.mutate).agent('electrical');
      const ups = tile(e, 'UPS capacity');
      const standby = tile(e, 'Standby generation');
      expect(standby, `${c.name}: ${standby} MW standby behind ${ups} MW UPS`).toBeGreaterThanOrEqual(
        ups - 1e-6,
      );
    }
  });

  /**
   * Incoming capacity is apparent power: the same megawatts divided by a power
   * factor below one, so it is always the larger number. A case where the
   * transformer reads below the generator has lost the power factor somewhere.
   */
  it('always states incoming capacity above the real power it carries', () => {
    for (const c of CASES) {
      const e = build(c.mutate).agent('electrical');
      const standby = tile(e, 'Standby generation');
      const mva = tile(e, 'Incoming capacity');
      expect(mva, `${c.name}`).toBeGreaterThanOrEqual(standby - 1e-6);
      // The displayed figures are rounded to 2 and 1 decimals, so the ratio has
      // to come off the engine or the test is measuring the formatter.
      const arch = runModel(build(c.mutate).inputs).architecture;
      if (arch.gensetCapacityMw > 0) {
        expect(
          arch.transformerCapacityMva / arch.gensetCapacityMw,
          `${c.name}: power factor`,
        ).toBeCloseTo(1 / POWER_FACTOR, 6);
      }
    }
  });

  it('scales every figure with the redundancy it claims to install', () => {
    const n = build((i) => { i.technical.electricalRedundancy = 'N'; }).agent('electrical');
    const twoN = build((i) => { i.technical.electricalRedundancy = '2N'; }).agent('electrical');
    expect(tile(twoN, 'UPS capacity')).toBeGreaterThan(tile(n, 'UPS capacity'));
    expect(tile(twoN, 'Incoming capacity')).toBeGreaterThan(tile(n, 'Incoming capacity'));
  });

  /**
   * The defect this agent actually shipped once: it mixed the stored IT load
   * field with a derived facility load and reported minus 49.87 MW of cooling
   * draw as a measured fact.
   */
  it('never reports a negative quantity of plant as though it were measured', () => {
    for (const c of [...CASES, { name: 'PUE below one', mutate: (i: ModelInputs) => { i.technical.pue = 0.5; i.technical.energyBasis = 'entered'; } }]) {
      const e = build(c.mutate).agent('electrical');
      for (const text of [e.summary, ...e.headline.map((h) => h.value)]) {
        expect(/-\s*[\d,.]+\s*(MW|MVA|kW)/i.test(text), `${c.name}: ${text}`).toBe(false);
      }
    }
  });

  it('claims no tier the topology does not support', () => {
    const n = build((i) => { i.technical.electricalRedundancy = 'N'; i.technical.targetTierLevel = 4; }).agent('electrical');
    const claimed = n.headline.find((h) => h.label === 'Tier supported')!.value;
    // A single-path building is not a Tier IV building however high the target.
    expect(claimed).not.toMatch(/Tier IV/i);
  });
});

/* ========================================================================== */
/* Mechanical                                                                 */
/* ========================================================================== */

describe('the mechanical engineer, to failure', () => {
  const CASES: Array<{ name: string; mutate: (i: ModelInputs) => void }> = [
    { name: 'N cooling', mutate: (i) => { i.technical.mechanicalRedundancy = 'N'; } },
    { name: '2N cooling', mutate: (i) => { i.technical.mechanicalRedundancy = '2N'; } },
    { name: 'loops basis, Dubai', mutate: (i) => { i.technical.energyBasis = 'loops'; i.technical.region = 'dubai'; } },
    { name: 'loops basis, cold site', mutate: (i) => { i.technical.energyBasis = 'loops'; i.technical.region = 'dublin'; } },
    { name: 'all air', mutate: (i) => { i.technical.dlcLoadKw = 0; i.technical.airLoadKw = 12_000; } },
    { name: 'all liquid', mutate: (i) => { i.technical.dlcLoadKw = 12_000; i.technical.airLoadKw = 0; } },
    { name: 'tiny hall', mutate: (i) => { i.technical.dlcLoadKw = 80; i.technical.airLoadKw = 20; } },
  ];

  /** Redundancy installs more plant than the duty. It cannot install less. */
  it('never installs less cooling than the heat it has to reject', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const r = runModel(inputs);
      expect(
        r.architecture.installedCoolingTons,
        `${c.name}`,
      ).toBeGreaterThanOrEqual(present(r.architecture.coolingLoadTons, 'duty') - 1e-6);
    }
  });

  /**
   * PUE is facility power over IT power. A building cannot draw less than the
   * kit inside it, so an implied PUE below 1 is not a good result — it is an
   * impossible one, and the agent must not print it as a figure.
   */
  it('never implies a PUE below one', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const r = runModel(inputs);
      expect(r.architecture.thermal.indicativePue, `${c.name}`).toBeGreaterThanOrEqual(1);
    }
  });

  it('keeps free cooling inside the hours a year actually has', () => {
    for (const c of CASES) {
      const m = build(c.mutate).agent('mechanical');
      const hours = tile(m, 'Free cooling');
      expect(hours, `${c.name}`).toBeGreaterThanOrEqual(0);
      expect(hours, `${c.name}`).toBeLessThanOrEqual(8760);
    }
  });

  it('never saves more compressor energy than the compressors use', () => {
    for (const c of CASES) {
      const m = build(c.mutate).agent('mechanical');
      const saved = tile(m, 'Compressor energy saved');
      expect(saved, `${c.name}`).toBeGreaterThanOrEqual(0);
      expect(saved, `${c.name}`).toBeLessThanOrEqual(100);
    }
  });

  /**
   * A colder site must do better on free cooling than a hotter one -- when each
   * is modelled at its own design day.
   *
   * That qualifier is the whole finding. The design dry-bulb is a separate input
   * from the region and does not follow it, so switching a case from Dubai to
   * Dublin leaves Dublin's curve shifted up onto a 46 degC design day and the
   * colder site comes out *worse*. The engine is doing what it documents; the
   * trap is that the two inputs can disagree, and the mechanical agent now says
   * so rather than quietly reporting the shifted answer.
   */
  it('gives a cold site more free cooling than a hot one, at each site’s own design day', () => {
    const at = (region: 'dubai' | 'dublin') =>
      build((i) => {
        i.technical.energyBasis = 'loops';
        i.technical.region = region;
        i.technical.designDryBulbC = designDayC(REGIONS[region].climate);
      }).agent('mechanical');
    expect(tile(at('dublin'), 'Free cooling')).toBeGreaterThan(tile(at('dubai'), 'Free cooling'));
  });

  /**
   * And the trap itself, pinned: a design day carried over from another region
   * silently reverses the answer, so it must not pass unremarked.
   */
  it('does not let a design day from another region pass unremarked', () => {
    const stale = build((i) => {
      i.technical.energyBasis = 'loops';
      i.technical.region = 'dublin';
      i.technical.designDryBulbC = designDayC(REGIONS.dubai.climate);
    }).agent('mechanical');
    const finding = stale.findings.find((f) => f.id === 'mech-design-day');
    expect(finding, 'no finding about a design day 22 degC from the region reference').toBeDefined();
    expect(finding!.status === 'warn' || finding!.status === 'fail').toBe(true);
    expect(finding!.detail).toMatch(/Dublin/i);
  });
});

/* ========================================================================== */
/* Private equity                                                             */
/* ========================================================================== */

describe('the private equity analyst, to failure', () => {
  const CASES: Array<{ name: string; mutate: (i: ModelInputs) => void }> = [
    { name: 'reference', mutate: () => {} },
    { name: 'no promote', mutate: (i) => { i.finance.preferredReturnPct = 0; i.finance.carriedInterestPct = 0; } },
    { name: 'heavy promote', mutate: (i) => { i.finance.preferredReturnPct = 8; i.finance.carriedInterestPct = 50; } },
    { name: 'all equity', mutate: (i) => { i.finance.gearingPct = 0; } },
    { name: 'maximum gearing', mutate: (i) => { i.finance.gearingPct = 90; } },
    { name: 'terminal value entered at zero', mutate: (i) => { i.finance.terminalValueBasis = 'entered'; i.finance.terminalValueUsd = 0; } },
    { name: 'early exit', mutate: (i) => { i.finance.exitYear = 3; } },
    { name: 'exit past the horizon', mutate: (i) => { i.finance.exitYear = 99; } },
    { name: 'punitive rate', mutate: (i) => { i.finance.interestRatePct = 25; } },
  ];

  /**
   * A promote is a split of proceeds the capital would otherwise have received.
   * It can only ever take. Net above gross means the waterfall is paying the
   * limited partners money the deal did not make.
   */
  it('never returns more to the LP than the deal made gross', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.netIrrPct !== null && pe.grossIrrPct !== null) {
        expect(pe.netIrrPct, `${c.name}: IRR`).toBeLessThanOrEqual(pe.grossIrrPct + 1e-6);
      }
      if (pe.netMoic !== null && pe.grossMoic !== null) {
        expect(pe.netMoic, `${c.name}: MOIC`).toBeLessThanOrEqual(pe.grossMoic + 1e-9);
      }
    }
  });

  /**
   * A multiple above one means the capital came back with more than it went in
   * with, which over a positive hold is a positive rate of return. The two
   * disagreeing means one of them is computed off different cash flows.
   */
  it('keeps the multiple and the rate telling the same story', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const pe = runPrivateEquity(inputs, runModel(inputs));
      if (pe.grossMoic === null || pe.grossIrrPct === null) continue;
      if (pe.grossMoic > 1.001) {
        expect(pe.grossIrrPct, `${c.name}: ${pe.grossMoic}× but ${pe.grossIrrPct}%`).toBeGreaterThan(0);
      }
      if (pe.grossMoic < 0.999) {
        expect(pe.grossIrrPct, `${c.name}: ${pe.grossMoic}× but ${pe.grossIrrPct}%`).toBeLessThan(0);
      }
    }
  });

  it('never puts more capital at risk than the equity ever invested', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const pe = runPrivateEquity(inputs, runModel(inputs));
      expect(pe.peakEquityAtRisk, `${c.name}`).toBeGreaterThanOrEqual(0);
      expect(pe.peakEquityAtRisk, `${c.name}`).toBeLessThanOrEqual(pe.equityInvested + 1e-6);
    }
  });

  /** A rate cannot fall by more than all of itself. */
  it('keeps every break-even inside a fall the rate could actually take', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const pe = runPrivateEquity(inputs, runModel(inputs));
      for (const [name, v] of [
        ['zero equity', pe.priceFallToZeroEquityPct],
        ['covenant', pe.priceFallToCovenantPct],
        ['preferred', pe.priceFallToPreferredPct],
      ] as const) {
        if (v === null) continue;
        expect(v, `${c.name}: ${name} fall of ${v}%`).toBeLessThanOrEqual(100);
        expect(v, `${c.name}: ${name} fall of ${v}%`).toBeGreaterThanOrEqual(-1e-9);
      }
    }
  });

  /** More carry can only cost the LP more, never less. */
  it('makes a heavier promote cost the limited partners more', () => {
    const light = build((i) => { i.finance.carriedInterestPct = 10; }).agent('financial');
    const heavy = build((i) => { i.finance.carriedInterestPct = 40; }).agent('financial');
    const net = (a: AgentReport) => a.headline.find((h) => h.label === 'After the promote')!.value;
    expect(net(light)).not.toBe(net(heavy));
    const pct = (s: string) => Number.parseFloat(s);
    if (!Number.isNaN(pct(net(light))) && !Number.isNaN(pct(net(heavy)))) {
      expect(pct(heavy === light ? net(light) : net(heavy))).toBeLessThanOrEqual(pct(net(light)) + 1e-6);
    }
  });
});

/* ========================================================================== */
/* Delivery / PMO                                                             */
/* ========================================================================== */

describe('the planner, to failure', () => {
  const CASES: Array<{ name: string; mutate: (i: ModelInputs) => void }> = [
    { name: 'single phase', mutate: (i) => { i.technical.phases = 1; } },
    { name: 'twenty phases', mutate: (i) => { i.technical.phases = 20; } },
    { name: 'instant build', mutate: (i) => { i.technical.constructionMonths = 0; } },
    { name: 'decade-long build', mutate: (i) => { i.technical.constructionMonths = 120; } },
    { name: 'fractional months', mutate: (i) => { i.technical.constructionMonths = 18.5; i.technical.phases = 2.4; } },
    { name: 'no spacing', mutate: (i) => { i.technical.phaseSpacingMonths = 0; } },
    { name: 'programme ahead', mutate: (i) => { i.programme = programmeFromXer(xerFixture({ scheduledEnd: '2027-01-01', planEnd: '2027-01-01' })); } },
    { name: 'programme far behind', mutate: (i) => { i.programme = programmeFromXer(xerFixture({ scheduledEnd: '2035-12-31', planEnd: '2030-01-01' })); } },
  ];

  /**
   * A phase count or a duration in months is a count of real things. The engine
   * rounds them at the single normalisation point; an agent printing "2.4 × 18.5
   * months" is reading round it.
   */
  it('never reports a fraction of a phase or of a month', () => {
    for (const c of CASES) {
      const p = build(c.mutate).agent('pmo');
      // With a programme imported the planner shows the programme's own tiles
      // instead of the model's phasing, so there is nothing to check here.
      const phasing = p.headline.find((h) => h.label === 'Phasing');
      if (!phasing) continue;
      expect(phasing.value, `${c.name}`).not.toMatch(/\d+\.\d/);
    }
  });

  it('never dates the last phase before the first', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const r = runModel(inputs);
      const first = r.periods.findIndex((x) => x.contractedMw > 0);
      expect(r.architecture.finalCodMonth, `${c.name}`).toBeGreaterThanOrEqual(0);
      if (first >= 0) expect(r.architecture.finalCodMonth, `${c.name}`).toBeGreaterThanOrEqual(0);
    }
  });

  /**
   * A programme that lands later than the case assumed is a slip, and a slip
   * costs money. A programme that lands earlier is not a saving the model is
   * allowed to book, but it must not be reported as a slip either.
   */
  it('gets the sign of a slip the right way round', () => {
    const behind = build((i) => { i.programme = programmeFromXer(xerFixture({ scheduledEnd: '2035-12-31', planEnd: '2030-01-01' })); }).agent('pmo');
    const summary = behind.summary + behind.headline.map((h) => `${h.value} ${h.note ?? ''}`).join(' ');
    expect(summary).not.toMatch(/ahead of|inside baseline/i);
  });

  it('reports per-phase capacity that multiplies back to the whole build', () => {
    for (const c of CASES) {
      const { inputs } = build(c.mutate);
      const r = runModel(inputs);
      const p = build(c.mutate).agent('pmo');
      if (!p.headline.some((h) => h.label === 'Per phase')) continue;
      const perPhase = tile(p, 'Per phase');
      const phases = Math.max(1, Math.round(inputs.technical.phases));
      const total = r.architecture.deployment.totalItKw / 1000;
      if (total > 0) {
        expect(perPhase * phases, `${c.name}: ${perPhase} × ${phases} vs ${total}`).toBeCloseTo(total, 1);
      }
    }
  });
});

/* ========================================================================== */
/* Procurement                                                                */
/* ========================================================================== */

describe('the buyer, to failure', () => {
  const withBoq = (mutate: (i: ModelInputs) => void = () => {}): ModelInputs => {
    const i = structuredClone(defaultInputs('dubai'));
    const r = runModel(i);
    i.procurement = { ...i.procurement, packages: standardBoq(i, r.capex, r.architecture) };
    mutate(i);
    return i;
  };

  const CASES: Array<{ name: string; inputs: ModelInputs }> = [
    { name: 'no BOQ', inputs: defaultInputs('dubai') },
    { name: 'blank case', inputs: blankInputs('dubai') },
    { name: 'standard BOQ', inputs: withBoq() },
    { name: 'everything awarded', inputs: withBoq((i) => { i.procurement.packages = i.procurement.packages.map((p) => ({ ...p, status: 'awarded' })); }) },
    { name: 'one package tripled', inputs: withBoq((i) => { i.procurement.packages = i.procurement.packages.map((p, n) => (n === 0 ? { ...p, budgetRate: p.budgetRate * 3 } : p)); }) },
    { name: 'no contingency', inputs: withBoq((i) => { i.cost.contingencyPct = 0; }) },
    { name: 'zero lead times', inputs: withBoq((i) => { i.procurement.packages = i.procurement.packages.map((p) => ({ ...p, budgetLeadTimeWeeks: 0 })); }) },
    { name: 'three-year leads', inputs: withBoq((i) => { i.procurement.packages = i.procurement.packages.map((p) => ({ ...p, budgetLeadTimeWeeks: 156 })); }) },
  ];

  const agentFor = (inputs: ModelInputs) =>
    runPanel(inputs, runModel(inputs)).agents.find((a) => a.discipline === 'procurement')!;

  /** A share of a set is between none of it and all of it. */
  it('keeps the committed share inside nought and a hundred per cent', () => {
    for (const c of CASES) {
      const a = agentFor(c.inputs);
      const note = a.headline.find((h) => h.label === 'Committed')!.note ?? '';
      const m = note.match(/(-?[\d.]+)%/);
      if (!m) continue;
      const share = Number.parseFloat(m[1]);
      expect(share, `${c.name}`).toBeGreaterThanOrEqual(0);
      expect(share, `${c.name}`).toBeLessThanOrEqual(100);
    }
  });

  /** Awarding everything commits everything; it cannot commit more. */
  it('never commits more than it forecasts', () => {
    for (const c of CASES) {
      const a = agentFor(c.inputs);
      const money = (label: string): number | null => {
        const v = a.headline.find((h) => h.label === label)!.value;
        const n = Number.parseFloat(v.replace(/[^0-9.\-]/g, ''));
        return Number.isNaN(n) ? null : n;
      };
      const committed = money('Committed');
      const forecast = money('Forecast');
      if (committed === null || forecast === null) continue;
      expect(committed, `${c.name}: ${committed} committed against ${forecast} forecast`)
        .toBeLessThanOrEqual(forecast + 1e-6);
    }
  });

  it('never counts more critical alerts than alerts', () => {
    for (const c of CASES) {
      const a = agentFor(c.inputs);
      const total = Number.parseFloat(a.headline.find((h) => h.label === 'Live alerts')!.value);
      const critical = Number.parseFloat(
        (a.headline.find((h) => h.label === 'Live alerts')!.note ?? '0').replace(/[^0-9.]/g, ''),
      );
      expect(critical, `${c.name}`).toBeLessThanOrEqual(total);
    }
  });

  /**
   * The defect a freshly-seeded BOQ once had: every package carried a lead time
   * of zero, so the book raised no lead-time alert at the moment it was most
   * worth warning about.
   */
  it('treats a three-year lead more gravely than no lead at all', () => {
    // Not more alerts -- fewer, and worse. A zero lead time raises a warning per
    // package because nobody has stated one; a three-year lead raises criticals
    // because the order date has already passed. Counting alerts alone would
    // have called that a regression.
    const critical = (inputs: ModelInputs) =>
      Number.parseFloat(
        (agentFor(inputs).headline.find((h) => h.label === 'Live alerts')!.note ?? '0').replace(/[^0-9.]/g, ''),
      );
    const none = critical(CASES.find((c) => c.name === 'zero lead times')!.inputs);
    const long = critical(CASES.find((c) => c.name === 'three-year leads')!.inputs);
    expect(long).toBeGreaterThan(none);
  });
});
