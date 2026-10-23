import type { Architecture, ModelInputs } from '../engine/types.js';
import {
  BOQ_BASIS_COMMITTED,
  BOQ_BASIS_NEEDS_SOURCE,
  BOQ_BASIS_ORDER,
  BOQ_RATE_STALE_MONTHS,
  BOQ_TEMPLATE,
  type BoqBasis,
  type BoqDiscipline,
  type BoqLineTemplate,
  type BoqQuantitySource,
} from './taxonomy.js';

/**
 * A bill of quantities for the case: quantities from the architecture, rates from the user.
 *
 * The BOQ is a separate rubric from the cost basis, and deliberately so. The cost basis
 * is four rates per MW and will stay available, because a rate per MW is the right
 * instrument early — before there are drawings to measure, a benchmark is more honest
 * than a bill with forty guessed rates in it. The BOQ is the instrument for later, when
 * the packages are real. The model carries both and says which one it is using.
 *
 * Nothing here invents a price. Every rate starts empty, an empty rate makes its line
 * unpriced rather than free, and an unpriced line makes the discipline's total unknown
 * rather than low. That distinction is the whole reason this is worth building carefully:
 * a bill that silently treats missing rates as nought produces a total that looks like a
 * budget and is a fiction.
 */

/** What the user has entered against a template line. */
export interface BoqLineEntry {
  /** Template line id. */
  id: string;
  /**
   * Rate per unit in project currency. `null` means not yet priced — which is not zero.
   */
  rate: number | null;
  /** Quantity, where the line is not derived from the architecture. */
  manualQuantity: number | null;
  /** Whether a derived quantity has been deliberately overridden, and to what. */
  quantityOverride: number | null;
  /**
   * What the rate rests on. `null` while the line is unpriced.
   *
   * Required the moment a rate exists: a priced line with no basis is exactly the defect
   * `audit:provenance` exists to prevent on reference values, and a bill is the place it
   * costs the most. A check reports every priced line that has not declared one.
   */
  basis: BoqBasis | null;
  /**
   * Who or what backs the basis — the vendor, the project, the QS reference.
   *
   * A basis with no evidence is an assertion. `quoted` without a named vendor is somebody
   * remembering a quotation, which is an allowance wearing a quotation's label.
   */
  source: string;
  /**
   * When the rate was struck, ISO date. Empty where it was not recorded.
   *
   * Rates go stale, and the long-lead electrical packages go stale fastest. A date is the
   * only thing that lets anyone tell a current price from last cycle's.
   */
  pricedOn: string;
  note: string;
}

export interface BoqInputs {
  /** Entries keyed by template id. Lines absent here are unpriced and unentered. */
  entries: BoqLineEntry[];
}

export interface BoqLine extends BoqLineTemplate {
  /** Quantity actually used: the override, else the derived figure, else the manual one. */
  quantity: number | null;
  /** Where that quantity came from, for the rubric to show. */
  quantityBasis: 'derived' | 'overridden' | 'manual' | 'unset';
  rate: number | null;
  /** quantity x rate, or null when either is missing. Never zero for a missing rate. */
  total: number | null;
  /** What the rate rests on, or null where the line is unpriced. */
  basis: BoqBasis | null;
  source: string;
  pricedOn: string;
  /** True where a rate exists and no basis has been declared against it. */
  basisUndeclared: boolean;
  /** True where the basis needs a source and none was given. */
  sourceMissing: boolean;
  /** Months since the rate was struck, or null where no date was recorded. */
  ageMonths: number | null;
  /** True where the rate is older than the staleness window. */
  stale: boolean;
  note: string;
}

export interface BoqDisciplineTotal {
  discipline: BoqDiscipline;
  lines: number;
  /** Lines carrying a rate. */
  priced: number;
  /** Sum of the priced lines. Null when none is priced: unknown, not nought. */
  pricedTotal: number | null;
  /** True when every line in the discipline is priced. */
  complete: boolean;
}

