import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../src/engine/defaults.js';
import { generateCase } from '../../../src/engine/fuzz/generate.js';
import { runModel } from '../../../src/engine/model.js';
import { runIntegrity, type StoredResults } from '../integrity.js';

const statusOf = (results: StoredResults, inputs = defaultInputs('dubai')) =>
  Object.fromEntries(runIntegrity(inputs, results).map((r) => [r.id, r.status]));

describe('integrity identities on engine output', () => {
  it('pass on the reference case, levered and unlevered', () => {
    for (const gearing of [0, 65, 80]) {
      const inputs = defaultInputs('dubai');
      inputs.finance.gearingPct = gearing;
      const results = runModel(inputs) as unknown as StoredResults;
      const failed = runIntegrity(inputs, results).filter((r) => r.status === 'fail');
      expect(failed).toEqual([]);
    }
  });

  it('raise no false failure across 300 fuzzed cases', () => {
    // The identities hold by construction, so any failure on engine output is a
    // defect in the engine or in this checker — never "an aggressive case". The
    // one condition allowed to fail is a horizon that ends mid-build, and it must
    // fail exactly when that is independently true.
    const offenders: string[] = [];
    let truncated = 0;
    for (let s = 1n; s <= 300n; s += 1n) {
      const { inputs } = generateCase(s);
      const results = runModel(inputs) as unknown as StoredResults;
      const t = inputs.technical;
      const buildYears = Math.ceil(
        (Math.max(0, t.constructionMonths) + (Math.max(1, t.phases) - 1) * Math.max(0, t.phaseSpacingMonths)) / 12,
      );
      const endsMidBuild = buildYears > results.periods.length;
      if (endsMidBuild) truncated += 1;
      const fails = runIntegrity(inputs, results).filter((r) => r.status === 'fail');
      const flagged = fails.some((r) => r.id === 'horizon-covers-build');
      if (flagged !== endsMidBuild) offenders.push(`seed ${s}: horizon flag ${flagged}, truth ${endsMidBuild}`);
      for (const r of fails) {
        if (r.id !== 'horizon-covers-build') offenders.push(`seed ${s}: ${r.id} — ${r.detail}`);
      }
    }
    expect(offenders).toEqual([]);
    expect(truncated).toBeGreaterThan(0); // the generator does reach the condition
  });

  it('catches a broken waterfall the way an auditor would', () => {
    const inputs = defaultInputs('dubai');
    const results = structuredClone(runModel(inputs)) as unknown as StoredResults;
    results.periods[5].equityCashFlow += 1_000_000; // phantom distribution
    results.periods[0].debtDrawn += 500_000; // debt drawn that sources never record
    const s = statusOf(results, inputs);
    expect(s['equity-cash']).toBe('fail');
    expect(s['debt-drawn']).toBe('fail');
    expect(s['debt-rollforward']).toBe('fail');
  });

  it('flags tax above the statutory charge', () => {
    const inputs = defaultInputs('dubai');
    const results = structuredClone(runModel(inputs)) as unknown as StoredResults;
    const y = results.periods.findIndex((p) => p.ebt > 0);
    results.periods[y].tax = results.periods[y].ebt; // 100% tax
    expect(statusOf(results, inputs).tax).toBe('fail');
  });
});

describe('the exit, placed as the engine places it', () => {
  it('reads the exit in model years, counted from first go-live, not the raw entry', () => {
    // Exit year 10 on a 22-month build lands in model year 12. Read raw, the share would
    // be struck over ten years of inflows and name year 10.
    const inputs = defaultInputs('dubai');
    const r = runModel(inputs);
    expect(r.exitModelYear).toBe(12);
    const tv = runIntegrity(inputs, r as unknown as StoredResults).find((x) => x.id === 'tv-dominance')!;
    const operating = r.periods.slice(0, 12).reduce((a, p) => a + Math.max(0, p.equityCashFlow), 0);
    expect(tv.gap).toBeCloseTo(r.exitEquityValue / (operating + r.exitEquityValue), 12);
    expect(tv.detail).toMatch(/equity inflows to year 12/);
  });
});
