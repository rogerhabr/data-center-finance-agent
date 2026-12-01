import { deriveArchitecture } from './architecture.js';
import { MATERIAL_DEBT_USD } from './financing.js';
import { exitValuation, leaseExpiryDates } from './leaseExpiry.js';
import { mechanicalCapacityFactor, solveCoolingDelivery } from './coolingDelivery.js';
import { resolveDeployment } from './deployment.js';
import { solveBoq } from '../boq/engine.js';

/**
 * Floor on `1 - loopGain` when solving the funded cost.
 *
 * At a gain of one the fixed point is infinite: the financing does not close.
 * One per cent keeps the arithmetic finite and the result obviously wrong,
 * which is what a case that cannot be funded should look like.
 *
 * Basis: `derived`, and not a modelled quantity. It is a numerical guard on a
 * pole, and the only requirements on it are that it be small enough that a
 * floored funded cost is unmistakable — a hundred times the works cost — and
 * large enough to stay well clear of underflow. It carries no financial meaning
 * and nothing should be calibrated against it. The workbook floors on the same
 * value, so the two sides agree in the floored regime as well as outside it.
 */
export const MIN_FUNDING_DENOMINATOR = 0.01;

/**
 * Financing cost added per dollar of funded cost, through the circle where IDC
 * is charged on debt, debt is a share of funded cost, and funded cost includes
 * the IDC. Exported because the workbook writes the same solve as formulas, and
 * a second copy of this expression would be free to drift from this one.
 */
export function fundingLoopGain(inputs: ModelInputs, avgOutstandingYears: number): number {
  const idcRate = inputs.cost.capexIncludesFinancingCosts ? 0 : inputs.finance.interestRatePct / 100;
  return (
    (inputs.finance.gearingPct / 100) *
    (idcRate * avgOutstandingYears + inputs.finance.arrangementFeePct / 100)
  );
}
import { withDerivedInputs } from './defaults.js';
import {
  clamp,
  effectiveAnnual,
  irr,
  npv,
  paybackYears,
  straightLineCharge,
  weightedAverageCostOfCapital,
  xirr,
} from './finance.js';
import { priceForYieldOnCost, yieldOnBilledRentPct, yieldOnCostPct } from './pricing.js';
import { exitModelYear } from './exit.js';
import type {
  CapexBreakdown,
  CapexCurve,
  ModelInputs,
  UnpricedLine,
  ModelResults,
  MonthlyFlow,
  PeriodResult,
  ReturnTiming,
} from './types.js';
import { deliveryRatioFor } from './coolingProfile.js';

const MONTHS = 12;

const HOURS_PER_MONTH = 8760 / 12;

/**
 * Steepness of the drawdown S-curve. Exported because the generated workbook
 * transcribes the same curve into a cell formula, and a constant that lives in
 * two places is a constant that eventually differs in two places.
 */
export const S_CURVE_STEEPNESS = 9;

/**
 * Total funded cost. Interest during construction and the arrangement fee both
 * depend on the debt quantum, which depends on total funded cost, so the three
 * are resolved by fixed-point iteration rather than left circular.
 */
export function buildCapex(rawInputs: ModelInputs): CapexBreakdown {
  const inputs = withDerivedInputs(rawInputs);
  const { technical: t, cost: c, finance: f } = inputs;
  const idx = c.regionalCostIndex;
  const mw = t.itLoadMw;

  /*
   * A rate nobody entered costs nothing here, and the model says so elsewhere.
   *
   * Same reasoning as the tariff, and the same deliberate limit: `capex.total` is read by
   * the debt sizing solver about nineteen times a case, by every sensitivity cell and by
   * the whole returns chain, so making it nullable would take all of that with it. The
   * identities hold, the absence is carried in `unpriced` on the result, and the workbook
   * writes the words beside the cell rather than exporting a bare nought.
   *
   * Zero and null are different claims here too. A shell rate of zero is somebody saying
   * the building is free — which `adviseInputs` stops on — and a null is nobody having
   * said anything yet.
   */
  const ratePerMw = (value: number | null): number => value ?? 0;

  const shell = ratePerMw(c.shellUsdPerMw) * mw * idx;
  const electrical = ratePerMw(c.electricalUsdPerMw) * mw * idx;
  /*
   * Mechanical plant carries the cooling delivery overlap; nothing else does.
   *
   * Delivery plant — CDUs, CRAHs, secondary pumps, pipework in the hall — scales
   * with the capacity bought, so a hall built 160% across the two paths buys more of
   * it than a hall built to 100%. Heat rejection does not: chillers, towers and the
   * primary side are struck on the IT load, because that is the heat leaving the
   * building whatever mixture of loops delivered it. So only the delivery share of
   * the mechanical rate moves, and the factor is exactly 1 at no overlap — which
   * makes this provably neutral on every case that does not use the feature.
   *
   * Shell, electrical and fit-out are untouched. The overlap buys cooling plant, not
   * floor area, and not switchgear: the facility electrical load follows the heat
   * actually being moved, which is capped at the IT load.
   */
  const delivery = solveCoolingDelivery(t, resolveDeployment(t));
  const mechanical =
    ratePerMw(c.mechanicalUsdPerMw) *
    mw *
    idx *
    mechanicalCapacityFactor(delivery, c.mechanicalDeliverySharePct, deliveryRatioFor(t.coolingType, delivery));
  const fitOut = ratePerMw(c.fitOutUsdPerMw) * mw * idx;
  const ratesDirectTotal = shell + electrical + mechanical + fitOut;

  /*
   * Direct cost from the bill of quantities, where there is a complete one.
   *
   * `costBasis` chooses the instrument and the bill decides whether the choice can be
   * honoured: a bill with unpriced lines divided by the load reads exactly like a cost
   * per MW and understates it by whatever is missing, which is the most dangerous number
   * this model could produce. So `boq` with an incomplete bill falls back to the rates
   * and `capexFromBoq` records that it did, rather than silently pricing the case low.
   *
   * The regional index is not applied on top. A bill priced from real packages is already
   * in the market it was priced in; multiplying it by a regional factor would index a
   * figure that is already local. The rates route keeps the index, because a benchmark
   * rate is not.
   */
  /*
   * The architecture is only derived here when the bill is actually the chosen
   * instrument. It is not cheap, and `buildCapex` runs about nineteen times per case
   * inside the debt sizing solver — paying for it on every case to serve the minority
   * that use a bill would slow the whole engine for nothing.
   */
  const boqResult =
    c.costBasis === 'boq'
      ? solveBoq(inputs, deriveArchitecture(t, inputs.energy.gridIntensityKgPerKwh), inputs.boq)
      : null;
  const boqDrivesCost = boqResult !== null && boqResult.complete && boqResult.pricedTotal !== null;
  const directTotal = boqDrivesCost ? (boqResult.pricedTotal as number) : ratesDirectTotal;

  /*
   * Soft cost and contingency are not added on top of a bill.
   *
   * The bill already carries preliminaries, project management, design fees, insurance,
   * commissioning and its own contingency line — those are the indirect discipline. Adding
   * the percentage-based soft cost and contingency from the rates route on top would count
   * every one of them twice.
   */
  const softCost = boqDrivesCost ? 0 : directTotal * (c.softCostPct / 100);
  const contingency = boqDrivesCost ? 0 : (directTotal + softCost) * (c.contingencyPct / 100);
  const baseCost = c.landUsd + directTotal + softCost + contingency;

  // Average years each construction dollar is outstanding before the final COD.
  const spend = monthlySpendProfile(inputs, baseCost);
  const finalCodMonth = t.constructionMonths + (t.phases - 1) * t.phaseSpacingMonths;
  const weightedMonths = spend.reduce(
    (acc, amount, month) => acc + amount * Math.max(0, finalCodMonth - month),
    0,
  );
  const avgOutstandingYears = baseCost > 0 ? weightedMonths / baseCost / MONTHS : 0;

  const rate = f.interestRatePct / 100;
  const feeRate = f.arrangementFeePct / 100;

  // An open-book capex build-up usually already carries financing costs inside
  // its soft costs. Adding interest during construction on top of that counts it
  // twice, so the flag suppresses it rather than leaving the user to net it off.
  const idcRate = c.capexIncludesFinancingCosts ? 0 : rate;

  /**
   * Funded cost solved in closed form rather than iterated.
   *
   * Interest during construction is charged on debt, debt is a share of funded
   * cost, and funded cost includes the interest — a fixed point. It used to be
   * reached by iterating `total = base + idc(total) + fee(total)` twenty-five
   * times and stopping, which is a geometric sequence with ratio `loopGain`
   * below. That is fine while the gain is small and silently wrong when it is
   * not: at a gain of 0.955 the residual after twenty-five passes is still 31%,
   * so the engine returned a number 31% short of the fixed point it was solving
   * for and reported it as the answer. The workbook, which has always solved
   * this in closed form, was 44% higher on such a case.
   *
   * The closed form is the limit of that sequence: `base / (1 - loopGain)`.
   *
   * **When the gain reaches one the structure does not close.** Every dollar
   * borrowed then generates at least a dollar of interest and fees before the
   * first revenue, so there is no finite funded cost — the true answer is that
   * the case cannot be financed on these terms, not a large number. The
   * denominator is floored so the arithmetic stays finite and the figure comes
   * back visibly enormous rather than infinite or negative, and
   * `capex-financing-closes` in the checks says plainly what has happened.
   */
  const loopGain = fundingLoopGain(inputs, avgOutstandingYears);
  const denominator = Math.max(1 - loopGain, MIN_FUNDING_DENOMINATOR);
  const total = baseCost / denominator;

  /**
   * Split as the residual, so `base + idc + fee` is the total by construction.
   *
   * Where the denominator is not floored this is arithmetically identical to
   * charging each on the debt directly. Where it is floored the two part
   * company, and taking the residual is what keeps the breakdown adding up to
   * the figure above it — a capex table whose parts do not sum to its own total
   * is unreadable, whatever the case.
   */
  const financingCost = total - baseCost;
  const idcWeight = idcRate * avgOutstandingYears;
  const weightTotal = idcWeight + feeRate;
  const idc = weightTotal > 0 ? financingCost * (idcWeight / weightTotal) : 0;
  const fee = weightTotal > 0 ? financingCost - idc : 0;

  return {
    land: c.landUsd,
    shell,
    electrical,
    mechanical,
    fitOut,
    directTotal,
    softCost,
    contingency,
    interestDuringConstruction: idc,
    arrangementFee: fee,
    avgOutstandingYears,
    financingLoopGain: loopGain,
    costFromBill: boqDrivesCost,
    maintainableBase: directTotal + softCost + contingency,
    total,
    usdPerMwIt: mw > 0 ? total / mw : 0,
    usdPerKwIt: mw > 0 ? total / (mw * 1000) : 0,
  };
}

