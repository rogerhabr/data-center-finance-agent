import { describe, expect, it } from 'vitest';
import { adviseInputs } from '../engine/advice.js';
import { runChecks } from '../engine/checks.js';
import { defaultInputs } from '../engine/defaults.js';
import { buildCapex, runModel } from '../engine/model.js';
import { runPrivateEquity } from '../engine/privateEquity.js';
import { buildBaseline } from '../pmo/baseline.js';
import { baselineToXer } from '../pmo/xerWrite.js';
import { readProgramme } from '../pmo/pmo.js';
import { runProcurement } from '../procurement/engine.js';
import { buildTarps } from '../procurement/tarps.js';
import { standardBoq } from '../procurement/boq.js';
import { runPanel } from '../agents/panel.js';
import { ECONOMIC_VERDICTS, populateProject } from '../agents/populate.js';
import { agentProgress, panelProgress } from '../agents/progress.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * Does the pipeline actually join up, forwards and backwards?
 *
 * Every stage of this application has its own tests and they all pass on the
 * pieces. The failures that survive that are the ones in the *seams* — a
 * programme that is computed but never read, a lead time that moves no date, a
 * populate agent whose output the next stage quietly ignores. Those are invisible
 * to a unit test, because each side of the seam is individually correct.
 *
 * So this tests the wiring directly, as a propagation matrix. Perturb one input,
 * recompute the whole chain, and record which downstream figures moved. Then assert
 * two things about each perturbation:
 *
 *   **What must move.** Lengthen the build and the programme, the procurement dates
 *   and the interest during construction all have to follow. If any of them does
 *   not, that seam is broken however well each side tests on its own.
 *
 *   **What must not.** Change the exit multiple and the programme must not move.
 *   Rename the project and no number may move at all. Without these the matrix
 *   passes on a pipeline where everything recomputes everything, which proves
 *   nothing about the joins — it is the same trap as a coverage number with no
 *   assertions behind it.
 *
 * The negative controls are the half that makes this a test rather than a
 * description.
 */

const TODAY = '2026-02-02';

/**
 * A case with a seeded BOQ and a structure that closes.
 *
 * Geared at 56% rather than the shipped 65%, because the shipped reference case
 * does not clear its own 1.30x covenant and therefore reports the financial
 * discipline as blocked. A matrix built on it could never observe a verdict
 * *improving* — every verdict was already at its worst and pinned there, which made
 * three of the panel's own outputs inert under every perturbation. A propagation
 * test needs a base case with room to move in both directions.
 *
 * Rented at $180/kW/mo rather than the seeded $165, for the same reason. When the house
 * electrical arrangement moved from N+1 to 5N/4 (electrical capex +17%), the seeded
 * rent fell below levelised cost and 56% no longer cleared the covenant, so the
 * financial verdict pinned at blocked again. $180 is a TEST FIXTURE, not a market
 * figure: it restores a base that clears with room either side, which is all this
 * matrix needs. What the reference rent says about a 5N/4 hall is reported as a
 * finding by the populator, not hidden here.
 */
function seeded(): ModelInputs {
  const base = defaultInputs('dubai');
  const withDates: ModelInputs = {
    ...base,
    technical: { ...base.technical, startDate: '2026-01-05' },
    finance: { ...base.finance, gearingPct: 56 },
    commercial: { ...base.commercial, priceUsdPerKwMonth: 180 },
  };
  const results = runModel(withDates);
  return {
    ...withDates,
    procurement: {
      ...withDates.procurement,
      packages: standardBoq(withDates, results.capex, results.architecture),
    },
  };
}

/**
 * Every figure the chain produces that is worth watching, read in one pass.
 *
 * Deliberately spans all five stages and both new agents, because a matrix that
 * only watched the engine could not see a broken hand-off into the programme.
 */
