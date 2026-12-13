/**
 * The documents a greenfield case rests on, and which fields each one settles.
 *
 * A case opened from a region and a load is almost entirely estimates — the populator
 * says so, field by field. What it did not say is what would turn each estimate into a
 * figure a lender can check, in terms a project team keeps on a shelf: the utility's
 * tariff schedule, the mechanical bill of quantities, the customer's term sheet. This is
 * that list. It is the placeholder layer of the greenfield spine: every slot names the
 * document, the fields it settles, the step of the project it belongs to, and what to
 * ask the person for; the case records which have been provided.
 *
 * It is a registry, not an extractor. Providing a document here marks it provided and
 * nothing more — reading figures out of it is the extraction layer's job, and until that
 * exists a provided document is a document somebody has, not a figure anybody has read.
 * The status vocabulary is laid out for that layer so it does not have to be redefined.
 *
 * No figure lives in this file. It names documents and fields; the numbers stay where
 * their provenance is.
 */
import type { ModelInputs } from '../engine/types.js';

/** The steps of a greenfield data centre project, in the order they are decided. */
export const LIFECYCLE = [
  { id: 'site', label: 'Site, land and grid connection' },
  { id: 'cooling', label: 'Climate, cooling and architecture' },
  { id: 'cost', label: 'Cost basis and bill of quantities' },
  { id: 'programme', label: 'Programme and procurement' },
  { id: 'commercial', label: 'Commercial terms' },
  { id: 'financing', label: 'Financing' },
  { id: 'tax', label: 'Tax and returns' },
] as const;

export type LifecycleStep = (typeof LIFECYCLE)[number]['id'];

/** What has happened to a document so far. Laid out for the extraction layer to extend. */
export type DocumentStatus = 'missing' | 'provided' | 'extracted' | 'confirmed';

export interface DocumentKind {
  /** Stable id; the key under `inputs.documents.provided`. */
  id: string;
  /** What the document is called where it is kept. */
  name: string;
  step: LifecycleStep;
  /** Dotted paths into `ModelInputs` this document settles. */
  settles: readonly string[];
  /** Why it is the document for those fields, in one line. */
  why: string;
  /** How the agent asks for it, in one spoken line and with no figure in it. */
  ask: string;
}

export const DOCUMENTS: readonly DocumentKind[] = Object.freeze([
  {
    id: 'utility-tariff',
    name: 'Utility electricity tariff schedule',
    step: 'site',
    settles: ['energy.tariffUsdPerKwh', 'energy.tariffEscalationPct'],
    why: 'The regulated rate per kilowatt hour is published by the utility; the case carries a labelled estimate until the schedule replaces it.',
    ask: 'the electricity tariff schedule from the utility, for the rate and how it escalates',
  },
  {
    id: 'grid-connection',
    name: 'Grid connection offer or capacity letter',
    step: 'site',
    settles: ['technical.itLoadMw', 'technical.phases', 'technical.phaseSpacingMonths'],
    why: 'The connection offer fixes how much power arrives and when, which is what the phasing of the hall is built around.',
    ask: 'the grid connection offer or capacity letter, for the power available and its dates',
  },
  {
    id: 'water-tariff',
    name: 'Water tariff',
    step: 'site',
    settles: ['energy.waterUsdPerMwYear'],
    why: 'Water is priced by the authority, not by the model.',
    ask: 'the water tariff from the authority',
  },
  {
    id: 'land',
    name: 'Land offer or lease heads of terms',
    step: 'site',
    settles: ['cost.landUsd', 'opex.landLeaseUsdPerYear'],
    why: 'Land is a price somebody has quoted for a plot, never a benchmark per megawatt.',
    ask: 'the land offer or the lease heads of terms',
  },
  {
    id: 'basis-of-design',
    name: 'Basis of design and availability target',
    step: 'cooling',
    settles: [
      'technical.targetTierLevel',
      'technical.electricalRedundancy',
      'technical.mechanicalRedundancy',
      // Not `technical.pue`: the document states a PUE, but the model derives it, so what
      // the document settles is the loop it is derived from.
      'technical.fwsLiquidSupplyTempC',
      'technical.fwsLiquidReturnTempC',
      'technical.fwsAirSupplyTempC',
      'technical.fwsAirReturnTempC',
    ],
    why: 'The tier, the redundancy on each side and the design water temperatures are decisions the engineer records, and the PUE follows from them.',
    ask: 'the basis of design, or at least the availability target and the redundancy on each side',
  },
  {
    id: 'vendor-datasheet',
    name: 'Rack and platform datasheets',
    step: 'cooling',
    settles: ['technical.dlcRackKw', 'technical.airRackKw', 'technical.platformId'],
    why: 'Rack power is a vendor figure and moves faster than anything else in the model; a stale one misprices a whole hall.',
    ask: 'the rack or platform datasheets, for the power per rack',
  },
  {
    id: 'cooling-equipment',
    name: 'Cooling equipment selections',
    step: 'cooling',
    settles: ['technical.fanWallUnitKw', 'technical.electricalRoomCrahKw', 'technical.upsEfficiencyPct', 'technical.switchgearLossPct'],
    why: 'Unit duties and electrical losses come off the selected equipment, not off a design guide.',
    ask: 'the cooling equipment selections, and the UPS and switchgear loss figures',
  },
  {
    id: 'mechanical-boq',
    name: 'Mechanical bill of quantities',
    step: 'cost',
    settles: ['cost.mechanicalUsdPerMw', 'cost.mechanicalDeliverySharePct'],
    why: 'It prices the rejection and delivery packages separately, which settles both the rate and the share of it that is delivery.',
    ask: 'the mechanical bill of quantities, with the rejection and delivery packages priced separately',
  },
  {
    id: 'cost-plan',
    name: 'Contractor cost plan or priced BOQ',
    step: 'cost',
    settles: ['cost.shellUsdPerMw', 'cost.electricalUsdPerMw', 'cost.fitOutUsdPerMw', 'cost.regionalCostIndex', 'cost.softCostPct', 'cost.contingencyPct'],
    why: 'A rate per megawatt is a benchmark; a cost plan is a price. The bill of quantities stage takes the priced one.',
    ask: 'the contractor cost plan or the priced bill of quantities',
  },
  {
    id: 'programme',
    name: 'Contractor programme',
    step: 'programme',
    settles: ['technical.constructionMonths', 'technical.startDate', 'technical.capexCurve'],
    why: 'The build window and its shape come from the programme; the template stands in until there is one.',
    ask: 'the contractor programme, as a Primavera export if you have one',
  },
  {
    id: 'term-sheet',
    name: 'Customer term sheet or letter of intent',
    step: 'commercial',
    settles: ['commercial.priceUsdPerKwMonth', 'commercial.priceEscalationPct', 'commercial.leaseTermYears', 'commercial.targetOccupancyPct', 'commercial.leaseUpMonths'],
    why: 'The rate, its escalation and the term are what the customer has agreed to, not a market survey.',
    ask: 'the customer term sheet or letter of intent, for the rate, the escalation and the term',
  },
  {
    id: 'opex-budget',
    name: 'Operating budget or FM contract',
    step: 'commercial',
    settles: ['opex.fixedOpexUsdPerMwYear', 'opex.facilitiesManagementUsdPerMwYear', 'opex.securityUsdPerMwYear', 'opex.insurancePctOfCapex', 'opex.maintenancePctOfCapex'],
    why: 'Operating cost per megawatt is a benchmark until an operator has priced it.',
    ask: 'the operating budget or the facilities management contract',
  },
  {
    id: 'lender-terms',
    name: 'Lender term sheet',
    step: 'financing',
    settles: ['finance.gearingPct', 'finance.interestRatePct', 'finance.debtTenorYears', 'finance.arrangementFeePct', 'finance.commitmentFeePct', 'finance.dscrCovenant', 'finance.dsraMonthsOfDebtService'],
    why: 'Gearing, margin, tenor, fees and covenants are the lender’s terms, and precedent only stands in for them.',
    ask: 'the lender term sheet, for the gearing, the rate, the tenor and the covenants',
  },
  {
    id: 'equity-terms',
    name: 'Investment committee paper or equity terms',
    step: 'financing',
    settles: ['finance.costOfEquityPct', 'criteria.minEquityIrrPct', 'criteria.minDevelopmentYieldPct'],
    why: 'The hurdle is the investor’s, not the model’s.',
    ask: 'the equity hurdle and the return the committee expects',
  },
  {
    id: 'tax-memo',
    name: 'Tax advisor memo or statutory rate',
    step: 'tax',
    settles: ['finance.taxRatePct'],
    why: 'The statutory rate is published; the memo says which rate and reliefs apply to this vehicle.',
    ask: 'the tax rate that applies to the vehicle, from your advisor or the statute',
  },
]);