/** Monthly construction drawdown of `baseCost`: land at close, works per phase. */
function monthlySpendProfile(inputs: ModelInputs, baseCost: number): number[] {
  const { technical: t, cost: c } = inputs;
  const finalCodMonth = t.constructionMonths + (t.phases - 1) * t.phaseSpacingMonths;
  const profile = new Array<number>(Math.max(finalCodMonth, 1) + 1).fill(0);
  const land = Math.min(c.landUsd, baseCost);
  profile[0] += land;

  const works = baseCost - land;
  const perPhase = works / t.phases;
  // A zero duration means instantaneous, not free. Spreading over at least one
  // month keeps the drawdown identity — every funded dollar is drawn — which a
  // bare `m < constructionMonths` loop silently breaks at zero.
  const months = Math.max(1, t.constructionMonths);
  const shape = spendShape(months, t.capexCurve);
  for (let p = 0; p < t.phases; p += 1) {
    const start = p * t.phaseSpacingMonths;
    for (let m = 0; m < months; m += 1) {
      profile[start + m] = (profile[start + m] ?? 0) + perPhase * shape[m];
    }
  }
  return profile;
}

/**
 * The share of a phase's works spent in each construction month, summing to one.
 *
 * `even` is a flat line. `sCurve` is the cumulative logistic every contractor's
 * valuation profile approximates: enabling works and mobilisation spend little,
 * structure and MEP installation carry the peak, commissioning tails off. The
 * steepness is chosen so roughly a sixth of the works falls in the first quarter
 * of the programme and a sixth in the last, which is the shape a ten-month DC
 * shell-and-core build actually bills at.
 *
 * Normalising by the realised total rather than trusting the closed form is what
 * guarantees the identity: every funded dollar is drawn exactly once, whatever
 * the month count.
 */
export function spendShape(months: number, curve: CapexCurve): number[] {
  if (months <= 1 || curve === 'even') return new Array<number>(months).fill(1 / months);
  const logistic = (x: number) => 1 / (1 + Math.exp(-S_CURVE_STEEPNESS * (x - 0.5)));
  // Rebase so cumulative spend runs from exactly 0 to exactly 1 over the build.
  const lo = logistic(0);
  const hi = logistic(1);
  const cumulative = (x: number) => (logistic(x) - lo) / (hi - lo);
  const raw = Array.from({ length: months }, (_, m) =>
    cumulative((m + 1) / months) - cumulative(m / months),
  );
  const total = raw.reduce((a, b) => a + b, 0);
  return raw.map((v) => v / total);
}