interface Observed {
  // ---- engine
  capexTotal: number;
  idc: number;
  minDscr: number | null;
  // ---- private equity and financing
  tvpi: number | null;
  dpi: number | null;
  cfadsHeadroomPct: number | null;
  // ---- programme
  programmeFinish: string;
  requiredFinish: string;
  worstFloat: number;
  activityCount: number;
  installStart: string;
  // ---- procurement and TARPS
  tarpsWorstFloat: number;
  tarpsLateCount: number;
  firstRequisition: string;
  procurementForecast: number;
  // ---- the panel
  panelVerdict: string;
  pmoVerdict: string;
  procurementVerdict: string;
  financialVerdict: string;
  panelSettled: number;
  // ---- the export
  xerBytes: number;
}

function observe(inputs: ModelInputs): Observed {
  const results = runModel(inputs);
  const pe = runPrivateEquity(inputs, results);
  const baseline = buildBaseline(inputs);
  const position = runProcurement(inputs, results.capex, inputs.programme, TODAY);
  const tarps = buildTarps(position.packages, baseline, TODAY);
  const panel = runPanel(inputs, results);
  const progress = panelProgress(agentProgress(panel));
  const verdictOf = (d: string) => panel.agents.find((a) => a.discipline === d)?.verdict ?? 'missing';
  const install = baseline.activities.find((a) => a.id === 'P1-ELE')!;
  const scheduled = tarps.rows.filter((r) => r.risk !== 'unscheduled');

  return {
    capexTotal: results.capex.total,
    idc: results.capex.interestDuringConstruction,
    minDscr: results.minDscrStabilised,
    tvpi: pe.tvpi,
    dpi: pe.dpi,
    cfadsHeadroomPct: pe.cfadsHeadroomPct,
    programmeFinish: baseline.finish,
    requiredFinish: baseline.requiredFinish,
    worstFloat: baseline.worstFloatDays,
    activityCount: baseline.activities.length,
    installStart: install.earlyStart,
    tarpsWorstFloat: tarps.worstFloatDays,
    tarpsLateCount: tarps.lateCount,
    firstRequisition: scheduled.length > 0 ? scheduled[0]!.startBy : '',
    procurementForecast: position.forecast,
    panelVerdict: panel.verdict,
    pmoVerdict: verdictOf('pmo'),
    procurementVerdict: verdictOf('procurement'),
    financialVerdict: verdictOf('financial'),
    panelSettled: progress.settled,
    xerBytes: baselineToXer(baseline).length,
  };
}

type Key = keyof Observed;

/** Which observations differ, by name. */
function moved(a: Observed, b: Observed): Key[] {
  return (Object.keys(a) as Key[]).filter((k) => {
    const x = a[k];
    const y = b[k];
    if (typeof x === 'number' && typeof y === 'number') {
      // A relative threshold, so a tenth of a per cent of a billion counts as a
      // move and floating-point residue does not.
      return Math.abs(x - y) > Math.max(1e-9, Math.abs(x) * 1e-9);
    }
    return x !== y;
  });
}

interface Probe {
  what: string;
  mutate: (i: ModelInputs) => ModelInputs;
  /** Figures that must move. A seam that does not carry this is broken. */
  mustMove: Key[];
  /** Figures that must not. Without these the matrix proves nothing. */
  mustHold: Key[];
}

const base = seeded();
const baseline = observe(base);

