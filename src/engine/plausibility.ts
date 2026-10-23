import { gapsFor } from './benchmark.js';
import { isBlank } from './defaults.js';
import type { CheckResult, ModelInputs, ModelResults } from './types.js';

/**
 * Is each assumption one a reviewer would accept without asking?
 *
 * Every other check here tests that the case is internally consistent. None of
 * them asks whether an entered number is believable, and the audit evaluation
 * (scripts/audit-eval) showed what that costs: a doubled contract price, a 30x
 * exit, zero tax, a near-free tariff, perfect occupancy and a missing debt
 * reserve all went through without a single finding. The reference data to
 * judge most of them was already in benchmark.ts — displayed as a gap chip,
 * never raised.
 *
 * These raise `warn` (REVIEW), never `fail`. A number off the market is not
 * wrong; it is a number somebody has to be able to defend, and the finding says
 * against what. Every threshold is named below so it can be argued with.
 */

/** How far the entered figure may sit from the benchmark before it is worth asking about. */
const BAND = {
  /** Contract price: ±40%. Wider than any regional spread the reference tables carry. */
  pricePct: 40,
  /** Power tariff: half the reference, or double. Tariffs are regulated; a gap that size is a typo or a PPA to evidence. */
  tariffLowPct: -50,
  tariffHighPct: 100,
  /** Tax: half a point. The rate is statute, not a view. */
  taxPts: 0.5,
  /** Construction cost per MW, all four lines together: −25% / +50%. Cheaper is the riskier direction. */
  capexLowPct: -25,
  capexHighPct: 50,
} as const;

/**
 * Exit EV/EBITDA above which the exit needs evidence.
 *
 * basis: estimated. Stabilised hyperscale and colocation platforms traded at
 * roughly 18–25x EBITDA at the 2021–22 peak and below that since; a single
 * asset sale above the top of that range is a bet on a market, not a valuation.
 * verifyAt: CBRE / JLL data centre capital-markets reports; recent transaction
 * comparables with the multiple disclosed.
 */
const EXIT_MULTIPLE_CEILING = 22;

/**
 * Net stabilised occupancy (target less churn) above which the case assumes perfection.
 *
 * basis: estimated. Mature colocation markets report vacancy in low single
 * digits at best; a case that lets every kW forever and loses none is not
 * describing an operating asset. verifyAt: CBRE / JLL market vacancy surveys.
 */
const NET_OCCUPANCY_CEILING_PCT = 97;

/**
 * Debt service reserve a project lender would ordinarily require, months.
 *
 * basis: market practice. Six months of forward debt service is the common
 * floor on a project financing; zero is a structure no lender has agreed to.
 */
const DSRA_FLOOR_MONTHS = 6;

/**
 * Stabilised DSCR within this share of the covenant leaves no room for a bad year.
 *
 * basis: market practice. Lenders size debt to a sculpting cover set above the
 * covenant so that an ordinary miss — a tenant late, a tariff step — is not an
 * event of default. A case sized exactly to its covenant (which is what
 * `sizeDebt` produces) breaches it on a 3% price cut; the audit evaluation found
 * exactly that.
 */
const COVENANT_HEADROOM_PCT = 5;

/** Price escalating this many points a year faster than cost compounds into a margin nobody has contracted for. */
const MARGIN_DRIFT_PTS = 2;

const pctOf = (v: number) => `${v > 0 ? '+' : ''}${v.toFixed(0)}%`;