export function runModel(rawInputs: ModelInputs): ModelResults {
  const inputs = withDerivedInputs(rawInputs);
  const { technical: t, commercial: k, energy: e, opex: o, finance: f } = inputs;
  const architecture = deriveArchitecture(t, e.gridIntensityKgPerKwh);
  const capex = buildCapex(inputs);

  // Yield on cost is the commercial term that gets agreed; the rate falls out of
  // the final capex base. Funded cost does not depend on the rate, so this
  // inverts exactly here rather than needing a solve — and doing it inside the
  // engine means every sensitivity cell prices itself correctly.
  const effectivePrice =
    k.pricingMode === 'yield'
      ? (priceForYieldOnCost(inputs, k.targetYieldOnCostPct, capex.total) ??
         k.priceUsdPerKwMonth)
      : k.priceUsdPerKwMonth;

  const horizon = Math.max(1, Math.round(t.horizonYears));
  const mwPerPhase = t.itLoadMw / t.phases;
  const codMonths = Array.from(
    { length: t.phases },
    (_, p) => t.constructionMonths + p * t.phaseSpacingMonths,
  );
  const targetOccupancy = (k.targetOccupancyPct / 100) * (1 - k.churnPct / 100);
  const leaseUp = Math.max(0, k.leaseUpMonths);
  const rentFree = k.leaseUpMode === 'rentFree';
  // A term of zero is a rolling book with no expiry; anything else rolls the
  // capacity off that many years after each phase's own COD.
  const leaseMonths = k.leaseTermYears > 0 ? k.leaseTermYears * MONTHS : Number.POSITIVE_INFINITY;

  // Scale the base-cost spend profile up to the fully loaded capex (IDC + fee).
  const baseCost = capex.total - capex.interestDuringConstruction - capex.arrangementFee;
  const rawSpend = monthlySpendProfile(inputs, baseCost);
  const scale = baseCost > 0 ? capex.total / baseCost : 0;
  const monthlyCapex = rawSpend.map((v) => v * scale);

  // Depreciable pools, with soft cost, contingency and financing cost allocated
  // pro-rata to the direct-cost split.
  const grossUp = capex.directTotal > 0 ? (capex.total - capex.land) / capex.directTotal : 0;
  const shellPool = capex.shell * grossUp;
  const mePool = (capex.electrical + capex.mechanical + capex.fitOut) * grossUp;
  const shellAdditions = new Array<number>(horizon + 2).fill(0);
  const meAdditions = new Array<number>(horizon + 2).fill(0);
  for (const cod of codMonths) {
    const year = clamp(Math.floor(cod / MONTHS) + 1, 1, horizon + 1);
    shellAdditions[year] += shellPool / t.phases;
    meAdditions[year] += mePool / t.phases;
  }

  const codYear = Math.max(1, Math.ceil(architecture.finalCodMonth / MONTHS));
  const gearing = f.gearingPct / 100;
  const rate = f.interestRatePct / 100;
  const utilisation = t.itUtilisationPct / 100;
  /*
   * The PUE the energy line runs on, and the only PUE there is.
   *
   * It carries the ASHRAE free-cooling hours for the site, which is what makes a
   * cold-climate case cost less to run than a Gulf one on the same loop temperatures.
   * There is no choice of basis any more: `architecture.ts` derives it once and this
   * reads the same number, so the facility load, the energy line and the cashflow cannot
   * disagree about what the building draws.
   */
  const effectivePue = architecture.thermal.indicativePue;

  // Interest during construction is capitalised into the capex above and funded
  // pro-rata from the facility, so the balance is never grossed up a second time
  // here. Sizing is capex-driven, not DSCR-driven, which keeps the generated
  // workbook free of circular references.
  const debtFacility = gearing * capex.total;
  // Straight-line amortisation: equal principal each year, interest on the
  // reducing balance. Debt service is front-loaded rather than level, which
  // gives a materially worse early DSCR than an annuity at the same tenor and
  // rate — that is the profile a lender actually sizes against.
  const scheduledPrincipal = f.debtTenorYears > 0 ? debtFacility / f.debtTenorYears : 0;

  const periods: PeriodResult[] = [];
  let cumulativeCapex = 0;
  // Capex is drawn as one uniformly scaled profile, so the plant share of the
  // running total is the plant share of the whole.
  const maintainableShare = capex.total > 0 ? capex.maintainableBase / capex.total : 0;
  let debtBalance = 0;
  let lossCarryForward = 0;
  let repaymentYearsLeft = f.debtTenorYears;
  // Working capital is carried, not charged: only the year-on-year change moves
  // cash, so the prior balance has to be remembered across periods.
  let previousWorkingCapital = 0;
  const refiTenor = Math.max(0, Math.round(f.refinancingTenorYears));
  let debtFunded = 0;
  let equityFunded = 0;

  // Monthly cash, built alongside the annual grid rather than instead of it.
  // Every line is an allocation of the annual figure across the twelve months on
  // a weight the engine already knows, so the twelve always sum back to the year.
  const monthly: MonthlyFlow[] = [];
  const closeDate = parseStartDate(t.startDate);
  const finalCodMonth = architecture.finalCodMonth;

  for (let year = 1; year <= horizon; year += 1) {
    const escPrice = Math.pow(1 + k.priceEscalationPct / 100, year - 1);
    const escTariff = Math.pow(1 + e.tariffEscalationPct / 100, year - 1);
    const escOpex = Math.pow(1 + o.opexEscalationPct / 100, year - 1);

    let onlineMwMonths = 0;
    let contractedMwMonths = 0;
    let billedMwMonths = 0;
    let coloRevenue = 0;
    let energyMwh = 0;
    // Per-month detail for this year, used to place the annual lines on the
    // month they actually belong to.
    const mColo: number[] = [];
    const mEnergy: number[] = [];
    const mOnline: number[] = [];

    for (let m = (year - 1) * MONTHS; m < year * MONTHS; m += 1) {
      let onlineMw = 0;
      let contractedMw = 0;
      let billedMw = 0;
      for (const cod of codMonths) {
        if (m < cod) continue;
        // The asset still exists after the lease expires — it just stops
        // earning, and its operating cost carries on.
        onlineMw += mwPerPhase;
        if (m >= cod + leaseMonths) continue;

        if (rentFree) {
          // Committed in full at handover; the concession defers the invoice,
          // not the occupancy. The tenant is drawing power the whole time, so
          // capacity and energy are full from day one and only billing waits.
          const committed = mwPerPhase * targetOccupancy;
          contractedMw += committed;
          if (m >= cod + leaseUp) billedMw += committed;
        } else {
          const ramp = clamp((m - cod + 1) / leaseUp, 0, 1);
          const let_ = mwPerPhase * targetOccupancy * ramp;
          contractedMw += let_;
          billedMw += let_;
        }
      }
      onlineMwMonths += onlineMw;
      contractedMwMonths += contractedMw;
      billedMwMonths += billedMw;
      const monthColo = billedMw * 1000 * (effectivePrice ?? 0) * escPrice;
      const monthEnergy = contractedMw * utilisation * effectivePue * HOURS_PER_MONTH;
      coloRevenue += monthColo;
      energyMwh += monthEnergy;
      mColo.push(monthColo);
      mEnergy.push(monthEnergy);
      mOnline.push(onlineMw);
    }

    const onlineMw = onlineMwMonths / MONTHS;
    const contractedMw = contractedMwMonths / MONTHS;
    const billedMw = billedMwMonths / MONTHS;
    const capexThisYear = sumRange(monthlyCapex, (year - 1) * MONTHS, year * MONTHS);
    cumulativeCapex += capexThisYear;

    /*
     * An absent tariff prices energy at nothing, and the model says so rather than
     * pretending otherwise.
     *
     * The honest arithmetic here would be `null`, and that was the first design. It was
     * abandoned deliberately: `energyCost` feeds `opexTotal`, which feeds `ebitda`, which
     * feeds CFADS, the cover ratios, the tax computation and every return — fifty-one
     * consumers and thirty-nine fuzz invariants, one of them the EBITDA identity itself.
     * Threading null through that on a model people are using at work is a refactor with
     * a far larger blast radius than the defect it fixes, and it would take the accounting
     * identities down with it.
     *
     * So the identities hold, and the absence is carried instead in `unpriced` on the
     * result — derived once, read by every surface that shows a figure, and written into
     * the workbook as words rather than a number. The one thing that must never happen is
     * a nought reaching a reader as though somebody had measured it, and that is now
     * closed at every exit.
     *
     * What remains undone and is stated plainly: EBITDA on an unpriced case is overstated
     * by the whole energy line. `adviseInputs` stops on it, every surface flags it, and the
     * number is still the number. Making it unknown is the next step and needs its own
     * change.
     */
    const tariff = e.tariffUsdPerKwh ?? 0;
    const energyCost = energyMwh * 1000 * tariff * escTariff;
    const passThroughRevenue = energyCost * (k.powerPassThroughPct / 100);
    // What the recharge actually recovers, and what it earns above cost. The two
    // are separated because they are different things: recovery is not income,
    // and anything billed above cost is.
    const energyCostRecovered = Math.min(passThroughRevenue, energyCost);
    const rechargeMargin = passThroughRevenue - energyCostRecovered;
    // Agency or principal. Netting removes the recovered energy from both sides
    // — the landlord is collecting the utility's charge and handing it on, not
    // selling power — so only the unrecovered share is borne and only a genuine
    // markup is income. EBITDA is the same number either way; the revenue base
    // is not, and the margin is struck against the revenue base.
    const netBasis = k.energyRecharge === 'net';
    const energyRevenue = netBasis ? rechargeMargin : passThroughRevenue;
    const energyInOpex = netBasis ? energyCost - energyCostRecovered : energyCost;
    // Recognised once, in the year the last phase reaches commercial operation.
    const nonRecurringRevenue = year === codYear ? Math.max(0, k.nonRecurringRevenueUsd) : 0;
    // Capacity held but not yet occupied still earns. Runs from year one until
    // the last phase reaches commercial operation.
    const reservationRevenue =
      year < codYear ? Math.max(0, k.reservationRevenueUsdPerYear) : 0;
    const revenue =
      coloRevenue + nonRecurringRevenue + reservationRevenue + energyRevenue;

    const fixedOpex = o.fixedOpexUsdPerMwYear * onlineMw * escOpex;
    // FM and security scale with the hall that exists, like the operations team
    // does: an undelivered phase has no plant to maintain and no doors to guard.
    const facilitiesManagement = o.facilitiesManagementUsdPerMwYear * onlineMw * escOpex;
    const security = o.securityUsdPerMwYear * onlineMw * escOpex;
    // Flat, not per MW — a contractually obliged headcount is the same whether
    // one phase is live or four. It starts when the first capacity does.
    const additionalSiteStaff =
      onlineMw > 0 ? Math.max(0, o.additionalSiteStaffUsdPerYear) * escOpex : 0;
    // Ground rent runs from year one, not from COD. A leasehold site is paid for
    // through construction, and those are the years it is hardest to carry.
    const landLease = Math.max(0, o.landLeaseUsdPerYear) * escOpex;
    // Charged on plant, not on the whole funded cost. Land, interest during
    // construction and the arrangement fee are inside cumulativeCapex, and
    // maintaining capitalised interest is not a thing — including them inflated
    // both lines by whatever share financing and land happened to be.
    const maintainable = cumulativeCapex * maintainableShare;
    const maintenance = maintainable * (o.maintenancePctOfCapex / 100);
    const insurance = maintainable * (o.insurancePctOfCapex / 100);
    const water = e.waterUsdPerMwYear * onlineMw * escOpex;
    // tonnes CO2e = MWh x kg/kWh (1000 kWh/MWh cancels 1000 kg/tonne)
    const carbonCost = energyMwh * e.gridIntensityKgPerKwh * e.carbonPriceUsdPerTon;
    // Overhead is charged on earned revenue, never on cost recovery. Nobody runs
    // a sales and admin function in proportion to the tenant's electricity bill,
    // and striking it on the gross figure both overstated the cost and made the
    // whole P&L move with a presentation choice.
    const sgaBase =
      coloRevenue + nonRecurringRevenue + reservationRevenue + rechargeMargin;
    const sga = sgaBase * (o.sgaPctOfRevenue / 100);
    // The management fee takes the same earned base as overhead, and for the
    // same reason: no manager charges a fee for passing on the utility's bill.
    const managementFee = sgaBase * (o.managementFeePctOfRevenue / 100);
    const opexTotal =
      energyInOpex +
      fixedOpex +
      facilitiesManagement +
      security +
      additionalSiteStaff +
      landLease +
      managementFee +
      maintenance +
      insurance +
      water +
      carbonCost +
      sga;
    const ebitda = revenue - opexTotal;

    const depreciation =
      straightLineCharge(shellAdditions, f.shellDepreciationYears, year) +
      straightLineCharge(meAdditions, f.meDepreciationYears, year);

    // Debt: drawn pro-rata with capex, interest capitalised until the final COD,
    // then amortised on equal principal instalments over the tenor — see
    // `scheduledPrincipal` above, which is where that choice is made and argued.
    //
    // This comment said "level annuity" until a backtest went looking for one. It is not
    // an annuity and never has been: `scheduledPrincipal` is the facility divided by the
    // tenor, so the principal is level and the service declines as the balance reduces.
    // Two statements about one quantity, a hundred and sixty lines apart, disagreeing —
    // and the wrong one was the one sitting next to the code that does the work.
    const debtDrawn = gearing * capexThisYear;
    debtBalance += debtDrawn;
    debtFunded += debtDrawn;

    let interest = 0;
    let principal = 0;
    let debtService = 0;
    let refinancingFee = 0;
    if (year > codYear && debtBalance > 0.01 && repaymentYearsLeft > 0) {
      interest = debtBalance * rate;
      principal = Math.min(debtBalance, scheduledPrincipal);
      debtService = interest + principal;
      debtBalance -= principal;

      /**
       * A balance below a dollar is what is left of the subtraction, not a loan.
       *
       * `principal` is `min(balance, scheduled)`, so the final repayment should
       * clear the facility exactly — and in decimal it does. In binary floating
       * point it leaves a residue, 1.49e-8 on the case that exposed this, and
       * that residue is a positive number for every year afterwards. Everything
       * downstream testing `debtBalance > 0` then believes the facility is still
       * outstanding: `scheduledMaturity` reported a loan repaid in year 2 as
       * running to year 29, which moved the covenant window, the loan-life cash
       * test and every ratio drawn from it.
       *
       * Snapped here rather than guarded at each reader, because there is no
       * number of guards that makes a wrong balance right, and the recalculated
       * workbook — which cancels to an exact zero — was the thing that showed
       * the engine carrying one.
       */
      if (debtBalance < MATERIAL_DEBT_USD) debtBalance = 0;
      repaymentYearsLeft -= 1;

      // A mini-perm is drawn short and refinanced until the amortisation profile
      // runs out. The balance carries over untouched; what the refinancing costs
      // is the fee on what is still outstanding.
      if (refiTenor > 0 && debtBalance > 0.01) {
        const yearsRepaid = f.debtTenorYears - repaymentYearsLeft;
        if (yearsRepaid > 0 && yearsRepaid % refiTenor === 0) {
          refinancingFee = debtBalance * (f.refinancingFeePct / 100);
        }
      }
    }

    // Commitment fee accrues on the undrawn balance of the facility while the
    // build is still drawing it down.
    const undrawn = Math.max(0, debtFacility - debtFunded);
    const commitmentFee = year <= codYear ? undrawn * (f.commitmentFeePct / 100) : 0;
    const financingFees = commitmentFee + refinancingFee;

    const ebt = ebitda - depreciation - interest;
    let taxable = ebt;
    if (taxable < 0) {
      lossCarryForward += -taxable;
      taxable = 0;
    } else if (lossCarryForward > 0) {
      const used = Math.min(lossCarryForward, taxable);
      taxable -= used;
      lossCarryForward -= used;
    }
    const tax = taxable * (f.taxRatePct / 100);

    // Receivables track what is invoiced, and a recharge is invoiced whether or
    // not it is presented as revenue — so this one reads the billed figure, not
    // the earned one. Both are independent of the presentation.
    const billedRevenue =
      coloRevenue + nonRecurringRevenue + reservationRevenue + passThroughRevenue;
    const workingCapital = billedRevenue * (k.workingCapitalPctOfRevenue / 100);
    const workingCapitalOutflow = workingCapital - previousWorkingCapital;
    previousWorkingCapital = workingCapital;

    // Reinvestment scales with the asset, not with what it earns. A chiller
    // compressor costs what it costs whether the hall is half let or full, and
    // striking this on revenue made the line collapse through lease-up and move
    // with a presentation choice on the energy recharge. Same base as planned
    // maintenance: deployed plant, with land and financing excluded.
    const sustainingCapex = maintainable * (o.sustainingCapexPctOfCapex / 100);
    const cfads = ebitda - tax - sustainingCapex - workingCapitalOutflow;
    const dscr = debtService > 0 ? cfads / debtService : null;

    const equityInjection = capexThisYear - debtDrawn;
    equityFunded += equityInjection;

    const unleveredTax = Math.max(0, ebitda - depreciation) * (f.taxRatePct / 100);

    periods.push({
      year,
      onlineMw,
      contractedMw,
      billedMw,
      occupancyPct: onlineMw > 0 ? (contractedMw / onlineMw) * 100 : 0,
      capex: capexThisYear,
      cumulativeCapex,
      energyMwh,
      coloRevenue,
      nonRecurringRevenue,
      reservationRevenue,
      passThroughRevenue,
      revenue,
      energyCost: energyInOpex,
      energyCostGross: energyCost,
      energyCostRetained: energyCost - energyCostRecovered,
      fixedOpex,
      facilitiesManagement,
      security,
      additionalSiteStaff,
      landLease,
      managementFee,
      maintenance,
      insurance,
      water,
      carbonCost,
      sga,
      opexTotal,
      ebitda,
      workingCapitalOutflow,
      financingFees,
      ebitdaMarginPct: revenue > 0 ? (ebitda / revenue) * 100 : 0,
      depreciation,
      debtDrawn,
      debtBalance,
      interest,
      principal,
      debtService,
      ebt,
      tax,
      sustainingCapex,
      cfads,
      dscr,
      // Filled by the reserve pass below, once every year's debt service is
      // known: the target is forward-looking, so year n cannot be settled until
      // year n+1 exists.
      dsraTarget: 0,
      dsraBalance: 0,
      dsraMovement: 0,
      dsraDrawn: 0,
      lockupMovement: 0,
      lockupBalance: 0,
      equityInjection,
      // Phases delivered before the final COD generate cash while later phases
      // are still under construction, so operating cash counts in every year.
      // Financing fees are a levered cost: they hit equity, not the project.
      equityCashFlow: -equityInjection + cfads - debtService - financingFees,
      projectCashFlow:
        -capexThisYear + ebitda - unleveredTax - sustainingCapex - workingCapitalOutflow,
    });

    // Place this year's cash on its months. Each line rides the weight that
    // actually drives it — energy on kWh, fixed cost on capacity online, S&GA on
    // revenue — and `allocate` renormalises, so the twelve months sum to the
    // annual figure to the cent no matter what the weights look like.
    const flat = new Array<number>(MONTHS).fill(1);
    const energyW = allocate(1, mEnergy);
    const onlineW = allocate(1, mOnline);
    const revenueW = allocate(1, mColo);

    // Both sides on the presented basis, so the monthly series reconciles to the
    // annual revenue and opex it was built from.
    const aEnergyCost = allocate(energyInOpex, energyW);
    const aCarbon = allocate(carbonCost, energyW);
    const aPassThrough = allocate(energyRevenue, energyW);
    const aFixed = allocate(fixedOpex, onlineW);
    // FM and security ride capacity online for the same reason the staff line
    // does; the management fee rides revenue for the same reason overhead does.
    const aFm = allocate(facilitiesManagement, onlineW);
    const aSecurity = allocate(security, onlineW);
    const aWater = allocate(water, onlineW);
    const aSga = allocate(sga, revenueW);
    const aManagementFee = allocate(managementFee, revenueW);
    // Maintenance and insurance accrue on a capex base that steps at COD, not
    // within the year, so nothing inside the year distinguishes one month from
    // another.
    const aMaintenance = allocate(maintenance, flat);
    const aInsurance = allocate(insurance, flat);
    // A payroll and a ground rent are the same in every month of the year.
    const aExtraStaff = allocate(additionalSiteStaff, flat);
    const aLandLease = allocate(landLease, flat);
    const aReservation = allocate(reservationRevenue, flat);
    const aSustaining = allocate(sustainingCapex, flat);
    const aWorkingCapital = allocate(workingCapitalOutflow, flat);
    // A lender bills quarterly or semi-annually; equal monthly instalments are far
    // closer to that than a single year-end bullet.
    const aDebtService = allocate(debtService, flat);
    const aFees = allocate(financingFees, flat);

    for (let i = 0; i < MONTHS; i += 1) {
      const m = (year - 1) * MONTHS + i;
      const capexMonth = monthlyCapex[m] ?? 0;
      const drawn = gearing * capexMonth;
      // Connection and setup fees are earned on handover, so they land on the
      // month the last phase reaches commercial operation, not spread.
      //
      // Clamped into codYear, and that clamp is load-bearing. The annual series
      // books this in `codYear = ceil(finalCodMonth / 12)`, while month index
      // `finalCodMonth` belongs to year `floor(finalCodMonth / 12) + 1`. Those
      // agree everywhere except when final COD lands exactly on a twelve-month
      // boundary — end of one year and start of the next being the same instant.
      // There they differ by a year, and because this branch only fires while
      // `year === codYear`, the month index was never reached and the revenue
      // disappeared from the monthly series altogether. Not misplaced: gone.
      //
      // That mattered more than a presentation slip, because the returns are
      // struck on the monthly series while the cash flow statement is annual. A
      // case with connection fees showed them in the P&L and left them out of the
      // equity IRR. Found by the fuzz harness at seed 22, where a 36-month build
      // in 7 phases 6 months apart puts final COD at month 72 and lost $17.0M of
      // $25.8bn — small in the total and entirely absent from the return.
      const codMonthIndex = Math.min(finalCodMonth, codYear * MONTHS - 1);
      const nonRecurring = m === codMonthIndex ? nonRecurringRevenue : 0;
      // Cash tax settles after the period it is assessed on. Year end is the
      // earliest defensible month and never front-runs the liability.
      const taxMonth = i === MONTHS - 1 ? tax : 0;
      const taxMonthUnlevered = i === MONTHS - 1 ? unleveredTax : 0;
      const revenueMonth = mColo[i] + nonRecurring + aReservation[i] + aPassThrough[i];
      const opexMonth =
        aEnergyCost[i] + aFixed[i] + aFm[i] + aSecurity[i] + aExtraStaff[i] +
        aLandLease[i] + aManagementFee[i] + aMaintenance[i] + aInsurance[i] +
        aWater[i] + aCarbon[i] + aSga[i];
      const ebitdaMonth = revenueMonth - opexMonth;
      monthly.push({
        month: m,
        date: monthEndIso(closeDate, m),
        capex: capexMonth,
        debtDrawn: drawn,
        revenue: revenueMonth,
        opex: opexMonth,
        tax: taxMonth,
        sustainingCapex: aSustaining[i],
        workingCapitalOutflow: aWorkingCapital[i],
        debtService: aDebtService[i],
        financingFees: aFees[i],
        // Set by the reserve pass, which subtracts it from equity's month.
        dsraMovement: 0,
        // Set by the lock-up pass, which subtracts it from equity's month.
        lockupMovement: 0,
        equityCashFlow:
          -(capexMonth - drawn) + ebitdaMonth - taxMonth - aSustaining[i] -
          aWorkingCapital[i] - aDebtService[i] - aFees[i],
        projectCashFlow:
          -capexMonth + ebitdaMonth - taxMonthUnlevered - aSustaining[i] - aWorkingCapital[i],
        shares: { energy: energyW[i], online: onlineW[i], colo: revenueW[i] },
      });
    }
  }

  // Stabilisation first: a reserve filled out of operating cash is legitimately
  // still filling while the hall is, so "underfunded" only means something once
  // the income is at run-rate.
  const stabilised = findStabilisedYear(periods, t.itLoadMw * targetOccupancy);
  const dsra = applyDebtServiceReserve(
    periods,
    monthly,
    f.dsraMonthsOfDebtService,
    stabilised,
  );
  // After the reserve: the reserve is funded from cash before equity, and the
  // lock-up then holds back what would otherwise have been distributed.
  const lockup = applyDistributionLockup(
    periods,
    monthly,
    f.distributionLockup ? inputs.criteria.lockupDscr : 0,
  );

  // Exit. Proceeds are taxed before debt is repaid, which is the convention a
  // sale-of-asset terminal value follows: the seller pays tax on the disposal and
  // the lender is repaid out of what is left.
  // Entered from the first phase going live; placed here in model years (exit.ts).
  const exitYear = exitModelYear(inputs);
  let terminalValueEbitda = 0;
  /**
   * The WALE-aware breakdown behind the exit, kept so the result can report the yields
   * the valuation actually used rather than only the money it arrived at. Null when the
   * terminal value was entered, where there is no derivation to show.
   */
  let exitValue: ReturnType<typeof exitValuation> | null = null;
  let exitEnterpriseValue = 0;
  let exitTaxPaid = 0;
  let exitEnterpriseValuePostTax = 0;
  let exitEquityValue = 0;
  if (exitYear >= 1) {
    const p = periods[exitYear - 1];
    terminalValueEbitda = p.ebitda;
    // A terminal value that was entered is a fact about the deal — a valuation,
    // a bid, a price already agreed — and the model has no business re-deriving
    // it from a multiple. Everything below is unchanged: the exit is taxed,
    // debt is repaid out of it and the reserve is released, whichever way the
    // figure was arrived at.
    exitValue =
      f.terminalValueBasis === 'entered' ? null : exitValuation(inputs, p.ebitda, exitYear);
    exitEnterpriseValue =
      f.terminalValueBasis === 'entered'
        ? Math.max(0, f.terminalValueUsd)
        : (exitValue?.enterpriseValue ?? 0);
    exitTaxPaid = Math.max(0, exitEnterpriseValue) * (f.exitTaxRatePct / 100);
    exitEnterpriseValuePostTax = exitEnterpriseValue - exitTaxPaid;
    // The reserve is released on repayment and belongs to equity. Selling out of
    // a facility that still has one means that cash comes back, and leaving it
    // out understated the exit by the whole balance.
    // Cash held under the lock-up is equity's too: a sale repays the facility,
    // and with it the lock-up falls away.
    exitEquityValue = exitEnterpriseValuePostTax - p.debtBalance + p.dsraBalance + p.lockupBalance;
  }

  // What the terminal value works out to as a multiple. Reported rather than
  // assumed: an entered value has to be checkable against the earnings it is
  // being paid for, and a negative or zero EBITDA has no meaningful multiple.
  const impliedExitMultiple =
    exitYear >= 1 && terminalValueEbitda > 0 ? exitEnterpriseValue / terminalValueEbitda : null;

  const equityFlows = buildFlows(periods, 'equityCashFlow', exitYear, exitEquityValue);
  const projectFlows = buildFlows(
    periods,
    'projectCashFlow',
    exitYear,
    exitEnterpriseValuePostTax,
  );

  /*
   * The cover is struck over the years the project is actually held.
   *
   * With an exit set, the years after it belong to the buyer: the leases may well have
   * run out by then, and a cover ratio struck on an empty building nobody owns any more
   * was reported as the headline minimum. A hall sold in year ten with leases to year
   * twelve read a minimum DSCR of minus one point three, while the financing criteria,
   * which already bound their cover series at the exit, read one point five on the same
   * case — two answers to one question. Without an exit the whole horizon counts, which
   * is the honest reading of a case that intends to hold through the expiry.
   */
  const projectEndYear = exitYear >= 1 ? exitYear : horizon;
  const held = periods.filter((p) => p.year <= projectEndYear);
  const dscrValues = held
    .map((p) => p.dscr)
    .filter((d): d is number => d !== null && Number.isFinite(d));

  // The cost of the case's own capital structure. Always computed, so the
  // entered rate can be read against it even when the entered rate is in use.
  const waccPct = weightedAverageCostOfCapital(
    f.gearingPct,
    f.interestRatePct,
    f.taxRatePct,
    f.costOfEquityPct,
  );
  // NPV and both levelised measures run on unlevered cash, which is properly
  // discounted at a WACC. Deriving it means a change in gearing moves the
  // discount rate the way it moves the cost of capital in reality — sweeping
  // gearing on the sensitivity grid used to leave the NPV completely still.
  const discountRatePctUsed = f.discountRateBasis === 'wacc' ? waccPct : f.discountRatePct;
  const discount = discountRatePctUsed / 100;

  /**
   * Levelised cost of capacity: every cost the project bears, over every
   * contracted kW-month it delivers, both discounted.
   *
   * The full life, with no credit for the sale. Two earlier attempts to net the
   * exit into it both failed, and the reason is the same each time: the exit is
   * not a cost recovery, it is the sale of the income that comes after the
   * window this measure looks at. Crediting the sale price made the number
   * unbounded — on a case selling for nearly three times its build cost the
   * levelised cost went negative — and crediting unconsumed capex instead made
   * it swing on the discount rate while still moving with the hold period.
   *
   * A levelised cost that changes when the exit multiple changes is not
   * describing the asset, and that is the whole job of the measure. This one is
   * invariant to the exit: the terminal value belongs in the returns, where it
   * already is, quoted four ways.
   */
  const pvOver = (upto: number, amount: (p: PeriodResult) => number): number =>
    periods
      .slice(0, upto)
      .reduce((acc, p, i) => acc + amount(p) / Math.pow(1 + discount, i + 1), 0);

  // Cost the project actually bears. Swapping whatever energy the presentation
  // put in opex for the share the recharge does not recover makes this identical
  // under both bases — a levelised cost that moved with a presentation choice
  // would not be describing the asset.
  const cashCost = (p: PeriodResult) =>
    p.capex + p.opexTotal - p.energyCost + p.energyCostRetained + p.sustainingCapex;

  // Billed, not delivered. Conceded months are real delivery but earn nothing,
  // so loading them into the denominator would understate the rate the paid
  // months have to carry. The concession belongs in the required rate.
  const npvKwMonths = pvOver(periods.length, (p) => p.billedMw * 1000 * MONTHS);
  const npvCost = pvOver(periods.length, cashCost);
  const npvColoRevenue = pvOver(periods.length, (p) => p.coloRevenue);

  // Cash flows with no terminal value: the same series truncated at the exit year
  // but without the sale proceeds. This is the "without TV" convention a lender or
  // an investment committee asks for alongside the headline number.
  const equityFlowsNoTv = buildFlows(periods, 'equityCashFlow', exitYear, 0);
  const projectFlowsNoTv = buildFlows(periods, 'projectCashFlow', exitYear, 0);

  const stabilisedPeriod = periods[stabilised - 1];
  const equityIrrPct = irr(equityFlows);
  const projectIrrPct = irr(projectFlows);
  const equityIrrNoTv = irr(equityFlowsNoTv);
  const projectIrrNoTv = irr(projectFlowsNoTv);
  const equityReturned = equityFlows.reduce((a, v) => a + Math.max(0, v), 0);

  // The same cash, dated. The annual series above books every flow at its year
  // end; this one books it in the month it moves, which is a materially
  // different return through a ten-month build and a lease-up ramp.
  const exitMonthIndex =
    exitYear >= 1 ? Math.min(exitYear * MONTHS - 1, monthly.length - 1) : monthly.length - 1;
  const monthlyOut = monthly.slice(0, exitMonthIndex + 1).map((f) => ({ ...f }));
  const last = monthlyOut[monthlyOut.length - 1];
  if (last && exitYear >= 1) {
    last.equityCashFlow += exitEquityValue;
    last.projectCashFlow += exitEnterpriseValuePostTax;
  }
  const monthlyDates = monthlyOut.map((f) => new Date(`${f.date}T00:00:00Z`));
  const timing = (annualPct: number | null, series: readonly number[]): ReturnTiming => {
    const periodic = irr(series);
    const dated = xirr(series, monthlyDates);
    return {
      annualPct,
      monthlyEffectivePct: periodic === null ? null : effectiveAnnual(periodic) * 100,
      xirrPct: dated === null ? null : dated * 100,
    };
  };

  /*
   * The first wholly vacant year, or null while the book never empties inside the horizon.
   *
   * This used to be "the first annual period after year 1 carrying no contracted
   * capacity", which is not the same question and gave a different answer on most cases:
   * during a construction period longer than a year nothing is contracted yet, so it
   * returned year 2 — before a single lease had been signed — and `lease-term-vs-exit`
   * printed "capacity rolls off in model year 2" for a building that was not yet built.
   * Measured across 1,801 generated cases with a lease, it disagreed with the real expiry
   * on 918 of them. The shipped Dubai default has a 22-month build and so escaped it by
   * one month, which is why it survived.
   *
   * Now derived from the lease dates themselves, in one place, so this, the check that
   * reports it and the advice that warns about it cannot give three different years.
   */
  const leaseExpiry = (() => {
    const dates = leaseExpiryDates(inputs);
    if (dates === null) return null;
    // A year is wholly vacant once it begins after the last lease has ended.
    const firstVacant = Math.ceil(dates.lastYear + 1);
    return firstVacant <= t.horizonYears ? firstVacant : null;
  })();

  return {
    exitModelYear: exitYear,
    architecture,
    // Solved once here, against the architecture this run derived, so the rubric and the
    // checks read the same bill the capex did.
    boq: solveBoq(inputs, architecture, inputs.boq),
    capex,
    periods,
    monthly: monthlyOut,
    monthlyToHorizon: monthly,
    waccPct,
    discountRatePctUsed,
    peakDsraBalance: dsra.peak,
    dsraAlwaysFunded: dsra.alwaysFunded,
    dsraDrawYears: dsra.drawYears,
    lockupYears: lockup.lockedYears,
    equityReturnTiming: timing(
      equityIrrPct === null ? null : equityIrrPct * 100,
      monthlyOut.map((f) => f.equityCashFlow),
    ),
    projectReturnTiming: timing(
      projectIrrPct === null ? null : projectIrrPct * 100,
      monthlyOut.map((f) => f.projectCashFlow),
    ),
    equityFunded,
    debtFunded,
    stabilisedYear: stabilised,
    stabilisedTargetMw: t.itLoadMw * targetOccupancy,
    stabilisedRevenue: stabilisedPeriod?.revenue ?? 0,
    stabilisedEbitda: stabilisedPeriod?.ebitda ?? 0,
    stabilisedEbitdaMarginPct: stabilisedPeriod?.ebitdaMarginPct ?? 0,
    developmentYieldPct:
      capex.total > 0 ? ((stabilisedPeriod?.ebitda ?? 0) / capex.total) * 100 : 0,
    buildMultiple:
      stabilisedPeriod && stabilisedPeriod.ebitda > 0 ? capex.total / stabilisedPeriod.ebitda : null,
    projectIrrWithTvPct: projectIrrPct === null ? null : projectIrrPct * 100,
    projectIrrNoTvPct: projectIrrNoTv === null ? null : projectIrrNoTv * 100,
    equityIrrWithTvPct: equityIrrPct === null ? null : equityIrrPct * 100,
    equityIrrNoTvPct: equityIrrNoTv === null ? null : equityIrrNoTv * 100,
    /*
     * Null when there is nothing to value, which is not the same as a value of nothing.
     *
     * A blank case returned 0 here while every return beside it returned null, so a case
     * with no load, no priced BOQ and no revenue presented a valuation. Gated on whether
     * any cash flow exists rather than on whether the answer comes out at zero: an NPV of
     * zero on a real case is a result and must still print, and conflating the two would
     * hide a genuine break-even behind the same null as an empty form.
     *
     * NOT COVERED BY A TEST, and worth knowing which part. A mutation that gates on the
     * answer instead — `npv(...) !== 0` — passes every test here, because telling the two
     * apart needs a priced case whose NPV lands on exactly 0.0, and nothing in this engine
     * produces one without contrivance at the magnitudes it works in. The mutant is
     * practically equivalent and the distinction is still real, so the condition is written
     * the way that is correct rather than the way that happens to be indistinguishable.
     */
    projectNpv: projectFlows.slice(1).some((flow) => flow !== 0)
      ? npv(discount, [0, ...projectFlows.slice(1)])
      : null,
    minDscr: dscrValues.length ? Math.min(...dscrValues) : null,
    minDscrStabilised: (() => {
      const settled = held
        .filter((p) => p.debtService > 0 && p.year >= stabilised)
        .map((p) => p.dscr)
        .filter((d): d is number => d !== null && Number.isFinite(d));
      return settled.length ? Math.min(...settled) : null;
    })(),
    hasDebtService: periods.some((p) => p.debtService > 0),
    avgDscr: dscrValues.length
      ? dscrValues.reduce((a, b) => a + b, 0) / dscrValues.length
      : null,
    // Interest cover and leverage are the two ratios a credit committee reads
    // beside DSCR: one asks whether the coupon is affordable, the other how much
    // debt sits on the contracted earnings.
    minInterestCover: (() => {
      const covers = periods
        .filter((p) => p.interest > 0)
        .map((p) => p.cfads / p.interest);
      return covers.length ? Math.min(...covers) : null;
    })(),
    /**
     * Peak gross debt over **stabilised** EBITDA, which is what the criterion
     * this feeds is documented to be.
     *
     * It used to be the maximum of each year's own debt-to-EBITDA, which is a
     * different and more punitive measure: it picks whichever operating year
     * combined the most debt with the least earnings, so a facility still
     * leasing up reports leverage it never actually carries at run rate. The
     * covenant `maxDebtToEbitda` describes itself as a ceiling on peak gross
     * debt over stabilised contracted EBITDA, and the workbook computed exactly
     * that, so the engine was the side disagreeing with both.
     *
     * Found by recalculating the workbook: 0.79x against the sheet's 0.59x on
     * the same case.
     *
     * The peak is taken over **every** period, not only from COD. It was
     * restricted to operating years, which excluded the construction drawdown —
     * the point at which a project facility is by definition at its largest. On
     * a case where the whole facility was drawn and repaid before COD that
     * restriction found no debt at all and reported `n/a`, while the workbook
     * reported 45.19x against a 7.00x ceiling. A measure that returns "not
     * applicable" for a case carrying forty-five times its earnings in debt is
     * not conservative, it is silent, and the two sides disagreed about whether
     * the case breached at all.
     */
    peakDebtToEbitda: (() => {
      const peak = Math.max(0, ...periods.map((p) => p.debtBalance));
      const stabilisedEbitda = periods[Math.max(0, stabilised - 1)]?.ebitda ?? 0;
      return stabilisedEbitda > 0 ? peak / stabilisedEbitda : null;
    })(),
    effectivePriceUsdPerKwMonth: effectivePrice,
    // Revenue yield: contracted annual rent over total funded cost. Distinct
    // from the development yield below, which is the same denominator against
    // EBITDA and therefore lower by the operating margin.
    effectivePue,
    // The same facility with the economisers disabled: chillers on compressors
    // for all 8,760 hours. The gap to the modelled figure is the free cooling.
    annualEnergyNoFreeCoolingMwh:
      effectivePue > 0
        ? architecture.annualEnergyMwh * (architecture.thermal.pueNoEconomiser / effectivePue)
        : architecture.annualEnergyMwh,
    yieldOnCostPct: yieldOnCostPct(inputs, effectivePrice ?? 0, capex.total),
    yieldOnBilledRentPct: yieldOnBilledRentPct(inputs, effectivePrice ?? 0, capex.total),
    // The same year and the same denominator as the yield on cost, so the two
    // are directly comparable. The stabilised figure below is a later year and
    // carries escalation, which is why it reads higher.
    developmentYieldFirstYearPct: (() => {
      const first = periods.find((p) => p.year > codYear && p.coloRevenue > 0);
      if (!first || capex.total <= 0) return 0;
      const deEscalated =
        first.ebitda / Math.pow(1 + k.priceEscalationPct / 100, Math.max(0, first.year - 1));
      return (deEscalated / capex.total) * 100;
    })(),
    equityPaybackYears: paybackYears(equityFlows),
    equityMoic: equityFunded > 0 ? equityReturned / equityFunded : null,
    terminalValueEbitda,
    impliedExitMultiple,
    exitContractedYieldPct: exitValue?.contractedYieldPct ?? null,
    exitReversionaryYieldPct: exitValue?.reversionaryYieldPct ?? null,
    exitWaleYears: exitValue?.waleYears ?? null,
    exitEnterpriseValue,
    exitTaxPaid,
    exitEnterpriseValuePostTax,
    exitEquityValue,
    leaseExpiryYear: leaseExpiry,
    levelisedCostUsdPerKwMonth: npvKwMonths > 0 ? npvCost / npvKwMonths : 0,
    levelisedRevenueUsdPerKwMonth: npvKwMonths > 0 ? npvColoRevenue / npvKwMonths : 0,
    // The delivered cost of a kWh, which is a physical fact about the site and
    // has nothing to do with who ends up paying for it. Reads the gross bill so
    // it does not collapse to zero the moment the recharge is shown net.
    /*
     * Null, not zero, when there is no tariff to blend.
     *
     * This one is a leaf — seven consumers — so it carries the absence properly rather
     * than being papered over at each display. A delivered cost per kWh on a case whose
     * power price nobody entered does not exist, and 0.000 claimed it did.
     */
    blendedEnergyCostUsdPerKwh:
      e.tariffUsdPerKwh === null
        ? null
        : stabilisedPeriod && stabilisedPeriod.energyMwh > 0
          ? stabilisedPeriod.energyCostGross / (stabilisedPeriod.energyMwh * 1000)
          : 0,
    unpriced: unpricedLines(inputs, capex.costFromBill),
  };
}