const probes: Probe[] = [
  {
    what: 'the IT load',
    mutate: (i) => ({
      ...i,
      technical: { ...i.technical, itLoadMw: i.technical.itLoadMw * 1.4, dlcLoadKw: i.technical.dlcLoadKw * 1.4, airLoadKw: i.technical.airLoadKw * 1.4 },
    }),
    // Size reaches the cost and the financing.
    mustMove: ['capexTotal', 'idc'],
    /**
     * But not the calendar, and not the bill of quantities.
     *
     * The dates are the programme's, and a bigger hall on the same programme is the
     * same dates. The BOQ is a set of *entered* packages: once somebody has priced
     * a package, growing the load must not silently re-price it behind their back —
     * the seeded figures are a starting point, not a live formula. Re-seeding is an
     * action the user takes.
     */
    mustHold: [
      'requiredFinish',
      'programmeFinish',
      'installStart',
      'firstRequisition',
      'procurementForecast',
    ],
  },
  {
    what: 'the construction window',
    mutate: (i) => ({ ...i, technical: { ...i.technical, constructionMonths: i.technical.constructionMonths + 12 } }),
    /**
     * The seam this exists to protect. A longer build has to move the programme,
     * the date every package is needed on site, *and* the interest during
     * construction — the drawdown is outstanding for longer. Miss the last and the
     * programme and the finance model have quietly stopped agreeing.
     */
    mustMove: [
      'requiredFinish',
      'programmeFinish',
      'installStart',
      'firstRequisition',
      'tarpsWorstFloat',
      'idc',
      'capexTotal',
    ],
    mustHold: [],
  },
  {
    what: 'the phase count',
    mutate: (i) => ({ ...i, technical: { ...i.technical, phases: 2 } }),
    /**
     * The driving path deliberately is not here. Phases are built concurrently, so
     * the critical chain is one phase's chain whatever the phase count — ten
     * activities at two phases and ten at four. What moves is how many activities
     * exist, and the dates.
     */
    mustMove: ['requiredFinish', 'programmeFinish', 'activityCount', 'xerBytes'],
    mustHold: [],
  },
  {
    what: 'the phase spacing',
    mutate: (i) => ({ ...i, technical: { ...i.technical, phaseSpacingMonths: i.technical.phaseSpacingMonths + 6 } }),
    mustMove: ['requiredFinish', 'programmeFinish', 'idc'],
    mustHold: [],
  },
  {
    what: 'gearing',
    mutate: (i) => ({ ...i, finance: { ...i.finance, gearingPct: 45 } }),
    // Reaches the financing and the cost of the financing, and the cushion.
    mustMove: ['minDscr', 'tvpi', 'idc', 'capexTotal', 'cfadsHeadroomPct'],
    /**
     * And must not reach the programme or the procurement dates. How the building
     * is paid for does not change when the switchgear has to arrive, and a pipeline
     * where it did would be wired through something it has no business touching.
     */
    mustHold: ['requiredFinish', 'programmeFinish', 'installStart', 'firstRequisition', 'tarpsWorstFloat'],
  },
  {
    what: 'the contracted rate',
    mutate: (i) => ({ ...i, commercial: { ...i.commercial, priceUsdPerKwMonth: i.commercial.priceUsdPerKwMonth! * 0.7 } }),
    mustMove: ['minDscr', 'tvpi', 'dpi', 'cfadsHeadroomPct'],
    // Revenue does not build anything or buy anything.
    mustHold: ['capexTotal', 'idc', 'requiredFinish', 'programmeFinish', 'firstRequisition', 'procurementForecast'],
  },
  {
    what: 'the exit multiple',
    mutate: (i) => ({ ...i, finance: { ...i.finance, exitEbitdaMultiple: 9 } }),
    mustMove: ['tvpi'],
    /**
     * What somebody pays for the asset in ten years cannot reach back into the
     * programme, the debt cover or the cost. This is the widest negative control in
     * the matrix and the one most likely to catch an accidental dependency.
     */
    mustHold: [
      'capexTotal',
      'idc',
      'minDscr',
      'cfadsHeadroomPct',
      'requiredFinish',
      'programmeFinish',
      'installStart',
      'firstRequisition',
      'tarpsWorstFloat',
      'procurementForecast',
      'xerBytes',
    ],
  },
  {
    what: 'a package lead time',
    mutate: (i) => ({
      ...i,
      procurement: {
        ...i.procurement,
        packages: i.procurement.packages.map((p, index) =>
          // Made the *binding* one. A first version bumped a short shell package by
          // forty weeks and the panel's hand-off did not move, correctly: that edge
          // reports the longest lead across the job, and a non-binding change must
          // not move a maximum. The probe was imprecise, not the wiring.
          index === 0 ? { ...p, budgetLeadTimeWeeks: 140 } : p,
        ),
      },
    }),
    /**
     * The procurement seam in the other direction: a longer lead time cannot move
     * the programme — the installation still starts when it starts — but it must
     * move the date the requisition is due, which is the whole point of the log.
     */
    mustMove: ['tarpsWorstFloat', 'firstRequisition'],
    mustHold: ['capexTotal', 'idc', 'requiredFinish', 'programmeFinish', 'installStart', 'minDscr', 'tvpi'],
  },
  {
    what: 'a package price',
    mutate: (i) => ({
      ...i,
      procurement: {
        ...i.procurement,
        packages: i.procurement.packages.map((p, index) =>
          index === 0 ? { ...p, budgetRate: p.budgetRate * 1.5 } : p,
        ),
      },
    }),
    mustMove: ['procurementForecast'],
    // A package costing more does not move the cost basis the case was struck on,
    // and it does not move a date.
    mustHold: ['capexTotal', 'requiredFinish', 'installStart', 'firstRequisition'],
  },
  {
    what: 'awarding every package',
    mutate: (i) => ({
      ...i,
      procurement: {
        ...i.procurement,
        packages: i.procurement.packages.map((pkg) => ({
          ...pkg,
          status: 'awarded' as const,
          /**
           * Two bids, and the cheaper one loses.
           *
           * A first version gave each package a single quote at 110% of budget, and
           * a mutation that made the forecast follow the *cheapest* bid instead of
           * the *awarded* one passed every assertion — with one quote the two are
           * the same object, so the probe could not tell them apart.
           *
           * Awarding above the lowest bid is also the real case. A buyer takes a
           * dearer vendor for a shorter lead time or a better warranty all the time,
           * and the forecast has to follow what was signed rather than what was
           * cheapest, or the position understates the out-turn on every package that
           * was not awarded on price.
           */
          quotes: [
            {
              id: `q-lost-${pkg.id}`,
              vendor: 'Cheapest bid, not taken',
              price: pkg.quantity * pkg.budgetRate * 0.85,
              leadTimeWeeks: 60,
              validUntil: '',
              note: '',
            },
            {
              id: `q-${pkg.id}`,
              vendor: 'Awarded vendor',
              price: pkg.quantity * pkg.budgetRate * 1.1,
              leadTimeWeeks: 30,
              validUntil: '',
              note: '',
            },
          ],
          awardedQuoteId: `q-${pkg.id}`,
        })),
      },
    }),
    /**
     * The seam from the buyer's commercial state into the panel's own verdict.
     *
     * A freshly seeded bill of quantities blocks the procurement discipline — nothing
     * is committed, so nothing is under control — and the panel is blocked with it,
     * because a panel is only as good as its worst leg. Award the work and both have
     * to clear. Without this probe the panel verdict and the procurement verdict were
     * inert under every perturbation in the matrix, and the backwards test caught it.
     */
    mustMove: ['procurementVerdict', 'panelVerdict', 'procurementForecast', 'panelSettled'],
    // Awarding work does not move the programme or the cost basis the case is
    // struck on.
    mustHold: ['requiredFinish', 'programmeFinish', 'installStart', 'capexTotal', 'idc'],
  },
  {
    what: 'the project name',
    mutate: (i) => ({ ...i, technical: { ...i.technical, projectName: 'Renamed entirely' } }),
    /**
     * The purest negative control. A name is not a quantity, so nothing numeric may
     * move — and the only thing that may move at all is the size of the export,
     * because the name is written into it.
     */
    mustMove: [],
    mustHold: [
      'capexTotal',
      'idc',
      'minDscr',
      'tvpi',
      'dpi',
      'cfadsHeadroomPct',
      'requiredFinish',
      'programmeFinish',
      'installStart',
      'worstFloat',
      'activityCount',
      'tarpsWorstFloat',
      'tarpsLateCount',
      'firstRequisition',
      'procurementForecast',
      'panelVerdict',
      'pmoVerdict',
      'procurementVerdict',
      'financialVerdict',
      'panelSettled',
    ],
  },
];

