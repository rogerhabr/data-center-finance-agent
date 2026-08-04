import { describe, expect, it } from 'vitest';
import { resolveDeployment } from '../deployment';
import { AI_PLATFORMS, findPlatform, platformDataAgeDays, sizeFromPlatform } from '../platforms';
import { AIR_SUPPORT_RACK_CEILING_KW, COOLING } from '../reference';
import { runChecks } from '../checks';
import { defaultInputs } from '../defaults';
import { runModel } from '../model';
import type { ModelInputs } from '../types';

const hall = (patch: Partial<ModelInputs['technical']>): ModelInputs => {
  const i = defaultInputs('dubai');
  i.technical = { ...i.technical, coolingType: 'hybrid-dlc-air', ...patch };
  return i;
};

describe('load split by cooling method', () => {
  it('takes IT load as the sum of the two totals', () => {
    const d = resolveDeployment(hall({ dlcLoadKw: 1816, airLoadKw: 184 }).technical);
    expect(d.totalItKw).toBe(2000);
    expect(d.liquidFractionPct).toBeCloseTo(90.8, 4);
  });

  it('counts racks on each side at its own density', () => {
    // A row of NVL-class compute racks beside its network and storage racks.
    const d = resolveDeployment(
      hall({ dlcLoadKw: 1840, dlcRackKw: 230, airLoadKw: 180, airRackKw: 15 }).technical,
    );
    expect(d.dlcRacks).toBe(8);
    expect(d.airRacks).toBe(12);
    expect(d.totalRacks).toBe(20);
    expect(d.peakRackKw).toBe(230);
    expect(d.averageRackKw).toBeCloseTo(2020 / 20, 6);
  });

  it('gives liquid racks a wider footprint than air racks', () => {
    const liquid = resolveDeployment(hall({ dlcLoadKw: 1000, dlcRackKw: 100 }).technical);
    const air = resolveDeployment(hall({ airLoadKw: 1000, airRackKw: 100 }).technical);
    expect(liquid.whiteSpaceSqm).toBeGreaterThan(air.whiteSpaceSqm);
  });

  it('reports no liquid share on a pure air hall', () => {
    const d = resolveDeployment(hall({ dlcLoadKw: 0, airLoadKw: 5000, airRackKw: 10 }).technical);
    expect(d.liquidFractionPct).toBe(0);
    expect(d.dlcRacks).toBe(0);
  });

  it('never divides by a zero density', () => {
    const d = resolveDeployment(hall({ dlcLoadKw: 1000, dlcRackKw: 0, airLoadKw: 500, airRackKw: 0 }).technical);
    expect(d.dlcRacks).toBe(0);
    expect(d.airRacks).toBe(0);
    expect(Number.isFinite(d.averageRackKw)).toBe(true);
  });

  it('ignores a negative entry rather than subtracting load', () => {
    const d = resolveDeployment(hall({ dlcLoadKw: -500, airLoadKw: 1000 }).technical);
    expect(d.dlcLoadKw).toBe(0);
    expect(d.totalItKw).toBe(1000);
  });
});

describe('per-side density checks', () => {
  const check = (id: string, inputs: ModelInputs) =>
    runChecks(inputs, runModel(inputs)).find((c) => c.id === id);

  it('passes a 230 kW liquid rack, which is current-generation kit', () => {
    const inputs = hall({
      coolingType: 'liquid-dlc',
      dlcLoadKw: 1840,
      dlcRackKw: 230,
      airLoadKw: 180,
      airRackKw: 15,
    });
    expect(COOLING['liquid-dlc'].maxRackDensityKw).toBeGreaterThanOrEqual(230);
    expect(check('density-vs-cooling', inputs)?.status).toBe('pass');
    expect(check('air-density', inputs)?.status).toBe('pass');
  });

  it('does not judge the air racks by the liquid ceiling', () => {
    // 15 kW support racks beside 230 kW compute racks must not fail on the
    // liquid ceiling, and must not pass on it either.
    const inputs = hall({
      coolingType: 'liquid-dlc',
      dlcLoadKw: 1840,
      dlcRackKw: 230,
      airLoadKw: 180,
      airRackKw: 45,
    });
    expect(check('density-vs-cooling', inputs)?.status).toBe('pass');
    expect(check('air-density', inputs)?.status).toBe('fail');
    expect(AIR_SUPPORT_RACK_CEILING_KW).toBeLessThan(45);
  });

  it('fails a liquid rack above the topology ceiling', () => {
    const inputs = hall({
      coolingType: 'air-containment',
      dlcLoadKw: 1840,
      dlcRackKw: 230,
    });
    expect(check('density-vs-cooling', inputs)?.status).toBe('fail');
  });
});

describe('AI platform reference', () => {
  it('covers NVIDIA, AMD and Google', () => {
    const vendors = new Set(AI_PLATFORMS.map((p) => p.vendor));
    expect(vendors.has('NVIDIA')).toBe(true);
    expect(vendors.has('AMD')).toBe(true);
    expect(vendors.has('Google')).toBe(true);
  });

  it('carries a source and a plausible rack power for every entry', () => {
    for (const p of AI_PLATFORMS) {
      expect.soft(p.source.length, p.id).toBeGreaterThan(5);
      expect.soft(p.rackKw, p.id).toBeGreaterThan(0);
      expect.soft(p.rackKw, p.id).toBeLessThanOrEqual(700);
      expect.soft(p.liquidFractionPct, p.id).toBeGreaterThanOrEqual(0);
      expect.soft(p.liquidFractionPct, p.id).toBeLessThanOrEqual(100);
      if (p.liquidRequired) expect.soft(p.liquidFractionPct, p.id).toBeGreaterThan(0);
    }
  });

  it('has the Vera Rubin power profiles the vendor actually quotes', () => {
    const maxQ = findPlatform('nvidia-vr200-nvl72-maxq');
    const maxP = findPlatform('nvidia-vr200-nvl72-maxp');
    expect(maxQ?.rackKw).toBe(190);
    expect(maxP?.rackKw).toBe(230);
    expect(maxP?.rackKw).toBeGreaterThan(maxQ?.rackKw as number);
  });

  it('sizes a hall from a platform, splitting compute and support load', () => {
    const platform = findPlatform('nvidia-vr200-nvl72-maxp');
    expect(platform).toBeDefined();
    const sized = sizeFromPlatform(platform!, 1840);
    expect(sized.computeRacks).toBe(8);
    expect(sized.dlcRackKw).toBe(230);
    // 92% of rack heat to liquid, the rest plus support racks to air.
    expect(sized.dlcLoadKw).toBeCloseTo(8 * 230 * 0.92, 6);
    expect(sized.airLoadKw).toBeCloseTo(8 * 230 * 0.08 + 8 * 15, 6);
    expect(sized.dlcLoadKw + sized.airLoadKw).toBeGreaterThan(8 * 230);
  });

  it('knows how stale it is', () => {
    expect(platformDataAgeDays(new Date('2026-08-04T00:00:00Z'))).toBe(0);
    expect(platformDataAgeDays(new Date('2026-09-03T00:00:00Z'))).toBe(30);
  });
});
