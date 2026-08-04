import { describe, expect, it } from 'vitest';
import { blankInputs, withDerivedLoad } from '../engine/defaults';
import { runModel } from '../engine/model';
import { usd } from '../format';
import type { ModelInputs } from '../engine/types';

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
    expect(withDerivedLoad(staleSavedModel()).technical.itLoadMw).toBe(10);
  });

  it('builds direct cost on the entered split, not the stale field', () => {
    const capex = runModel(staleSavedModel()).capex;
    expect(capex.shell).toBe(20_000_000);
    expect(capex.electrical).toBe(60_000_000);
    expect(capex.mechanical).toBe(40_000_000);
    expect(capex.fitOut).toBe(10_000_000);
  });

  it('quotes per-MW against the same load the costs were built on', () => {
    const inputs = withDerivedLoad(staleSavedModel());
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