describe('the pipeline forwards: a change at the top reaches the bottom', () => {
  it.each(probes.map((p) => [p.what, p] as const))(
    'propagates %s exactly as far as it should, and no further',
    (_what, probe) => {
      const after = observe(probe.mutate(base));
      const changed = new Set(moved(baseline, after));

      const stuck = probe.mustMove.filter((k) => !changed.has(k));
      expect(
        stuck,
        `changing ${probe.what} left ${stuck.join(', ')} unmoved — that seam does not carry it`,
      ).toEqual([]);

      const leaked = probe.mustHold.filter((k) => changed.has(k));
      expect(
        leaked,
        `changing ${probe.what} moved ${leaked.join(', ')}, which it has no business reaching`,
      ).toEqual([]);
    },
  );

  /**
   * The matrix has to have negative controls to mean anything, and it has to have
   * enough of them. Counted rather than trusted: a later edit that deleted the
   * `mustHold` lists would leave every assertion above passing.
   */
  it('carries enough negative controls to be a test rather than a description', () => {
    const holds = probes.reduce((a, p) => a + p.mustHold.length, 0);
    const moves = probes.reduce((a, p) => a + p.mustMove.length, 0);
    expect(moves).toBeGreaterThan(20);
    expect(holds).toBeGreaterThan(40);
    /**
     * Most probes state something they must not touch. The three that do not are the
     * programme inputs — construction window, phase count, phase spacing — and that
     * is honest rather than lazy: they are the calendar, and there is very little
     * downstream of the calendar they are *not* entitled to move.
     */
    expect(probes.filter((p) => p.mustHold.length === 0)).toHaveLength(3);
  });

  it('observes something from every stage, so no stage is unwatched', () => {
    const keys = Object.keys(baseline);
    for (const group of [
      ['capexTotal', 'idc', 'minDscr'],
      ['tvpi', 'cfadsHeadroomPct'],
      ['requiredFinish', 'worstFloat', 'activityCount'],
      ['tarpsWorstFloat', 'firstRequisition'],
      ['panelVerdict', 'panelSettled'],
      ['xerBytes'],
    ]) {
      for (const k of group) expect(keys, `${k} is not observed`).toContain(k);
    }
  });
});

