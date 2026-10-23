import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import { readProgramme } from '../../pmo/pmo.js';
import { baselineSnapshot, buildBaseline } from '../../pmo/baseline.js';
import { runPanel } from '../../agents/panel.js';
import { newPackage, newQuote } from '../boq.js';
import { runProcurement } from '../engine.js';
import { buildTarps } from '../tarps.js';
import { tarpsFindings } from '../agent.js';
import type { ModelInputs } from '../../engine/types.js';
import type { ProcurementPackage } from '../types.js';

/**
 * The two agents reading the new work.
 *
 * A section nobody's agent reads is a section that never reaches the expert panel,
 * and the panel is where a case is argued. These tests care that the findings exist,
 * that they say the right thing about the case in front of them, and — the part that
 * is easy to lose — that they reach the panel card rather than only the section.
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
  budgetLeadTimeWeeks: 30,
  installWeeks: 6,
  ...over,
});

const findingsFor = (packages: ProcurementPackage[], inputs = base()) => {
  const withPkgs: ModelInputs = { ...inputs, procurement: { ...inputs.procurement, packages } };
  const results = runModel(withPkgs);
  const position = runProcurement(withPkgs, results.capex, null, TODAY);
  const tarps = buildTarps(position.packages, buildBaseline(withPkgs), TODAY);
  return { findings: tarpsFindings(tarps), tarps };
};

describe('the buyer reports dates as well as money', () => {
  it('says nothing at all when there is no bill of quantities', () => {
    // Distinct from saying everything is fine. An empty log has measured nothing.
    expect(findingsFor([]).findings).toEqual([]);
  });

  it('passes a package with room to run its tender', () => {
    const { findings } = findingsFor([pkg({ budgetLeadTimeWeeks: 8 })]);
    const late = findings.find((f) => f.id === 'proc-tarps-late')!;
    expect(late.status).toBe('pass');
    expect(late.value).toBe('0 of 1');
    expect(findings.find((f) => f.id === 'proc-tarps-tight')).toBeUndefined();
  });

  it('fails a package that cannot reach site even if the tender started today', () => {
    const { findings } = findingsFor([pkg({ budgetLeadTimeWeeks: 90 })]);
    const late = findings.find((f) => f.id === 'proc-tarps-late')!;
    expect(late.status).toBe('fail');
    expect(late.value).toBe('1 of 1');
    expect(late.detail).toContain('tender started today');
    // And the float finding agrees with it, rather than contradicting it.
    expect(findings.find((f) => f.id === 'proc-tarps-worst-float')!.status).toBe('fail');
  });

  it('warns on a package with less cover than the tender period', () => {
    // 22 weeks sits in the tight band for the reference case.
    const { findings } = findingsFor([pkg({ budgetLeadTimeWeeks: 22 })]);
    const tight = findings.find((f) => f.id === 'proc-tarps-tight');
    expect(tight?.status).toBe('warn');
    expect(tight?.detail).toContain('start now rather than to watch');
  });

  it('warns while the dates rest on an allowance rather than a quote', () => {
    const planning = findingsFor([pkg({})]).findings.find((f) => f.id === 'proc-tarps-planning-lead-times');
    expect(planning?.status).toBe('warn');
    expect(planning?.detail).toContain('a plan, not a');

    const quoted = findingsFor([
      pkg({
        status: 'awarded',
        quotes: [{ ...newQuote(), id: 'q1', vendor: 'ABB', price: 8e6, leadTimeWeeks: 24 }],
        awardedQuoteId: 'q1',
      }),
    ]).findings;
    expect(quoted.find((f) => f.id === 'proc-tarps-planning-lead-times')).toBeUndefined();
  });

  it('fails a package tagged to a phase the programme does not have', () => {
    const { findings } = findingsFor([pkg({ phase: 4 })]);
    const un = findings.find((f) => f.id === 'proc-tarps-unscheduled')!;
    expect(un.status).toBe('fail');
    expect(un.detail).toContain('rather than inventing a date');
  });

  it('gets its findings onto the panel card, not only onto the section', () => {
    const inputs: ModelInputs = {
      ...base(),
      procurement: { ...base().procurement, packages: [pkg({ budgetLeadTimeWeeks: 90 })] },
    };
    const panel = runPanel(inputs, runModel(inputs));
    const buyer = panel.agents.find((a) => a.discipline === 'procurement')!;
    const ids = buyer.findings.map((f) => f.id);
    expect(ids).toContain('proc-tarps-late');
    expect(ids).toContain('proc-tarps-worst-float');
    // A failing date finding must be able to move the discipline's verdict.
    expect(buyer.findings.find((f) => f.id === 'proc-tarps-late')!.status).toBe('fail');
  });
});

/**
 * And the planner's card, which used to fall back to three numbers.
 */