/**
 * Which inputs are absent, and what their absence costs the reader.
 *
 * One definition. The cockpit and the voice console each tested the tariff themselves for
 * a while, which is two copies of one decision and exactly the defect that has bitten this
 * repository most — so both now read this. The workbook reads it too, which is the
 * surface that matters most: a figure on screen can be questioned, a figure in a
 * spreadsheet somebody has emailed onward cannot.
 */
function unpricedLines(inputs: ModelInputs, boqDrivesCost: boolean): UnpricedLine[] {
  const lines: UnpricedLine[] = [];

  /*
   * The cost rates, but only when the rates are the instrument actually in use.
   *
   * `boqDrivesCost` is the engine's own test and it is stricter than the chosen basis: a
   * case set to `boq` whose bill is incomplete or unpriced falls back to the rates, so the
   * rates are load-bearing there too. Reading `costBasis === 'rates'` instead would have
   * stayed silent on exactly the case that needs the warning most — a bill half filled in
   * and the cost quietly coming from rates nobody set.
   */
  if (!boqDrivesCost) {
    const rates: Array<[keyof typeof inputs.cost, string]> = [
      ['shellUsdPerMw', 'Shell and civil rate'],
      ['electricalUsdPerMw', 'Electrical plant rate'],
      ['mechanicalUsdPerMw', 'Mechanical plant rate'],
      ['fitOutUsdPerMw', 'Fit-out and commissioning rate'],
    ];
    const absent = rates.filter(([key]) => inputs.cost[key] === null);
    for (const [key, label] of absent) {
      lines.push({
        input: `cost.${key}`,
        label,
        stage: stageRefForUnpriced('cost'),
        consequence:
          'This discipline contributes nothing to the funded cost, so the capital ' +
          'expenditure, the interest during construction, the gearing sized against it and ' +
          'every return above are all struck on a build that is missing part of itself.',
      });
    }
  }

  /*
   * The contract rate, but only in price mode.
   *
   * In yield mode the rate is the answer rather than an input — it is solved from the
   * target and the funded cost, and the entered field is deliberately ignored. Flagging it
   * there would report a perfectly good case as unpriced, which is the mistake
   * `adviseInputs` already records having made once.
   */
  if (inputs.commercial.pricingMode === 'price' && inputs.commercial.priceUsdPerKwMonth === null) {
    lines.push({
      input: 'commercial.priceUsdPerKwMonth',
      label: 'Contract price',
      stage: stageRefForUnpriced('assumptions'),
      consequence:
        'With no contract rate there is no revenue, so the margin, the cover ratios, every ' +
        'return and the whole sensitivity grid are measuring a hall that earns nothing.',
    });
  }

  if (inputs.energy.tariffUsdPerKwh === null) {
    lines.push({
      input: 'energy.tariffUsdPerKwh',
      label: 'Delivered power tariff',
      stage: stageRefForUnpriced('assumptions'),
      consequence:
        'Energy is the largest operating cost in this model and it is priced at nothing, ' +
        'so EBITDA, every cover ratio and every return above are overstated by the whole ' +
        'energy line. They are not wrong arithmetic; they are answers to a question nobody ' +
        'has asked yet.',
    });
  }
  return lines;
}

