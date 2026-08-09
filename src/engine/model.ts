import { deriveArchitecture } from './architecture';
import { withDerivedLoad } from './defaults';
import {
  clamp,
  irr,
  npv,
  paybackYears,
  straightLineCharge,
} from './finance';
import { priceForYieldOnCost, yieldOnCostPct } from './pricing';
import type {
  CapexBreakdown,
  ModelInputs,
  ModelResults,
  PeriodResult,
} from './types';

const MONTHS = 12;

const HOURS_PER_MONTH = 8760 / 12;

/**
 * Total funded cost. Interest during construction and the arrangement fee both
 * depend on the debt quantum, which depends on total funded cost, so the three
 * are resolved by fixed-point iteration rather than left circular.
 */
export function buildCapex(rawInputs: ModelInputs): CapexBreakdown {
  const inputs = withDerivedLoad(rawInputs);
  const { technical: t, cost: c, finance: f } = inputs;
  const idx = c.regionalCostIndex;
  const mw = t.itLoadMw;

  const shell = c.shellUsdPerMw * mw * idx;
  const electrical = c.electricalUsdPerMw * mw * idx;
  const mechanical = c.mechanicalUsdPerMw * mw * idx;
  const fitOut = c.fitOutUsdPerMw * mw * idx;
  const directTotal = shell + electrical + mechanical + fitOut;
  const softCost = directTotal * (c.softCostPct / 100);
  const contingency = (directTotal + softCost) * (c.contingencyPct / 100);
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
  const gearing = f.gearingPct / 100;
  const feeRate = f.arrangementFeePct / 100;

  let total = baseCost;
  // An open-book capex build-up usually already carries financing costs inside
  // its soft costs. Adding interest during construction on top of that counts it
  // twice, so the flag suppresses it rather than leaving the user to net it off.
  const idcRate = c.capexIncludesFinancingCosts ? 0 : rate;
  let idc = 0;
  let fee = 0;
  for (let i = 0; i < 25; i += 1) {
    const debt = gearing * total;
    fee = debt * feeRate;
    idc = debt * idcRate * avgOutstandingYears;
    const next = baseCost + idc + fee;
    if (Math.abs(next - total) < 1) {
      total = next;
      break;
    }
    total = next;
  }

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
  const monthly = perPhase / months;
  for (let p = 0; p < t.phases; p += 1) {
    const start = p * t.phaseSpacingMonths;
    for (let m = 0; m < months; m += 1) {
      profile[start + m] = (profile[start + m] ?? 0) + monthly;
    }
  }
  return profile;
}

