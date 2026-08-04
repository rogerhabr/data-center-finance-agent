import { describe, expect, it } from 'vitest';
import {
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  overallTierLevel,
} from '../reference';
import { runChecks } from '../checks';
import { defaultInputs, derivedCostBasis } from '../defaults';
import { runModel } from '../model';
import type { ElectricalRedundancyKey, MechanicalRedundancyKey } from '../types';

const electricalKeys = Object.keys(ELECTRICAL_REDUNDANCY) as ElectricalRedundancyKey[];
const mechanicalKeys = Object.keys(MECHANICAL_REDUNDANCY) as MechanicalRedundancyKey[];

describe('redundancy topologies', () => {
  it('offers the full electrical set including the distributed topologies', () => {
    expect(electricalKeys).toEqual(
      expect.arrayContaining([
        'N',
        'N+1',
        'N+2',
        'block',
        '4N/3',
        '3N/2',
        '2N',
        '2N+1',
        '2(N+1)',
      ]),
    );
  });

  it('offers the topologies chilled water plant is actually built in', () => {
    expect(mechanicalKeys).toEqual(
      expect.arrayContaining(['N', 'N+1', 'N+2', '3N/2', '2N', '2(N+1)']),
    );
  });

  it('keys every profile to its own record key and explains it', () => {
    for (const k of electricalKeys) {
      expect(ELECTRICAL_REDUNDANCY[k].key).toBe(k);
      expect(ELECTRICAL_REDUNDANCY[k].note.length).toBeGreaterThan(20);
    }
    for (const k of mechanicalKeys) {
      expect(MECHANICAL_REDUNDANCY[k].key).toBe(k);
      expect(MECHANICAL_REDUNDANCY[k].note.length).toBeGreaterThan(20);
    }
  });

  it('never installs less plant than the load it serves, nor more than 2.5x', () => {
    for (const k of electricalKeys) {
      expect.soft(ELECTRICAL_REDUNDANCY[k].factor, `${k} factor`).toBeGreaterThanOrEqual(1);
      expect.soft(ELECTRICAL_REDUNDANCY[k].factor, `${k} factor`).toBeLessThanOrEqual(2.5);
    }
    for (const k of mechanicalKeys) {
      expect.soft(MECHANICAL_REDUNDANCY[k].factor, `${k} factor`).toBeGreaterThanOrEqual(1);
      expect.soft(MECHANICAL_REDUNDANCY[k].factor, `${k} factor`).toBeLessThanOrEqual(2.5);
    }
  });

  it('prices the most redundant topology above the least', () => {
    const byFactor = [...electricalKeys].sort(
      (a, b) => ELECTRICAL_REDUNDANCY[a].factor - ELECTRICAL_REDUNDANCY[b].factor,
    );
    expect(ELECTRICAL_REDUNDANCY[byFactor[0]].costFactor).toBeLessThan(
      ELECTRICAL_REDUNDANCY[byFactor[byFactor.length - 1]].costFactor,
    );
    for (const k of electricalKeys) {
      expect.soft(ELECTRICAL_REDUNDANCY[k].costFactor, `${k} cost`).toBeGreaterThan(0.5);
      expect.soft(ELECTRICAL_REDUNDANCY[k].costFactor, `${k} cost`).toBeLessThan(2);
    }
  });

  it('never calls a topology fault tolerant unless it is also maintainable', () => {
    for (const k of electricalKeys) {
      const p = ELECTRICAL_REDUNDANCY[k];
      if (p.faultTolerant) expect(p.concurrentlyMaintainable, k).toBe(true);
    }
    for (const k of mechanicalKeys) {
      const p = MECHANICAL_REDUNDANCY[k];
      if (p.faultTolerant) expect(p.concurrentlyMaintainable, k).toBe(true);
    }
  });

  it('reserves tier IV for fault tolerance and tier I for no redundancy', () => {
    for (const k of electricalKeys) {
      const p = ELECTRICAL_REDUNDANCY[k];
      if (p.tierLevel === 4) expect(p.faultTolerant, k).toBe(true);
      if (!p.concurrentlyMaintainable) expect(p.tierLevel, k).toBe(1);
    }
  });

  it('gives the distributed topologies fault tolerance on less plant than 2N', () => {
    for (const k of ['4N/3', '3N/2'] as const) {
      expect(ELECTRICAL_REDUNDANCY[k].faultTolerant).toBe(true);
      expect(ELECTRICAL_REDUNDANCY[k].factor).toBeLessThan(ELECTRICAL_REDUNDANCY['2N'].factor);
      expect(ELECTRICAL_REDUNDANCY[k].costFactor).toBeLessThan(
        ELECTRICAL_REDUNDANCY['2N'].costFactor,
      );
    }
    // 4N/3 is the tighter of the two: four blocks carrying three.
    expect(ELECTRICAL_REDUNDANCY['4N/3'].factor).toBeLessThan(
      ELECTRICAL_REDUNDANCY['3N/2'].factor,
    );
  });

  it('takes the overall tier from the weaker discipline', () => {
    expect(overallTierLevel('2N', 'N')).toBe(1);
    expect(overallTierLevel('N', '2N')).toBe(1);
    expect(overallTierLevel('2N', 'N+1')).toBe(3);
    expect(overallTierLevel('N+1', '2N')).toBe(3);
    expect(overallTierLevel('2N', '2N')).toBe(4);
    expect(overallTierLevel('4N/3', '3N/2')).toBe(4);
  });
});

