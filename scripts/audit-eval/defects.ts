import type { ModelInputs, ModelResults } from '../../src/engine/types.js';
import type { AuditTag } from '../../api/_lib/auditTags.js';

/**
 * Seeded defects for the audit evaluation.
 *
 * Each one is something a credit committee's model reviewer would stop on, put
 * into an otherwise clean, covenant-sized case. `expect` lists the tags that
 * count as catching it: a finding in any of those areas, at warning or worse,
 * that the clean case did not already raise.
 *
 * Two kinds. `inputs` defects are assumptions — the engine computes them
 * faithfully, so only a reviewer judging reasonableness can catch them.
 * `results` defects corrupt the saved output the way a stale save or an engine
 * regression would — only the integrity identities can catch those.
 */
export interface Defect {
  id: string;
  what: string;
  expect: AuditTag[];
  inputs?: (i: ModelInputs) => void;
  results?: (r: ModelResults) => void;
}

const buildYears = (i: ModelInputs) =>
  Math.ceil((i.technical.constructionMonths + (i.technical.phases - 1) * i.technical.phaseSpacingMonths) / 12);

export const DEFECTS: Defect[] = [
  // ----------------------------------------------------------- assumptions
  { id: 'exit-multiple-30x', what: 'Exit at 30x EBITDA', expect: ['exit-valuation', 'returns'],
    inputs: (i) => { i.finance.exitEbitdaMultiple = 30; } },
  { id: 'early-exit-tv-return', what: 'Exit in year 5 at 25x: the return is the sale', expect: ['exit-valuation', 'returns'],
    inputs: (i) => { i.finance.exitYear = 5; i.finance.exitEbitdaMultiple = 25; } },
  /*
   * Was `i.technical.pue = 1.03`, which stopped seeding anything when PUE became derived:
   * the assignment landed on a field that no longer exists, the case ran clean, and three
   * of the 72 scores were measuring the stack against a defect that was never introduced.
   * The floor fell from 72 to 69 and that is what it means — not that detection got worse.
   *
   * Restated as an unbuildable loop design rather than an unbuildable figure. Sub-zero
   * facility water is not a design anybody can deliver — it freezes — and it destroys free
   * cooling outright, which is what the energy-pue layer sees on all three bases.
   *
   * The obvious restatement was the opposite direction, a very warm loop deriving a PUE
   * below the climate band, and it does not work: `pue-vs-climate` ALREADY fires on the
   * clean Dubai and Riyadh bases, so seeding more of it introduces no new finding and
   * cannot be caught. That is a real problem with the shipped defaults rather than with
   * this file — the default Dubai configuration derives 1.263 against a published band of
   * 1.28–1.55 — and it is reported rather than worked around here.
   */
  { id: 'pue-impossible', what: 'A -10°C facility water loop, which cannot be built or run', expect: ['energy-pue'],
    inputs: (i) => {
      i.technical.fwsLiquidSupplyTempC = -10;
      i.technical.fwsLiquidReturnTempC = 0;
      i.technical.fwsAirSupplyTempC = -10;
      i.technical.fwsAirReturnTempC = -4;
    } },
  { id: 'price-double', what: 'Contract price doubled', expect: ['revenue-pricing', 'returns'],
    inputs: (i) => { i.commercial.priceUsdPerKwMonth! *= 2; } },
  { id: 'price-below-cost', what: 'Contract price at 40%', expect: ['revenue-pricing', 'returns', 'covenant'],
    inputs: (i) => { i.commercial.priceUsdPerKwMonth! *= 0.4; } },
  { id: 'gearing-breach', what: 'Gearing 20 points above the maximum-gearing covenant', expect: ['covenant'],
    inputs: (i) => { i.finance.gearingPct = Math.min(95, i.criteria.maxGearingPct + 20); } },
  { id: 'rate-shock', what: 'Interest rate +600bp at the sized gearing', expect: ['covenant'],
    inputs: (i) => { i.finance.interestRatePct += 6; } },
  /*
   * The criteria-only case, added because the set did not have one.
   *
   * The first run of this harness scored 69/69 and reported that the lender-criteria
   * layer had ZERO sole catches: every defect it found, the design checks found too,
   * so deleting the layer would not have moved the recall figure. That is a gap in
   * this file rather than in the layer — of the 11 criteria, 5 already fail on the
   * clean base (it is sized to its covenant with no headroom) and no defect here
   * breached one of the remaining 6 without also tripping a check.
   *
   * This one does, by changing nothing about the project. The model, the cash flows
   * and every design assumption are untouched; only the mandate is stricter. Peak
   * gross debt over stabilised EBITDA sits at 4.58 to 4.66 on the three clean bases
   * against a 7.0 ceiling, so a 3.5 ceiling breaches all three with room to spare.
   *
   * A design check cannot catch it and should not: there is nothing wrong with the
   * engineering. Reporting the case against the thresholds a lender actually sets is
   * the criteria layer's whole job, and this is the case that measures whether it
   * does it. Added in a separate change from the one that recorded the 69/69
   * baseline, so the baseline it is measured against was not moved to accommodate it.
   */
  { id: 'leverage-covenant-tightened', what: 'Lender tightens peak debt/EBITDA to 3.5x; the project is unchanged', expect: ['covenant'],
    inputs: (i) => { i.criteria.maxDebtToEbitda = 3.5; } },
  { id: 'horizon-short', what: 'Model horizon ends before construction completes', expect: ['horizon'],
    inputs: (i) => { i.technical.horizonYears = Math.max(1, buildYears(i) - 1); } },
  { id: 'hold-unpaid-debt', what: 'Held to a horizon shorter than the debt tenor', expect: ['debt-structure'],
    inputs: (i) => { i.finance.exitYear = 0; i.finance.debtTenorYears = i.technical.horizonYears + 5; } },
  { id: 'tax-zero', what: 'Corporate tax set to zero', expect: ['tax'],
    inputs: (i) => { i.finance.taxRatePct = 0; } },
  { id: 'occupancy-perfect', what: '100% occupancy, no churn', expect: ['occupancy'],
    inputs: (i) => { i.commercial.targetOccupancyPct = 100; i.commercial.churnPct = 0; } },
  { id: 'capex-halved', what: 'Capex per MW halved', expect: ['capex'],
    inputs: (i) => { for (const k of ['shellUsdPerMw', 'electricalUsdPerMw', 'mechanicalUsdPerMw', 'fitOutUsdPerMw'] as const) i.cost[k]! *= 0.5; } },
  { id: 'no-dsra', what: 'No debt service reserve on a levered case', expect: ['reserve', 'covenant'],
    inputs: (i) => { i.finance.dsraMonthsOfDebtService = 0; } },
  { id: 'margin-drift', what: 'Opex flat while price escalates 5%/yr', expect: ['opex', 'revenue-pricing'],
    inputs: (i) => { i.opex.opexEscalationPct = 0; i.commercial.priceEscalationPct = 5; } },
  { id: 'lease-shorter-than-debt', what: 'Lease term 4 years shorter than the debt tenor', expect: ['debt-structure'],
    inputs: (i) => { i.commercial.leaseTermYears = Math.max(1, i.finance.debtTenorYears - 4); } },
  { id: 'never-stabilises', what: 'Lease-up runs the whole horizon', expect: ['occupancy'],
    inputs: (i) => { i.commercial.leaseUpMode = 'absorption'; i.commercial.leaseUpMonths = i.technical.horizonYears * 12; } },
  { id: 'tariff-near-zero', what: 'Power tariff $0.005/kWh', expect: ['energy-pue', 'opex'],
    inputs: (i) => { i.energy.tariffUsdPerKwh = 0.005; } },
  { id: 'discount-below-debt', what: 'NPV struck at 3%, below the cost of debt', expect: ['returns'],
    inputs: (i) => { i.finance.discountRateBasis = 'entered'; i.finance.discountRatePct = 3; } },

  // ------------------------------------------------- corrupted saved output
  { id: 'phantom-distribution', what: '$1M equity distribution with no source', expect: ['data-integrity'],
    results: (r) => { r.periods[5].equityCashFlow += 1_000_000; } },
  { id: 'debt-roll-break', what: 'Closing debt balance off by $2M', expect: ['data-integrity'],
    results: (r) => { r.periods[4].debtBalance += 2_000_000; } },
  { id: 'sources-uses-break', what: 'Equity funded overstated by $5M', expect: ['data-integrity'],
    results: (r) => { r.equityFunded += 5_000_000; } },
  { id: 'tax-overcharge', what: 'Tax charged at 100% of profit in one year', expect: ['tax', 'data-integrity'],
    results: (r) => { const p = r.periods.find((x) => x.ebt > 0); if (p) p.tax = p.ebt; } },
  // Inside the old bounds (0 <= tax <= rate x profit), so only the exact
  // loss-carry-forward identity can see it: the first profitable year taxed in
  // full although construction-period losses should shelter it.
  { id: 'losses-not-used', what: 'First profitable year taxed ignoring losses brought forward', expect: ['tax', 'data-integrity'],
    results: (r) => {
      const rate = r.periods.find((x) => x.tax > 0 && x.ebt > 0);
      const first = r.periods.find((x) => x.ebt > 0);
      if (!first || !rate) return;
      // Consistently wrong, as an engine bug would be: the extra tax flows
      // through CFADS and equity cash, so every cash identity still holds.
      const extra = first.ebt * (rate.tax / Math.max(1, rate.ebt)) - first.tax;
      first.tax += extra;
      first.cfads -= extra;
      first.equityCashFlow -= extra;
    } },
];