/** The document kinds that settle a field, by its dotted path. */
export function documentsSettling(path: string): DocumentKind[] {
  return DOCUMENTS.filter((d) => d.settles.includes(path));
}

/** A document's status on a case. Only `missing` and `provided` exist until extraction does. */
export function documentStatus(inputs: Pick<ModelInputs, 'documents'>, id: string): DocumentStatus {
  const provided = inputs.documents?.provided?.[id];
  if (!provided) return 'missing';
  return provided.status ?? 'provided';
}

/** Every document kind with its status on this case, in lifecycle order. */
export function documentsFor(inputs: Pick<ModelInputs, 'documents'>): Array<DocumentKind & { status: DocumentStatus }> {
  return DOCUMENTS.map((d) => ({ ...d, status: documentStatus(inputs, d.id) }));
}

export function missingDocuments(inputs: Pick<ModelInputs, 'documents'>): DocumentKind[] {
  return documentsFor(inputs).filter((d) => d.status === 'missing');
}

/**
 * The documents to ask for, as the agent says them: the ones that would settle the most
 * fields first, at most `limit` of them, and no figure in the sentence. Returns null when
 * there is nothing left to ask for.
 */
export function spokenDocumentList(inputs: Pick<ModelInputs, 'documents'>, limit = 3): string | null {
  const missing = [...missingDocuments(inputs)].sort((a, b) => b.settles.length - a.settles.length);
  if (missing.length === 0) return null;
  const top = missing.slice(0, limit);
  const rest = missing.length - top.length;
  // One document is asked for in full; several are named, because reading each one's
  // sub-clauses in a row made the sentence a run-on nobody could hold in their head.
  const list =
    top.length === 1
      ? top[0].ask
      : `${top.slice(0, -1).map((d) => `the ${lowerFirst(d.name)}`).join(', ')} and the ${lowerFirst(top[top.length - 1].name)}`;
  const more = rest > 0 ? ` There are ${spellCount(rest)} more on the new project page.` : '';
  return `To replace the estimates I would need ${list}.${more}`;
}

function lowerFirst(text: string): string {
  return text.charAt(0).toLowerCase() + text.slice(1);
}

/** Small counts as words, so the spoken line carries no digit. */
function spellCount(n: number): string {
  const words = ['none', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
  return words[n] ?? 'several';
}
