/**
 * The name and unit each input shows in the case grid.
 *
 * The extractor's field hints already name the fifty-one fields a document can settle;
 * the rest are named here, in the words the stage forms use for them, so a row in the
 * grid reads the same as the field on its stage. A field with no name here shows its raw
 * key, which the test forbids: a new input arrives with a name or the suite fails.
 */
import { FIELD_HINTS } from '../agent/fieldHints.js';

interface FieldLabel {
  label: string;
  unit: string;
}

const EXTRA: Readonly<Record<string, FieldLabel>> = Object.freeze({
  'technical.projectName': { label: 'Project name', unit: '' },
  'technical.region': { label: 'Region', unit: '' },
  'technical.dlcLoadKw': { label: 'DLC racks — total load', unit: 'kW' },
  'technical.airLoadKw': { label: 'Air-cooled racks — total load', unit: 'kW' },
  'technical.liquidCapacityPct': { label: 'Liquid cooling capacity', unit: '% of IT cooling' },
  'technical.airCapacityPct': { label: 'Air cooling capacity', unit: '% of IT cooling' },
  'technical.electricalRoomsOnCentralPlant': { label: 'Electrical rooms rejected by central plant', unit: 'yes or no' },
  'technical.energyBasis': { label: 'Energy basis', unit: 'entered or loops' },
  'technical.coolingType': { label: 'Cooling technology', unit: '' },
  'technical.designDryBulbC': { label: 'Design ambient dry-bulb', unit: '°C' },
  'technical.tcsSupplyTempC': { label: 'TCS supply to cold plates', unit: '°C' },
  'technical.tcsReturnTempC': { label: 'TCS return from cold plates', unit: '°C' },
  'technical.fwsLiquidSupplyTempC': { label: 'FWS supply to CDU', unit: '°C' },
  'technical.fwsLiquidReturnTempC': { label: 'FWS return from CDU', unit: '°C' },
  'technical.fwsAirSupplyTempC': { label: 'FWS supply to CRAHs', unit: '°C' },
  'technical.fwsAirReturnTempC': { label: 'FWS return from CRAHs', unit: '°C' },
  'technical.rackPressureBand': { label: 'Rack pressure band', unit: '' },
  'technical.rackPressureDropKpa': { label: 'Rack pressure drop', unit: 'kPa' },
  'technical.cduPressureBand': { label: 'CDU pressure band', unit: '' },
  'technical.cduPressureDropKpa': { label: 'CDU pressure drop', unit: 'kPa' },
  'technical.tcsLoopPressureBand': { label: 'TCS loop pressure band', unit: '' },
  'technical.tcsLoopPressureDropKpa': { label: 'TCS loop pressure drop', unit: 'kPa' },
  'technical.pumpEfficiencyPct': { label: 'Pump efficiency', unit: '%' },
  'technical.cduCapacityKw': { label: 'CDU capacity', unit: 'kW per unit' },
  'technical.itUtilisationPct': { label: 'Average IT utilisation', unit: '%' },
  'technical.horizonYears': { label: 'Model horizon', unit: 'years' },
  'cost.costBasis': { label: 'Cost basis', unit: 'rates or boq' },
  'cost.capexIncludesFinancingCosts': { label: 'Capex includes financing costs', unit: 'yes or no' },
  'commercial.pricingMode': { label: 'Price basis', unit: '' },
  'commercial.leaseUpMode': { label: 'Lease-up basis', unit: '' },
  'commercial.targetYieldOnCostPct': { label: 'Target yield on cost', unit: '%' },
  'commercial.nonRecurringRevenueUsd': { label: 'Non-recurring revenue', unit: 'USD' },
  'commercial.reservationRevenueUsdPerYear': { label: 'Reservation revenue', unit: 'USD per year' },
  'commercial.workingCapitalPctOfRevenue': { label: 'Working capital', unit: '% of revenue' },
  'commercial.churnPct': { label: 'Churn', unit: '% per year' },
  'commercial.powerPassThroughPct': { label: 'Energy recharge', unit: '% of energy cost' },
  'commercial.energyRecharge': { label: 'Recharge shown as', unit: 'net or gross' },
  'energy.gridIntensityKgPerKwh': { label: 'Grid carbon intensity', unit: 'kg CO₂ per kWh' },
  'energy.carbonPriceUsdPerTon': { label: 'Carbon price', unit: 'USD per tonne' },
  'opex.additionalSiteStaffUsdPerYear': { label: 'Additional site staff', unit: 'USD per year' },
  'opex.managementFeePctOfRevenue': { label: 'Management fee', unit: '% of revenue' },
  'opex.sgaPctOfRevenue': { label: 'Corporate overhead', unit: '% of revenue' },
  'opex.sustainingCapexPctOfCapex': { label: 'Sustaining capex', unit: '% of capex per year' },
  'opex.opexEscalationPct': { label: 'Operating cost escalation', unit: '% per year' },
  'finance.refinancingTenorYears': { label: 'Refinancing tenor', unit: 'years' },
  'finance.refinancingFeePct': { label: 'Refinancing fee', unit: '% of facility' },
  'finance.distributionLockup': { label: 'Distribution lock-up', unit: 'yes or no' },
  'finance.shellDepreciationYears': { label: 'Shell depreciation life', unit: 'years' },
  'finance.meDepreciationYears': { label: 'M&E depreciation life', unit: 'years' },
  'finance.discountRateBasis': { label: 'Discount rate basis', unit: 'wacc or entered' },
  'finance.coverDenominator': { label: 'Cover ratio denominator', unit: '' },
  'finance.discountRatePct': { label: 'Discount rate', unit: '% per year' },
  'finance.exitYear': { label: 'Exit year', unit: 'years from first go-live' },
  'finance.terminalValueBasis': { label: 'Terminal value basis', unit: '' },
  'finance.exitEbitdaMultiple': { label: 'Exit EBITDA multiple', unit: '×' },
  'finance.terminalValueUsd': { label: 'Terminal value', unit: 'USD' },
  'finance.exitTaxRatePct': { label: 'Tax on exit proceeds', unit: '%' },
  'finance.preferredReturnPct': { label: 'Preferred return', unit: '% per year' },
  'finance.carriedInterestPct': { label: 'Carried interest', unit: '% of profit' },
  'criteria.lockupDscr': { label: 'Lock-up DSCR', unit: 'ratio' },
  'criteria.minIcr': { label: 'Minimum ICR', unit: 'ratio' },
  'criteria.minLlcr': { label: 'Minimum LLCR', unit: 'ratio' },
  'criteria.minPlcr': { label: 'Minimum PLCR', unit: 'ratio' },
  'criteria.maxGearingPct': { label: 'Maximum gearing', unit: '%' },
  'criteria.maxDebtToEbitda': { label: 'Maximum debt / EBITDA', unit: '×' },
  'criteria.minReserveTailYears': { label: 'Minimum reserve tail', unit: 'years' },
  'criteria.maxWeightedAverageLifeYears': { label: 'Maximum average debt life', unit: 'years' },
});

/** The name and unit of a field by its dotted path, or null when neither registry names it. */
export function fieldLabel(path: string): FieldLabel | null {
  const hint = FIELD_HINTS[path];
  if (hint) return { label: hint.label, unit: hint.unit };
  return EXTRA[path] ?? null;
}
