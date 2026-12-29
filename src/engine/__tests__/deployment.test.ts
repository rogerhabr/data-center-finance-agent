import { describe, expect, it } from 'vitest';
import { resolveDeployment, sqmPerRack } from '../deployment.js';
import { AI_PLATFORMS, PLATFORMS_CHECKED_ON, findPlatform, platformDataAgeDays, sizeFromPlatform } from '../platforms.js';
import { COOLING } from '../reference.js';
import { runChecks } from '../checks.js';
import { defaultInputs } from '../defaults.js';
import { runModel } from '../model.js';
import type { ModelInputs } from '../types.js';

const hall = (patch: Partial<ModelInputs['technical']>): ModelInputs => {
  const i = defaultInputs('dubai');
  i.technical = { ...i.technical, coolingType: 'liquid-dlc', ...patch };
  return i;
};

/*
 * A hall whose capture rate comes from a named platform rather than the topology default.
 *
 * `captureRateFor` prefers the platform when one is chosen, so a test that means the
 * platform's figure has to say so. Omitting it silently fell back to the topology's 80%
 * and made a 77.27% expectation read 72.73 — which is how this helper came to exist.
 */
const platformHall = (
  id: string,
  patch: Partial<ModelInputs['technical']>,
): ModelInputs => hall({ platformId: id, ...patch });

