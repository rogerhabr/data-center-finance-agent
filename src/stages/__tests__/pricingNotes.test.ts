// What the pricing rows say when there is no rate to show.
//
// The row reported "not yet" and offered three candidate reasons, which is the
// state a brand-new case is always in and therefore never an instruction. This
// pins the one it names, because the value of the message is entirely in it
// being the right one: "needs a cost basis" sends the reader two stages back,
// "needs an IT load" sends them three, and the old text sent them nowhere.
import { describe, expect, it } from 'vitest';
import { blankInputs, defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import type { ModelInputs } from '../../engine/types.js';
import { missingForSolve } from '../pricingNotes.js';

const solved = (inputs: ModelInputs) => ({ inputs, results: runModel(inputs) });

describe('what the yield solve is waiting for', () => {
  it('names the cost basis on a case that has capacity but no rates', () => {
    // The case Roger reported: a yield entered, an IT load entered, and the rate
    // still reading "not yet" because stage 04 was never filled in.
    const base = blankInputs();
    const inputs = withDerivedInputs({
      ...base,
      technical: { ...base.technical, dlcLoadKw: 12_000, horizonYears: 25 },
      commercial: {
        ...base.commercial,
        pricingMode: 'yield',
        targetYieldOnCostPct: 12,
        targetOccupancyPct: 90,
      },
    });
    const { results } = solved(inputs);

    expect(results.capex.total).toBe(0);
    expect(results.effectivePriceUsdPerKwMonth).toBeNull();
    expect(missingForSolve(inputs, results, 12)).toContain('cost basis');
    // And it says where, because the stage is two screens back and unnumbered
    // advice is how a reader ends up editing the field that changes nothing.
    expect(missingForSolve(inputs, results, 12)).toContain('04');
  });

  it('names the IT load before the cost basis on a wholly blank case', () => {
    const inputs = withDerivedInputs(blankInputs());
    const { results } = solved(inputs);
    // Both are absent. Reporting both is a description of an empty case; the
    // first thing the solve needs is the thing to say.
    expect(results.capex.total).toBe(0);
    expect(missingForSolve(inputs, results, 12)).toContain('IT load');
  });

  it('calls out a zero target before anything else, under a yield basis', () => {
    const inputs = withDerivedInputs(blankInputs());
    expect(missingForSolve(inputs, runModel(inputs), 0)).toContain('target yield');
  });

  it('never mentions a target under a rate basis, where there is none to enter', () => {
    const inputs = withDerivedInputs(blankInputs());
    const message = missingForSolve(inputs, runModel(inputs), null);
    expect(message).not.toBeNull();
    expect(message).not.toContain('target yield');
  });

  it('is silent on a case that solves, so the row shows its reason instead', () => {
    const inputs = withDerivedInputs(defaultInputs());
    const { results } = solved(inputs);
    expect(results.capex.total).toBeGreaterThan(0);
    expect(missingForSolve(inputs, results, inputs.commercial.targetYieldOnCostPct)).toBeNull();
  });
});