export interface BoqResult {
  lines: BoqLine[];
  disciplines: BoqDisciplineTotal[];
  /** Lines in the bill. */
  lineCount: number;
  /** Lines carrying a rate. */
  pricedCount: number;
  /**
   * Total of the priced lines, or null when nothing is priced.
   *
   * Deliberately not the total of the bill: it is the total of the part of the bill that
   * has a price. The two are only the same thing when the bill is complete, and
   * `complete` says whether it is.
   */
  pricedTotal: number | null;
  /** True when every line carries a rate. */
  complete: boolean;
  /** How many priced lines carry each basis. */
  basisMix: Record<BoqBasis, number>;
  /**
   * The weakest basis any priced line carries, or null where none is declared.
   *
   * The headline provenance figure, because a total is only as strong as its weakest
   * line and quoting the strongest would flatter every bill ever assembled.
   */
  weakestBasis: BoqBasis | null;
  /** Priced lines with no basis declared. A defect, not a state. */
  undeclaredCount: number;
  /** Priced lines whose basis needs a source and has none. */
  unevidencedCount: number;
  /**
   * Share of priced value a counterparty has committed to — quoted or awarded, %.
   *
   * On value rather than line count: thirty-nine awarded lines and one allowance
   * carrying half the money is a weak bill that counts well.
   */
  committedValueShare: number | null;
  /** Priced lines whose rate is older than the staleness window. */
  staleCount: number;
  /** Age of the oldest dated rate, months, or null where none is dated. */
  oldestRateMonths: number | null;
  /** Priced lines with no date against the rate, so of unknown age. */
  undatedCount: number;
  /**
   * Direct cost per MW of IT load implied by the bill, or null.
   *
   * Null unless the bill is complete. A partially priced bill divided by the load gives a
   * number that reads exactly like a cost per MW and understates it by however much is
   * missing, which is the most dangerous figure this module could produce — so it refuses
   * to produce it.
   */
  impliedUsdPerMw: number | null;
}

/** Quantity the architecture settles for a line, or null where it settles none. */
export function derivedQuantity(
  source: BoqQuantitySource,
  inputs: ModelInputs,
  architecture: Architecture,
): number | null {
  const t = inputs.technical;
  switch (source) {
    case 'manual':
      return null;
    case 'gensetCapacityMw':
      return architecture.gensetCapacityMw;
    case 'transformerCapacityMva':
      return architecture.transformerCapacityMva;
    case 'upsCapacityMw':
      return architecture.upsCapacityMw;
    case 'itLoadMw':
      return t.itLoadMw;
    case 'facilityLoadMw':
      return architecture.facilityLoadMw;
    case 'installedCoolingTons':
      return architecture.installedCoolingTons;
    case 'fanWallUnits':
      return architecture.airCooling.fanWalls.totalUnits;
    case 'electricalRoomCrahUnits':
      // Null when the electrical room duty is unknown, which the caller already handles:
      // the line falls through to a manual quantity or stays unset. An unpriced CRAH line
      // is the honest result of an unanswered UPS efficiency; a quantity of zero is not.
      return architecture.airCooling.electricalRoomCrahs?.totalUnits ?? null;
    case 'cduUnits':
      return architecture.flows.cduInstalledCount;
    case 'liquidLoadMw':
      return Math.max(0, t.dlcLoadKw) / 1000;
    case 'rackCount':
      return architecture.rackCount;
    case 'whiteSpaceSqm':
      return architecture.whiteSpaceSqm;
    case 'grossBuildingSqm':
      return architecture.grossBuildingSqm;
  }
}

