import {
  CAPEX_BENCHMARK_USD_PER_MW,
  COOLING,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  TIER_LABELS,
  overallTierLevel,
} from './reference';
import type { CheckResult, CheckStatus, ModelInputs, ModelResults } from './types';

const money = (v: number) => `$${(v / 1_000_000).toFixed(1)}M`;
const pct = (v: number | null) => (v === null ? 'n/a' : `${v.toFixed(1)}%`);

/**
 * Engineering and credit checks run against the built model. Every check states
 * the tested value so a reviewer can trace the verdict back to an input.
 */
export function runChecks(inputs: ModelInputs, results: ModelResults): CheckResult[] {
  const { technical: t, cost: c, commercial: k, finance: f } = inputs;
  const cooling = COOLING[t.coolingType];
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  const checks: CheckResult[] = [];

  checks.push({
    id: 'density-vs-cooling',
    label: 'Rack density within cooling envelope',
    status: t.rackDensityKw > cooling.maxRackDensityKw ? 'fail' : 'pass',
    value: `${t.rackDensityKw} / ${cooling.maxRackDensityKw} kW`,
    detail:
      t.rackDensityKw > cooling.maxRackDensityKw
        ? `${cooling.label} cannot reject ${t.rackDensityKw} kW/rack. Mechanical cost basis invalid.`
        : `${cooling.label} supports the design density with margin.`,
  });

  checks.push({
    id: 'pue-vs-topology',
    label: 'PUE achievable for cooling topology',
    status: t.pue < cooling.pueFloor ? 'fail' : 'pass',
    value: `${t.pue.toFixed(2)} vs floor ${cooling.pueFloor.toFixed(2)}`,
    detail:
      t.pue < cooling.pueFloor
        ? `Below the physical floor for ${cooling.label}; energy cost is understated.`
        : 'Design PUE sits at or above the topology floor.',
  });

  const climateStatus: CheckStatus =
    t.pue < region.puePlausible[0] ? 'warn' : t.pue > region.puePlausible[1] ? 'warn' : 'pass';
  checks.push({
    id: 'pue-vs-climate',
    label: 'PUE consistent with climate band',
    status: climateStatus,
    value: `${t.pue.toFixed(2)} vs ${region.puePlausible[0].toFixed(2)}–${region.puePlausible[1].toFixed(2)}`,
    detail: `${region.label} design dry-bulb ${region.designDryBulbC}°C. ${
      climateStatus === 'pass'
        ? 'Inside the observed band for the market.'
        : 'Outside the observed band — treat the energy line as a sensitivity, not a base case.'
    }`,
  });

  // A facility is only as resilient as its weaker discipline, so this check
  // names which side sets the ceiling rather than reporting a single topology.
  const bothMaintainable =
    electrical.concurrentlyMaintainable && mechanical.concurrentlyMaintainable;
  const limiting = electrical.tierLevel <= mechanical.tierLevel ? 'electrical' : 'mechanical';
  checks.push({
    id: 'redundancy-vs-tier',
    label: 'Concurrently maintainable on both disciplines',
    status: bothMaintainable ? 'pass' : 'fail',
    value: `${t.electricalRedundancy} / ${t.mechanicalRedundancy} · ${TIER_LABELS[overallTierLevel(t.electricalRedundancy, t.mechanicalRedundancy)]}`,
    detail: bothMaintainable
      ? `Both sides can be serviced without dropping critical load. The ${limiting} topology sets the tier ceiling.`
      : `${electrical.concurrentlyMaintainable ? 'Cooling' : 'Electrical'} plant cannot be maintained without load loss. Not fundable for hyperscale offtake.`,
  });

  // Wildly mismatched disciplines are a costly mistake in one direction and a
  // resilience hole in the other, and neither is obvious from the returns.
  const gap = Math.abs(electrical.tierLevel - mechanical.tierLevel);
  checks.push({
    id: 'redundancy-balance',
    label: 'Electrical and mechanical redundancy balanced',
    status: gap >= 2 ? 'warn' : 'pass',
    value: `${TIER_LABELS[electrical.tierLevel].replace(' equivalent', '')} vs ${TIER_LABELS[mechanical.tierLevel].replace(' equivalent', '')}`,
    detail:
      gap >= 2
        ? `The ${limiting} side caps the facility ${gap} tiers below the other. Spend on the stronger discipline is buying resilience the weaker one gives away.`
        : 'Neither discipline is carrying materially more redundancy than the other can use.',
  });

  const perMw = results.capex.usdPerMwIt;
  const [lo, hi] = CAPEX_BENCHMARK_USD_PER_MW;
  checks.push({
    id: 'capex-benchmark',
    label: 'Capex per MW within benchmark band',
    status: perMw < lo || perMw > hi ? 'warn' : 'pass',
    value: `${money(perMw)}/MW`,
    detail: `Benchmark ${money(lo)}–${money(hi)}/MW turnkey. Regional index ${c.regionalCostIndex.toFixed(2)} applied to ${money(results.capex.directTotal)} direct cost.`,
  });

  const minDscr = results.minDscr;
  checks.push({
    id: 'dscr-covenant',
    label: 'Minimum DSCR above covenant',
    status: minDscr === null ? 'warn' : minDscr >= f.dscrCovenant ? 'pass' : 'fail',
    value: minDscr === null ? 'no debt service' : `${minDscr.toFixed(2)}× vs ${f.dscrCovenant.toFixed(2)}×`,
    detail:
      minDscr === null
        ? 'No serviced debt in the modelled horizon.'
        : minDscr >= f.dscrCovenant
          ? `Lowest cover year clears the covenant with ${((minDscr / f.dscrCovenant - 1) * 100).toFixed(0)}% headroom.`
          : 'Cover breaches the covenant; debt quantum or tenor needs restructuring.',
  });

  checks.push({
    id: 'gearing',
    label: 'Gearing within lender appetite',
    status: f.gearingPct > 75 ? 'warn' : 'pass',
    value: `${f.gearingPct.toFixed(0)}% debt`,
    detail: `${money(results.debtFunded)} debt against ${money(results.equityFunded)} equity. Above 75% is rare for a merchant DC build.`,
  });

  // Both sides are struck on the same NPV-of-contracted-kW-months basis, so the
  // comparison is like-for-like on timing and escalation. Neither side carries
  // any exit proceeds: this measures whether the asset pays for itself out of
  // operations alone.
  const levCost = results.levelisedCostUsdPerKwMonth;
  const levRevenue = results.levelisedRevenueUsdPerKwMonth;
  const spread = levRevenue - levCost;
  const spreadPct = levRevenue > 0 ? spread / levRevenue : 0;
  checks.push({
    id: 'price-vs-levelised-cost',
    label: 'Operating economics clear levelised cost',
    status: spread <= 0 ? 'fail' : spreadPct < 0.05 ? 'warn' : 'pass',
    value: `$${levRevenue.toFixed(0)} vs $${levCost.toFixed(0)}/kW/mo`,
    detail:
      spread <= 0
        ? `Levelised revenue does not recover capex plus retained opex. At $${k.priceUsdPerKwMonth.toFixed(0)}/kW/mo the asset relies entirely on exit value.`
        : `${(spreadPct * 100).toFixed(1)}% levelised spread, exit proceeds excluded. Below 5% means the return is carried by the terminal value rather than by operations.`,
  });

  const margin = results.stabilisedEbitdaMarginPct;
  checks.push({
    id: 'ebitda-margin',
    label: 'Stabilised EBITDA margin plausible',
    status: margin < 35 || margin > 75 ? 'warn' : 'pass',
    value: `${margin.toFixed(1)}%`,
    detail: `Wholesale colocation stabilises at 45–65% with ${k.powerPassThroughPct}% power recharged. Outside 35–75% implies a pricing or opex error.`,
  });

  const codYear = Math.ceil(results.architecture.finalCodMonth / 12);
  const tenorFits = f.debtTenorYears + codYear <= t.horizonYears;
  checks.push({
    id: 'tenor-vs-horizon',
    label: 'Debt tenor inside model horizon',
    status: tenorFits ? 'pass' : 'warn',
    value: `${f.debtTenorYears}y from year ${codYear + 1} vs ${t.horizonYears}y horizon`,
    detail: tenorFits
      ? 'Full amortisation profile is visible in the modelled period.'
      : 'Amortisation runs past the horizon; the terminal balance is not fully tested.',
  });

  const irrHurdle = f.discountRatePct;
  checks.push({
    id: 'irr-vs-hurdle',
    label: 'Project IRR above discount rate',
    status:
      results.projectIrrWithTvPct === null
        ? 'fail'
        : results.projectIrrWithTvPct >= irrHurdle
          ? 'pass'
          : 'fail',
    value: `${pct(results.projectIrrWithTvPct)} vs ${irrHurdle.toFixed(1)}%`,
    detail:
      results.projectIrrWithTvPct === null
        ? 'No IRR exists in a real range — the project never returns its capital.'
        : `NPV at ${irrHurdle.toFixed(1)}%: ${money(results.projectNpv)}. Without the terminal value the same case returns ${pct(results.projectIrrNoTvPct)}.`,
  });

  // A terminal value carrying the whole return is the single most important
  // structural fact about a case, so it gets its own check rather than a footnote.
  if (f.exitYear >= 1) {
    const withTv = results.projectIrrWithTvPct;
    const noTv = results.projectIrrNoTvPct;
    const carriedByExit = withTv !== null && (noTv === null || noTv < irrHurdle);
    checks.push({
      id: 'return-without-terminal-value',
      label: 'Return stands up without the terminal value',
      status: carriedByExit ? 'warn' : 'pass',
      value: `${pct(noTv)} vs ${pct(withTv)} with TV`,
      detail: carriedByExit
        ? `Operating cash alone returns ${pct(noTv)}, below the ${irrHurdle.toFixed(1)}% hurdle. The case depends on selling at ${f.exitEbitdaMultiple.toFixed(1)}x in year ${f.exitYear}.`
        : `Operating cash alone clears the hurdle before any sale proceeds are counted.`,
    });
  }

  if (k.leaseTermYears > 0) {
    const expiresBeforeExit = f.exitYear >= 1 && k.leaseTermYears < f.exitYear;
    checks.push({
      id: 'lease-term-vs-exit',
      label: 'Lease runs to the exit',
      status: expiresBeforeExit ? 'fail' : 'pass',
      value: `${k.leaseTermYears}y term vs exit year ${f.exitYear}`,
      detail: expiresBeforeExit
        ? `Capacity rolls off in model year ${results.leaseExpiryYear ?? k.leaseTermYears}, so the asset is valued on the EBITDA of a vacant building. Re-let it, shorten the exit, or price the vacancy.`
        : 'The contracted term covers the holding period, so the exit is struck on let capacity.',
    });

    const tenorFitsLease = f.debtTenorYears <= k.leaseTermYears;
    checks.push({
      id: 'debt-tenor-vs-lease-term',
      label: 'Debt amortises inside the lease term',
      status: tenorFitsLease ? 'pass' : 'warn',
      value: `${f.debtTenorYears}y debt vs ${k.leaseTermYears}y lease`,
      detail: tenorFitsLease
        ? 'The facility is repaid out of contracted cash flow.'
        : 'Debt outlives the contracted income. The tail is refinancing or re-letting risk, and no lender will size on it.',
    });
  }

  return checks;
}

export function checkSummary(checks: readonly CheckResult[]): {
  pass: number;
  warn: number;
  fail: number;
  verdict: CheckStatus;
} {
  const pass = checks.filter((c) => c.status === 'pass').length;
  const warn = checks.filter((c) => c.status === 'warn').length;
  const fail = checks.filter((c) => c.status === 'fail').length;
  return { pass, warn, fail, verdict: fail > 0 ? 'fail' : warn > 0 ? 'warn' : 'pass' };
}