/**
 * Backwards: every output traces to an input that can move it.
 *
 * The forward matrix proves a change reaches its destination. This asks the
 * converse, which catches a different defect: a figure nothing upstream can
 * influence. A number on a report that no input moves is either a constant
 * masquerading as a result, or a wire that came loose — and it will be believed
 * either way.
 */
describe('the pipeline backwards: every reported figure answers to something', () => {
  it('has at least one input that moves each observed figure', () => {
    const everMoved = new Set<Key>();
    for (const probe of probes) {
      for (const k of moved(baseline, observe(probe.mutate(base)))) everMoved.add(k);
    }
    const inert = (Object.keys(baseline) as Key[]).filter((k) => !everMoved.has(k));
    expect(
      inert,
      `nothing in the matrix moves ${inert.join(', ')} — either it is a constant or its wire is loose`,
    ).toEqual([]);
  });

  it('traces the funded cost back to the cost basis it is built from', () => {
    // Walking back the other way: each direct cost line must be able to move the
    // total on its own, or the build-up is not a build-up.
    const lines = ['shellUsdPerMw', 'electricalUsdPerMw', 'mechanicalUsdPerMw', 'fitOutUsdPerMw'] as const;
    for (const line of lines) {
      const bumped: ModelInputs = { ...base, cost: { ...base.cost, [line]: base.cost[line]! * 1.25 } };
      expect(buildCapex(bumped).total, `${line} does not reach the funded cost`).toBeGreaterThan(
        buildCapex(base).total,
      );
    }
  });

  it('traces the programme back to the three inputs that set it, and only those', () => {
    const dateOf = (i: ModelInputs) => buildBaseline(i).requiredFinish;
    const reference = dateOf(base);

    // The three that must move it.
    expect(dateOf({ ...base, technical: { ...base.technical, constructionMonths: 30 } })).not.toBe(reference);
    expect(dateOf({ ...base, technical: { ...base.technical, phases: 3 } })).not.toBe(reference);
    expect(dateOf({ ...base, technical: { ...base.technical, startDate: '2027-03-01' } })).not.toBe(reference);

    // And a spread that must not. The programme is a function of the calendar, not
    // of the money.
    for (const other of [
      { ...base, finance: { ...base.finance, gearingPct: 40 } },
      { ...base, finance: { ...base.finance, exitEbitdaMultiple: 25 } },
      { ...base, commercial: { ...base.commercial, priceUsdPerKwMonth: 300 } },
      { ...base, cost: { ...base.cost, shellUsdPerMw: base.cost.shellUsdPerMw! * 2 } },
    ]) {
      expect(dateOf(other)).toBe(reference);
    }
  });
});

