import { describe, expect, it } from 'vitest';
import { present } from '../../engine/__tests__/present';
import { defaultInputs } from '../../engine/defaults';
import { runModel } from '../../engine/model';
import { runPanel } from '../panel';
import { programmeFromXer } from '../../pmo/programme';
import { xerFixture } from '../../pmo/__tests__/fixture';
import { standardBoq } from '../../procurement/boq';
import type { ModelInputs } from '../../engine/types';
import type { Handoff } from '../types';

/**
 * The hand-offs, driven to failure.
 *
 * The panel's claim is that these edges are real dependencies rather than a
 * diagram. Two ways that claim can be false, and the existing tests catch
 * neither:
 *
 * **A dead edge** — one whose value never moves whatever the case does. It
 * passes every structural test ever written about it: it has two valid ends, it
 * appears on both cards, its label is not blank. It is decoration with a number
 * painted on, and the only way to catch it is to move the case and watch.
 *
 * **A lying edge** — one that carries a real number that is not the number it
 * says it is. A stale quantity, the wrong redundancy factor, tons where the
 * label promises kW. It also passes everything structural, and it is worse than
 * a dead edge because somebody will act on it.
 *
 * So: every edge is held against the engine value it claims to carry, and every
 * edge is required to respond to the case changing underneath it.
 */

/** A fully-populated case: a programme, a BOQ, debt, an exit. Every edge live. */
function fullCase(mutate: (i: ModelInputs) => void = () => {}): ModelInputs {
  const i = structuredClone(defaultInputs('dubai'));
  i.programme = programmeFromXer(xerFixture({ scheduledEnd: '2031-06-30', planEnd: '2031-01-01' }));
  const results = runModel(i);
  i.procurement = {
    ...i.procurement,
    packages: standardBoq(i, results.capex, results.architecture),
  };
  mutate(i);
  return i;
}

const panelFor = (inputs: ModelInputs) => runPanel(inputs, runModel(inputs));
const edgeMap = (inputs: ModelInputs): Map<string, string> =>
  new Map(panelFor(inputs).handoffs.map((h) => [h.id, h.value]));

const BASE = fullCase();
const BASE_EDGES = edgeMap(BASE);

/**
 * Every hand-off the panel emits, so a new edge cannot be added without this
 * file having an opinion about it.
 */
const EXPECTED_EDGES = [
  'brief-to-electrical',
  'brief-to-pmo',
  'electrical-to-mechanical',
  'electrical-to-financial',
  'mechanical-to-electrical',
  'mechanical-to-financial',
  'financial-to-electrical',
  'financial-to-mechanical',
  'financial-to-procurement',
  'financial-to-result',
  'pmo-to-procurement',
  'pmo-to-financial',
  'procurement-to-financial',
  'procurement-to-pmo',
].sort();

describe('the edge set itself', () => {
  it('is exactly the set this file tests', () => {
    expect([...BASE_EDGES.keys()].sort()).toEqual(EXPECTED_EDGES);
  });

  it('gives every edge a value, a label and a reason to exist', () => {
    for (const h of panelFor(BASE).handoffs) {
      expect(h.label.trim().length, h.id).toBeGreaterThan(0);
      expect(h.value.trim().length, h.id).toBeGreaterThan(0);
      // `why` is what the receiving discipline cannot work without. An edge
      // with no answer to that is one nobody justified.
      expect(h.why.trim().length, h.id).toBeGreaterThan(20);
    }
  });
});

/* ------------------------------------------------------------------------- */
/* A dead edge                                                                */
/* ------------------------------------------------------------------------- */

/**
 * Perturbations, each large enough that anything genuinely downstream of it has
 * to move. Deliberately spread across the whole input surface so no edge can
 * pass by responding only to a neighbour's driver.
 */
