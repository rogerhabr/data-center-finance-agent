import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { programmeFromXer } from '../../pmo/programme.js';
import { xerFixture } from '../../pmo/__tests__/fixture.js';
import { newPackage, newQuote, standardBoq } from '../boq.js';
import { packageBudget, phaseLiveDates, runProcurement } from '../engine.js';
import { procurementFindings, procurementVerdict } from '../agent.js';
import type { ModelInputs } from '../../engine/types.js';
import type { ProcurementPackage, VendorQuote } from '../types.js';

const TODAY = '2026-09-18';

const base = (): ModelInputs => {
  const i = defaultInputs('dubai');
  return { ...i, technical: { ...i.technical, startDate: '2026-01-01', phases: 2 } };
};

const withPackages = (packages: ProcurementPackage[], inputs = base()): ModelInputs => ({
  ...inputs,
  procurement: { ...inputs.procurement, packages },
});

const quote = (over: Partial<VendorQuote>): VendorQuote => ({ ...newQuote(), ...over });

const pkg = (over: Partial<ProcurementPackage>): ProcurementPackage => ({
  ...newPackage(),
  name: 'Chillers',
  discipline: 'mechanical',
  quantity: 1,
  unit: 'lot',
  budgetRate: 1_000_000,
  budgetLeadTimeWeeks: 40,
  installWeeks: 8,
  ...over,
});

describe('seeding a BOQ from the cost basis', () => {
  const inputs = base();
  const results = runModel(inputs);
  const boq = standardBoq(inputs, results.capex, results.architecture);

  it('reconciles to the capex lines it came from, to the dollar', () => {
    for (const d of ['shell', 'electrical', 'mechanical', 'fitOut'] as const) {
      const sum = boq
        .filter((p) => p.discipline === d)
        .reduce((a, p) => a + packageBudget(p), 0);
      expect(sum, d).toBeCloseTo(results.capex[d], 2);
    }
  });

  it('gives every package a planning lead time, so a fresh BOQ can raise alerts', () => {
    // Without one, a package with no quotes has a lead time of zero and
    // schedules as though it could be ordered the week it is needed — so the
    // section stays silent exactly when it is most worth listening to.
    expect(boq.every((p) => p.budgetLeadTimeWeeks > 0)).toBe(true);
    const transformers = boq.find((p) => p.name.startsWith('Power transformers'));
    expect(transformers?.budgetLeadTimeWeeks).toBeGreaterThan(50);
  });

  it('buys site-wide scope once and phased scope per phase', () => {
    const shell = boq.filter((p) => p.discipline === 'shell');
    expect(shell.every((p) => p.phase === 1)).toBe(true);
    const ups = boq.filter((p) => p.name.startsWith('UPS systems'));
    expect(ups.map((p) => p.phase)).toEqual([1, 2]);
  });

  it('leaves out liquid-cooling scope a case has no liquid load for', () => {
    const air = base();
    air.technical = { ...air.technical, dlcLoadKw: 0, airLoadKw: 50_000, coolingType: 'none' };
    const r = runModel(air);
    const airBoq = standardBoq(air, r.capex, r.architecture);
    expect(airBoq.some((p) => p.name.startsWith('Coolant distribution'))).toBe(false);
    // And the share it would have taken stays in the discipline rather than
    // vanishing out of the reconciliation.
    const mech = airBoq.filter((p) => p.discipline === 'mechanical');
    expect(mech.reduce((a, p) => a + packageBudget(p), 0)).toBeCloseTo(r.capex.mechanical, 2);
  });
});

