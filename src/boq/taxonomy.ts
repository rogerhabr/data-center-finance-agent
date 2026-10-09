/**
 * The line items a data centre is actually bought in.
 *
 * Normalised from twelve priced bills of quantities for live projects in the UAE, Saudi
 * Arabia and Kuwait, between 8 and 22 MW, plus their consolidated regional rollups. The
 * structure was consistent across all of them — four disciplines, the same equipment
 * lines in the same order — which is why it is worth encoding rather than inventing.
 *
 * Three things were deliberately left behind.
 *
 * No rates and no totals. The source files are live commercial data for running projects
 * and their prices are not this repository's to carry; the items below are a structure to
 * be priced per project, and every rate starts empty. That is also why no provenance
 * entry accompanies this file: it introduces no numbers.
 *
 * No counterparty names. Several source descriptions named the consultants, vendors and
 * contracting entities on specific jobs — a project management line carrying its PM
 * firm, a soft cost line carrying two engineering consultants, an integrated systems test
 * line carrying its third-party commissioning agent, and whole columns keyed to
 * contractor initials. Those identify counterparties on live projects, so the lines are
 * carried generically and the names are not.
 *
 * No subtotal rows. The sources carry SUBTOTAL lines inside each discipline; a subtotal
 * that is stored rather than computed is a second copy of a number that will eventually
 * disagree with the sum it came from.
 */

/** Which rubric a line belongs to. The four the sources are organised in. */
export type BoqDiscipline = 'electrical' | 'mechanical' | 'systems' | 'indirect';

export const BOQ_DISCIPLINE_LABELS: Record<BoqDiscipline, string> = {
  electrical: 'Electrical',
  mechanical: 'Mechanical',
  systems: 'Systems and specialist subcontractors',
  indirect: 'Indirects, provisions and contingencies',
};

/**
 * How a line's quantity is measured.
 *
 * `lot` is a lump sum — the source files write LS, and a great many lines are bought that
 * way. The rest are the units the quantities actually arrive in.
 */
export type BoqUnit = 'lot' | 'nos' | 'MW' | 'MVA' | 'ton' | 'kW' | 'sqm' | 'rack' | 'm' | 'pct';

/**
 * What a rate on a line actually rests on.
 *
 * The same discipline this repository applies to its reference values, applied to a
 * priced bill: a figure must say which of these it is, and a total is only as strong as
 * the weakest line in it. Without that, a bill of forty allowances and a bill of forty
 * awarded contracts print the same number and read as the same quality of answer.
 *
 * Ordered weakest to strongest, which is the order the rollup reports against. The
 * vocabulary is procurement's rather than the `published | derived | estimated` used for
 * reference data, because a rate's provenance is a commercial fact — who quoted it, when,
 * against what — not a question of literature.
 */
export type BoqBasis =
  /** Somebody's planning number. No quotation, no measurement, no comparable. */
  | 'allowance'
  /** A rate from a comparable completed project. Real, and not this project. */
  | 'benchmark'
  /** Measured against drawings, or taken from a priced bill for this scope. */
  | 'measured'
  /** A vendor quotation in hand, for this scope, at a stated date. */
  | 'quoted'
  /** A contract signed at this rate. The only basis that cannot move. */
  | 'awarded';

/** Weakest first. The rollup reports the weakest basis any priced line carries. */
export const BOQ_BASIS_ORDER: BoqBasis[] = ['allowance', 'benchmark', 'measured', 'quoted', 'awarded'];

export const BOQ_BASIS_LABELS: Record<BoqBasis, string> = {
  allowance: 'Allowance',
  benchmark: 'Benchmark — comparable project',
  measured: 'Measured',
  quoted: 'Quoted',
  awarded: 'Awarded',
};

/**
 * What each basis needs beside it before it means anything.
 *
 * A basis with no evidence is an assertion. `quoted` without a vendor and a date is not a
 * quotation, it is somebody remembering one — so the rubric asks for the source, and the
 * checks report a line that claims a strong basis without naming what backs it.
 */
export const BOQ_BASIS_NEEDS_SOURCE: Record<BoqBasis, boolean> = {
  allowance: false,
  benchmark: true,
  measured: true,
  quoted: true,
  awarded: true,
};

