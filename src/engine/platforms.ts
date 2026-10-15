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
export const PLATFORMS_CHECKED_ON = '2026-08-04';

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
    source: 'CES 2026 keynote; Kuo supply-chain checks',
    note: 'Announced as NVL144 counting dies, renamed NVL72 counting 72 two-die packages. Volume 2H 2026.',
  },
  {
    id: 'nvidia-vr200-nvl72-maxp',
    vendor: 'NVIDIA',
    label: 'Vera Rubin VR200 NVL72 (Max P)',
    status: 'announced',
    rackKw: 230,
    acceleratorsPerRack: 72,
    heatToLiquidPct: 92,
    liquidRequired: true,
    supportKwPerRack: 15,
    source: 'CES 2026 keynote; Kuo supply-chain checks',
    note: 'Same hardware as Max Q on a higher power profile.',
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
    source: 'NVIDIA roadmap, GTC 2025',
    note: 'Roadmap figure. Plan power and heat rejection against it, not procurement.',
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
    source: 'Google Cloud TPU material',
    note: 'Google does not publish rack power. This is an estimate from pod-level figures and should be replaced before it is relied on.',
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