describe('the three numbers a cost controller never confuses', () => {
  it('walks the forecast down from certainty: signed, else quoted, else budgeted', () => {
    const cheap = quote({ id: 'q1', vendor: 'Alpha', price: 900_000, leadTimeWeeks: 30 });
    const dear = quote({ id: 'q2', vendor: 'Beta', price: 1_200_000, leadTimeWeeks: 20 });

    const unpriced = runProcurement(withPackages([pkg({ id: 'a' })]), runModel(base()).capex, null, TODAY);
    expect(unpriced.packages[0].forecast).toBe(1_000_000);
    expect(unpriced.packages[0].committed).toBe(0);

    const quoted = runProcurement(
      withPackages([pkg({ id: 'a', quotes: [cheap, dear], status: 'bidsReceived' })]),
      runModel(base()).capex,
      null,
      TODAY,
    );
    // The cheapest on the table, never the average — nobody buys the average.
    expect(quoted.packages[0].forecast).toBe(900_000);
    expect(quoted.packages[0].committed).toBe(0);

    const awardedDear = runProcurement(
      withPackages([
        pkg({ id: 'a', quotes: [cheap, dear], awardedQuoteId: 'q2', status: 'awarded' }),
      ]),
      runModel(base()).capex,
      null,
      TODAY,
    );
    // The awarded quote, not the cheapest one.
    expect(awardedDear.packages[0].forecast).toBe(1_200_000);
    expect(awardedDear.packages[0].committed).toBe(1_200_000);
  });

  it('carries the longest lead time still in play until a vendor is chosen', () => {
    const p = pkg({
      id: 'a',
      status: 'bidsReceived',
      quotes: [
        quote({ id: 'q1', vendor: 'Alpha', price: 900_000, leadTimeWeeks: 30 }),
        quote({ id: 'q2', vendor: 'Beta', price: 1_200_000, leadTimeWeeks: 52 }),
      ],
    });
    const open = runProcurement(withPackages([p]), runModel(base()).capex, null, TODAY);
    expect(open.packages[0].leadTimeWeeks).toBe(52);
    expect(open.packages[0].leadTimeIsPlanning).toBe(false);

    const awarded = runProcurement(
      withPackages([{ ...p, awardedQuoteId: 'q1', status: 'awarded' }]),
      runModel(base()).capex,
      null,
      TODAY,
    );
    expect(awarded.packages[0].leadTimeWeeks).toBe(30);
  });

  it('falls back to the planning lead time, and says that is what it is', () => {
    const position = runProcurement(
      withPackages([pkg({ id: 'a', budgetLeadTimeWeeks: 40 })]),
      runModel(base()).capex,
      null,
      TODAY,
    );
    expect(position.packages[0].leadTimeWeeks).toBe(40);
    expect(position.packages[0].leadTimeIsPlanning).toBe(true);
  });
});

describe('order-by dates come off somebody else’s programme', () => {
  it('works back from the phase COD through install and lead time', () => {
    const inputs = withPackages([pkg({ id: 'a', phase: 1, installWeeks: 8, budgetLeadTimeWeeks: 40 })]);
    const position = runProcurement(inputs, runModel(inputs).capex, null, TODAY);
    const p = position.packages[0];
    const live = phaseLiveDates(inputs, null)[0];
    expect(p.phaseLiveOn).toBe(live);
    // On site 8 weeks before it goes live, ordered 40 weeks before that.
    expect(p.requiredOnSite).toBe(shift(live, -8 * 7));
    expect(p.orderBy).toBe(shift(live, -(8 + 40) * 7));
  });

  it('moves every order-by date when a programme is imported', () => {
    const inputs = withPackages([pkg({ id: 'a', phase: 2 })]);
    const capex = runModel(inputs).capex;
    const assumed = runProcurement(inputs, capex, null, TODAY);

    const late = programmeFromXer(xerFixture({ scheduledEnd: '2030-06-30', planEnd: '2030-06-30' }));
    const imported = runProcurement({ ...inputs, programme: late }, capex, late, TODAY);

    expect(imported.packages[0].phaseLiveOn).toBe('2030-06-30');
    expect(imported.packages[0].orderBy).not.toBe(assumed.packages[0].orderBy);
    // A programme that slips buys time, and the section must say so rather than
    // staying comfortably wrong.
    expect(imported.packages[0].daysToOrderBy ?? 0).toBeGreaterThan(
      assumed.packages[0].daysToOrderBy ?? 0,
    );
  });

  it('shifts every phase by the same amount rather than compressing the build', () => {
    const inputs = base();
    const programme = programmeFromXer(xerFixture({ scheduledEnd: '2030-06-30', planEnd: '2030-06-30' }));
    const assumed = phaseLiveDates(inputs, null);
    const shifted = phaseLiveDates({ ...inputs, programme }, programme);
    const gap = (dates: string[]) => Date.parse(dates[1]) - Date.parse(dates[0]);
    expect(gap(shifted)).toBe(gap(assumed));
    expect(shifted[shifted.length - 1]).toBe('2030-06-30');
  });
});