/**
 * The internal flow of each new agent: does step two read step one?
 *
 * An agent is a sequence, and a sequence can be broken in the middle without either
 * end noticing. The populate agent derives a load split, then a cost basis from it,
 * then a capex, then a BOQ from that capex, then sizes debt against the whole. Each
 * of those steps has its own test. This asserts they are actually chained.
 */
describe('inside the populate agent, each step reads the one before it', () => {
  const brief = {
    projectName: 'Chain test',
    region: 'dubai' as const,
    itLoadMw: 30,
    liquidSharePct: 80,
  };

  it('carries the brief through load, cost, capex, BOQ and debt in one chain', () => {
    const small = populateProject({ ...brief, itLoadMw: 10 });
    const large = populateProject({ ...brief, itLoadMw: 60 });

    // 1. brief -> load split
    expect(large.inputs.technical.dlcLoadKw).toBeGreaterThan(small.inputs.technical.dlcLoadKw);
    // 2. load -> capex
    expect(buildCapex(large.inputs).total).toBeGreaterThan(buildCapex(small.inputs).total);
    // 3. capex -> BOQ package values
    const boqOf = (r: typeof small) =>
      r.inputs.procurement.packages.reduce((a, p) => a + p.quantity * p.budgetRate, 0);
    expect(boqOf(large)).toBeGreaterThan(boqOf(small));
    // 4. whole case -> debt sized against the covenant
    const coverOf = (r: typeof small) => runModel(r.inputs).minDscrStabilised;
    for (const r of [small, large]) {
      const cover = coverOf(r);
      if (cover !== null) expect(cover).toBeGreaterThanOrEqual(r.inputs.finance.dscrCovenant);
    }
  });

  it('routes the tier through redundancy into the capex, not around it', () => {
    const low = populateProject({ ...brief, targetTierLevel: 1 });
    const high = populateProject({ ...brief, targetTierLevel: 4 });
    // tier -> redundancy
    expect(high.inputs.technical.electricalRedundancy).not.toBe(low.inputs.technical.electricalRedundancy);
    // redundancy -> cost rates
    expect(high.inputs.cost.electricalUsdPerMw).toBeGreaterThan(low.inputs.cost.electricalUsdPerMw!);
    // cost rates -> funded cost
    expect(buildCapex(high.inputs).total).toBeGreaterThan(buildCapex(low.inputs).total);
  });

  it('routes the platform through rack power into the field list', () => {
    const named = populateProject({ ...brief, platformId: 'gb200-nvl72' });
    const unnamed = populateProject(brief);
    // platform -> rack power -> its reported basis
    const basisOf = (r: typeof named) =>
      r.fields.find((fld) => fld.path === 'technical.dlcRackKw')!.basis;
    if (named.inputs.technical.platformId !== '') {
      expect(basisOf(named)).toBe('published');
      expect(basisOf(unnamed)).toBe('estimated');
      // And the tally the progress bar reads follows the field list.
      expect(named.tally.published).toBeGreaterThan(unnamed.tally.published);
    }
  });
});