describe('load split by cooling method', () => {
  it('takes IT load as the sum of the two totals', () => {
    const d = resolveDeployment(hall({ dlcLoadKw: 1816, airLoadKw: 184 }).technical);
    expect(d.totalItKw).toBe(2000);
    // A HEAT share, not the load share. 1,816 kW of liquid racks at this topology's 80%
    // capture put 1,452.8 kW into the loop, which is 72.64% of the 2,000 kW drawn. The
    // load share is still 90.8% and is a different quantity.
    expect(d.liquidHeatSharePct).toBeCloseTo(72.64, 4);
    expect(d.liquidHeatKw).toBeCloseTo(1816 * 0.8, 6);
    expect(d.airHeatKw).toBeCloseTo(1816 * 0.2 + 184, 6);
    // Every watt drawn is a watt rejected, through one plant or the other.
    expect(d.liquidHeatKw + d.airHeatKw).toBeCloseTo(d.totalItKw, 6);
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
    expect(d.liquidHeatSharePct).toBe(0);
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
  });

  it('does not judge the air racks by the liquid ceiling', () => {
    // Air racks carry no method and therefore no ceiling: how air is
    // distributed is a design choice this model does not need to know.
    const inputs = hall({
      coolingType: 'liquid-dlc',
      dlcLoadKw: 1840,
      dlcRackKw: 230,
      airLoadKw: 180,
      airRackKw: 45,
    });
    expect(check('density-vs-cooling', inputs)?.status).toBe('pass');
    expect(check('air-density', inputs)).toBeUndefined();
  });

  it('fails a liquid rack above the topology ceiling', () => {
    const inputs = hall({
      coolingType: 'none',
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
      expect.soft(p.heatToLiquidPct, p.id).toBeGreaterThanOrEqual(0);
      expect.soft(p.heatToLiquidPct, p.id).toBeLessThanOrEqual(100);
      if (p.liquidRequired) expect.soft(p.heatToLiquidPct, p.id).toBeGreaterThan(0);
    }
  });

  it('has the Vera Rubin power profiles the vendor actually quotes', () => {
    const maxQ = findPlatform('nvidia-vr200-nvl72-maxq');
    const maxP = findPlatform('nvidia-vr200-nvl72-maxp');
    /* 227, from NVIDIA's own reference architecture and DSX docs, replacing the 230 that came
     * from the CES keynote and supply-chain checks. This test's name is the claim - the figure
     * the VENDOR quotes - so it moved when a vendor figure finally existed. */
    expect(maxP?.rackKw).toBe(227);
    /* Max Q stays the keynote estimate. Secondary sources widely quote 187 beside the 227, and
     * a Dec 2026 search of NVIDIA's own material found no such figure, so this row does not
     * borrow the authority of the number next to it. */
    expect(maxQ?.rackKw).toBe(190);
    expect(maxP?.rackKw).toBeGreaterThan(maxQ?.rackKw as number);
  });

  /*
   * The trap in this row, pinned so nobody walks into it.
   *
   * The press reports 156 kW as a third Vera Rubin mode beside 227 and 187. It is not a mode:
   * it is the average per enabled rack when MaxLPS spreads one 908 kW allocation (4 x 227 kW)
   * over five racks - a statement about oversubscribing a power budget, not about what a rack
   * draws. A 156 kW platform row would size halls against a number no rack is rated at.
   */
  it('has no MaxLPS row, because 156 kW is an average and not a rating', () => {
    for (const p of AI_PLATFORMS) {
      expect(p.label).not.toMatch(/MaxLPS/i);
      if (p.id.startsWith('nvidia-vr200')) expect(p.rackKw).not.toBe(156);
    }
  });

  it('sizes a hall from a platform, splitting compute and support load', () => {
    const platform = findPlatform('nvidia-vr200-nvl72-maxp');
    expect(platform).toBeDefined();
    const sized = sizeFromPlatform(platform!, 1840);
    expect(sized.computeRacks).toBe(9);
    expect(sized.dlcRackKw).toBe(227);
    // LOADS, not heats: the compute racks' full draw on the liquid side, the support
    // racks on the air side. The capture rate splits the heat later, where it is needed.
    expect(sized.dlcLoadKw).toBeCloseTo(9 * 227, 6);
    expect(sized.airLoadKw).toBeCloseTo(9 * 15, 6);
    expect(sized.dlcLoadKw + sized.airLoadKw).toBeGreaterThan(1840);
    /*
     * WHY THESE MOVED FROM 8 RACKS TO 9, which is the case for keeping this table fresh.
     * 1,840 kW divided by the old 230 is exactly 8 racks; divided by NVIDIA's own 227 it is
     * 8.1, so 9. A three-kilowatt correction to a published figure is a whole extra rack, its
     * support load, its floor area and its share of the shell - and at 20 MW it is more. That
     * is what "a stale rack power figure misprices a whole hall" means in this file's header.
     */
  });

  it('knows how stale it is', () => {
    const checked = new Date(`${PLATFORMS_CHECKED_ON}T00:00:00Z`);
    expect(platformDataAgeDays(checked)).toBe(0);
    expect(platformDataAgeDays(new Date(checked.getTime() + 30 * 86_400_000))).toBe(30);
    /* Read from the constant rather than a copy of it: the dates were written out twice here,
     * so a refresh failed this test for no reason other than having happened. */
  });
});

describe('white space', () => {
  // A flat area per rack made every hall the same density, which put a 250 kW
  // accelerator hall at 39 kW/m2 of white space — roughly three times the
  // densest thing anyone has built, and understating the shell and land that
  // follow from the area.
  it('gives a dense rack more floor than a sparse one', () => {
    expect(sqmPerRack('liquid', 250)).toBeGreaterThan(sqmPerRack('liquid', 130));
    expect(sqmPerRack('liquid', 130)).toBeGreaterThan(sqmPerRack('liquid', 50));
    expect(sqmPerRack('air', 30)).toBeGreaterThan(sqmPerRack('air', 12));
  });

  it('keeps a liquid rack larger than an air rack at the same density', () => {
    // CDUs, manifolds and the clearance a heavy rack needs, against an air rack
    // that only needs its aisle.
    expect(sqmPerRack('liquid', 30)).toBeGreaterThan(sqmPerRack('air', 30));
  });

  it('lands white space density inside the band real halls are built at', () => {
    // The screenshot case: 10 MW as 40 dense liquid racks beside 40 air racks.
    const dense = resolveDeployment(
      hall({ dlcLoadKw: 8_900, dlcRackKw: 222.5, airLoadKw: 1_100, airRackKw: 27.5 }).technical,
    );
    const density = 10_000 / dense.whiteSpaceSqm;
    expect(density).toBeGreaterThan(8);
    expect(density).toBeLessThan(20);

    // A conventional air hall sits an order of magnitude lower, and the same
    // formula has to produce both or it is fitted to one case.
    const conventional = resolveDeployment(
      hall({ dlcLoadKw: 0, dlcRackKw: 0, airLoadKw: 5_000, airRackKw: 10 }).technical,
    );
    const airDensity = 5_000 / conventional.whiteSpaceSqm;
    expect(airDensity).toBeGreaterThan(1.5);
    expect(airDensity).toBeLessThan(4);
  });

  it('charges nothing for a rack count of zero', () => {
    const empty = resolveDeployment(
      hall({ dlcLoadKw: 0, dlcRackKw: 0, airLoadKw: 0, airRackKw: 0 }).technical,
    );
    expect(empty.whiteSpaceSqm).toBe(0);
  });
});

/*
 * Three quantities that were one name.
 *
 * `AiPlatform.heatToLiquidPct`, `CoolingTopology.defaultHeatToLiquidPct` and
 * `DeploymentResult.liquidHeatSharePct` were all called `liquidFractionPct`. The first two
 * are capture rates — thermal properties of a rack or a topology — and the third is an
 * outcome of what was deployed, diluted by the air-cooled support racks beside the
 * compute. CLAUDE.md section 1: two numbers for one quantity is a defect, not a
 * redundancy, and they will diverge.
 *
 * These tests exist because, while the three shared a name, their difference could not be
 * written down. It can now, so it is pinned.
 */
describe('the capture rate and the facility heat share are different quantities', () => {
  const PLATFORM = findPlatform('nvidia-gb200-nvl72')!;
  const TARGET_KW = 20_000;

  const sizedHall = () => {
    const sized = sizeFromPlatform(PLATFORM, TARGET_KW);
    return {
      sized,
      d: resolveDeployment(
        platformHall(PLATFORM.id, {
          dlcLoadKw: sized.dlcLoadKw,
          airLoadKw: sized.airLoadKw,
          dlcRackKw: sized.dlcRackKw,
          airRackKw: 15,
        }).technical,
      ),
    };
  };

  it('diverge on a platform-sized hall, by the support load', () => {
    const { d } = sizedHall();
    // The rack captures 85%; the facility sends 77.3% of its heat to liquid, because the
    // leaf switching, management and storage beside the compute are in the denominator.
    expect(PLATFORM.heatToLiquidPct).toBe(85);
    expect(d.heatToLiquidPct).toBe(85);
    expect(d.liquidHeatSharePct).toBeCloseTo(77.27, 2);
    expect(d.liquidHeatSharePct).toBeLessThan(PLATFORM.heatToLiquidPct);
  });

  it('gives thermal the facility share, never a capture rate', () => {
    // `CoolingSplitInput.liquidHeatShare` splits the whole load between the two plants, so
    // it must be the diluted figure. Handing it a capture rate would size the air plant
    // short by the liquid racks' own residual, which is the error this separation prevents.
    const { sized, d } = sizedHall();
    const airHeatFromShare = d.totalItKw * (1 - d.liquidHeatSharePct / 100);
    expect(airHeatFromShare).toBeCloseTo(d.airHeatKw, 6);
    // And the air duty is the support racks PLUS the residual, not the support alone.
    expect(d.airHeatKw).toBeCloseTo(sized.dlcLoadKw * 0.15 + sized.airLoadKw, 6);
    expect(d.airHeatKw).toBeGreaterThan(sized.airLoadKw);
  });

  it('keeps a topology capture rate under a hundred, for the same physical reason', () => {
    for (const [key, c] of Object.entries(COOLING)) {
      expect(c.defaultHeatToLiquidPct, key).toBeLessThan(100);
    }
  });
});

/*
 * The defect that pinning announced, now fixed.
 *
 * `sizeFromPlatform` wrote the liquid HEAT into `dlcLoadKw` while `dlcRackKw` held the
 * rack's full power, and `resolveDeployment` counted racks as one over the other — short
 * by exactly the capture rate. A GB200 hall sized to 20 MW has 167 compute racks and the
 * deployment said 142, which carried into `whiteSpaceSqm`, floor area and cost.
 *
 * The previous version of this block asserted both the 167 the hall had and the 142 it
 * counted, so that fixing it would fail the test rather than slip through. It did, and
 * this is the replacement: the count is now the platform's own, and the white space
 * follows it.
 */
describe('a platform-sized hall counts the racks it actually has', () => {
  it('counts every compute rack the platform needs', () => {
    const platform = findPlatform('nvidia-gb200-nvl72')!;
    const sized = sizeFromPlatform(platform, 20_000);
    const d = resolveDeployment(
      platformHall(platform.id, {
        dlcLoadKw: sized.dlcLoadKw,
        airLoadKw: sized.airLoadKw,
        dlcRackKw: sized.dlcRackKw,
        airRackKw: 15,
      }).technical,
    );

    expect(sized.computeRacks).toBe(167);
    expect(d.dlcRacks).toBe(167);
    // The old wrong answer, asserted as wrong so a regression to it is named.
    expect(d.dlcRacks).not.toBe(142);
    // And the total IT load is unchanged by the fix: it was always 22,044 kW.
    expect(d.totalItKw).toBe(22_044);
  });

  it('leaves the heat split exactly where it was', () => {
    // The point worth keeping: this was a rack-count defect, not a thermal one. The heat
    // the two plants carry, and therefore the PUE, are untouched on a platform-sized hall.
    const platform = findPlatform('nvidia-gb200-nvl72')!;
    const sized = sizeFromPlatform(platform, 20_000);
    const d = resolveDeployment(
      platformHall(platform.id, {
        dlcLoadKw: sized.dlcLoadKw,
        airLoadKw: sized.airLoadKw,
        dlcRackKw: sized.dlcRackKw,
        airRackKw: 15,
      }).technical,
    );
    expect(d.liquidHeatKw).toBeCloseTo(17_034, 6);
    expect(d.airHeatKw).toBeCloseTo(5_010, 6);
    expect(d.liquidHeatSharePct).toBeCloseTo(77.27, 2);
  });
});
