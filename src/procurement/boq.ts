import type { Architecture, CapexBreakdown, ModelInputs } from '../engine/types.js';
import type { Discipline, ProcurementPackage, VendorQuote } from './types.js';

/**
 * A starting bill of quantities for a data centre, from the cost basis.
 *
 * A procurement section is worthless empty, and asking someone to type
 * twenty-odd packages before it says anything is asking them not to use it. So
 * the section can seed itself: the capex lines the case is already built on are
 * split across the packages a data centre is actually bought in, at the split
 * and the lead times these builds actually run at.
 *
 * Two things this is not. It is not a BOQ — a real one comes from a quantity
 * surveyor against frozen drawings, and every figure here is a planning
 * allowance waiting to be replaced by one. And it is not a quote: the lead times
 * are the indicative ones below, gathered from what these packages have been
 * quoting at, and the moment a vendor states a real one it is the real one that
 * drives the order-by date.
 *
 * The seeded budgets sum exactly to the capex lines they came from, so a freshly
 * seeded BOQ reconciles to the case to the dollar and every subsequent variance
 * is a real one rather than an artefact of the split.
 */

/** How a package's quantity is measured, so the rate means something. */
type Measure = 'lot' | 'mw' | 'rack' | 'ton';

interface PackageTemplate {
  name: string;
  discipline: Discipline;
  measure: Measure;
  /** Share of its discipline's capex. Shares within a discipline sum to 1. */
  share: number;
  /**
   * Indicative weeks from order to delivery on site.
   *
   * These are the figures that make or break a data centre programme. HV
   * switchgear, transformers and generators have been the long poles since 2021
   * and are the reason shells stand finished and empty; everything else is
   * comfortably inside them.
   */
  leadTimeWeeks: number;
  /** Weeks from delivery to the capacity it serves going live. */
  installWeeks: number;
  note: string;
}

