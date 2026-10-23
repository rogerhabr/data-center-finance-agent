import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { buildBaseline } from '../../pmo/baseline.js';
import { newPackage, newQuote, standardBoq } from '../boq.js';
import { runProcurement } from '../engine.js';
import {
  TARPS_MILESTONES,
  TENDER_CYCLE_DAYS,
  TENDER_CYCLE_TOTAL_DAYS,
  TRANSIT_DAYS,
  buildTarps,
} from '../tarps.js';
import type { ModelInputs } from '../../engine/types.js';
import type { ProcurementPackage } from '../types.js';

/**
 * TARPS, which is a log about *dates* and therefore a log about the programme.
 *
 * Every assertion below turns on the same property: no date in this log is
 * independent. They are all worked backwards from the day the programme needs the
 * plant on site, so the programme moving must move them and a lead time changing
 * must move them. A test suite that checked the dates were plausible rather than
 * that they were *derived* would pass over a log carrying its own timeline.
 */

const TODAY = '2026-02-02';

const base = (over: Partial<ModelInputs['technical']> = {}): ModelInputs => {
  const i = defaultInputs('dubai');
  return {
    ...i,
    technical: {
      ...i.technical,
      startDate: '2026-01-05',
      constructionMonths: 18,
      phases: 1,
      phaseSpacingMonths: 0,
      ...over,
    },
  };
};

const pkg = (over: Partial<ProcurementPackage>): ProcurementPackage => ({
  ...newPackage(),
  name: 'HV switchgear',
  discipline: 'electrical',
  phase: 1,
  quantity: 1,
  unit: 'lot',
  budgetRate: 8_000_000,
  budgetLeadTimeWeeks: 40,
  installWeeks: 6,
  ...over,
});

const tarpsFor = (packages: ProcurementPackage[], inputs = base(), today = TODAY) => {
  const withPkgs: ModelInputs = { ...inputs, procurement: { ...inputs.procurement, packages } };
  const results = runModel(withPkgs);
  const baseline = buildBaseline(withPkgs);
  const position = runProcurement(withPkgs, results.capex, null, today);
  return { tarps: buildTarps(position.packages, baseline, today), baseline, position };
};