describe('the PMO reads the generated baseline when nothing has been imported', () => {
  const inputs = base();
  const reading = readProgramme(inputs, runModel(inputs), TODAY);

  it('still says plainly that no contractor programme has arrived', () => {
    expect(reading.programme).toBeNull();
    expect(reading.findings.find((f) => f.id === 'pmo-no-baseline')!.status).toBe('warn');
  });

  it('reports the network it does have, labelled as generated', () => {
    const generated = reading.findings.find((f) => f.id === 'pmo-baseline-generated')!;
    expect(generated.status).toBe('note');
    expect(generated.detail).toContain('Nobody has agreed to it');
    expect(generated.detail).toContain('estimated shares');
  });

  it('reports float against the committed date, and passes when it fits', () => {
    const float = reading.findings.find((f) => f.id === 'pmo-baseline-float')!;
    expect(float.status).toBe('pass');
    expect(float.detail).toContain('driving');
  });

  it('fails when the sequence does not fit the window', () => {
    // Nine months from this start overruns by a day of rounding.
    const tight = base({ constructionMonths: 9 });
    const float = readProgramme(tight, runModel(tight), TODAY).findings.find(
      (f) => f.id === 'pmo-baseline-float',
    )!;
    expect(float.status).toBe('fail');
    expect(float.detail).toContain('does not contain the sequence');
  });

  it('names what drives the date, which on a data centre is procurement', () => {
    const driver = reading.findings.find((f) => f.id === 'pmo-baseline-driver')!;
    expect(driver.value).toBe('LONG-LEAD PROCUREMENT');
    expect(driver.detail).toContain('Long-lead manufacture');
  });

  it('reports the programme COD against the model as exact', () => {
    const cod = reading.findings.find((f) => f.id === 'pmo-baseline-cod')!;
    expect(cod.status).toBe('pass');
    expect(cod.value).toBe('exact');
    expect(cod.detail).toContain('calibrated to that date');
  });

  it('gets them onto the panel card too', () => {
    const panel = runPanel(inputs, runModel(inputs));
    const planner = panel.agents.find((a) => a.discipline === 'pmo')!;
    const ids = planner.findings.map((f) => f.id);
    for (const id of ['pmo-baseline-generated', 'pmo-baseline-float', 'pmo-baseline-driver', 'pmo-baseline-cod']) {
      expect(ids, `${id} never reached the panel`).toContain(id);
    }
  });

  it('stops reporting the baseline once a real programme is imported', () => {
    // The generated one is a stand-in, and a stand-in that keeps talking over the
    // contractor's programme is worse than no stand-in.
    const imported: ModelInputs = {
      ...inputs,
      programme: {
        ...baselineSnapshot(buildBaseline(inputs)),
        source: 'xer' as const,
      },
    };
    const after = readProgramme(imported, runModel(imported), TODAY);
    expect(after.findings.find((f) => f.id === 'pmo-baseline-generated')).toBeUndefined();
    expect(after.findings.find((f) => f.id === 'pmo-no-baseline')).toBeUndefined();
  });
});