const TEMPLATES: PackageTemplate[] = [
  // ------------------------------------------------------------------ shell
  {
    name: 'Enabling works, earthworks and piling',
    discipline: 'shell',
    measure: 'lot',
    share: 0.16,
    leadTimeWeeks: 8,
    installWeeks: 0,
    note: 'First on site and the only package with nothing in front of it.',
  },
  {
    name: 'Substructure, slabs and foundations',
    discipline: 'shell',
    measure: 'lot',
    share: 0.18,
    leadTimeWeeks: 6,
    installWeeks: 0,
    note: 'Plant bases have to be set before the plant is on the water.',
  },
  {
    name: 'Superstructure and building envelope',
    discipline: 'shell',
    measure: 'lot',
    share: 0.26,
    leadTimeWeeks: 20,
    installWeeks: 0,
    note: 'Watertight is the gate every electrical package waits on.',
  },
  {
    name: 'Roofing, waterproofing and cladding',
    discipline: 'shell',
    measure: 'lot',
    share: 0.12,
    leadTimeWeeks: 14,
    installWeeks: 0,
    note: '',
  },
  {
    name: 'Internal walls, doors and finishes',
    discipline: 'shell',
    measure: 'lot',
    share: 0.14,
    leadTimeWeeks: 10,
    installWeeks: 0,
    note: '',
  },
  {
    name: 'External works, roads and site security',
    discipline: 'shell',
    measure: 'lot',
    share: 0.14,
    leadTimeWeeks: 10,
    installWeeks: 0,
    note: '',
  },

  // ------------------------------------------------------------- electrical
  {
    name: 'HV switchgear and ring main units',
    discipline: 'electrical',
    measure: 'lot',
    share: 0.12,
    leadTimeWeeks: 52,
    installWeeks: 8,
    note: 'Long pole. Order at design freeze or the programme is already set.',
  },
  {
    name: 'Power transformers',
    discipline: 'electrical',
    measure: 'mw',
    share: 0.11,
    leadTimeWeeks: 60,
    installWeeks: 6,
    note: 'The longest lead item on most sites, and the hardest to expedite.',
  },
  {
    name: 'Standby generators and fuel system',
    discipline: 'electrical',
    measure: 'mw',
    share: 0.2,
    leadTimeWeeks: 46,
    installWeeks: 8,
    note: 'Includes day tanks, bulk storage and the fuel polishing plant.',
  },
  {
    name: 'UPS systems and battery energy storage',
    discipline: 'electrical',
    measure: 'mw',
    share: 0.21,
    leadTimeWeeks: 32,
    installWeeks: 6,
    note: 'Battery chemistry drives both the price and the room it needs.',
  },
  {
    name: 'LV switchboards and distribution',
    discipline: 'electrical',
    measure: 'mw',
    share: 0.14,
    leadTimeWeeks: 28,
    installWeeks: 6,
    note: '',
  },
  {
    name: 'Busway, PDUs and final distribution',
    discipline: 'electrical',
    measure: 'rack',
    share: 0.12,
    leadTimeWeeks: 22,
    installWeeks: 4,
    note: 'Scales with rack count, not with megawatts.',
  },
  {
    name: 'Earthing, lightning protection and containment',
    discipline: 'electrical',
    measure: 'lot',
    share: 0.1,
    leadTimeWeeks: 14,
    installWeeks: 4,
    note: '',
  },

  // ------------------------------------------------------------- mechanical
  {
    name: 'Chillers and heat rejection plant',
    discipline: 'mechanical',
    measure: 'ton',
    share: 0.3,
    leadTimeWeeks: 42,
    installWeeks: 8,
    note: 'Priced on installed tonnage, so mechanical redundancy moves it directly.',
  },
  {
    name: 'Coolant distribution units and liquid loop',
    discipline: 'mechanical',
    measure: 'lot',
    share: 0.17,
    leadTimeWeeks: 36,
    installWeeks: 6,
    note: 'Only meaningful on a liquid-cooled hall; zero on an air-only build.',
  },
  {
    name: 'CRAH and air handling units',
    discipline: 'mechanical',
    measure: 'lot',
    share: 0.14,
    leadTimeWeeks: 30,
    installWeeks: 5,
    note: '',
  },
  {
    name: 'Pipework, pumps and valves',
    discipline: 'mechanical',
    measure: 'lot',
    share: 0.16,
    leadTimeWeeks: 18,
    installWeeks: 8,
    note: 'Long install rather than long lead: flushing and pressure testing.',
  },
  {
    name: 'BMS, EPMS and controls',
    discipline: 'mechanical',
    measure: 'lot',
    share: 0.11,
    leadTimeWeeks: 24,
    installWeeks: 8,
    note: 'Integration is what runs late here, not delivery.',
  },
  {
    name: 'Fire detection and suppression',
    discipline: 'mechanical',
    measure: 'lot',
    share: 0.12,
    leadTimeWeeks: 20,
    installWeeks: 6,
    note: 'Authority sign-off sits on the critical path to occupancy.',
  },

  // ----------------------------------------------------------------- fit-out
  {
    name: 'Racks, cabinets and containment',
    discipline: 'fitOut',
    measure: 'rack',
    share: 0.26,
    leadTimeWeeks: 16,
    installWeeks: 4,
    note: '',
  },
  {
    name: 'Structured cabling and fibre',
    discipline: 'fitOut',
    measure: 'rack',
    share: 0.22,
    leadTimeWeeks: 12,
    installWeeks: 6,
    note: '',
  },
  {
    name: 'DCIM, monitoring and metering',
    discipline: 'fitOut',
    measure: 'lot',
    share: 0.12,
    leadTimeWeeks: 18,
    installWeeks: 6,
    note: '',
  },
  {
    name: 'Physical security and access control',
    discipline: 'fitOut',
    measure: 'lot',
    share: 0.14,
    leadTimeWeeks: 16,
    installWeeks: 5,
    note: '',
  },
  {
    name: 'Commissioning, Levels 1 to 5',
    discipline: 'fitOut',
    measure: 'lot',
    share: 0.26,
    leadTimeWeeks: 4,
    installWeeks: 12,
    note: 'Last package on site and the one every COD date is actually waiting on.',
  },
];

const UNIT_LABEL: Record<Measure, string> = {
  lot: 'lot',
  mw: 'MW',
  rack: 'rack',
  ton: 'ton',
};

/**
 * How many of the unit this package is measured in.
 *
 * Never zero: a quantity of nothing makes the rate infinite and the package
 * unreadable. Where the real count is zero — racks on a case with no load
 * entered — it falls back to a single lot carrying the whole allowance.
 */
function quantityFor(measure: Measure, inputs: ModelInputs, arch: Architecture): number {
  const raw =
    measure === 'mw'
      ? inputs.technical.itLoadMw
      : measure === 'rack'
        ? arch.rackCount
        : measure === 'ton'
          ? arch.installedCoolingTons
          : 1;
  // A null tonnage means the rejection duty is unknown, which lands in the same branch as
  // a zero quantity and takes the existing unit fallback. That fallback is itself a
  // pre-existing wart — an unmeasured quantity becoming 1 is the same mistake in
  // miniature — but it predates this change and is not widened by it.
  return raw !== null && raw > 0 ? Math.round(raw * 100) / 100 : 1;
}

/**
 * The phase a package is bought for.
 *
 * Everything that is built once for the whole site — the shell, the HV intake —
 * is phase one. Everything that scales with deployed capacity is bought per
 * phase. Seeding one package per phase for those is the honest default: it is
 * how they are actually ordered, and it gives each phase its own order-by date
 * rather than one date that suits none of them.
 */
const SITE_WIDE = new Set<Discipline>(['shell']);

