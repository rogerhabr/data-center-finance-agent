import type { DealAnalysis } from './types';

export type { DealAnalysis, DealLine, DealSensitivity, DealVariant } from './types';

/**
 * Deal analyses are loaded from `src/deals/private/*.deal.ts`, which is
 * gitignored. A clean clone — and therefore any published build — contains none,
 * and `availableDeals()` returns an empty array. The deal picker and the extra
 * workbook sheet simply do not appear.
 *
 * Eager glob rather than a dynamic import: the set is fixed at build time, and a
 * missing directory yields an empty record instead of a runtime failure.
 */
const modules = import.meta.glob<{ default: DealAnalysis }>('./private/*.deal.ts', {
  eager: true,
});

const deals: DealAnalysis[] = Object.entries(modules)
  .map(([path, module]) => {
    if (!module.default?.id) {
      throw new Error(`${path} must default-export a DealAnalysis with an id`);
    }
    return module.default;
  })
  .sort((a, b) => a.label.localeCompare(b.label));

export function availableDeals(): DealAnalysis[] {
  return deals;
}

export function findDeal(id: string): DealAnalysis | undefined {
  return deals.find((deal) => deal.id === id);
}