describe('inside the programme agent, the network drives the reported figures', () => {
  it('moves the driving path when a driving duration moves, and not otherwise', () => {
    // Long-lead manufacture drives this programme. Shorten the window and every
    // duration scales, so the path length is stable but the dates are not.
    const short = buildBaseline({ ...base, technical: { ...base.technical, constructionMonths: 12 } });
    const long = buildBaseline({ ...base, technical: { ...base.technical, constructionMonths: 30 } });
    expect(long.activities.find((a) => a.id === 'P1-PRM_MFG')!.durationDays).toBeGreaterThan(
      short.activities.find((a) => a.id === 'P1-PRM_MFG')!.durationDays,
    );
    // The shape is the template's, so the path is the same chain at both scales.
    expect(long.drivingPath.map((a) => a.id)).toEqual(short.drivingPath.map((a) => a.id));
  });

  it('feeds the schedule into the summary and the export from one network', () => {
    const b = buildBaseline(base);
    const xer = baselineToXer(b);
    // Every activity the network scheduled reaches the export.
    for (const a of b.activities) expect(xer).toContain(a.id);
    // And the float the network computed is the float the export carries.
    const worst = Math.min(...b.activities.map((a) => a.totalFloatDays));
    expect(worst).toBe(b.worstFloatDays);
  });

  it('feeds the baseline into the PMO reading rather than re-deriving dates', () => {
    const longer: ModelInputs = { ...base, technical: { ...base.technical, constructionMonths: 34 } };
    const findingOf = (i: ModelInputs) =>
      readProgramme(i, runModel(i), TODAY).findings.find((f) => f.id === 'pmo-baseline-generated')!;
    // The agent's own text has to move with the programme, or it is describing a
    // programme it did not read.
    expect(findingOf(longer).detail).not.toBe(findingOf(base).detail);
    expect(findingOf(longer).detail).toContain('34-month');
  });
});

describe('inside the procurement agent, the log and the money come from one position', () => {
  it('drives every TARPS date from the programme it was handed', () => {
    const b1 = buildBaseline(base);
    const b2 = buildBaseline({ ...base, technical: { ...base.technical, startDate: '2027-06-01' } });
    const position = runProcurement(base, runModel(base).capex, null, TODAY);
    const t1 = buildTarps(position.packages, b1, TODAY);
    const t2 = buildTarps(position.packages, b2, TODAY);
    // Same packages, different programme: every date must move.
    expect(t2.rows[0]!.startBy).not.toBe(t1.rows[0]!.startBy);
    expect(t2.rows[0]!.cells[0]!.plannedOn).not.toBe(t1.rows[0]!.cells[0]!.plannedOn);
  });

  it('keeps the commercial position independent of the programme', () => {
    // The money does not move because the dates did. If it did, one of the two
    // would be reading the other's inputs.
    const capex = runModel(base).capex;
    const a = runProcurement(base, capex, null, TODAY);
    const later: ModelInputs = { ...base, technical: { ...base.technical, startDate: '2028-01-03' } };
    const b = runProcurement(later, runModel(later).capex, null, TODAY);
    expect(b.budget).toBeCloseTo(a.budget, 6);
  });
});

/**
 * The hand-offs, in both directions, as the panel declares them.
 *
 * The panel publishes a list of edges with a number on each. An edge whose number
 * does not move when its source moves is a drawn arrow rather than a dependency,
 * and that is exactly the thing this application claims not to have.
 */