describe('alerts', () => {
  const capex = runModel(base()).capex;
  const alertsFor = (packages: ProcurementPackage[], inputs = base()) =>
    runProcurement(withPackages(packages, inputs), capex, null, TODAY).alerts;

  it('calls a package past its order-by date critical', () => {
    // A 200-week lead time cannot possibly be met from today.
    const alerts = alertsFor([pkg({ id: 'a', budgetLeadTimeWeeks: 200 })]);
    const late = alerts.find((a) => a.id === 'a-late');
    expect(late?.level).toBe('critical');
    expect(late?.kind).toBe('leadTime');
  });

  /**
   * The lead-time alert already says the package is late, and says it better.
   * Raising the coverage one too reported every long-lead package twice, in a
   * list whose whole value is that everything on it is worth reading.
   */
  it('does not also report a late package as untendered', () => {
    const alerts = alertsFor([pkg({ id: 'a', budgetLeadTimeWeeks: 200 })]);
    expect(alerts.filter((a) => a.packageId === 'a' && a.kind !== 'commercial')).toHaveLength(1);
  });

  it('warns while there is still time to act', () => {
    const inputs = base();
    const live = phaseLiveDates(inputs, null)[0];
    const weeksOut = Math.floor((Date.parse(live) - Date.parse(TODAY)) / (7 * 86_400_000));
    // Ordered so the order-by date falls a fortnight from today.
    const alerts = alertsFor([
      pkg({ id: 'a', installWeeks: 0, budgetLeadTimeWeeks: weeksOut - 2 }),
    ]);
    const due = alerts.find((a) => a.id === 'a-due');
    expect(due?.level).toBe('warning');
  });

  it('flags a package that carries no lead time from any source', () => {
    const alerts = alertsFor([pkg({ id: 'a', budgetLeadTimeWeeks: 0 })]);
    const none = alerts.find((a) => a.id === 'a-nolead');
    expect(none?.level).toBe('warning');
    expect(none?.headline).toContain('no lead time at all');
  });

  it('flags a lapsed quote, because the forecast is carrying a price nobody holds', () => {
    const alerts = alertsFor([
      pkg({
        id: 'a',
        status: 'bidsReceived',
        quotes: [
          quote({ id: 'q1', vendor: 'Alpha', price: 900_000, leadTimeWeeks: 10, validUntil: '2026-08-01' }),
          quote({ id: 'q2', vendor: 'Beta', price: 950_000, leadTimeWeeks: 10, validUntil: '2027-08-01' }),
        ],
      }),
    ]);
    expect(alerts.some((a) => a.id === 'a-q1-lapsed')).toBe(true);
    expect(alerts.some((a) => a.id === 'a-q2-lapsed')).toBe(false);
  });

  it('notes an award above the lowest quote without calling it wrong', () => {
    const alerts = alertsFor([
      pkg({
        id: 'a',
        status: 'awarded',
        awardedQuoteId: 'q2',
        quotes: [
          quote({ id: 'q1', vendor: 'Alpha', price: 900_000, leadTimeWeeks: 40 }),
          quote({ id: 'q2', vendor: 'Beta', price: 950_000, leadTimeWeeks: 12 }),
        ],
      }),
    ]);
    const note = alerts.find((a) => a.id === 'a-notcheapest');
    // Often right — lead time, terms, track record — so it is a note, not a fault.
    expect(note?.level).toBe('note');
  });

  it('escalates when procurement eats past its share of the contingency', () => {
    const inputs = base();
    inputs.procurement = { ...inputs.procurement, contingencyTolerancePct: 10 };
    const overrun = pkg({
      id: 'a',
      budgetRate: 1_000_000,
      status: 'awarded',
      awardedQuoteId: 'q1',
      quotes: [quote({ id: 'q1', vendor: 'Alpha', price: 40_000_000, leadTimeWeeks: 10 })],
    });
    const alerts = alertsFor([overrun], inputs);
    expect(alerts.some((a) => a.id === 'portfolio-contingency')).toBe(true);
  });

  it('reports a discipline tracking above its cost assumption', () => {
    const over = pkg({
      id: 'a',
      discipline: 'fitOut',
      budgetRate: 1_000_000,
      status: 'awarded',
      awardedQuoteId: 'q1',
      quotes: [quote({ id: 'q1', vendor: 'Alpha', price: capex.fitOut * 2, leadTimeWeeks: 10 })],
    });
    expect(alertsFor([over]).some((a) => a.id === 'portfolio-fitOut')).toBe(true);
  });
});

describe('the procurement agent’s verdict', () => {
  const capex = runModel(base()).capex;

  it('will not call an empty BOQ a clean position', () => {
    const position = runProcurement(base(), capex, null, TODAY);
    expect(position.empty).toBe(true);
    expect(procurementVerdict(position, false)).toBe('conditional');
    expect(procurementFindings(position)[0].status).toBe('warn');
  });

  it('blocks on a package that can no longer be ordered in time', () => {
    const position = runProcurement(
      withPackages([pkg({ id: 'a', budgetLeadTimeWeeks: 200 })]),
      capex,
      null,
      TODAY,
    );
    expect(procurementVerdict(position, false)).toBe('blocked');
  });

  it('stays pending on a case with nothing in it', () => {
    expect(procurementVerdict(runProcurement(base(), capex, null, TODAY), true)).toBe('pending');
  });
});

function shift(day: string, days: number): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
}