describe('the chain is worked backwards from the programme', () => {
  it('names the activity each package has to be on site for', () => {
    const { tarps, baseline } = tarpsFor([
      pkg({ name: 'HV switchgear', discipline: 'electrical' }),
      pkg({ name: 'Chillers', discipline: 'mechanical' }),
      pkg({ name: 'Piling', discipline: 'shell' }),
      pkg({ name: 'Racks', discipline: 'fitOut' }),
    ]);
    const gating = new Map(tarps.rows.map((r) => [r.name, r.gatingActivityId]));
    expect(gating.get('HV switchgear')).toBe('P1-ELE');
    expect(gating.get('Chillers')).toBe('P1-MEC');
    expect(gating.get('Piling')).toBe('P1-SUB');
    expect(gating.get('Racks')).toBe('P1-FIT');
    // And the activity exists in the programme it names.
    for (const id of gating.values()) {
      expect(baseline.activities.some((a) => a.id === id)).toBe(true);
    }
  });

  it('lands the plant on site the working day before its installation starts', () => {
    const { tarps, baseline } = tarpsFor([pkg({})]);
    const row = tarps.rows[0]!;
    const install = baseline.activities.find((a) => a.id === 'P1-ELE')!;
    const onSite = row.cells.find((c) => c.milestone === 'onSite')!.plannedOn;
    // Arriving on the day the crew does is arriving late.
    expect(onSite < install.earlyStart).toBe(true);
    expect(row.cells.find((c) => c.milestone === 'installStart')!.plannedOn).toBe(install.earlyStart);
  });

  it('puts the whole cycle in order, with no stage out of sequence', () => {
    const { tarps } = tarpsFor([pkg({}), pkg({ discipline: 'mechanical', name: 'CDUs' })]);
    for (const row of tarps.rows) {
      const dates = TARPS_MILESTONES.map((m) => row.cells.find((c) => c.milestone === m)!.plannedOn);
      for (let i = 1; i < dates.length; i += 1) {
        expect(dates[i]! >= dates[i - 1]!, `${row.name}: ${TARPS_MILESTONES[i]} before ${TARPS_MILESTONES[i - 1]}`).toBe(true);
      }
    }
  });

  it('witnesses the factory test inside the manufacturing window, never after shipment', () => {
    const { tarps } = tarpsFor([pkg({ budgetLeadTimeWeeks: 60 })]);
    const row = tarps.rows[0]!;
    const on = (m: string) => row.cells.find((c) => c.milestone === m)!.plannedOn;
    // A programme that schedules the factory test after despatch has witnessed
    // nothing.
    expect(on('fat') > on('manufacture')).toBe(true);
    expect(on('fat') < on('shipment')).toBe(true);
  });

  /**
   * The load-bearing property: the log has no timeline of its own.
   */
  it('moves every date when the programme moves', () => {
    const early = tarpsFor([pkg({})], base({ startDate: '2026-01-05' }));
    const late = tarpsFor([pkg({})], base({ startDate: '2026-07-06' }));

    const onSiteOf = (t: typeof early) => t.tarps.rows[0]!.cells.find((c) => c.milestone === 'onSite')!.plannedOn;
    const reqOf = (t: typeof early) => t.tarps.rows[0]!.startBy;

    expect(onSiteOf(late) > onSiteOf(early)).toBe(true);
    expect(reqOf(late) > reqOf(early)).toBe(true);
    // Six months of programme is about six months of procurement.
    const shift = Date.parse(onSiteOf(late)) - Date.parse(onSiteOf(early));
    expect(shift / 86_400_000).toBeGreaterThan(150);
  });

  it('moves the front of the chain when the lead time lengthens', () => {
    const short = tarpsFor([pkg({ budgetLeadTimeWeeks: 20 })]);
    const long = tarpsFor([pkg({ budgetLeadTimeWeeks: 80 })]);

    // On site is set by the programme and does not move.
    const onSite = (t: typeof short) => t.tarps.rows[0]!.cells.find((c) => c.milestone === 'onSite')!.plannedOn;
    expect(onSite(long)).toBe(onSite(short));
    // The order date and therefore the requisition date move earlier.
    expect(long.tarps.rows[0]!.startBy < short.tarps.rows[0]!.startBy).toBe(true);
    // And the float shrinks by the sixty weeks of difference, in working days.
    const lost = short.tarps.rows[0]!.floatDays - long.tarps.rows[0]!.floatDays;
    expect(lost).toBe(60 * 5);
  });

  it('uses the awarded vendor’s lead time over the planning allowance, and says which', () => {
    const planning = tarpsFor([pkg({ budgetLeadTimeWeeks: 30 })]);
    expect(planning.tarps.rows[0]!.leadTimeIsPlanning).toBe(true);
    expect(planning.tarps.planningLeadTimeCount).toBe(1);

    const quoted = tarpsFor([
      pkg({
        budgetLeadTimeWeeks: 30,
        status: 'awarded',
        quotes: [{ ...newQuote(), id: 'q1', vendor: 'ABB', price: 8_100_000, leadTimeWeeks: 72 }],
        awardedQuoteId: 'q1',
      }),
    ]);
    expect(quoted.tarps.rows[0]!.leadTimeWeeks).toBe(72);
    expect(quoted.tarps.rows[0]!.leadTimeIsPlanning).toBe(false);
    expect(quoted.tarps.planningLeadTimeCount).toBe(0);
  });
});

describe('the tender cycle', () => {
  it('totals the sum of its stages, and the stages are separate for a reason', () => {
    expect(TENDER_CYCLE_TOTAL_DAYS).toBe(60);
    expect(
      TENDER_CYCLE_DAYS.spec +
        TENDER_CYCLE_DAYS.tender +
        TENDER_CYCLE_DAYS.technical +
        TENDER_CYCLE_DAYS.commercial +
        TENDER_CYCLE_DAYS.approval,
    ).toBe(TENDER_CYCLE_TOTAL_DAYS);
  });

  it('spaces the pre-award stages by exactly those durations', () => {
    const { tarps } = tarpsFor([pkg({})]);
    const row = tarps.rows[0]!;
    const idx = (m: string) => TARPS_MILESTONES.indexOf(m as never);
    const on = (m: string) => row.cells[idx(m)]!.plannedOn;
    const workDaysBetween = (a: string, b: string): number => {
      // Counted independently of the module under test.
      let count = 0;
      for (let t = Date.parse(a); t < Date.parse(b); t += 86_400_000) {
        const day = new Date(t).getUTCDay();
        if (day !== 0 && day !== 6) count += 1;
      }
      return count;
    };
    expect(workDaysBetween(on('requisition'), on('rfq'))).toBe(TENDER_CYCLE_DAYS.spec);
    expect(workDaysBetween(on('rfq'), on('bidsDue'))).toBe(TENDER_CYCLE_DAYS.tender);
    expect(workDaysBetween(on('bidsDue'), on('technicalEval'))).toBe(TENDER_CYCLE_DAYS.technical);
    expect(workDaysBetween(on('technicalEval'), on('commercialEval'))).toBe(TENDER_CYCLE_DAYS.commercial);
    expect(workDaysBetween(on('commercialEval'), on('award'))).toBe(TENDER_CYCLE_DAYS.approval);
    expect(workDaysBetween(on('shipment'), on('onSite'))).toBe(TRANSIT_DAYS);
  });
});

