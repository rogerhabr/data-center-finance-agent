import {
  BASE_DIRECT_COST_USD_PER_MW,
  COOLING,
  REDUNDANCY,
  REGIONS,
} from './reference';
import type {
  CoolingKey,
  CostInputs,
  ModelInputs,
  RedundancyKey,
  RegionKey,
} from './types';

/**
 * Direct cost basis implied by region, cooling topology and electrical redundancy.
 * The UI seeds the editable cost fields from this and shows the delta once the
 * user overrides a line, so an override is always visible as an override.
 */
export function derivedCostBasis(
  region: RegionKey,
  cooling: CoolingKey,
  redundancy: RedundancyKey,
): Pick<
  CostInputs,
  | 'shellUsdPerMw'
  | 'electricalUsdPerMw'
  | 'mechanicalUsdPerMw'
  | 'fitOutUsdPerMw'
  | 'regionalCostIndex'
  | 'landUsd'
> {
  const r = REGIONS[region];
  const c = COOLING[cooling];
  const e = REDUNDANCY[redundancy];
  return {
    shellUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.shell),
    electricalUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.electrical * e.electricalCostFactor),
    mechanicalUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.mechanical * c.mechanicalCostFactor),
    fitOutUsdPerMw: round(BASE_DIRECT_COST_USD_PER_MW.fitOut),
    regionalCostIndex: r.costIndex,
    landUsd: 0,
  };
}

function round(value: number): number {
  return Math.round(value / 1000) * 1000;
}

export function defaultInputs(region: RegionKey = 'dubai'): ModelInputs {
  const r = REGIONS[region];
  const itLoadMw = 50;
  const basis = derivedCostBasis(region, 'liquid-dlc', 'N+1');

  return {
    technical: {
      projectName: 'Unnamed campus',
      region,
      itLoadMw,
      pue: 1.32,
      redundancy: 'N+1',
      rackDensityKw: 60,
      coolingType: 'liquid-dlc',
      itUtilisationPct: 80,
      phases: 4,
      phaseSpacingMonths: 9,
      constructionMonths: 22,
      horizonYears: 25,
    },
    cost: {
      ...basis,
      landUsd: Math.round(r.landUsdPerMw * itLoadMw),
      softCostPct: 9,
      contingencyPct: 6,
    },
    commercial: {
      priceUsdPerKwMonth: r.priceUsdPerKwMonth,
      priceEscalationPct: 2.5,
      targetOccupancyPct: 95,
      leaseUpMonths: 18,
      // Zero means a rolling multi-tenant book: capacity re-lets and revenue runs
      // to the horizon. Set a term to model a single-tenant lease that expires.
      leaseTermYears: 0,
      churnPct: 2,
      powerPassThroughPct: 85,
    },
    energy: {
      tariffUsdPerKwh: r.tariffUsdPerKwh,
      tariffEscalationPct: 3,
      gridIntensityKgPerKwh: r.gridIntensityKgPerKwh,
      carbonPriceUsdPerTon: 0,
      waterUsdPerMwYear: r.waterUsdPerMwYear,
    },
    opex: {
      fixedOpexUsdPerMwYear: 210_000,
      maintenancePctOfCapex: 1.6,
      insurancePctOfCapex: 0.35,
      sgaPctOfRevenue: 3,
      sustainingCapexPctOfRevenue: 1.5,
      opexEscalationPct: 3,
    },
    finance: {
      gearingPct: 65,
      interestRatePct: 7.25,
      debtTenorYears: 12,
      arrangementFeePct: 1.25,
      dscrCovenant: 1.3,
      taxRatePct: r.taxRatePct,
      shellDepreciationYears: 40,
      meDepreciationYears: 15,
      discountRatePct: 9.5,
      exitYear: 10,
      exitEbitdaMultiple: 18,
      exitTaxRatePct: r.taxRatePct,
    },
  };
}
