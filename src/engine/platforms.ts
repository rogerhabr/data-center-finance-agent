/**
 * AI compute platform reference.
 *
 * Rack-scale accelerator systems move faster than any other input in this model,
 * and a stale rack power figure misprices a whole hall. Every row therefore
 * carries the date it was checked and a source, and the UI shows how old the
 * table is.
 *
 * Refresh with the `platform-researcher` agent in .claude/agents, which re-sources
 * every row with a citation and updates CHECKED_ON.
 */

/** The date this table was last verified against published vendor material. */
export const PLATFORMS_CHECKED_ON = '2026-12-29';

export type PlatformVendor = 'NVIDIA' | 'AMD' | 'Google' | 'Generic';

export type PlatformStatus = 'shipping' | 'announced' | 'roadmap';

export interface AiPlatform {
  id: string;
  vendor: PlatformVendor;
  /** Rack-scale product name as the vendor uses it. */
  label: string;
  status: PlatformStatus;
  /** Rack power at the stated operating profile, kW. */
  rackKw: number;
  /** Accelerators per rack, counted as the vendor counts them. */
  acceleratorsPerRack: number;
  /**
   * Share of ONE RACK's heat a direct-to-chip loop captures, %.
   *
   * A thermal property of the hardware, not a choice about the hall: the cold plates sit
   * on the accelerators and the CPUs, and the power supplies, DIMMs and NICs in the same
   * chassis still reject their heat to air. Never 100 for that reason.
   *
   * NOT the same quantity as `DeploymentResult.liquidHeatSharePct`, which is the share of
   * the whole facility's heat going to liquid and is diluted by the air-cooled support
   * racks beside the compute. For GB200 at 20 MW this is 85 and that is 77.3. Both were
   * called `liquidFractionPct` until they were told apart, which is the condition
   * CLAUDE.md section 1 describes: two numbers for one name, and they diverge.
   */
  heatToLiquidPct: number;
  /** True when the platform cannot be air cooled at all. */
  liquidRequired: boolean;
  /** Air-cooled support load per compute rack: leaf switching, management, storage. */
  supportKwPerRack: number;
  source: string;
  note?: string;
}

/**
 * Ordered by vendor then by rack power. Support load is a planning allowance for
 * the network, management and storage racks that sit in the same row, not a
 * vendor figure.
 */
