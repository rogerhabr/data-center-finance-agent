import { describe, expect, it } from 'vitest';
import { defaultInputs, withDerivedInputs } from '../../engine/defaults.js';
import { runModel } from '../../engine/model.js';
import type { ModelInputs } from '../../engine/types.js';
import { mechanicalSplit } from '../mechanicalSplit.js';

const at = (coolingType: ModelInputs['technical']['coolingType'], liquidPct: number, airPct: number, sharePct?: number) => {
  const i = defaultInputs('abu-dhabi');
  i.technical = { ...i.technical, coolingType, dlcLoadKw: 7000, airLoadKw: 3000, liquidCapacityPct: liquidPct, airCapacityPct: airPct };
  if (sharePct !== undefined) i.cost = { ...i.cost, mechanicalDeliverySharePct: sharePct };
  const inputs = withDerivedInputs(i);
  return { inputs, results: runModel(inputs) };
};

describe('the mechanical line split into rejection and delivery', () => {
  it('adds back to the line exactly, on every technology and overlap', () => {
    for (const tech of ['none', 'liquid-dlc', 'immersion', 'hybrid'] as const) {
      for (const [l, a] of [[56, 44], [56, 70], [70, 70], [100, 60], [0, 0]]) {
        const { inputs, results } = at(tech, l, a);
        const s = mechanicalSplit(inputs, results);
        expect(s.rejection + s.delivery, `${tech} ${l}/${a}`).toBeCloseTo(results.capex.mechanical, 6);
        expect(s.rejection, `${tech} ${l}/${a}`).toBeGreaterThanOrEqual(0);
        expect(s.delivery, `${tech} ${l}/${a}`).toBeGreaterThanOrEqual(0);
      }
    }
  });

  it('gives rejection the (1 − d) share of the line at exact coverage, where there is no uplift', () => {
    const { inputs, results } = at('hybrid', 56, 44, 40);
    const s = mechanicalSplit(inputs, results);
    expect(s.upliftPct).toBeCloseTo(0, 9);
    expect(s.rejection / results.capex.mechanical).toBeCloseTo(0.6, 9);
  });

  it('puts the whole uplift on delivery, never on rejection', () => {
    // Rejection is struck on the heat, so a hall that over-builds its delivery pays for
    // delivery alone: the rejection figure must not move between the two cases.
    const exact = at('hybrid', 56, 44, 50);
    const ramped = at('hybrid', 70, 70, 50);
    const a = mechanicalSplit(exact.inputs, exact.results);
    const b = mechanicalSplit(ramped.inputs, ramped.results);
    expect(b.rejection).toBeCloseTo(a.rejection, 6);
    expect(b.delivery).toBeGreaterThan(a.delivery);
    expect(b.upliftPct).toBeGreaterThan(0);
  });

  it('quotes the uplift the engine charged: per path for a hybrid, blended for a fixed technology', () => {
    const hybrid = at('hybrid', 56, 70, 50);
    const fixed = at('liquid-dlc', 56, 70, 50);
    const h = mechanicalSplit(hybrid.inputs, hybrid.results);
    const f = mechanicalSplit(fixed.inputs, fixed.results);
    // Fixed: 50% of 26 points. Hybrid: 50% of (1.1529 − 1), the surplus being all air.
    expect(f.upliftPct).toBeCloseTo(13, 6);
    expect(h.upliftPct).toBeCloseTo(50 * 0.1529, 1);
    expect(h.upliftPct).toBeLessThan(f.upliftPct);
  });
});
