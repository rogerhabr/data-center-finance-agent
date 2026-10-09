import type { Architecture, ModelInputs } from '../engine/types';
import {
  BOQ_TEMPLATE,
  type BoqDiscipline,
  type BoqLineTemplate,
  type BoqQuantitySource,
} from './taxonomy';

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
      return architecture.airCooling.electricalRoomCrahs.totalUnits;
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
    return {
      ...template,
      quantity,
      quantityBasis,
      rate,
      // Null, not zero, whenever either side is missing. A missing rate is an unpriced
      // line and a missing quantity is an unmeasured one; neither is a free line.
      total: rate !== null && quantity !== null ? quantity * rate : null,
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

  return {
    lines,
    disciplines,
    lineCount: lines.length,
    pricedCount: priced.length,
    pricedTotal,
    complete,
    impliedUsdPerMw: complete && pricedTotal !== null && mw > 0 ? pricedTotal / mw : null,
  };
}

/** An empty bill: every line present, nothing priced. */
export function emptyBoq(): BoqInputs {
  return { entries: [] };
}
