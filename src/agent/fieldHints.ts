import { DOCUMENTS } from './documents.js';

/**
 * What the extractor is told about each field a document can settle: its name on screen,
 * the unit the case stores it in, and where in such a document the figure usually sits.
 * No figures here — a hint that named a typical value would be the extractor's prior,
 * and the whole point of the gate in `api/_lib/agent/extract.ts` is that it has none.
 */
export interface FieldHint {
  label: string;
  unit: string;
  hint: string;
}

export const FIELD_HINTS: Readonly<Record<string, FieldHint>> = Object.freeze({
  'energy.tariffUsdPerKwh': { label: 'Electricity tariff', unit: 'USD per kWh', hint: 'The energy charge per kilowatt hour for the connection class a data centre takes, excluding demand charges. If stated in local currency or in fils or cents, report it as stated.' },
  'energy.tariffEscalationPct': { label: 'Tariff escalation', unit: '% per year', hint: 'An annual increase the schedule or contract states, if any.' },
  'technical.itLoadMw': { label: 'IT load', unit: 'MW', hint: 'The connected or contracted power in the offer, in megawatts or MVA.' },
  'technical.phases': { label: 'Delivery phases', unit: 'count', hint: 'How many tranches or phases the capacity is released in.' },
  'technical.phaseSpacingMonths': { label: 'Months between phases', unit: 'months', hint: 'The interval between phase energisation dates.' },
  'energy.waterUsdPerMwYear': { label: 'Water cost', unit: 'USD per MW per year', hint: 'The water tariff; report the document’s own rate and unit, per cubic metre if that is how it is given.' },
  'cost.landUsd': { label: 'Land cost', unit: 'USD', hint: 'The purchase price or premium for the plot.' },
  'opex.landLeaseUsdPerYear': { label: 'Land lease', unit: 'USD per year', hint: 'The annual rent for the plot.' },
  'technical.targetTierLevel': { label: 'Availability tier', unit: 'tier (1 to 4)', hint: 'The Uptime Institute tier or equivalent the design targets.' },
  'technical.electricalRedundancy': { label: 'Electrical redundancy', unit: 'one of N, N+1, N+2, 2N, 2N+1, 2(N+1), 6N/5, 5N/4, 4N/3, 3N/2', hint: 'The electrical topology the basis of design states, as an arrangement name rather than a number.' },
  'technical.mechanicalRedundancy': { label: 'Mechanical redundancy', unit: 'one of N, N+1, N+2, 2N, 2(N+1), 3N/2', hint: 'The cooling plant topology the basis of design states, as an arrangement name.' },
  /*
   * The loop temperatures stand where the design PUE used to.
   *
   * A basis of design states both, and the stated PUE was the one worth extracting while
   * PUE was a field. It is derived now, so extracting it has nowhere to go — but the water
   * temperatures it is derived from are exactly what a basis of design puts in a table,
   * and they were not being read at all.
   */
  'technical.fwsLiquidSupplyTempC': { label: 'Liquid loop supply temperature', unit: '°C', hint: 'Facility water supply into the CDU heat exchanger, as the basis of design states it.' },
  'technical.fwsLiquidReturnTempC': { label: 'Liquid loop return temperature', unit: '°C', hint: 'Facility water return from the CDU heat exchanger.' },
  'technical.fwsAirSupplyTempC': { label: 'Air loop supply temperature', unit: '°C', hint: 'Chilled water supply into the CRAHs on the air side.' },
  'technical.fwsAirReturnTempC': { label: 'Air loop return temperature', unit: '°C', hint: 'Chilled water return from the CRAHs.' },
  'technical.dlcRackKw': { label: 'Liquid rack power', unit: 'kW per rack', hint: 'Rated power per rack for the liquid-cooled platform.' },
  'technical.airRackKw': { label: 'Air rack power', unit: 'kW per rack', hint: 'Rated power per rack for the air-cooled racks.' },
  'technical.platformId': { label: 'Platform', unit: 'vendor model name', hint: 'The rack-scale platform named, e.g. a vendor and model.' },
  'technical.fanWallUnitKw': { label: 'Fan wall unit duty', unit: 'kW per unit', hint: 'Sensible cooling capacity per fan wall or CRAH unit.' },
  'technical.electricalRoomCrahKw': { label: 'Electrical room CRAH duty', unit: 'kW per unit', hint: 'Capacity per unit serving the electrical rooms.' },
  'technical.upsEfficiencyPct': { label: 'UPS efficiency', unit: '%', hint: 'UPS efficiency at the design load point.' },
  'technical.switchgearLossPct': { label: 'Switchgear loss', unit: '% of load', hint: 'Transformer and switchgear losses at design load.' },
  'cost.mechanicalUsdPerMw': { label: 'Mechanical plant rate', unit: 'USD per MW of IT', hint: 'The mechanical package total, or its rate per MW; report the total and the MW if both are given.' },
  'cost.mechanicalDeliverySharePct': { label: 'Delivery share of mechanical', unit: '% of mechanical', hint: 'The cooling delivery package (CDUs, CRAHs, pumps, in-hall pipework) as a share of the whole mechanical package, if both are priced.' },
  'cost.shellUsdPerMw': { label: 'Shell and civil rate', unit: 'USD per MW of IT', hint: 'The building and civils package.' },
  'cost.electricalUsdPerMw': { label: 'Electrical plant rate', unit: 'USD per MW of IT', hint: 'The electrical package.' },
  'cost.fitOutUsdPerMw': { label: 'Fit-out rate', unit: 'USD per MW of IT', hint: 'Fit-out and commissioning.' },
  'cost.regionalCostIndex': { label: 'Regional cost index', unit: 'ratio', hint: 'A location factor the cost plan states, if any.' },
  'cost.softCostPct': { label: 'Soft cost', unit: '% of direct cost', hint: 'Design, project management and owner’s costs as a share of direct cost.' },
  'cost.contingencyPct': { label: 'Contingency', unit: '% of direct cost', hint: 'The contingency allowance.' },
  'technical.constructionMonths': { label: 'Construction window', unit: 'months', hint: 'From notice to proceed to ready for service.' },
  'technical.startDate': { label: 'Start date', unit: 'ISO date', hint: 'The first day of spend or notice to proceed.' },
  'technical.capexCurve': { label: 'Spend profile', unit: 'even or sCurve', hint: 'Whether spend is linear or S-shaped over the build.' },
  'commercial.priceUsdPerKwMonth': { label: 'Contract price', unit: 'USD per kW per month', hint: 'The colocation rate per kilowatt per month.' },
  'commercial.priceEscalationPct': { label: 'Price escalation', unit: '% per year', hint: 'The annual contractual uplift.' },
  'commercial.leaseTermYears': { label: 'Lease term', unit: 'years', hint: 'The contract length from commencement.' },
  'commercial.targetOccupancyPct': { label: 'Stabilised occupancy', unit: '%', hint: 'The committed share of capacity.' },
  'commercial.leaseUpMonths': { label: 'Lease-up period', unit: 'months', hint: 'Months from ready for service to full occupancy, or of free rent.' },
  'opex.fixedOpexUsdPerMwYear': { label: 'Fixed operating cost', unit: 'USD per MW per year', hint: 'The operating budget per megawatt of IT per year.' },
  'opex.facilitiesManagementUsdPerMwYear': { label: 'Facilities management', unit: 'USD per MW per year', hint: 'The FM contract value per MW.' },
  'opex.securityUsdPerMwYear': { label: 'Security', unit: 'USD per MW per year', hint: 'Security cost per MW.' },
  'opex.insurancePctOfCapex': { label: 'Insurance', unit: '% of capex per year', hint: 'Insurance premium as a share of capex.' },
  'opex.maintenancePctOfCapex': { label: 'Maintenance', unit: '% of capex per year', hint: 'Maintenance budget as a share of capex.' },
  'finance.gearingPct': { label: 'Gearing', unit: '% of cost funded by debt', hint: 'Debt as a share of total project cost, or loan to cost.' },
  'finance.interestRatePct': { label: 'Interest rate', unit: '% per year', hint: 'The all-in rate, or the base rate plus margin.' },
  'finance.debtTenorYears': { label: 'Debt tenor', unit: 'years', hint: 'Final maturity from financial close.' },
  'finance.arrangementFeePct': { label: 'Arrangement fee', unit: '% of facility', hint: 'The upfront fee.' },
  'finance.commitmentFeePct': { label: 'Commitment fee', unit: '% per year on undrawn', hint: 'The fee on the undrawn facility.' },
  'finance.dscrCovenant': { label: 'DSCR covenant', unit: 'ratio', hint: 'The minimum debt service cover ratio.' },
  'finance.dsraMonthsOfDebtService': { label: 'DSRA', unit: 'months of debt service', hint: 'The debt service reserve account sizing.' },
  'finance.costOfEquityPct': { label: 'Cost of equity', unit: '% per year', hint: 'The equity return the committee requires.' },
  'criteria.minEquityIrrPct': { label: 'Equity IRR hurdle', unit: '%', hint: 'The minimum levered return.' },
  'criteria.minDevelopmentYieldPct': { label: 'Development yield hurdle', unit: '%', hint: 'The minimum yield on cost.' },
  'finance.taxRatePct': { label: 'Tax rate', unit: '%', hint: 'The corporate income tax rate that applies to the vehicle.' },
});

/** The fields a document settles, briefed for the extractor. Throws on a path with no hint, which the test forbids. */
export function fieldsFor(documentId: string): Array<{ path: string } & FieldHint> {
  const doc = DOCUMENTS.find((d) => d.id === documentId);
  if (!doc) return [];
  return doc.settles.map((path) => {
    const hint = FIELD_HINTS[path];
    if (!hint) throw new Error(`no field hint for ${path}`);
    return { path, ...hint };
  });
}