/**
 * Where an input is entered, as the rail prints it.
 *
 * Written out rather than imported from `src/state.ts`, because the engine does not depend
 * on the app's navigation and should not start: a finance engine that cannot be used
 * without a stage rail is a worse engine.
 */
function stageRefForUnpriced(stage: 'assumptions' | 'cost'): string {
  return stage === 'assumptions' ? '06 Assumptions' : '04 Cost basis';
}

/**
 * The distribution lock-up, run as a pass after the reserve.
 *
 * Every project financing carries one: when cover falls below the lock-up ratio
 * (above the default covenant, below the sizing cover) the borrower may keep
 * servicing debt but may not pay equity. It is not a default; it holds cash in
 * the project until cover recovers. Reporting the lock-up without trapping the
 * cash paid equity in exactly the years a lender would have stopped it, and so
 * overstated the equity return of every case that dipped below it.
 *
 * Tested on the year's own cover, as a historical DSCR test is. In a locked
 * year a positive distribution is held; equity injections are not affected. The
 * first year the test passes again releases everything held, and the final
 * modelled year releases what is left — the facility is repaid or the asset is
 * sold, and either way the lock-up ends. A sale earlier than that releases it
 * through the exit (see the exit block). The month split follows the reserve:
 * even across the year.
 */
function applyDistributionLockup(
  periods: PeriodResult[],
  monthly: MonthlyFlow[],
  lockupDscr: number,
): { lockedYears: number[] } {
  const lockedYears: number[] = [];
  if (!(lockupDscr > 0)) return { lockedYears };
  let balance = 0;
  for (let i = 0; i < periods.length; i += 1) {
    const p = periods[i];
    const last = i === periods.length - 1;
    const locked = !last && p.debtService > 0 && p.dscr !== null && p.dscr < lockupDscr;
    const trapped = locked ? Math.max(0, p.equityCashFlow) : 0;
    const released = locked ? 0 : balance;
    const movement = trapped - released;
    if (locked) lockedYears.push(p.year);
    balance += movement;
    p.lockupMovement = movement;
    p.lockupBalance = balance;
    p.equityCashFlow -= movement;
    const perMonth = movement / MONTHS;
    for (let m = i * MONTHS; m < (i + 1) * MONTHS && m < monthly.length; m += 1) {
      monthly[m].lockupMovement = perMonth;
      monthly[m].equityCashFlow -= perMonth;
    }
  }
  return { lockedYears };
}