export function runModel(rawInputs: ModelInputs): ModelResults {
  const inputs = withDerivedLoad(rawInputs);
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
  // Which PUE the energy line runs on. The loop-derived figure already carries
  // the ASHRAE free-cooling hours for the site, so choosing it is what makes a
  // cold-climate case cost less to run than a Gulf one at the same design PUE.
  const effectivePue =
    t.energyBasis === 'loops' ? architecture.thermal.indicativePue : t.pue;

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

  for (let year = 1; year <= horizon; year += 1) {
    const escPrice = Math.pow(1 + k.priceEscalationPct / 100, year - 1);
    const escTariff = Math.pow(1 + e.tariffEscalationPct / 100, year - 1);
    const escOpex = Math.pow(1 + o.opexEscalationPct / 100, year - 1);

    let onlineMwMonths = 0;
    let contractedMwMonths = 0;
    let billedMwMonths = 0;
    let coloRevenue = 0;
    let energyMwh = 0;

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
      coloRevenue += billedMw * 1000 * effectivePrice * escPrice;
      energyMwh += contractedMw * utilisation * effectivePue * HOURS_PER_MONTH;
    }

    const onlineMw = onlineMwMonths / MONTHS;
    const contractedMw = contractedMwMonths / MONTHS;
    const billedMw = billedMwMonths / MONTHS;
    const capexThisYear = sumRange(monthlyCapex, (year - 1) * MONTHS, year * MONTHS);
    cumulativeCapex += capexThisYear;

    const energyCost = energyMwh * 1000 * e.tariffUsdPerKwh * escTariff;
    const passThroughRevenue = energyCost * (k.powerPassThroughPct / 100);
    // Recognised once, in the year the last phase reaches commercial operation.
    const nonRecurringRevenue = year === codYear ? Math.max(0, k.nonRecurringRevenueUsd) : 0;
    // Capacity held but not yet occupied still earns. Runs from year one until
    // the last phase reaches commercial operation.
    const reservationRevenue =
      year < codYear ? Math.max(0, k.reservationRevenueUsdPerYear) : 0;
    const revenue =
      coloRevenue + nonRecurringRevenue + reservationRevenue + passThroughRevenue;

    const fixedOpex = o.fixedOpexUsdPerMwYear * onlineMw * escOpex;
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
    const sga = revenue * (o.sgaPctOfRevenue / 100);
    const opexTotal =
      energyCost + fixedOpex + maintenance + insurance + water + carbonCost + sga;
    const ebitda = revenue - opexTotal;

    const depreciation =
      straightLineCharge(shellAdditions, f.shellDepreciationYears, year) +
      straightLineCharge(meAdditions, f.meDepreciationYears, year);

    // Debt: drawn pro-rata with capex, interest capitalised until the final COD,
    // then amortised as a level annuity over the tenor.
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

    const workingCapital = revenue * (k.workingCapitalPctOfRevenue / 100);
    const workingCapitalOutflow = workingCapital - previousWorkingCapital;
    previousWorkingCapital = workingCapital;

    const sustainingCapex = revenue * (o.sustainingCapexPctOfRevenue / 100);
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
      energyCost,
      fixedOpex,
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
      equityInjection,
      // Phases delivered before the final COD generate cash while later phases
      // are still under construction, so operating cash counts in every year.
      // Financing fees are a levered cost: they hit equity, not the project.
      equityCashFlow: -equityInjection + cfads - debtService - financingFees,
      projectCashFlow:
        -capexThisYear + ebitda - unleveredTax - sustainingCapex - workingCapitalOutflow,
    });
  }

  // Exit. Proceeds are taxed before debt is repaid, which is the convention a
  // sale-of-asset terminal value follows: the seller pays tax on the disposal and
  // the lender is repaid out of what is left.
  const exitYear = clamp(Math.round(f.exitYear), 0, horizon);
  let terminalValueEbitda = 0;
  let exitEnterpriseValue = 0;
  let exitTaxPaid = 0;
  let exitEnterpriseValuePostTax = 0;
  let exitEquityValue = 0;
  if (exitYear >= 1) {
    const p = periods[exitYear - 1];
    terminalValueEbitda = p.ebitda;
    exitEnterpriseValue = p.ebitda * f.exitEbitdaMultiple;
    exitTaxPaid = Math.max(0, exitEnterpriseValue) * (f.exitTaxRatePct / 100);
    exitEnterpriseValuePostTax = exitEnterpriseValue - exitTaxPaid;
    exitEquityValue = exitEnterpriseValuePostTax - p.debtBalance;
  }

  const stabilised = findStabilisedYear(periods, t.itLoadMw * targetOccupancy);
  const equityFlows = buildFlows(periods, 'equityCashFlow', exitYear, exitEquityValue);
  const projectFlows = buildFlows(
    periods,
    'projectCashFlow',
    exitYear,
    exitEnterpriseValuePostTax,
  );

  const dscrValues = periods
    .map((p) => p.dscr)
    .filter((d): d is number => d !== null && Number.isFinite(d));

  const discount = f.discountRatePct / 100;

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

  const cashCost = (p: PeriodResult) =>
    p.capex + p.opexTotal - p.passThroughRevenue + p.sustainingCapex;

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

  const leaseExpiry =
    k.leaseTermYears > 0
      ? (periods.find((p) => p.year > 1 && p.contractedMw < 1e-9)?.year ?? null)
      : null;

  return {
    architecture,
    capex,
    periods,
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
    projectNpv: npv(discount, [0, ...projectFlows.slice(1)]),
    minDscr: dscrValues.length ? Math.min(...dscrValues) : null,
    minDscrStabilised: (() => {
      const settled = periods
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
    peakDebtToEbitda: (() => {
      const levered = periods
        .filter((p) => p.debtBalance > 0 && p.ebitda > 0 && p.year >= codYear)
        .map((p) => p.debtBalance / p.ebitda);
      return levered.length ? Math.max(...levered) : null;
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
    yieldOnCostPct: yieldOnCostPct(inputs, effectivePrice, capex.total),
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
    exitEnterpriseValue,
    exitTaxPaid,
    exitEnterpriseValuePostTax,
    exitEquityValue,
    leaseExpiryYear: leaseExpiry,
    levelisedCostUsdPerKwMonth: npvKwMonths > 0 ? npvCost / npvKwMonths : 0,
    levelisedRevenueUsdPerKwMonth: npvKwMonths > 0 ? npvColoRevenue / npvKwMonths : 0,
    blendedEnergyCostUsdPerKwh:
      stabilisedPeriod && stabilisedPeriod.energyMwh > 0
        ? stabilisedPeriod.energyCost / (stabilisedPeriod.energyMwh * 1000)
        : 0,
  };
}

function sumRange(values: readonly number[], from: number, to: number): number {
  let total = 0;
  for (let i = from; i < to; i += 1) total += values[i] ?? 0;
  return total;
}

/** Cash-flow vector indexed by year, with index 0 reserved for financial close. */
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
