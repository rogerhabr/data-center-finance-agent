import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../../../src/engine/defaults';
import { runModel } from '../../../src/engine/model';
import { runIntegrity, type StoredResults } from '../integrity';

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

  it('catches a broken waterfall the way an auditor would', () => {
    const inputs = defaultInputs('dubai');
    const results = structuredClone(runModel(inputs)) as unknown as StoredResults;
    results.periods[5].equityCashFlow += 1_000_000; // phantom distribution
    results.periods[0].debtDrawn += 500_000; // debt drawn that sources never record
    const s = statusOf(results, inputs);
    expect(s['equity-cash']).toBe('fail');
    expect(s['sources-uses']).toBe('fail');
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