/**
 * Bases that represent money a counterparty has committed to.
 *
 * A quotation can expire and an award cannot, but both are a third party's number rather
 * than ours — which is the line that matters when someone asks how much of a bill is real.
 */
export const BOQ_BASIS_COMMITTED: Record<BoqBasis, boolean> = {
  allowance: false,
  benchmark: false,
  measured: false,
  quoted: true,
  awarded: true,
};

/**
 * Months after which a rate is treated as stale and reported as such.
 *
 * Basis: `estimated`. Equipment pricing in this sector moved far enough between 2021 and
 * 2024 that a year-old switchgear rate was not the price any more, and the long-lead
 * electrical packages are the worst of it. Twelve months is a judgement about how fast a
 * quotation decays, not a figure anybody published, and it only controls a warning —
 * nothing in the cost is scaled by it.
 */
export const BOQ_RATE_STALE_MONTHS = 12;

/**
 * Where a line's quantity comes from.
 *
 * This is the link the BOQ exists to make. A quantity the architecture already derives
 * should not be typed again: the fan wall count, the CDU count, the installed cooling
 * tonnage and the UPS and generator capacities are all settled on 02 Architecture, and a
 * BOQ that asked for them again would be a second copy of each — free to disagree with
 * the plant the model says is being built.
 *
 * `manual` is for the lines no architecture can give: subcontractor preliminaries, a
 * mantrap door count, insurance. Those are typed, and the rubric says which is which.
 */
export type BoqQuantitySource =
  | 'manual'
  /** Generator capacity installed after electrical redundancy, MW. */
  | 'gensetCapacityMw'
  /** Transformer capacity installed after electrical redundancy, MVA. */
  | 'transformerCapacityMva'
  /** UPS capacity installed after electrical redundancy, MW. */
  | 'upsCapacityMw'
  /** Critical IT load, MW. */
  | 'itLoadMw'
  /** Facility load at the design PUE, MW. */
  | 'facilityLoadMw'
  /** Cooling plant installed after mechanical redundancy, refrigeration tons. */
  | 'installedCoolingTons'
  /** Data hall fan wall units installed. */
  | 'fanWallUnits'
  /** Electrical room CRAHs installed. */
  | 'electricalRoomCrahUnits'
  /** CDUs installed after mechanical redundancy. */
  | 'cduUnits'
  /** Liquid cooling load on the technology loop, MW. */
  | 'liquidLoadMw'
  /** Racks deployed, all cooling methods. */
  | 'rackCount'
  /** White space, m². */
  | 'whiteSpaceSqm'
  /** Gross building area, m². */
  | 'grossBuildingSqm';

export interface BoqLineTemplate {
  /** Stable id. Changing one orphans a user's entered rate, so they do not change. */
  id: string;
  discipline: BoqDiscipline;
  /** What is being bought, as the source bills describe it. */
  description: string;
  unit: BoqUnit;
  /** Where the quantity comes from; `manual` means the user types it. */
  quantityFrom: BoqQuantitySource;
  /**
   * Why this line exists and what a priced version of it should include, where the
   * description alone is not enough to price against.
   */
  note?: string;
}

/**
 * The template. Order is the order the source bills run in, because a reviewer reading
 * this against their own BOQ should not have to hunt.
 */