/**
 * The debt service reserve account, run as a pass over completed periods.
 *
 * Lenders on a project financing commonly require a cash reserve equal to six or
 * twelve months of forward-looking debt service, filled before equity is paid
 * anything — which is why the first revenue a project earns goes to the account
 * rather than to the sponsor. It is drawn when a period cannot cover its own debt
 * service, and released as the target falls away with the amortising balance.
 *
 * It runs after the main loop because the target is *forward*-looking: year n's
 * requirement is a share of year n+1's debt service, so no year can be settled
 * until the whole schedule exists.
 *
 * Its place in the waterfall is what keeps it honest. It sits below CFADS and
 * above distributions, so it never touches DSCR — a reserve is protection
 * against a bad year, not evidence of a good one — and it never touches the
 * project cash flow, because trapping cash is a financing arrangement rather
 * than an economic cost. It reaches equity, and only equity.
 */
function applyDebtServiceReserve(
  periods: PeriodResult[],
  monthly: MonthlyFlow[],
  monthsRequired: number,
  stabilisedYear: number,
): { peak: number; alwaysFunded: boolean; drawYears: number[]; closingBalance: number } {
  const months = Math.max(0, monthsRequired);
  const drawYears: number[] = [];
  let peak = 0;
  let alwaysFunded = true;
  let balance = 0;

  if (months <= 0) return { peak, alwaysFunded, drawYears, closingBalance: 0 };

  for (let i = 0; i < periods.length; i += 1) {
    const p = periods[i];
    // Forward-looking: what the lender wants held against the next period's
    // service. After the final repayment the target is zero and the account
    // empties back to equity.
    const target = ((periods[i + 1]?.debtService ?? 0) * months) / MONTHS;

    // A period that cannot service its own debt draws on the reserve first —
    // that is the entire reason the account exists.
    const cashAfterDebtService = p.cfads - p.debtService;
    const drawn = cashAfterDebtService < 0 ? Math.min(balance, -cashAfterDebtService) : 0;
    balance -= drawn;
    if (drawn > 0) drawYears.push(p.year);

    // Top up out of what is left, never beyond it: a reserve cannot be funded
    // with cash the project does not have, and pretending otherwise would hide
    // exactly the condition precedent a lender is testing for.
    const shortOfTarget = Math.max(0, target - balance);
    const deposit = Math.min(shortOfTarget, Math.max(0, cashAfterDebtService));
    // Only a shortfall at run-rate is a shortfall. A reserve fed by operating
    // cash fills as the hall does, so calling the ramp underfunded would be the
    // same mistake as reading DSCR inside the lease-up.
    if (p.year >= stabilisedYear && shortOfTarget - deposit > 0.01) alwaysFunded = false;
    balance += deposit;

    // Anything above the target is no longer trapped.
    const release = Math.max(0, balance - target);
    balance -= release;

    const movement = deposit - release - drawn;
    p.dsraTarget = target;
    p.dsraBalance = balance;
    p.dsraMovement = movement;
    p.dsraDrawn = drawn;
    p.equityCashFlow -= movement;
    peak = Math.max(peak, balance);

    // Spread the year's movement evenly across its months. The deposit is really
    // made as cash arrives, but nothing inside the year distinguishes one month
    // from another here, and an even split keeps the twelve summing to the year.
    const perMonth = movement / MONTHS;
    for (let m = i * MONTHS; m < (i + 1) * MONTHS && m < monthly.length; m += 1) {
      monthly[m].dsraMovement = perMonth;
      monthly[m].equityCashFlow -= perMonth;
    }
  }

  return { peak, alwaysFunded, drawYears, closingBalance: balance };
}