describe('float is measured at the front of the chain', () => {
  /**
   * The point of the log. A package is late when the *requisition* date has
   * passed, which is knowable the day the package is created — not when the
   * delivery date passes, by which time nothing can be done.
   */
  it('calls a package late when its requisition date is behind us', () => {
    // A 90-week lead time plus a twelve-week tender cannot fit in the eighteen
    // months to the electrical installation.
    const { tarps } = tarpsFor([pkg({ budgetLeadTimeWeeks: 90 })]);
    const row = tarps.rows[0]!;
    expect(row.floatDays).toBeLessThan(0);
    expect(row.risk).toBe('late');
    expect(row.note).toContain('Already late to start');
    expect(row.note).toContain('90-week lead time');
    expect(tarps.lateCount).toBe(1);
    expect(tarps.worstFloatDays).toBeLessThan(0);
  });

  it('calls it tight when the cover is less than the tender period itself', () => {
    /**
     * The band, measured rather than guessed.
     *
     * Float is the requisition date less today, so for the reference case it is
     * 120 working days less the lead time in working days. Tight is float between
     * zero and the twenty-day tender period, which puts the band at 20 to 24
     * weeks of lead time. A first attempt at this test swept 56 to 64 weeks — all
     * of which are comfortably late — and found nothing, which is why it asserts
     * the sweep was not empty.
     */
    const rows = [20, 21, 22, 23, 24].map((weeks) => tarpsFor([pkg({ budgetLeadTimeWeeks: weeks })]).tarps.rows[0]!);
    const tight = rows.filter((r) => r.risk === 'tight');
    expect(tight.length, 'no lead time in the sweep produced a tight package').toBeGreaterThan(0);
    for (const r of tight) {
      expect(r.floatDays).toBeGreaterThanOrEqual(0);
      expect(r.floatDays).toBeLessThanOrEqual(TENDER_CYCLE_DAYS.tender);
      expect(r.note).toContain('less than the tender period');
    }
  });

  it('puts the boundary where the constants say, not where it feels right', () => {
    // 24 weeks is the last tight lead time and 25 the first late one: exactly
    // where float crosses zero.
    expect(tarpsFor([pkg({ budgetLeadTimeWeeks: 24 })]).tarps.rows[0]!.risk).toBe('tight');
    expect(tarpsFor([pkg({ budgetLeadTimeWeeks: 25 })]).tarps.rows[0]!.risk).toBe('late');
    // And 18 weeks clears the tender period, so it is on track.
    expect(tarpsFor([pkg({ budgetLeadTimeWeeks: 18 })]).tarps.rows[0]!.risk).toBe('onTrack');
  });

  it('calls a short-lead package on track, with its cover stated', () => {
    const { tarps } = tarpsFor([pkg({ budgetLeadTimeWeeks: 8 })]);
    const row = tarps.rows[0]!;
    expect(row.risk).toBe('onTrack');
    expect(row.floatDays).toBeGreaterThan(TENDER_CYCLE_DAYS.tender);
    expect(row.note).toContain('working days out');
  });

  it('worries about delivery rather than tendering once the order is placed', () => {
    // An awarded package with an impossible lead time: the tender cycle is
    // history, so the question is only whether it lands in time.
    const { tarps } = tarpsFor([
      pkg({
        budgetLeadTimeWeeks: 90,
        status: 'awarded',
        quotes: [{ ...newQuote(), id: 'q1', vendor: 'ABB', price: 8_000_000, leadTimeWeeks: 90 }],
        awardedQuoteId: 'q1',
      }),
    ]);
    const row = tarps.rows[0]!;
    expect(row.note).toContain('On order');
    expect(row.note).not.toContain('Already late to start');
  });

  it('sorts the worst float to the top, because that is the row to read first', () => {
    const { tarps } = tarpsFor([
      pkg({ name: 'Cable tray', budgetLeadTimeWeeks: 6 }),
      pkg({ name: 'Transformers', budgetLeadTimeWeeks: 85 }),
      pkg({ name: 'Busway', budgetLeadTimeWeeks: 30 }),
    ]);
    expect(tarps.rows.map((r) => r.name)).toEqual(['Transformers', 'Busway', 'Cable tray']);
  });
});