export const BOQ_TEMPLATE: BoqLineTemplate[] = [
  // ------------------------------------------------------------------ electrical
  {
    id: 'elec.generators',
    discipline: 'electrical',
    description: 'Generators',
    unit: 'MW',
    quantityFrom: 'gensetCapacityMw',
    note: 'Standby generation at the facility load, after electrical redundancy. The source bills price these by set — a rate per MW here is the set price over its rating.',
  },
  {
    id: 'elec.transformers',
    discipline: 'electrical',
    description: 'Transformers',
    unit: 'MVA',
    quantityFrom: 'transformerCapacityMva',
  },
  {
    id: 'elec.mv-switchgear',
    discipline: 'electrical',
    description: 'MV switchgear, including intake',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'Bought as a lump sum in every source bill. The long pole on a data centre programme since 2021.',
  },
  { id: 'elec.lv-switchgear', discipline: 'electrical', description: 'LV switchgear', unit: 'lot', quantityFrom: 'manual' },
  { id: 'elec.switch-panels', discipline: 'electrical', description: 'Switch panels and isolators, with surge protection', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'elec.ups',
    discipline: 'electrical',
    description: 'UPS',
    unit: 'MW',
    quantityFrom: 'upsCapacityMw',
    note: 'At the critical load after electrical redundancy. Its efficiency drives the UPS room cooling on 02 Architecture, so the two are already linked.',
  },
  { id: 'elec.battery', discipline: 'electrical', description: 'Battery', unit: 'MW', quantityFrom: 'upsCapacityMw', note: 'Sized with the UPS it backs. Autonomy is a commercial decision the rate carries, not a quantity.' },
  { id: 'elec.battery-bcb', discipline: 'electrical', description: 'Battery circuit breakers', unit: 'lot', quantityFrom: 'manual' },
  { id: 'elec.battery-racks', discipline: 'electrical', description: 'Battery racks', unit: 'lot', quantityFrom: 'manual' },
  { id: 'elec.battery-monitoring', discipline: 'electrical', description: 'Battery monitoring', unit: 'lot', quantityFrom: 'manual' },
  { id: 'elec.busbar-risers', discipline: 'electrical', description: 'Busbar risers', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'elec.busbar-white-space',
    discipline: 'electrical',
    description: 'Busbar, white space, with tap-offs',
    unit: 'm',
    quantityFrom: 'manual',
    note: 'Priced per metre run with tap-offs in the source bills, at two ratings — a heavy run for the compute rows and a light one for network and storage.',
  },
  { id: 'elec.busbar-monitoring', discipline: 'electrical', description: 'Busbar monitoring', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'elec.subcontractor-lv',
    discipline: 'electrical',
    description: 'Electrical subcontractor — LV installation',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'Installation labour, distinct from the equipment above. Every source bill carries it separately, and it is a large line.',
  },
  { id: 'elec.subcontractor-mv', discipline: 'electrical', description: 'Electrical subcontractor — MV installation', unit: 'lot', quantityFrom: 'manual' },

  // ------------------------------------------------------------------ mechanical
  {
    id: 'mech.chillers-pumps',
    discipline: 'mechanical',
    description: 'Chillers and primary pumps',
    unit: 'ton',
    quantityFrom: 'installedCoolingTons',
    note: 'Heat rejection, at the installed tonnage after mechanical redundancy. This is the duty the delivery overlap must never move: it follows the heat the building makes.',
  },
  {
    id: 'mech.fanwalls',
    discipline: 'mechanical',
    description: 'Fan walls, data hall',
    unit: 'nos',
    quantityFrom: 'fanWallUnits',
    note: 'Count from the air delivery capacity and the unit duty on 02 Architecture. The source bills price these by unit type at distinct duties, so the rate here is a weighted average across the types a hall carries.',
  },
  {
    id: 'mech.crah',
    discipline: 'mechanical',
    description: 'CRAH, electrical rooms',
    unit: 'nos',
    quantityFrom: 'electricalRoomCrahUnits',
    note: 'Against the UPS and switchgear losses, not the IT load. Separate plant on a separate duty.',
  },
  {
    id: 'mech.cdu',
    discipline: 'mechanical',
    description: 'Coolant distribution units',
    unit: 'nos',
    quantityFrom: 'cduUnits',
    note: 'Count from the liquid delivery capacity and the unit duty on 02 Architecture, after mechanical redundancy.',
  },
  {
    id: 'mech.cpm',
    discipline: 'mechanical',
    description: 'CPM',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'Carried under the abbreviation the source bills use, because expanding it would be a guess. Confirm the scope with the mechanical package before pricing it.',
  },
  {
    id: 'mech.tech-cooling-loop',
    discipline: 'mechanical',
    description: 'Technology cooling loop',
    unit: 'MW',
    quantityFrom: 'liquidLoadMw',
    note: 'The secondary loop to the cold plates, at the liquid load it serves.',
  },
  { id: 'mech.leak-detection', discipline: 'mechanical', description: 'Leak detection', unit: 'lot', quantityFrom: 'manual' },
  { id: 'mech.subcontractor', discipline: 'mechanical', description: 'Mechanical subcontractor — installation', unit: 'lot', quantityFrom: 'manual' },
  { id: 'mech.subcontractor-external', discipline: 'mechanical', description: 'Mechanical subcontractor — external works', unit: 'lot', quantityFrom: 'manual' },

  // --------------------------------------------------------------------- systems
  { id: 'sys.elv', discipline: 'systems', description: 'ELV — extra low voltage systems', unit: 'lot', quantityFrom: 'manual' },
  { id: 'sys.bms', discipline: 'systems', description: 'BMS — building management system', unit: 'lot', quantityFrom: 'manual' },
  { id: 'sys.fls', discipline: 'systems', description: 'FLS — fire and life safety', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'sys.ist',
    discipline: 'systems',
    description: 'Integrated systems testing — third party, load banks and fuel',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'Commissioning to Level 5 with a third party witnessing. The source bills name their commissioning agent; the line is carried generically.',
  },
  { id: 'sys.active-network', discipline: 'systems', description: 'Active network equipment', unit: 'lot', quantityFrom: 'manual' },
  { id: 'sys.mantrap-doors', discipline: 'systems', description: 'Mantrap doors', unit: 'nos', quantityFrom: 'manual' },
  { id: 'sys.fire-stops', discipline: 'systems', description: 'Fire stopping', unit: 'lot', quantityFrom: 'manual' },

  // -------------------------------------------------------------------- indirect
  { id: 'ind.preliminaries', discipline: 'indirect', description: 'Preliminaries', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.site-mobilisation', discipline: 'indirect', description: 'Site mobilisation', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'ind.project-management',
    discipline: 'indirect',
    description: 'Project management and supervision',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'The source bills name the PM firm on each job; the line is carried generically.',
  },
  {
    id: 'ind.design-fees',
    discipline: 'indirect',
    description: 'Design fees and engineering consultants',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'The soft cost line in the source bills, which names its consultants. Carried generically.',
  },
  { id: 'ind.cxa', discipline: 'indirect', description: 'Commissioning authority', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.insurance', discipline: 'indirect', description: 'Insurance', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.electrical-load-banks', discipline: 'indirect', description: 'Electrical load banks', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.cdu-load-bank', discipline: 'indirect', description: 'CDU load bank', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.testing-fuel', discipline: 'indirect', description: 'Testing and site fuel', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'ind.cdu-fluid',
    discipline: 'indirect',
    description: 'CDU glycol fluid charge',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'A propylene glycol charge at the concentration the loop is specified to. The source bills carry it and its concentration monitoring as separate lines.',
  },
  { id: 'ind.fluid-monitoring', discipline: 'indirect', description: 'Fluid concentration monitoring', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.prefab-modular', discipline: 'indirect', description: 'Prefabricated modular works', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'ind.acceleration',
    discipline: 'indirect',
    description: 'Programme acceleration',
    unit: 'lot',
    quantityFrom: 'manual',
    note: 'Carried as its own line in the source bills rather than buried in preliminaries, because it is a decision somebody took and should be visible.',
  },
  { id: 'ind.procurement-provision', discipline: 'indirect', description: 'Procurement provision', unit: 'lot', quantityFrom: 'manual' },
  { id: 'ind.incidental', discipline: 'indirect', description: 'Incidental cost', unit: 'lot', quantityFrom: 'manual' },
  {
    id: 'ind.contingency',
    discipline: 'indirect',
    description: 'Contingency',
    unit: 'pct',
    quantityFrom: 'manual',
    note: 'A percentage of the priced position rather than a lump. Entered here so a BOQ-driven case carries its own contingency instead of inheriting the one on 03 Cost basis, which belongs to the rate-per-MW route.',
  },
];

/** Lines whose quantity the architecture settles, for the rubric to mark as derived. */
export const DERIVED_LINE_IDS = new Set(
  BOQ_TEMPLATE.filter((l) => l.quantityFrom !== 'manual').map((l) => l.id),
);