export function plausibilityChecks(inputs: ModelInputs, results: ModelResults): CheckResult[] {
  // A blank model is pending, not wrong: it must not open on a wall of REVIEWs.
  if (isBlank(inputs)) return [];
  const { commercial: k, energy: e, opex: o, finance: f } = inputs;
  const out: CheckResult[] = [];
  const gaps = gapsFor(inputs);
  const gap = (section: keyof ModelInputs, key: string) =>
    gaps.find((g) => g.benchmark.section === section && g.benchmark.key === key);

  // Contract price. Read the price actually charged: under a yield basis the
  // entered field is deliberately not the rate, and flagging it would condemn
  // the input nothing consults (the false positive that taught this codebase
  // to read pricingMode first).
  const price = gap('commercial', 'priceUsdPerKwMonth');
  // And a rate nobody entered is neither within reach of the market nor outside it.
  // Skipped rather than compared against zero, which would report every unpriced case as
  // a hundred percent below market — a finding about the absence dressed as one about the
  // market, the same trap the tariff comparison had.
  if (price && price.benchmark.value > 0 && results.effectivePriceUsdPerKwMonth !== null) {
    const charged = results.effectivePriceUsdPerKwMonth;
    const dev = ((charged - price.benchmark.value) / price.benchmark.value) * 100;
    out.push({
      id: 'price-vs-market',
      label: 'Contract price within reach of the market',
      status: Math.abs(dev) > BAND.pricePct ? 'warn' : 'pass',
      value: `$${charged.toFixed(0)} vs $${price.benchmark.value.toFixed(0)} (${pctOf(dev)})`,
      detail:
        Math.abs(dev) > BAND.pricePct
          ? `The rate charged is ${pctOf(dev)} against the ${price.benchmark.source} reference for the region. Revenue, cover and every return rest on it — evidence it with a signed term sheet or a comparable.`
          : `Within ${BAND.pricePct}% of the regional reference (${price.benchmark.source}).`,
    });
  }

  const tariff = gap('energy', 'tariffUsdPerKwh');
  // A tariff nobody entered cannot be within reach of the regulated rate or outside it.
  // Skipped rather than compared against zero, which would report every unpriced case as
  // a hundred percent below market — a finding about the absence dressed up as one about
  // the market.
  if (tariff && tariff.benchmark.value > 0 && e.tariffUsdPerKwh !== null) {
    const entered = e.tariffUsdPerKwh;
    const dev = ((entered - tariff.benchmark.value) / tariff.benchmark.value) * 100;
    const off = dev < BAND.tariffLowPct || dev > BAND.tariffHighPct;
    out.push({
      id: 'tariff-vs-market',
      label: 'Power tariff within reach of the regulated rate',
      status: off ? 'warn' : 'pass',
      value: `$${entered.toFixed(3)} vs $${tariff.benchmark.value.toFixed(3)} (${pctOf(dev)})`,
      detail: off
        ? `Energy is the largest operating cost of a data centre; a tariff ${pctOf(dev)} from ${tariff.benchmark.source} moves the margin more than any other single input. Evidence it with a PPA or a tariff schedule.`
        : `Within band of ${tariff.benchmark.source}.`,
    });
  }

  const tax = gap('finance', 'taxRatePct');
  if (tax) {
    const off = Math.abs(f.taxRatePct - tax.benchmark.value) > BAND.taxPts;
    out.push({
      id: 'tax-vs-statute',
      label: 'Corporate tax at the statutory rate',
      status: off ? 'warn' : 'pass',
      value: `${f.taxRatePct}% vs ${tax.benchmark.value}%`,
      detail: off
        ? `The statutory rate for the region is ${tax.benchmark.value}% (${tax.benchmark.source}). A different rate needs a ruling, a free-zone qualification or a holiday that can be shown — and its expiry modelled.`
        : 'At the statutory rate.',
    });
  }

  const capexKeys = ['shellUsdPerMw', 'electricalUsdPerMw', 'mechanicalUsdPerMw', 'fitOutUsdPerMw'];
  const capexGaps = capexKeys.map((key) => gap('cost', key)).filter((g) => g !== undefined);
  if (capexGaps.length === capexKeys.length) {
    const ref = capexGaps.reduce((a, g) => a + g.benchmark.value, 0);
    const entered = capexGaps.reduce((a, g) => a + g.entered, 0);
    if (ref > 0) {
      const dev = ((entered - ref) / ref) * 100;
      const off = dev < BAND.capexLowPct || dev > BAND.capexHighPct;
      out.push({
        id: 'capex-vs-market',
        label: 'Construction cost per MW within reach of the reference',
        status: off ? 'warn' : 'pass',
        value: `$${(entered / 1e6).toFixed(2)}M vs $${(ref / 1e6).toFixed(2)}M per MW (${pctOf(dev)})`,
        detail: off
          ? `Shell, electrical, mechanical and fit-out together sit ${pctOf(dev)} from the reference for this region and topology. ${dev < 0 ? 'Under-costing is the expensive direction: it flatters every return and surfaces as an overrun.' : 'Evidence the premium against a cost plan.'}`
          : 'Within band of the regional reference.',
      });
    }
  }

  const exitYear = Math.round(f.exitYear);
  if (exitYear >= 1 && f.terminalValueBasis !== 'entered') {
    const high = f.exitEbitdaMultiple > EXIT_MULTIPLE_CEILING;
    out.push({
      id: 'exit-multiple-vs-market',
      label: 'Exit multiple within transaction evidence',
      status: high ? 'warn' : 'pass',
      value: `${f.exitEbitdaMultiple.toFixed(1)}x vs ${EXIT_MULTIPLE_CEILING}x`,
      detail: high
        ? `An exit above ${EXIT_MULTIPLE_CEILING}x EBITDA is above the top of recent data centre transactions. With the exit carrying most of the equity return, this one input is the case — evidence it or test the return at ${EXIT_MULTIPLE_CEILING}x.`
        : 'Within the range recent transactions support.',
    });
  }

  const netOccupancy = k.targetOccupancyPct * (1 - k.churnPct / 100);
  out.push({
    id: 'occupancy-vs-market',
    label: 'Stabilised occupancy leaves room for vacancy',
    status: netOccupancy > NET_OCCUPANCY_CEILING_PCT ? 'warn' : 'pass',
    value: `${netOccupancy.toFixed(1)}% net of churn`,
    detail:
      netOccupancy > NET_OCCUPANCY_CEILING_PCT
        ? `Every kW let for the whole horizon with ${k.churnPct}% churn. Mature markets do not run above ${NET_OCCUPANCY_CEILING_PCT}% net; anything higher needs a single anchor tenant on a take-or-pay lease to be credible.`
        : 'Allows for vacancy and churn.',
  });

  if (results.hasDebtService) {
    const thin = f.dsraMonthsOfDebtService < DSRA_FLOOR_MONTHS;
    out.push({
      id: 'dsra-vs-market',
      label: 'Debt service reserve at market size',
      status: thin ? 'warn' : 'pass',
      value: `${f.dsraMonthsOfDebtService} of ${DSRA_FLOOR_MONTHS} months`,
      detail: thin
        ? `A project lender ordinarily requires ${DSRA_FLOOR_MONTHS} months of forward debt service in reserve. Without it the equity return is struck on cash a lender would trap, and the first bad year is a default rather than a draw.`
        : 'At or above the market floor.',
    });
  }

  const cover = results.minDscrStabilised;
  if (results.hasDebtService && cover !== null && f.dscrCovenant > 0 && cover >= f.dscrCovenant) {
    const headroomPct = (cover / f.dscrCovenant - 1) * 100;
    const thin = headroomPct < COVENANT_HEADROOM_PCT;
    out.push({
      id: 'covenant-headroom',
      label: 'Room between cover and the DSCR covenant',
      status: thin ? 'warn' : 'pass',
      value: `${cover.toFixed(2)}x vs ${f.dscrCovenant.toFixed(2)}x (${headroomPct.toFixed(1)}% headroom)`,
      detail: thin
        ? `Stabilised cover clears the covenant by ${headroomPct.toFixed(1)}%. A lender sizes to a cushion above it, because without one an ordinary bad year is a default: reduce the debt or lengthen the tenor until there is at least ${COVENANT_HEADROOM_PCT}%.`
        : `${headroomPct.toFixed(1)}% above the covenant.`,
    });
  }

  const drift = k.priceEscalationPct - o.opexEscalationPct;
  out.push({
    id: 'margin-drift',
    label: 'Price and cost escalate together',
    status: drift > MARGIN_DRIFT_PTS ? 'warn' : 'pass',
    value: `price ${k.priceEscalationPct}%/yr vs cost ${o.opexEscalationPct}%/yr`,
    detail:
      drift > MARGIN_DRIFT_PTS
        ? `Price compounds ${drift.toFixed(1)} points a year faster than cost, so the margin widens every year on its own. Colocation contracts index to CPI and so do costs — the gap needs a contractual escalator to stand.`
        : 'Within two points of each other.',
  });

  return out;
}