describe('what it does when it cannot date something', () => {
  it('says so rather than inventing a date for a phase the programme lacks', () => {
    // A package tagged to phase 4 of a single-phase programme.
    const { tarps } = tarpsFor([pkg({ phase: 4 })]);
    const row = tarps.rows[0]!;
    expect(row.risk).toBe('unscheduled');
    expect(row.cells).toEqual([]);
    expect(row.startBy).toBe('');
    expect(row.note).toContain('no ELE activity in the programme');
    expect(tarps.unscheduled).toBe(1);
  });

  it('reports an empty log as empty, not as a clean one', () => {
    const { tarps } = tarpsFor([]);
    expect(tarps.empty).toBe(true);
    expect(tarps.rows).toEqual([]);
    expect(tarps.lateCount).toBe(0);
    // No measurement is not a measurement of zero float, and the flag is what
    // stops the section printing "0 days" as though it had looked.
    expect(tarps.worstFloatDays).toBe(0);
  });

  it('excludes unschedulable rows from the worst-float figure', () => {
    const { tarps } = tarpsFor([pkg({ phase: 4 }), pkg({ name: 'Real one', budgetLeadTimeWeeks: 10 })]);
    expect(tarps.unscheduled).toBe(1);
    // The unscheduled row carries a float of zero it did not earn; including it
    // would make a genuinely comfortable log look like it had none.
    const real = tarps.rows.find((r) => r.name === 'Real one')!;
    expect(tarps.worstFloatDays).toBe(real.floatDays);
    expect(tarps.worstFloatDays).toBeGreaterThan(0);
  });
});

describe('the whole standard BOQ, which is the case a user actually opens', () => {
  const inputs = base({ phases: 2, phaseSpacingMonths: 9 });
  const results = runModel(inputs);
  const seeded = standardBoq(inputs, results.capex, results.architecture);
  const withPkgs: ModelInputs = { ...inputs, procurement: { ...inputs.procurement, packages: seeded } };
  const baseline = buildBaseline(withPkgs);
  const tarps = buildTarps(runProcurement(withPkgs, runModel(withPkgs).capex, null, TODAY).packages, baseline, TODAY);

  it('dates every package in it', () => {
    expect(tarps.rows.length).toBe(seeded.length);
    expect(tarps.rows.length).toBeGreaterThan(5);
    expect(tarps.unscheduled).toBe(0);
    for (const row of tarps.rows) {
      expect(row.cells).toHaveLength(TARPS_MILESTONES.length);
      expect(row.startBy).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    }
  });

  it('gates phase two later than phase one for the same discipline', () => {
    const byPhase = (phase: number) =>
      tarps.rows.filter((r) => r.phase === phase && r.discipline === 'electrical');
    const one = byPhase(1);
    const two = byPhase(2);
    expect(one.length, 'no phase-one electrical package to compare').toBeGreaterThan(0);
    expect(two.length, 'no phase-two electrical package to compare').toBeGreaterThan(0);
    const onSite = (r: (typeof tarps.rows)[number]) =>
      r.cells.find((c) => c.milestone === 'onSite')!.plannedOn;
    expect(Math.min(...two.map((r) => Date.parse(onSite(r))))).toBeGreaterThan(
      Math.max(...one.map((r) => Date.parse(onSite(r)))),
    );
  });

  it('states its basis, including which parts of it are estimates', () => {
    expect(tarps.basis).toContain('baseline programme');
    expect(tarps.basis).toContain('estimates');
    expect(tarps.basis).toContain('60-working-day tender cycle');
  });
});
