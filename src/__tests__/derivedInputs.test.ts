import { describe, expect, it } from 'vitest';
import { blankInputs, withDerivedInputs } from '../engine/defaults.js';
import { runModel } from '../engine/model.js';
import { usd } from '../format.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * A saved model carries whatever itLoadMw was stored with it. The engine derives
 * the real load from the DLC and air totals on the way in, so a stale stored
 * value never reached the costs — but the UI reads the field directly, so the
 * header and every per-MW figure quoted the stale one. Costs built on 10 MW,
 * displayed against 0 MW, is what made a correct ×10 look invented.
 */
const staleSavedModel = (): ModelInputs => {
  const i = blankInputs('abu-dhabi');
  return {
    ...i,
    technical: {
      ...i.technical,
      itLoadMw: 0, // stale: persisted before the split was entered
      dlcLoadKw: 8_000,
      airLoadKw: 2_000,
      dlcRackKw: 200,
      airRackKw: 12,
      horizonYears: 20,
      constructionMonths: 24,
      phases: 1,
    },
    cost: {
      ...i.cost,
      shellUsdPerMw: 2_000_000,
      electricalUsdPerMw: 6_000_000,
      mechanicalUsdPerMw: 4_000_000,
      fitOutUsdPerMw: 1_000_000,
      regionalCostIndex: 1,
    },
  };
};

describe('derived IT load', () => {
  it('normalises a stale stored load to the entered split', () => {
    expect(staleSavedModel().technical.itLoadMw).toBe(0);
    expect(withDerivedInputs(staleSavedModel()).technical.itLoadMw).toBe(10);
  });

  it('builds direct cost on the entered split, not the stale field', () => {
    const capex = runModel(staleSavedModel()).capex;
    expect(capex.shell).toBe(20_000_000);
    expect(capex.electrical).toBe(60_000_000);
    expect(capex.mechanical).toBe(40_000_000);
    expect(capex.fitOut).toBe(10_000_000);
  });

  it('quotes per-MW against the same load the costs were built on', () => {
    const inputs = withDerivedInputs(staleSavedModel());
    const capex = runModel(inputs).capex;
    const mw = inputs.technical.itLoadMw;
    expect(capex.shell / mw).toBe(inputs.cost.shellUsdPerMw);
    expect(capex.electrical / mw).toBe(inputs.cost.electricalUsdPerMw);
  });

  it('says n/a rather than rendering a divide-by-zero as a magnitude', () => {
    expect(usd(20_000_000 / 0)).toBe('n/a');
    expect(usd(0 / 0)).toBe('n/a');
    expect(usd(20_000_000)).toBe('$20.0M');
  });
});

/**
 * The model draws capex down on a monthly grid, one array entry per month. A
 * fractional duration therefore asked for an array of length 18.5 and threw
 * `RangeError: Invalid array length` — so typing a decimal into the construction
 * duration took the whole app down, and any caller that computed a duration
 * rather than reading one took it down too.
 */
describe('the phasing grid is whole months', () => {
  const at = (constructionMonths: number, phases = 1, phaseSpacingMonths = 0): ModelInputs => {
    const i = staleSavedModel();
    return {
      ...i,
      technical: { ...i.technical, constructionMonths, phases, phaseSpacingMonths },
    };
  };

  it('rounds a fractional duration rather than throwing on it', () => {
    expect(() => runModel(at(18.5))).not.toThrow();
    expect(withDerivedInputs(at(18.5)).technical.constructionMonths).toBe(19);
  });

  it('rounds phase count and spacing too', () => {
    const t = withDerivedInputs(at(22, 2.4, 9.6)).technical;
    expect(t.phases).toBe(2);
    expect(t.phaseSpacingMonths).toBe(10);
  });

  it('never rounds the phase count below one, which would divide by zero', () => {
    expect(withDerivedInputs(at(22, 0.2)).technical.phases).toBe(1);
    expect(Number.isFinite(runModel(at(22, 0.2)).capex.total)).toBe(true);
  });

  it('gives a fractional duration the same answer as the whole month it rounds to', () => {
    expect(runModel(at(18.5)).capex.total).toBe(runModel(at(19)).capex.total);
    expect(runModel(at(22.25)).capex.total).toBe(runModel(at(22)).capex.total);
  });

  it('leaves a grid that is already whole untouched', () => {
    const whole = withDerivedInputs(at(24, 2, 9));
    expect(whole.technical.constructionMonths).toBe(24);
    expect(whole).toBe(withDerivedInputs(whole));
  });
});