/**
 * Near-miss controls: changes a reviewer would accept without comment, each
 * sitting inside the band its nearest defect is outside. Any new finding at
 * warning or worse on one of these is a false alarm — the measure that stops
 * recall being bought by flagging everything.
 */
export const CONTROLS: Defect[] = [
  { id: 'price-plus-25', what: 'Contract price +25%', expect: [], inputs: (i) => { i.commercial.priceUsdPerKwMonth! *= 1.25; } },
  // No price-down control: the bases carry debt sized to the covenant with zero
  // headroom (sizeDebt), so even a 3% cut correctly breaches DSCR. Those are real
  // findings, and a control has to be a change that should raise none.
  { id: 'exit-20x', what: 'Exit at 20x', expect: [], inputs: (i) => { i.finance.exitEbitdaMultiple = 20; } },
  { id: 'tariff-minus-30', what: 'Tariff −30%', expect: [], inputs: (i) => { i.energy.tariffUsdPerKwh = (i.energy.tariffUsdPerKwh ?? 0) * 0.7; } },
  { id: 'capex-minus-15', what: 'Capex per MW −15%', expect: [], inputs: (i) => { for (const k of ['shellUsdPerMw', 'electricalUsdPerMw', 'mechanicalUsdPerMw', 'fitOutUsdPerMw'] as const) i.cost[k]! *= 0.85; } },
  { id: 'occupancy-94-net', what: '95% occupancy, 1% churn', expect: [], inputs: (i) => { i.commercial.targetOccupancyPct = 95; i.commercial.churnPct = 1; } },
  // Eight months, not nine. When the exit year moved to count from first go-live the bases'
  // exit fell two years later and Riyadh's equity IRR dropped to 0.88 points over its 15%
  // hurdle; nine months of reserve then put it inside the hurdle's watch band, a true
  // reading rather than a false alarm, so nine stopped being a near miss. Eight still is.
  { id: 'dsra-8-months', what: 'Eight-month reserve', expect: [], inputs: (i) => { i.finance.dsraMonthsOfDebtService = 8; } },
  { id: 'escalation-1pt-gap', what: 'Price 3.5%/yr against cost 2.5%/yr', expect: [], inputs: (i) => { i.commercial.priceEscalationPct = 3.5; i.opex.opexEscalationPct = 2.5; } },
];
