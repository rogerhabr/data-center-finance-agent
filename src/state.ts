import { defaultInputs, derivedCostBasis } from './engine/defaults';
import { REGIONS } from './engine/reference';
import type { ModelInputs, RegionKey } from './engine/types';

const STORAGE_KEY = 'dcfa.inputs.v1';

export type Stage =
  | 'architecture'
  | 'cost'
  | 'assumptions'
  | 'sensitivity'
  | 'review'
  | 'export';

export const STAGES: Array<{ key: Stage; index: string; label: string }> = [
  { key: 'architecture', index: '01', label: 'Architecture' },
  { key: 'cost', index: '02', label: 'Cost basis' },
  { key: 'assumptions', index: '03', label: 'Assumptions' },
  { key: 'sensitivity', index: '04', label: 'Sensitivity' },
  { key: 'review', index: '05', label: 'Review' },
  { key: 'export', index: '06', label: 'Excel model' },
];

/**
 * Read saved inputs, filling any key the saved payload predates from the current
 * defaults so an older localStorage entry can never produce a partial model.
 */
export function loadInputs(): ModelInputs {
  const fallback = defaultInputs();
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return fallback;
    const saved = JSON.parse(raw) as Partial<ModelInputs>;
    return {
      technical: { ...fallback.technical, ...saved.technical },
      cost: { ...fallback.cost, ...saved.cost },
      commercial: { ...fallback.commercial, ...saved.commercial },
      energy: { ...fallback.energy, ...saved.energy },
      opex: { ...fallback.opex, ...saved.opex },
      finance: { ...fallback.finance, ...saved.finance },
    };
  } catch {
    return fallback;
  }
}

/** True when this browser holds a saved case from an earlier session. */
export function hasSavedCase(): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    return localStorage.getItem(STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

export function saveInputs(inputs: ModelInputs): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(inputs));
  } catch {
    // Storage disabled or full: the model still works, it just will not persist.
  }
}

export function clearInputs(): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to do.
  }
}

/**
 * Re-seed the region-driven and topology-driven assumptions. Deliberately an
 * explicit action rather than a side effect of changing the region, so a manual
 * override is never silently overwritten.
 */
export function reseedFromReference(inputs: ModelInputs): ModelInputs {
  const region: RegionKey = inputs.technical.region;
  const r = REGIONS[region];
  const basis = derivedCostBasis(region, inputs.technical.coolingType, inputs.technical.redundancy);
  return {
    ...inputs,
    cost: {
      ...inputs.cost,
      ...basis,
      landUsd: Math.round(r.landUsdPerMw * inputs.technical.itLoadMw),
    },
    commercial: { ...inputs.commercial, priceUsdPerKwMonth: r.priceUsdPerKwMonth },
    energy: {
      ...inputs.energy,
      tariffUsdPerKwh: r.tariffUsdPerKwh,
      gridIntensityKgPerKwh: r.gridIntensityKgPerKwh,
      waterUsdPerMwYear: r.waterUsdPerMwYear,
    },
    finance: { ...inputs.finance, taxRatePct: r.taxRatePct },
  };
}

/** Total number of editable assumptions, shown in the workspace header. */
export function inputCount(inputs: ModelInputs): number {
  return Object.values(inputs).reduce((acc, section) => acc + Object.keys(section).length, 0);
}