const SITE_WIDE_NAMES = new Set([
  'HV switchgear and ring main units',
  'Earthing, lightning protection and containment',
]);

function isSiteWide(t: PackageTemplate): boolean {
  return SITE_WIDE.has(t.discipline) || SITE_WIDE_NAMES.has(t.name);
}

let seq = 0;
const nextId = (): string => `pkg${Date.now().toString(36)}${(seq += 1).toString(36)}`;

/** Reset the id counter. Test-only: ids are otherwise monotonic for a session. */
export function resetPackageIds(): void {
  seq = 0;
}

export function newPackage(phase = 1): ProcurementPackage {
  return {
    id: nextId(),
    name: '',
    discipline: 'electrical',
    phase,
    quantity: 1,
    unit: 'lot',
    budgetRate: 0,
    budgetLeadTimeWeeks: 0,
    status: 'notStarted',
    quotes: [],
    awardedQuoteId: '',
    installWeeks: 4,
    note: '',
  };
}

export function newQuote(): VendorQuote {
  return {
    id: `q${Date.now().toString(36)}${(seq += 1).toString(36)}`,
    vendor: '',
    price: 0,
    leadTimeWeeks: 0,
    validUntil: '',
    note: '',
  };
}

/**
 * Seed a BOQ from the case, splitting each capex line across its packages.
 *
 * The share within a discipline is apportioned on the template shares, and the
 * last package in each discipline takes the rounding so the discipline's
 * packages add back to its capex line exactly.
 */
export function standardBoq(
  inputs: ModelInputs,
  capex: CapexBreakdown,
  arch: Architecture,
): ProcurementPackage[] {
  const lineOf: Record<Discipline, number> = {
    shell: capex.shell,
    electrical: capex.electrical,
    mechanical: capex.mechanical,
    fitOut: capex.fitOut,
  };
  const phases = Math.max(1, Math.round(inputs.technical.phases));
  const liquid = inputs.technical.dlcLoadKw > 0;

  const out: ProcurementPackage[] = [];
  for (const discipline of ['shell', 'electrical', 'mechanical', 'fitOut'] as Discipline[]) {
    const line = Math.max(0, lineOf[discipline]);
    const templates = TEMPLATES.filter(
      (t) =>
        t.discipline === discipline &&
        // A case with no liquid load has no CDUs to buy, and seeding the package
        // anyway would put a six-figure allowance against scope that does not
        // exist. Its share stays in the discipline and is re-spread below.
        (liquid || t.name !== 'Coolant distribution units and liquid loop'),
    );
    const shareTotal = templates.reduce((a, t) => a + t.share, 0);
    if (templates.length === 0 || shareTotal <= 0) continue;

    let allocated = 0;
    templates.forEach((t, index) => {
      const last = index === templates.length - 1;
      const amount = last
        ? line - allocated
        : Math.round((line * t.share) / shareTotal);
      allocated += amount;

      const perPhase = isSiteWide(t) ? 1 : phases;
      // Rounded once, then used for both the quantity and the rate, so
      // quantity × rate is the allocated amount rather than the amount plus
      // whatever the rounding left behind.
      const qty = Math.max(0.01, Math.round((quantityFor(t.measure, inputs, arch) / perPhase) * 100) / 100);

      for (let phase = 1; phase <= perPhase; phase += 1) {
        // The last phase takes the rounding for the same reason the last
        // package does.
        const phaseAmount =
          phase === perPhase
            ? amount - Math.round(amount / perPhase) * (perPhase - 1)
            : Math.round(amount / perPhase);
        out.push({
          id: nextId(),
          name: perPhase > 1 ? `${t.name} — phase ${phase}` : t.name,
          discipline,
          phase,
          quantity: qty,
          unit: UNIT_LABEL[t.measure],
          budgetRate: phaseAmount / qty,
          budgetLeadTimeWeeks: t.leadTimeWeeks,
          status: 'notStarted',
          quotes: [],
          awardedQuoteId: '',
          installWeeks: t.installWeeks,
          note: t.note,
        });
      }
    });
  }
  return out;
}

/**
 * Indicative lead times, for the rubric shown beside the package table.
 *
 * Exported so the UI states where a seeded lead time came from rather than
 * presenting it as a fact about this project.
 */
export const INDICATIVE_LEAD_TIMES: ReadonlyArray<{ name: string; weeks: number }> = TEMPLATES.map(
  (t) => ({ name: t.name, weeks: t.leadTimeWeeks }),
).sort((a, b) => b.weeks - a.weeks);

/** The seeded lead time for a package name, used when a package carries no quote. */
export function indicativeLeadTime(name: string): number {
  const base = name.replace(/ — phase \d+$/, '');
  return TEMPLATES.find((t) => t.name === base)?.leadTimeWeeks ?? 0;
}