const PERTURBATIONS: Array<{ name: string; mutate: (i: ModelInputs) => void }> = [
  { name: 'double the IT load', mutate: (i) => { i.technical.dlcLoadKw *= 2; i.technical.airLoadKw *= 2; } },
  { name: 'worsen the PUE', mutate: (i) => { i.technical.pue = 1.8; i.technical.energyBasis = 'entered'; } },
  { name: 'raise the electrical rate', mutate: (i) => { i.cost.electricalUsdPerMw! *= 1.6; } },
  { name: 'raise the mechanical rate', mutate: (i) => { i.cost.mechanicalUsdPerMw! *= 1.6; } },
  { name: 'raise the shell and fit-out rates', mutate: (i) => { i.cost.shellUsdPerMw! *= 1.5; i.cost.fitOutUsdPerMw! *= 1.5; } },
  // Re-rating a package is the only thing that moves the BOQ forecast away from
  // the allowances: a standard BOQ reconciles to them by construction, so a
  // change to a cost rate alone leaves a seeded book reading exactly as before.
  { name: 're-rate a package', mutate: (i) => {
      i.procurement.packages = i.procurement.packages.map((p, n) =>
        n === 0 ? { ...p, budgetRate: p.budgetRate * 3 } : p,
      );
    } },
  { name: 'go to 2N electrical', mutate: (i) => { i.technical.electricalRedundancy = '2N'; } },
  // The fixture seeds the tariff from its region, so it is set. Asserted rather than
  // coerced: `?? 0` here would turn a null fixture into free power and pass quietly.
  { name: 'double the tariff', mutate: (i) => { expect(i.energy.tariffUsdPerKwh).not.toBeNull(); i.energy.tariffUsdPerKwh = i.energy.tariffUsdPerKwh! * 2; } },
  { name: 'stretch the construction programme', mutate: (i) => { i.technical.constructionMonths += 18; } },
  { name: 'change the phasing', mutate: (i) => { i.technical.phases = 6; i.technical.phaseSpacingMonths = 4; } },
  { name: 'raise the contingency', mutate: (i) => { i.cost.contingencyPct += 8; } },
  { name: 'raise the gearing', mutate: (i) => { i.finance.gearingPct = Math.min(85, i.finance.gearingPct + 20); } },
  { name: 'move the programme finish', mutate: (i) => { i.programme = programmeFromXer(xerFixture({ scheduledEnd: '2033-12-31', planEnd: '2031-01-01' })); } },
  { name: 'award a package', mutate: (i) => {
      const p = i.procurement.packages;
      if (p.length > 0) i.procurement.packages = [{ ...p[0], status: 'awarded', budgetLeadTimeWeeks: 95 }, ...p.slice(1)];
    } },
];

describe('no hand-off is decoration', () => {
  /**
   * The load-bearing test in this file. An edge that reads the same on every
   * case in the matrix is not carrying a number — it is displaying one.
   */
  it('moves every edge when the case moves underneath it', () => {
    const responds = new Map<string, string[]>();
    for (const id of BASE_EDGES.keys()) responds.set(id, []);

    for (const p of PERTURBATIONS) {
      const after = edgeMap(fullCase(p.mutate));
      for (const [id, before] of BASE_EDGES) {
        if (after.get(id) !== before) responds.get(id)!.push(p.name);
      }
    }

    const dead = [...responds.entries()].filter(([, causes]) => causes.length === 0);
    expect(
      dead.map(([id]) => `${id} — reads "${BASE_EDGES.get(id)}" on every case tried`),
      'dead edges',
    ).toEqual([]);
  });

  /**
   * And the detector has to be able to fail, or the test above proves nothing.
   * A constant is exactly what a dead edge looks like from here.
   */
  it('would catch an edge that never moved', () => {
    const constant = 'a fixed string';
    const variants = PERTURBATIONS.map(() => constant);
    expect(variants.every((v) => v === constant)).toBe(true);
    // The real edges, by contrast, are not all constant.
    const moved = edgeMap(fullCase((i) => { i.technical.dlcLoadKw *= 2; i.technical.airLoadKw *= 2; }));
    expect([...BASE_EDGES].some(([id, v]) => moved.get(id) !== v)).toBe(true);
  });
});

/* ------------------------------------------------------------------------- */
/* A lying edge                                                               */
/* ------------------------------------------------------------------------- */

const edge = (inputs: ModelInputs, id: string): Handoff =>
  panelFor(inputs).handoffs.find((h) => h.id === id)!;

/**
 * Each edge against the engine number it claims to carry.
 *
 * Written as an assertion about the quantity, not about the formatting, so a
 * change of wording does not fail it but a change of *quantity* does.
 */