export function solveBoq(
  inputs: ModelInputs,
  architecture: Architecture,
  boq: BoqInputs,
  /**
   * The date rate ages are measured against. Injected so a test can pin it: a staleness
   * figure that moves with the wall clock is a test that passes until it does not.
   */
  asOf: Date = new Date(),
): BoqResult {
  const byId = new Map(boq.entries.map((e) => [e.id, e]));

  const lines: BoqLine[] = BOQ_TEMPLATE.map((template) => {
    const entry = byId.get(template.id);
    const derived = derivedQuantity(template.quantityFrom, inputs, architecture);

    let quantity: number | null;
    let quantityBasis: BoqLine['quantityBasis'];
    if (entry?.quantityOverride !== null && entry?.quantityOverride !== undefined) {
      quantity = entry.quantityOverride;
      quantityBasis = 'overridden';
    } else if (derived !== null) {
      quantity = derived;
      quantityBasis = 'derived';
    } else if (entry?.manualQuantity !== null && entry?.manualQuantity !== undefined) {
      quantity = entry.manualQuantity;
      quantityBasis = 'manual';
    } else {
      quantity = null;
      quantityBasis = 'unset';
    }

    const rate = entry?.rate ?? null;
    const basis = rate === null ? null : (entry?.basis ?? null);
    const source = entry?.source ?? '';
    const pricedOn = entry?.pricedOn ?? '';
    const ageMonths = monthsSince(pricedOn, asOf);
    return {
      ...template,
      quantity,
      quantityBasis,
      rate,
      // Null, not zero, whenever either side is missing. A missing rate is an unpriced
      // line and a missing quantity is an unmeasured one; neither is a free line.
      total: rate !== null && quantity !== null ? quantity * rate : null,
      basis,
      source,
      pricedOn,
      // A rate without a basis, which is the defect this provenance exists to surface.
      basisUndeclared: rate !== null && basis === null,
      // And a basis without the evidence it needs, which is the subtler one: `quoted`
      // with no vendor named is an allowance wearing a quotation's label.
      sourceMissing: basis !== null && BOQ_BASIS_NEEDS_SOURCE[basis] && source.trim() === '',
      ageMonths,
      stale: ageMonths !== null && ageMonths > BOQ_RATE_STALE_MONTHS,
      note: entry?.note ?? '',
    };
  });

  const disciplines: BoqDisciplineTotal[] = (
    ['electrical', 'mechanical', 'systems', 'indirect'] as BoqDiscipline[]
  ).map((discipline) => {
    const own = lines.filter((l) => l.discipline === discipline);
    const priced = own.filter((l) => l.total !== null);
    return {
      discipline,
      lines: own.length,
      priced: priced.length,
      pricedTotal: priced.length > 0 ? priced.reduce((a, l) => a + (l.total ?? 0), 0) : null,
      complete: own.length > 0 && priced.length === own.length,
    };
  });

  const priced = lines.filter((l) => l.total !== null);
  const complete = lines.length > 0 && priced.length === lines.length;
  const pricedTotal = priced.length > 0 ? priced.reduce((a, l) => a + (l.total ?? 0), 0) : null;
  const mw = Math.max(0, inputs.technical.itLoadMw);

  /*
   * The provenance rollup: a bill is only as strong as its weakest priced line.
   *
   * Reported on the value, not on the line count, because that is the question anyone
   * actually asks. Forty lines of which thirty-nine are awarded sounds strong and is
   * weak if the fortieth is an allowance carrying half the money, so the committed share
   * is struck on amount.
   */
  const basisMix = Object.fromEntries(BOQ_BASIS_ORDER.map((b) => [b, 0])) as Record<BoqBasis, number>;
  for (const line of priced) if (line.basis !== null) basisMix[line.basis] += 1;

  const declared = priced.filter((l) => l.basis !== null);
  const weakestBasis =
    declared.length > 0
      ? BOQ_BASIS_ORDER.find((b) => declared.some((l) => l.basis === b)) ?? null
      : null;

  const committedValue = declared
    .filter((l) => l.basis !== null && BOQ_BASIS_COMMITTED[l.basis])
    .reduce((a, l) => a + (l.total ?? 0), 0);

  const dated = priced.filter((l) => l.ageMonths !== null);

  return {
    lines,
    disciplines,
    lineCount: lines.length,
    pricedCount: priced.length,
    pricedTotal,
    complete,
    impliedUsdPerMw: complete && pricedTotal !== null && mw > 0 ? pricedTotal / mw : null,
    basisMix,
    weakestBasis,
    // Priced but undeclared: a rate nobody has said where it came from.
    undeclaredCount: priced.filter((l) => l.basisUndeclared).length,
    // Declared but unevidenced: a basis that needs a source and has none.
    unevidencedCount: priced.filter((l) => l.sourceMissing).length,
    committedValueShare:
      pricedTotal !== null && pricedTotal > 0 ? (committedValue / pricedTotal) * 100 : null,
    staleCount: priced.filter((l) => l.stale).length,
    oldestRateMonths: dated.length > 0 ? Math.max(...dated.map((l) => l.ageMonths as number)) : null,
    undatedCount: priced.length - dated.length,
  };
}

/**
 * Whole months between an ISO date and `asOf`, or null where no date was recorded.
 *
 * Null rather than zero, because an undated rate is a rate of unknown age — not a rate
 * struck today. Reporting it as fresh is the flattering reading and the wrong one.
 */
function monthsSince(iso: string, asOf: Date): number | null {
  if (!iso.trim()) return null;
  const then = new Date(iso);
  if (Number.isNaN(then.getTime())) return null;
  const months =
    (asOf.getFullYear() - then.getFullYear()) * 12 + (asOf.getMonth() - then.getMonth());
  return Math.max(0, months);
}

/** An empty bill: every line present, nothing priced. */
export function emptyBoq(): BoqInputs {
  return { entries: [] };
}