describe('electrical and mechanical are independent', () => {
  const at = (e: ElectricalRedundancyKey, m: MechanicalRedundancyKey) => {
    const i = defaultInputs('dubai');
    i.technical.electricalRedundancy = e;
    i.technical.mechanicalRedundancy = m;
    return i;
  };

  it('sizes UPS and generation off the electrical side alone', () => {
    const a = runModel(at('2N', 'N+1')).architecture;
    const b = runModel(at('2N', '2(N+1)')).architecture;
    expect(a.upsCapacityMw).toBeCloseTo(b.upsCapacityMw, 9);
    expect(a.gensetCapacityMw).toBeCloseTo(b.gensetCapacityMw, 9);
    expect(a.electricalRedundancyFactor).toBe(ELECTRICAL_REDUNDANCY['2N'].factor);
  });

  it('sizes installed cooling plant off the mechanical side alone', () => {
    const a = runModel(at('N+1', '2N')).architecture;
    const b = runModel(at('2(N+1)', '2N')).architecture;
    expect(a.installedCoolingTons).toBeCloseTo(b.installedCoolingTons, 6);
    expect(a.installedCoolingTons).toBeCloseTo(
      a.coolingLoadTons * MECHANICAL_REDUNDANCY['2N'].factor,
      6,
    );
  });

  it('moves the electrical and mechanical capex lines separately', () => {
    const base = derivedCostBasis('dubai', 'none', 'N+1', 'N+1');
    const richerElectrical = derivedCostBasis('dubai', 'none', '2N', 'N+1');
    const richerMechanical = derivedCostBasis('dubai', 'none', 'N+1', '2N');

    expect(richerElectrical.electricalUsdPerMw).toBeGreaterThan(base.electricalUsdPerMw);
    expect(richerElectrical.mechanicalUsdPerMw).toBe(base.mechanicalUsdPerMw);

    expect(richerMechanical.mechanicalUsdPerMw).toBeGreaterThan(base.mechanicalUsdPerMw);
    expect(richerMechanical.electricalUsdPerMw).toBe(base.electricalUsdPerMw);
  });

  it('fails maintainability when either side is N, and says which', () => {
    const weakCooling = runChecks(at('2N', 'N'), runModel(at('2N', 'N')));
    const cooling = weakCooling.find((c) => c.id === 'redundancy-vs-tier');
    expect(cooling?.status).toBe('fail');
    expect(cooling?.detail).toContain('Cooling');

    const weakElectrical = runChecks(at('N', '2N'), runModel(at('N', '2N')));
    const electrical = weakElectrical.find((c) => c.id === 'redundancy-vs-tier');
    expect(electrical?.status).toBe('fail');
    expect(electrical?.detail).toContain('Electrical');
  });

  it('warns when the two disciplines are two tiers apart', () => {
    const mismatched = runChecks(at('2(N+1)', 'N'), runModel(at('2(N+1)', 'N')));
    expect(mismatched.find((c) => c.id === 'redundancy-balance')?.status).toBe('warn');

    const balanced = runChecks(at('N+1', 'N+1'), runModel(at('N+1', 'N+1')));
    expect(balanced.find((c) => c.id === 'redundancy-balance')?.status).toBe('pass');
  });

  it('builds a runnable case for all 54 pairings', () => {
    let pairings = 0;
    for (const e of electricalKeys) {
      for (const m of mechanicalKeys) {
        const r = runModel(at(e, m));
        expect.soft(Number.isFinite(r.capex.total), `${e}/${m}`).toBe(true);
        expect.soft(r.capex.total, `${e}/${m}`).toBeGreaterThan(0);
        pairings += 1;
      }
    }
    expect(pairings).toBe(electricalKeys.length * mechanicalKeys.length);
  });
});

describe('tier is a target, not a result', () => {
  const at = (
    target: 0 | 1 | 2 | 3 | 4,
    e: ElectricalRedundancyKey,
    m: MechanicalRedundancyKey,
  ) => {
    const i = defaultInputs('dubai');
    i.technical.targetTierLevel = target;
    i.technical.electricalRedundancy = e;
    i.technical.mechanicalRedundancy = m;
    return i;
  };
  const tierCheck = (inputs: ReturnType<typeof defaultInputs>) =>
    runChecks(inputs, runModel(inputs)).find((c) => c.id === 'tier-target');

  it('passes when the topologies meet the target exactly', () => {
    const c = tierCheck(at(3, 'N+1', 'N+1'));
    expect(c?.status).toBe('pass');
    expect(c?.value).toContain('target Tier III');
  });

  it('fails when the topologies fall short, and names the limiting side', () => {
    const c = tierCheck(at(4, '2N', 'N+1'));
    expect(c?.status).toBe('fail');
    expect(c?.detail).toContain('mechanical');
  });

  it('warns when the build overshoots what is being paid for', () => {
    const c = tierCheck(at(2, '2N', '2N'));
    expect(c?.status).toBe('warn');
    expect(c?.detail).toContain('capex');
  });

  it('warns when no target has been stated at all', () => {
    const c = tierCheck(at(0, 'N+1', 'N+1'));
    expect(c?.status).toBe('warn');
    expect(c?.value).toContain('none set');
  });

  it('does not let the target change what the topologies actually support', () => {
    // Claiming Tier IV does not make N+1 fault tolerant.
    const claimed = runModel(at(4, 'N+1', 'N+1'));
    const honest = runModel(at(1, 'N+1', 'N+1'));
    expect(claimed.architecture.tierEquivalent).toBe(honest.architecture.tierEquivalent);
    expect(claimed.architecture.tierEquivalent).toBe('Tier III equivalent');
  });
});
