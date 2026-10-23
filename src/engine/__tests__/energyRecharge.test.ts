import { describe, expect, it } from 'vitest';
import { runChecks } from '../checks.js';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import type { ModelInputs } from '../types.js';

/**
 * Net versus gross presentation of recharged energy.
 *
 * A landlord who rebills the utility's charge at cost is an agent, not a seller
 * of electricity: the money passes through. Booking it gross puts the same
 * number on both sides of the P&L, which leaves EBITDA untouched but inflates
 * the revenue base — and the margin is struck against the revenue base. On a
 * typical case that is worth about twenty points of reported margin and no cash
 * whatsoever.
 *
 * So the one property that matters here: everything economic must be identical
 * under both bases, and only the presentation may move.
 */

const base = defaultInputs('dubai');
const clone = (mutate: (i: ModelInputs) => void): ModelInputs => {
  const copy: ModelInputs = JSON.parse(JSON.stringify(base));
  mutate(copy);
  return copy;
};
const on = (basis: 'net' | 'gross', recharge = 100) =>
  runModel(
    clone((i) => {
      i.commercial.energyRecharge = basis;
      i.commercial.powerPassThroughPct = recharge;
    }),
  );

describe('the presentation changes nothing economic', () => {
  for (const recharge of [0, 60, 85, 100]) {
    it(`leaves EBITDA identical at ${recharge}% recharged`, () => {
      const net = on('net', recharge);
      const gross = on('gross', recharge);
      net.periods.forEach((p, i) => {
        expect(p.ebitda).toBeCloseTo(gross.periods[i].ebitda, 4);
      });
    });
  }

  it('leaves every return, the NPV and the DSCR identical', () => {
    const net = on('net');
    const gross = on('gross');
    expect(net.equityIrrWithTvPct).toBeCloseTo(gross.equityIrrWithTvPct ?? 0, 9);
    expect(net.projectIrrWithTvPct).toBeCloseTo(gross.projectIrrWithTvPct ?? 0, 9);
    expect(net.projectNpv!).toBeCloseTo(gross.projectNpv!, 4);
    expect(net.minDscr).toBeCloseTo(gross.minDscr ?? 0, 9);
    net.periods.forEach((p, i) => {
      expect(p.cfads).toBeCloseTo(gross.periods[i].cfads, 4);
      expect(p.tax).toBeCloseTo(gross.periods[i].tax, 4);
      expect(p.equityCashFlow).toBeCloseTo(gross.periods[i].equityCashFlow, 4);
    });
  });

  it('leaves the levelised cost identical, because cost is not a presentation', () => {
    const net = on('net');
    const gross = on('gross');
    expect(net.levelisedCostUsdPerKwMonth).toBeCloseTo(gross.levelisedCostUsdPerKwMonth, 6);
  });

  it('leaves the delivered cost of a kWh identical', () => {
    // A physical fact about the site. It must not collapse when the bill stops
    // appearing in operating cost.
    const net = on('net');
    const gross = on('gross');
    // Both sides are known, which is the precondition the comparison needs: a case with
    // no tariff reports this as null, and null compares equal to null for the wrong reason.
    expect(net.blendedEnergyCostUsdPerKwh).not.toBeNull();
    expect(gross.blendedEnergyCostUsdPerKwh).not.toBeNull();
    expect(net.blendedEnergyCostUsdPerKwh!).toBeCloseTo(gross.blendedEnergyCostUsdPerKwh!, 9);
    expect(net.blendedEnergyCostUsdPerKwh!).toBeGreaterThan(0);
  });
});

describe('what the presentation does change', () => {
  it('takes the recovered energy out of both revenue and cost', () => {
    const net = on('net');
    const gross = on('gross');
    net.periods.forEach((p, i) => {
      const g = gross.periods[i];
      expect(p.revenue).toBeCloseTo(g.revenue - g.energyCostGross, 4);
      expect(p.opexTotal).toBeCloseTo(g.opexTotal - g.energyCostGross, 4);
      // Fully recovered, so nothing is borne and nothing is charged.
      expect(p.energyCost).toBeCloseTo(0, 6);
      expect(p.energyCostRetained).toBeCloseTo(0, 6);
    });
  });

  it('raises the reported margin without raising a dollar', () => {
    const net = on('net');
    const gross = on('gross');
    expect(net.stabilisedEbitda).toBeCloseTo(gross.stabilisedEbitda, 4);
    expect(net.stabilisedEbitdaMarginPct - gross.stabilisedEbitdaMarginPct).toBeGreaterThan(15);
  });

  it('still charges the share the recharge does not recover', () => {
    const net = on('net', 60);
    for (const p of net.periods) {
      expect(p.energyCost).toBeCloseTo(p.energyCostGross * 0.4, 4);
      expect(p.energyCostRetained).toBeCloseTo(p.energyCost, 6);
    }
  });

  it('books a genuine markup as revenue rather than a negative cost', () => {
    const net = on('net', 115);
    for (const p of net.periods) {
      // The bill is fully recovered, so nothing is charged...
      expect(p.energyCost).toBeCloseTo(0, 6);
      // ...and the 15% over cost is income, not a cost credit.
      expect(p.energyCostRetained).toBeCloseTo(0, 6);
    }
    const gross = on('gross', 115);
    net.periods.forEach((p, i) => expect(p.ebitda).toBeCloseTo(gross.periods[i].ebitda, 4));
  });
});

describe('the reference case reads as a wholesale operator', () => {
  it('nets by default, and lands in the band a peer would quote', () => {
    expect(base.commercial.energyRecharge).toBe('net');
    const r = runModel(base);
    expect(r.stabilisedEbitdaMarginPct).toBeGreaterThan(60);
  });

  it('bands the margin check against the basis in use, not one of them', () => {
    // Same case, same cash, two presentations. A single band would fail whichever
    // one it was not written for.
    for (const basis of ['net', 'gross'] as const) {
      const inputs = clone((i) => (i.commercial.energyRecharge = basis));
      const check = runChecks(inputs, runModel(inputs)).find((c) => c.id === 'ebitda-margin');
      expect(check?.status).toBe('pass');
      expect(check?.detail).toContain(basis === 'net' ? 'shown net' : 'at cost');
    }
  });
});