export const AI_PLATFORMS: AiPlatform[] = [
  {
    id: 'nvidia-gb200-nvl72',
    vendor: 'NVIDIA',
    label: 'GB200 NVL72',
    status: 'shipping',
    rackKw: 120,
    acceleratorsPerRack: 72,
    heatToLiquidPct: 85,
    liquidRequired: true,
    supportKwPerRack: 12,
    source: 'NVIDIA GB200 NVL72 product material',
  },
  {
    id: 'nvidia-gb300-nvl72',
    vendor: 'NVIDIA',
    label: 'GB300 NVL72',
    status: 'shipping',
    rackKw: 140,
    acceleratorsPerRack: 72,
    heatToLiquidPct: 87,
    liquidRequired: true,
    supportKwPerRack: 12,
    source: 'Ming-Chi Kuo supply chain note, CES 2026 keynote coverage',
  },
  {
    id: 'nvidia-vr200-nvl72-maxq',
    vendor: 'NVIDIA',
    label: 'Vera Rubin VR200 NVL72 (Max Q)',
    status: 'announced',
    rackKw: 190,
    acceleratorsPerRack: 72,
    heatToLiquidPct: 90,
    liquidRequired: true,
    supportKwPerRack: 15,
    source: 'CES 2026 keynote; Kuo supply-chain checks. Re-checked Dec 2026: still no vendor figure',
    note:
      'Announced as NVL144 counting dies, renamed NVL72 counting 72 two-die packages. Volume 2H 2026. ' +
      'Secondary sources widely quote 187 kW for Max Q beside the 227 kW Max P. Searched for it in ' +
      'NVIDIA\'s own material in Dec 2026 and found none - the 227 figure is in the reference ' +
      'architecture and the DSX docs, 187 is in neither - so this stays the keynote estimate rather ' +
      'than borrowing the authority of the number next to it. NVOnline\'s "Vera Rubin NVL72 Rack ' +
      'System Specification" is where a vendor figure would be.',
  },
  {
    id: 'nvidia-vr200-nvl72-maxp',
    vendor: 'NVIDIA',
    label: 'Vera Rubin VR200 NVL72 (Max P)',
    status: 'announced',
    rackKw: 227,
    acceleratorsPerRack: 72,
    heatToLiquidPct: 92,
    liquidRequired: true,
    supportKwPerRack: 15,
    source: 'NVIDIA Vera Rubin NVL72 reference architecture (docs.nvidia.com), Dec 2026',
    note:
      'Was 230 from the CES keynote and supply-chain checks; NVIDIA\'s own reference architecture ' +
      'states up to 227 kW rack thermal design power, and the DSX docs use 227 kW as the MaxP TDP ' +
      'per rack. Four 110 kW power shelves. Same hardware as Max Q on a higher power profile. ' +
      'DO NOT ADD A 156 kW "MaxLPS" ROW: 156 is not a mode rating. It is the average per enabled ' +
      'rack when MaxLPS spreads one 908 kW allocation (4 x 227) across five racks, so it is a ' +
      'statement about oversubscribing a power budget, not about what a rack draws. The press ' +
      'reports it as a third mode beside 227 and 187, which is where that reading comes from.',
  },
  {
    id: 'nvidia-rubin-ultra',
    vendor: 'NVIDIA',
    label: 'Rubin Ultra (2027)',
    status: 'roadmap',
    rackKw: 600,
    acceleratorsPerRack: 144,
    heatToLiquidPct: 95,
    liquidRequired: true,
    supportKwPerRack: 20,
    source: 'NVIDIA roadmap, GTC 2025; re-checked Dec 2026, still 600 kW',
    note:
      'Roadmap figure. Plan power and heat rejection against it, not procurement. The 144 here is ' +
      'per RACK and is deliberate: the product is named NVL576 and most coverage reads that as 576 ' +
      'accelerators in one rack, but NVIDIA\'s later material describes the standalone Kyber rack as ' +
      'NVL144 with NVL576 spanning four of them. Counting 576 in a rack would under-count racks by ' +
      'four. Teardowns also quote 850 kW to 1 MW bursts; that is a secondary figure and belongs in ' +
      'distribution sizing, not here.',
  },
  {
    id: 'amd-helios-mi455x',
    vendor: 'AMD',
    label: 'Helios MI455X',
    status: 'announced',
    rackKw: 140,
    acceleratorsPerRack: 72,
    heatToLiquidPct: 88,
    liquidRequired: true,
    supportKwPerRack: 12,
    source: 'AMD Helios launch material; The Register, July 2026',
    note: 'Double-wide Open Rack Wide v3. Operating draw around 140 kW against a bus bar rated 225-245 kW; size distribution to the bus bar, not the draw.',
  },
  {
    id: 'amd-mi355x-node',
    vendor: 'AMD',
    label: 'Instinct MI355X (8-GPU node)',
    status: 'shipping',
    rackKw: 60,
    acceleratorsPerRack: 32,
    heatToLiquidPct: 80,
    liquidRequired: false,
    supportKwPerRack: 8,
    source: 'AMD MI350 series launch, 1.4 kW TBP per accelerator',
    note: 'Air-cooled variants exist at lower density; the liquid figure assumes the DLC SKU.',
  },
  {
    id: 'google-tpu-v7',
    vendor: 'Google',
    label: 'TPU v7 Ironwood',
    status: 'announced',
    rackKw: 130,
    acceleratorsPerRack: 64,
    heatToLiquidPct: 90,
    liquidRequired: true,
    supportKwPerRack: 12,
    source: 'Google Cloud TPU material; re-checked Dec 2026, Google still publishes no rack figure',
    note:
      'THE LEAST SOUND ROW IN THIS TABLE, and the only one whose number is nobody\'s published ' +
      'figure. Re-checked Dec 2026 and the spread is wide and does not converge: about 90 kW from ' +
      'the arithmetic that holds together (64 chips at roughly 600 W plus host and leaf), about ' +
      '100 kW from trade coverage, and over 200 kW from supply-chain notes reading the OCP +/-400 ' +
      'VDC envelope - which is what the rack COULD carry, not what Ironwood draws, and is hard to ' +
      'reconcile with 64 chips at 600 W. The 130 here is between them and is not moved on that ' +
      'evidence: swapping one estimate for another would change rack counts by a third and buy no ' +
      'accuracy. Treat a case that turns on this row as unpriced until Google publishes.',
  },
  {
    id: 'generic-air-enterprise',
    vendor: 'Generic',
    label: 'Air-cooled enterprise racks',
    status: 'shipping',
    rackKw: 12,
    acceleratorsPerRack: 0,
    heatToLiquidPct: 0,
    liquidRequired: false,
    supportKwPerRack: 0,
    source: 'Planning allowance',
    note: 'Network, storage and management racks.',
  },
];

export function findPlatform(id: string): AiPlatform | undefined {
  return AI_PLATFORMS.find((p) => p.id === id);
}

/** Days since the table was last verified. */
export function platformDataAgeDays(now: Date = new Date()): number {
  const checked = new Date(`${PLATFORMS_CHECKED_ON}T00:00:00Z`);
  return Math.max(0, Math.floor((now.getTime() - checked.getTime()) / 86_400_000));
}

/**
 * Sizes a hall from a chosen platform: how many compute racks are needed for a
 * target load, and the air-cooled support load that comes with them.
 */
export function sizeFromPlatform(
  platform: AiPlatform,
  targetComputeKw: number,
): { computeRacks: number; dlcLoadKw: number; airLoadKw: number; dlcRackKw: number } {
  const computeRacks = platform.rackKw > 0 ? Math.ceil(targetComputeKw / platform.rackKw) : 0;
  const rackLoadKw = computeRacks * platform.rackKw;
  return {
    computeRacks,
    /*
     * LOADS, not heats.
     *
     * These used to be the heat split: `dlcLoadKw` got `rackLoadKw * capture` and the
     * rack's air residual was folded in beside the support racks. That matched what the
     * cooling chain wanted and contradicted what every label on these fields says, and
     * `resolveDeployment` — which counts racks by dividing this by the rack's full power —
     * came out 15% short on every platform-sized hall.
     *
     * So the compute racks' full draw goes in the liquid total, the support racks go in
     * the air total, and the residual is derived from the capture rate where the heat is
     * actually needed. The two still sum to the same critical IT load.
     */
    dlcLoadKw: rackLoadKw,
    airLoadKw: computeRacks * platform.supportKwPerRack,
    dlcRackKw: platform.rackKw,
  };
}
