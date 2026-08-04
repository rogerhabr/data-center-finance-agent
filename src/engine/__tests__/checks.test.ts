import { describe, expect, it } from 'vitest';
import { defaultInputs } from '../defaults';
import { runChecks } from '../checks';
import { runModel } from '../model';
import type { ModelInputs } from '../types';

const base = defaultInputs('dubai');

const withIndirects = (softCostPct: number, contingencyPct = 6): ModelInputs => ({
  ...base,
  cost: { ...base.cost, softCostPct, contingencyPct },
});

const indirects = (inputs: ModelInputs) => {
  const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'indirects-plausible');
  if (!check) throw new Error('indirects-plausible check is missing');
  return check;
};

/**
 * A percentage typed as if it were a dollar amount produces an arithmetically
 * correct capex that is wrong by five orders of magnitude. Nothing else in the
 * model can tell the difference, so this check is the only thing that names it.
 */
describe('indirect cost plausibility', () => {
  it('passes on a normal turnkey basis', () => {
    expect(indirects(withIndirects(15)).status).toBe('pass');
  });

  it('warns above 40% without blocking the run', () => {
    const check = indirects(withIndirects(45));
    expect(check.status).toBe('warn');
    expect(runModel(withIndirects(45)).capex.usdPerMwIt).toBeGreaterThan(0);
  });

  it('fails when a percentage field carries an amount', () => {
    const check = indirects(withIndirects(1_500_000));
    expect(check.status).toBe('fail');
    expect(check.detail).toContain('percentages of direct cost, not amounts');
  });

  it('catches the breach on either percentage', () => {
    expect(indirects(withIndirects(15, 250)).status).toBe('fail');
  });
});