describe('the hand-offs carry what they say they carry', () => {
  const panelOf = (i: ModelInputs) => runPanel(i, runModel(i));

  it('gives every edge a value that is not a placeholder', () => {
    const panel = panelOf(base);
    expect(panel.handoffs.length).toBeGreaterThan(4);
    for (const h of panel.handoffs) {
      expect(h.value.length, `${h.id} carries no value`).toBeGreaterThan(0);
      expect(h.value, `${h.id} carries a placeholder`).not.toMatch(/^(n\/a|—|-|0)$/);
      expect(h.why.length, `${h.id} does not say why it matters`).toBeGreaterThan(20);
    }
  });

  it('moves the programme-to-procurement edge when the programme moves', () => {
    const edgeOf = (i: ModelInputs) =>
      panelOf(i).handoffs.find((h) => h.id === 'pmo-to-procurement')?.value;
    const longer: ModelInputs = { ...base, technical: { ...base.technical, constructionMonths: 34 } };
    expect(edgeOf(base)).toBeDefined();
    expect(edgeOf(longer)).not.toBe(edgeOf(base));
  });

  it('moves every edge out of a discipline when that discipline’s own input moves', () => {
    /**
     * The general form, rather than one edge at a time. For each perturbation, at
     * least one edge value has to change — an input that moves no edge at all is an
     * input the panel's own diagram does not know about.
     */
    const valuesOf = (i: ModelInputs) => panelOf(i).handoffs.map((h) => `${h.id}=${h.value}`).join('|');
    const reference = valuesOf(base);
    let checked = 0;
    const silent: string[] = [];
    for (const probe of probes) {
      // The rename is expected to move nothing; it is the control.
      if (probe.what === 'the project name') continue;
      checked += 1;
      if (valuesOf(probe.mutate(base)) === reference) silent.push(probe.what);
    }
    expect(checked).toBeGreaterThan(6);
    expect(silent, `these changes moved no hand-off at all: ${silent.join(', ')}`).toEqual([]);
  });

  it('leaves every edge alone when nothing but the name changes', () => {
    const renamed: ModelInputs = { ...base, technical: { ...base.technical, projectName: 'Renamed' } };
    expect(panelOf(renamed).handoffs.map((h) => h.value)).toEqual(
      panelOf(base).handoffs.map((h) => h.value),
    );
  });

  it('reaches the panel verdict from a discipline that fails', () => {
    // Inbound the other way: a broken discipline has to reach the panel's own
    // verdict, or the panel is five cards beside each other rather than a panel.
    const broken: ModelInputs = {
      ...base,
      procurement: {
        ...base.procurement,
        packages: base.procurement.packages.map((p) => ({ ...p, budgetLeadTimeWeeks: 150 })),
      },
    };
    const panel = panelOf(broken);
    const buyer = panel.agents.find((a) => a.discipline === 'procurement')!;
    expect(buyer.findings.some((f) => f.status === 'fail')).toBe(true);
    expect(['blocked', 'conditional']).toContain(panel.verdict);
  });
});

/**
 * And the whole chain, from a four-line brief to a workbook, with nothing skipped.
 */
describe('end to end, a brief becomes a case every stage can read', () => {
  const result = populateProject({
    projectName: 'End to end',
    region: 'kuwait-city',
    itLoadMw: 6.5,
    liquidSharePct: 80,
    platformId: 'gb200-nvl72',
    phases: 2,
  });

  it('produces a case the engine, the programme, the log and the panel all accept', () => {
    const inputs = result.inputs;
    expect(adviseInputs(inputs).filter((a) => a.level === 'stop')).toEqual([]);

    const results = runModel(inputs);
    expect(results.capex.total).toBeGreaterThan(0);

    const programme = buildBaseline(inputs);
    expect(programme.activities.length).toBe(17 * 2);

    const tarps = buildTarps(
      runProcurement(inputs, results.capex, null, TODAY).packages,
      programme,
      TODAY,
    );
    expect(tarps.empty).toBe(false);
    expect(tarps.unscheduled).toBe(0);

    const panel = runPanel(inputs, results);
    expect(panel.agents).toHaveLength(5);
    for (const agent of panel.agents) {
      expect(agent.findings.length, `${agent.discipline} has no findings`).toBeGreaterThan(0);
    }

    // And the checks the application runs on it raise no consistency failure. An economic
    // verdict may fail — at the house 5N/4 arrangement the reference rent can sit below
    // levelised cost — and the populator says so as a finding (see populate.test.ts).
    expect(
      runChecks(inputs, results)
        .filter((c) => c.status === 'fail' && !ECONOMIC_VERDICTS.has(c.id))
        .map((c) => c.id),
    ).toEqual([]);
  });

  it('carries the brief all the way to the export', () => {
    const xer = baselineToXer(buildBaseline(result.inputs), { shortName: 'E2E' });
    expect(xer).toContain('P1-COD');
    expect(xer).toContain('P2-COD');
    expect(xer.length).toBeGreaterThan(5000);
  });
});