/**
 * Split `total` across twelve months in proportion to `weights`, preserving the
 * total exactly. A weight vector that sums to zero — no capacity online, no
 * revenue, no energy drawn — falls back to an even split rather than losing the
 * money, which is what a bare `w / sum` would do.
 */
function allocate(total: number, weights: readonly number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!(Math.abs(sum) > 1e-12)) return new Array<number>(MONTHS).fill(total / MONTHS);
  return Array.from({ length: MONTHS }, (_, i) => (total * (weights[i] ?? 0)) / sum);
}

/** Contract closing as a date, tolerating a missing or unparseable input. */
function parseStartDate(value: string | undefined): Date {
  const parsed = value ? new Date(`${value}T00:00:00Z`) : new Date(NaN);
  if (Number.isFinite(parsed.getTime())) return parsed;
  // A model saved before dates existed still has to produce an XIRR, and any
  // fixed epoch gives the same answer as any other — XIRR reads intervals, not
  // absolute dates. January of the current year keeps the sheet readable.
  return new Date(Date.UTC(new Date().getUTCFullYear(), 0, 1));
}

/** Last day of the month `offset` months after `start`, ISO `YYYY-MM-DD`. */
function monthEndIso(start: Date, offset: number): string {
  // Day 0 of the following month is the last day of this one, and it carries the
  // real day count — 28, 29, 30 or 31 — which is the whole point of XIRR.
  const d = new Date(
    Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + offset + 1, 0),
  );
  return d.toISOString().slice(0, 10);
}

function sumRange(values: readonly number[], from: number, to: number): number {
  let total = 0;
  for (let i = from; i < to; i += 1) total += values[i] ?? 0;
  return total;
}

/** Cash-flow vector indexed by year, with index 0 reserved for contract closing. */
function buildFlows(
  periods: readonly PeriodResult[],
  key: 'equityCashFlow' | 'projectCashFlow',
  exitYear: number,
  exitValue: number,
): number[] {
  const flows = [0, ...periods.map((p) => p[key])];
  if (exitYear >= 1 && exitYear < flows.length) {
    flows[exitYear] += exitValue;
    return flows.slice(0, exitYear + 1);
  }
  return flows;
}

/**
 * The first year the income is at run-rate.
 *
 * Keyed on billed capacity rather than contracted. Under a rent-free
 * concession the hall is fully committed from handover while earning nothing,
 * so keying on contracted capacity called the first free-rent year
 * "stabilised" and measured the run-rate revenue, EBITDA and development yield
 * in a year with no revenue at all.
 */
function findStabilisedYear(periods: readonly PeriodResult[], targetMw: number): number {
  const threshold = targetMw * 0.985;
  const found = periods.find((p) => p.billedMw >= threshold);
  return found ? found.year : periods.length;
}