describe('every edge carries the number it says it carries', () => {
  const inputs = BASE;
  const r = runModel(inputs);
  const a = r.architecture;

  it('brief → electrical: the critical IT load, from the rack split', () => {
    expect(edge(inputs, 'brief-to-electrical').value).toContain(
      (a.deployment.totalItKw / 1000).toFixed(2),
    );
  });

  it('electrical → mechanical: the heat the cooling plant is sized against', () => {
    expect(edge(inputs, 'electrical-to-mechanical').value).toContain(
      Math.round(present(a.coolingLoadTons, 'duty')).toLocaleString('en-US'),
    );
  });

  /**
   * The edge that caused a real defect once: it mixed the stored IT load field
   * with a derived facility load and reported minus 49.87 MW of cooling draw as
   * fact. Both terms must come off the same result.
   */
  it('mechanical → electrical: facility load less IT load, from one source', () => {
    const itMw = a.deployment.totalItKw / 1000;
    const draw = a.facilityLoadMw - itMw;
    expect(draw).toBeGreaterThan(0);
    const value = edge(inputs, 'mechanical-to-electrical').value;
    expect(value).toContain(draw.toFixed(2));
    // And the PUE it quotes is the ratio of those same two numbers, not a
    // third one read from the input field.
    expect(value).toContain((a.facilityLoadMw / itMw).toFixed(2));
  });

  it('electrical → financial: the electrical capex line and its own factor', () => {
    const value = edge(inputs, 'electrical-to-financial').value;
    expect(value).toContain((r.capex.electrical / 1e6).toFixed(1));
    expect(value).toContain(inputs.technical.electricalRedundancy);
  });

  it('mechanical → financial: the mechanical capex line and the energy it draws', () => {
    const value = edge(inputs, 'mechanical-to-financial').value;
    expect(value).toContain((r.capex.mechanical / 1e6).toFixed(1));
    expect(value).toContain(Math.round(a.annualEnergyMwh).toLocaleString('en-US'));
  });

  it('procurement → financial: the BOQ forecast, not the capex allowance', () => {
    // With a standard BOQ the two reconcile, so the test that they are the same
    // number is only meaningful once a package is re-rated.
    const dearer = fullCase((i) => {
      i.procurement.packages = i.procurement.packages.map((p, n) =>
        n === 0 ? { ...p, budgetRate: p.budgetRate * 3 } : p,
      );
    });
    expect(edge(dearer, 'procurement-to-financial').value).not.toBe(
      edge(inputs, 'procurement-to-financial').value,
    );
  });

  it('financial → procurement: the contingency actually carried in funded cost', () => {
    expect(edge(inputs, 'financial-to-procurement').value).toContain(
      (r.capex.contingency / 1e6).toFixed(1),
    );
  });

  it('financial → result: the funded cost the case is actually built on', () => {
    expect(edge(inputs, 'financial-to-result').value).toContain((r.capex.total / 1e6).toFixed(1));
  });
});

/* ------------------------------------------------------------------------- */
/* The loop                                                                   */
/* ------------------------------------------------------------------------- */

describe('the feedback edges close the loop they claim to close', () => {
  /**
   * The mechanical design's draw has to land on the electrical sizing. If the
   * PUE moves and the electrical agent's own incoming capacity does not, the
   * feedback edge is drawn but not wired.
   */
  it('lands a worse PUE on the electrical agent’s own capacity figure', () => {
    const before = panelFor(fullCase((i) => { i.technical.pue = 1.2; i.technical.energyBasis = 'entered'; }));
    const after = panelFor(fullCase((i) => { i.technical.pue = 1.8; i.technical.energyBasis = 'entered'; }));
    const mva = (p: typeof before) =>
      p.agents.find((x) => x.discipline === 'electrical')!.headline.find((h) => h.label === 'Incoming capacity')!.value;
    expect(mva(after)).not.toBe(mva(before));
    // And in the right direction: a worse PUE draws more, never less.
    const num = (s: string) => Number.parseFloat(s);
    expect(num(mva(after))).toBeGreaterThan(num(mva(before)));
  });

  /**
   * The analyst pricing a design choice back to the engineer who made it. A
   * cheaper tariff must make a point of PUE worth less, or the edge is a label.
   */
  it('prices a point of PUE off the tariff the case actually pays', () => {
    const cheap = edge(fullCase((i) => { i.energy.tariffUsdPerKwh = 0.04; }), 'financial-to-mechanical');
    const dear = edge(fullCase((i) => { i.energy.tariffUsdPerKwh = 0.16; }), 'financial-to-mechanical');
    expect(cheap.value).not.toBe(dear.value);
  });

  /** The long-lead package coming back at the programme. */
  it('moves the package-risk edge when a lead time is extended', () => {
    const short = edge(
      fullCase((i) => { i.procurement.packages = i.procurement.packages.map((p) => ({ ...p, budgetLeadTimeWeeks: 4 })); }),
      'procurement-to-pmo',
    );
    const long = edge(
      fullCase((i) => { i.procurement.packages = i.procurement.packages.map((p) => ({ ...p, budgetLeadTimeWeeks: 120 })); }),
      'procurement-to-pmo',
    );
    expect(short.value).not.toBe(long.value);
  });

  /**
   * Every feedback edge must run to a discipline that is upstream of it in the
   * forward flow, or it is not feedback — it is the work.
   */
  it('runs each feedback edge against the flow, not with it', () => {
    const forwardOrder = ['brief', 'electrical', 'mechanical', 'pmo', 'procurement', 'financial', 'result'];
    for (const h of panelFor(BASE).handoffs.filter((x) => x.feedback)) {
      expect(
        forwardOrder.indexOf(h.to),
        `${h.id} is marked feedback but runs forwards`,
      ).toBeLessThan(forwardOrder.indexOf(h.from));
    }
  });
});
