import type { BaselineProgramme, InstallDiscipline } from '../pmo/baseline.js';
import { WorkCalendar } from '../pmo/calendar.js';
import type { PackagePosition } from './engine.js';
import { PACKAGE_STATUS_LABEL, PACKAGE_STATUS_ORDER, type PackageStatus } from './types.js';

/**
 * TARPS — the Tracking and Reporting Procurement Schedule.
 *
 * The log a buyer actually works from: one row per package, the procurement cycle
 * across the columns, and a date in every cell. Its job is to answer one question
 * per package — *is this one late yet* — and to answer it early enough to matter,
 * which means dating the **requisition**, not the delivery. A log that tells you a
 * transformer is late when it was due on site tells you nothing you can act on.
 *
 * ## Every date is worked backwards from the programme
 *
 * The anchor is the day the package has to be on site, and that comes from the
 * baseline programme: the start of the activity that installs its discipline, in
 * its own phase. Not the phase COD, which is months later and would make every
 * package look comfortable, and not a second procurement timeline, which would be
 * a second set of dates free to disagree with the first.
 *
 * From that anchor the chain runs backwards through the vendor's own lead time to
 * the purchase order, and then back through the tender cycle to the requisition.
 * So a slip in the programme moves every procurement date with it, and a lead time
 * a vendor quotes longer than expected pushes the requisition date into the past
 * rather than quietly eating the float.
 *
 * ## What is a date and what is an estimate
 *
 * The **lead time** is the vendor's, where a vendor has quoted one; `PackagePosition`
 * marks when it is still only a planning allowance and this carries that mark
 * through, because a tracking log built on a planning figure is a plan, not a
 * tracker.
 *
 * The **tender cycle durations** — how long to finalise a specification, run a
 * tender, evaluate it technically and commercially, and get a purchase order
 * approved — are `estimated`. Nobody publishes them; they are a function of the
 * client's own approval chain. They are stated here as named constants with their
 * reasoning, they total sixty working days, and they are the first thing to
 * replace with the client's actual procurement procedure. See `PROCUREMENT` in
 * `src/engine/provenance.ts`.
 */

/**
 * The procurement cycle, in the order it happens.
 *
 * Deliberately the stages a purchase order actually passes through, and no more.
 * A log with twenty columns is one nobody keeps current, and a stale log is worse
 * than none — it is a stale log that people trust.
 */
export type TarpsMilestone =
  | 'requisition'
  | 'rfq'
  | 'bidsDue'
  | 'technicalEval'
  | 'commercialEval'
  | 'award'
  | 'manufacture'
  | 'fat'
  | 'shipment'
  | 'onSite'
  | 'installStart'
  | 'installComplete';

export const TARPS_MILESTONES: TarpsMilestone[] = [
  'requisition',
  'rfq',
  'bidsDue',
  'technicalEval',
  'commercialEval',
  'award',
  'manufacture',
  'fat',
  'shipment',
  'onSite',
  'installStart',
  'installComplete',
];

export const TARPS_MILESTONE_LABEL: Record<TarpsMilestone, string> = {
  requisition: 'Requisition raised',
  rfq: 'RFQ issued',
  bidsDue: 'Bids due',
  technicalEval: 'Technical evaluation',
  commercialEval: 'Commercial evaluation',
  award: 'Award / PO placed',
  manufacture: 'Manufacture starts',
  fat: 'Factory acceptance test',
  shipment: 'Ex works / shipped',
  onSite: 'Delivered to site',
  installStart: 'Installation starts',
  installComplete: 'Installed, ready for L2',
};

/** Short column heading for the matrix, where the full label will not fit. */
export const TARPS_MILESTONE_SHORT: Record<TarpsMilestone, string> = {
  requisition: 'REQ',
  rfq: 'RFQ',
  bidsDue: 'BIDS',
  technicalEval: 'TECH',
  commercialEval: 'COMM',
  award: 'PO',
  manufacture: 'MFG',
  fat: 'FAT',
  shipment: 'SHIP',
  onSite: 'SITE',
  installStart: 'INST',
  installComplete: 'DONE',
};

/**
 * The tender cycle, in working days, counted backwards from the purchase order.
 *
 * All `estimated`. They describe a competitive tender for major plant with a
 * client approval step, which is the process these packages are actually bought
 * through, and they total sixty working days — twelve weeks from raising a
 * requisition to placing an order. That is the figure worth arguing with: a client
 * with a standing framework agreement needs a fraction of it, and one with a board
 * approval gate needs more.
 *
 * They are separated rather than given as one number because the stages have
 * different owners. Engineering holds the specification and the technical
 * evaluation; procurement holds the tender and the commercial evaluation; the
 * client holds the approval. A single "twelve weeks" hides which of the three is
 * late.
 */
export const TENDER_CYCLE_DAYS: Record<'spec' | 'tender' | 'technical' | 'commercial' | 'approval', number> = {
  /** Requisition to RFQ: finalising the specification and the bid list. */
  spec: 10,
  /** RFQ to bids due: the tender period a vendor needs to price major plant. */
  tender: 20,
  /** Bids due to technical evaluation complete. */
  technical: 10,
  /** Technical to commercial evaluation and recommendation. */
  commercial: 10,
  /** Recommendation to purchase order, which is the client's approval. */
  approval: 10,
};

/** Working days from the tender being raised to the order being placed. */
export const TENDER_CYCLE_TOTAL_DAYS =
  TENDER_CYCLE_DAYS.spec +
  TENDER_CYCLE_DAYS.tender +
  TENDER_CYCLE_DAYS.technical +
  TENDER_CYCLE_DAYS.commercial +
  TENDER_CYCLE_DAYS.approval;

/**
 * Working days of transit, ex works to on site.
 *
 * `estimated`. Sea freight for containerised plant to a Gulf port with customs
 * clearance and inland haulage. Air freight is days and a domestic supplier is
 * hours, so this is the figure that moves most between projects; it is separated
 * from the manufacturing time because it is the part a buyer can buy back with
 * money when a programme is in trouble.
 */
export const TRANSIT_DAYS = 20;

/**
 * Where in the manufacturing window the factory acceptance test falls.
 *
 * `estimated`. Witnessed testing happens near the end of manufacture but before
 * despatch — taken here as four fifths of the way through the window between the
 * order and shipment. The exact point matters less than the fact that it is
 * *inside* the window: a programme that schedules the factory test after shipment
 * has witnessed nothing.
 */
export const FAT_POSITION_IN_MANUFACTURE = 0.8;

/**
 * Which programme activity a package has to be on site for.
 *
 * A package serves the installation of its own discipline, and the shell packages
 * serve the structure. Fit-out is its own activity. This is the join between the
 * two sections: change the programme and every procurement date moves.
 */
const INSTALL_ACTIVITY: Record<InstallDiscipline, string> = {
  shell: 'SUB',
  electrical: 'ELE',
  mechanical: 'MEC',
  fitOut: 'FIT',
};

/** How far through the status chain a package has actually got. */
function reachedThrough(status: PackageStatus): TarpsMilestone[] {
  const index = PACKAGE_STATUS_ORDER.indexOf(status);
  const reached: TarpsMilestone[] = [];
  // notStarted reaches nothing. Each later status carries the stages it implies.
  if (index >= PACKAGE_STATUS_ORDER.indexOf('rfqIssued')) reached.push('requisition', 'rfq');
  if (index >= PACKAGE_STATUS_ORDER.indexOf('bidsReceived')) reached.push('bidsDue');
  if (index >= PACKAGE_STATUS_ORDER.indexOf('evaluated')) reached.push('technicalEval', 'commercialEval');
  if (index >= PACKAGE_STATUS_ORDER.indexOf('awarded')) reached.push('award', 'manufacture');
  if (index >= PACKAGE_STATUS_ORDER.indexOf('delivered')) reached.push('fat', 'shipment', 'onSite');
  return reached;
}

export type TarpsCellState =
  /** Reached: the status chain says this has happened. */
  | 'done'
  /** Not reached and its date is still ahead. */
  | 'ahead'
  /** Not reached and its date has passed. */
  | 'late';

export interface TarpsCell {
  milestone: TarpsMilestone;
  /** The date this stage has to happen by, worked back from the programme. */
  plannedOn: string;
  state: TarpsCellState;
  /** Working days from today. Negative is overdue. */
  daysFromToday: number;
}

export type TarpsRisk = 'onTrack' | 'tight' | 'late' | 'unscheduled';

export interface TarpsRow {
  packageId: string;
  name: string;
  discipline: InstallDiscipline;
  phase: number;
  status: PackageStatus;
  statusLabel: string;
  /** The programme activity this package has to be on site for. */
  gatingActivityId: string;
  gatingActivityName: string;
  leadTimeWeeks: number;
  /** True when the lead time is a planning allowance, not a vendor's figure. */
  leadTimeIsPlanning: boolean;
  cells: TarpsCell[];
  /** Date the requisition had to be raised for the rest of the chain to work. */
  startBy: string;
  /** Working days between the chain's natural finish and the date it is needed. */
  floatDays: number;
  risk: TarpsRisk;
  /** One line a reader can act on. */
  note: string;
}

export interface TarpsSchedule {
  rows: TarpsRow[];
  today: string;
  /** Where the dates came from, for the section header. */
  basis: string;
  /** Packages with no gating activity in the programme, so no date could be set. */
  unscheduled: number;
  lateCount: number;
  tightCount: number;
  /** The worst float across the log: the number a report leads with. */
  worstFloatDays: number;
  /** Packages whose dates rest on a planning lead time rather than a quote. */
  planningLeadTimeCount: number;
  empty: boolean;
}

const MS_PER_DAY = 86_400_000;
const isoToday = (): string => new Date().toISOString().slice(0, 10);
const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_PER_DAY);

/**
 * Working weeks to working days.
 *
 * A vendor quotes "sixty weeks" meaning sixty calendar weeks of elapsed time, not
 * sixty weeks of five-day working. The type calls them working weeks, so they are
 * taken as five working days each — which is the same elapsed time, since the
 * calendar skips the weekends for us.
 */
const weeksToWorkDays = (weeks: number): number => Math.round(Math.max(0, weeks) * 5);

export function buildTarps(
  positions: readonly PackagePosition[],
  baseline: BaselineProgramme,
  today: string = isoToday(),
): TarpsSchedule {
  const calendar = new WorkCalendar(baseline.start);
  const activityById = new Map(baseline.activities.map((a) => [a.id, a]));

  const rows: TarpsRow[] = [];
  let unscheduled = 0;

  for (const position of positions) {
    const pkg = position.pkg;
    const discipline = pkg.discipline as InstallDiscipline;
    const activityKey = INSTALL_ACTIVITY[discipline];
    const gatingId = `P${pkg.phase}-${activityKey}`;
    const gating = activityById.get(gatingId);

    if (!gating || !activityKey) {
      // No activity to be on site for means no date can be worked back from, and
      // a log that invented one would be worse than a log that says so. This is
      // reachable: a package tagged to a phase the programme does not have.
      unscheduled += 1;
      rows.push({
        packageId: pkg.id,
        name: pkg.name,
        discipline,
        phase: pkg.phase,
        status: pkg.status,
        statusLabel: PACKAGE_STATUS_LABEL[pkg.status],
        gatingActivityId: gatingId,
        gatingActivityName: '',
        leadTimeWeeks: position.leadTimeWeeks,
        leadTimeIsPlanning: position.leadTimeIsPlanning,
        cells: [],
        startBy: '',
        floatDays: 0,
        risk: 'unscheduled',
        note:
          `Phase ${pkg.phase} has no ${activityKey ?? discipline} activity in the programme, so no ` +
          `on-site date can be worked back from. Check the package's phase against the delivery phases.`,
      });
      continue;
    }

    // ------------------------------------------------ backwards from the need
    // On site the working day before installation starts: arriving on the day
    // the crew does is arriving late.
    const onSiteIndex = Math.max(0, calendar.indexOf(gating.earlyStart) - 1);
    const leadDays = weeksToWorkDays(position.leadTimeWeeks);
    const installDays = weeksToWorkDays(pkg.installWeeks);

    const awardIndex = onSiteIndex - leadDays;
    const shipmentIndex = onSiteIndex - TRANSIT_DAYS;
    const manufactureIndex = awardIndex;
    const fatIndex = Math.round(awardIndex + (shipmentIndex - awardIndex) * FAT_POSITION_IN_MANUFACTURE);

    const commercialIndex = awardIndex - TENDER_CYCLE_DAYS.approval;
    const technicalIndex = commercialIndex - TENDER_CYCLE_DAYS.commercial;
    const bidsIndex = technicalIndex - TENDER_CYCLE_DAYS.technical;
    const rfqIndex = bidsIndex - TENDER_CYCLE_DAYS.tender;
    const requisitionIndex = rfqIndex - TENDER_CYCLE_DAYS.spec;

    const index: Record<TarpsMilestone, number> = {
      requisition: requisitionIndex,
      rfq: rfqIndex,
      bidsDue: bidsIndex,
      technicalEval: technicalIndex,
      commercialEval: commercialIndex,
      award: awardIndex,
      manufacture: manufactureIndex,
      fat: fatIndex,
      shipment: shipmentIndex,
      onSite: onSiteIndex,
      installStart: calendar.indexOf(gating.earlyStart),
      installComplete: calendar.indexOf(gating.earlyStart) + installDays,
    };

    const reached = new Set(reachedThrough(pkg.status));
    const cells: TarpsCell[] = TARPS_MILESTONES.map((milestone) => {
      const plannedOn = calendar.dayOf(index[milestone]);
      const days = daysBetween(today, plannedOn);
      const state: TarpsCellState = reached.has(milestone) ? 'done' : days < 0 ? 'late' : 'ahead';
      return { milestone, plannedOn, state, daysFromToday: days };
    });

    const startBy = calendar.dayOf(requisitionIndex);
    /**
     * Float is measured at the front of the chain, not the back.
     *
     * The whole cycle — tender, order, manufacture, transit — has to fit between
     * today and the day the plant is needed. What is left over is the float, and
     * it is negative when the chain no longer fits, which is knowable the moment
     * the package is created rather than at delivery.
     */
    const floatDays = requisitionIndex - calendar.indexOf(today < baseline.start ? baseline.start : today);

    const outstanding = cells.filter((c) => c.state === 'late');
    const risk: TarpsRisk = position.ordered
      ? // Once it is on order the tender cycle is history; what matters is whether
        // the delivery date still lands before the installation needs it.
        cells.find((c) => c.milestone === 'onSite')!.state === 'late'
        ? 'late'
        : 'onTrack'
      : floatDays < 0
        ? 'late'
        : floatDays <= TENDER_CYCLE_DAYS.tender
          ? 'tight'
          : 'onTrack';

    const note = (() => {
      if (position.ordered) {
        const onSite = cells.find((c) => c.milestone === 'onSite')!;
        return risk === 'late'
          ? `On order, but due on site ${onSite.plannedOn} for ${gating.name}, which is ${-onSite.daysFromToday} days ago. Chase the vendor and re-plan the installation.`
          : `On order. Due on site ${onSite.plannedOn}, ${onSite.daysFromToday} days out, for ${gating.name}.`;
      }
      if (floatDays < 0) {
        return (
          `Already late to start. A ${position.leadTimeWeeks}-week lead time plus the ` +
          `${TENDER_CYCLE_TOTAL_DAYS}-day tender cycle needed the requisition raised by ${startBy}, ` +
          `which is ${-floatDays} working days ago. Either shorten the tender, buy the lead time back with ` +
          `freight, or move ${gating.name}.`
        );
      }
      if (risk === 'tight') {
        return `Requisition due by ${startBy}: ${floatDays} working days of cover, less than the tender period itself.`;
      }
      return `Requisition due by ${startBy}, ${floatDays} working days out. ${outstanding.length} stage(s) already overdue.`;
    })();

    rows.push({
      packageId: pkg.id,
      name: pkg.name,
      discipline,
      phase: pkg.phase,
      status: pkg.status,
      statusLabel: PACKAGE_STATUS_LABEL[pkg.status],
      gatingActivityId: gatingId,
      gatingActivityName: gating.name,
      leadTimeWeeks: position.leadTimeWeeks,
      leadTimeIsPlanning: position.leadTimeIsPlanning,
      cells,
      startBy,
      floatDays,
      risk,
      note,
    });
  }

  rows.sort((a, b) => a.floatDays - b.floatDays || a.name.localeCompare(b.name));

  const scheduled = rows.filter((r) => r.risk !== 'unscheduled');
  return {
    rows,
    today,
    basis:
      `On-site dates from the baseline programme's installation activities; lead times from the awarded or ` +
      `quoted vendor where there is one. The ${TENDER_CYCLE_TOTAL_DAYS}-working-day tender cycle and the ` +
      `${TRANSIT_DAYS}-day transit allowance are estimates — replace them with your own procurement procedure.`,
    unscheduled,
    lateCount: rows.filter((r) => r.risk === 'late').length,
    tightCount: rows.filter((r) => r.risk === 'tight').length,
    // A log with nothing in it has no worst float, and reporting zero would read
    // as "no float", which is the opposite of "nothing measured".
    worstFloatDays: scheduled.length === 0 ? 0 : Math.min(...scheduled.map((r) => r.floatDays)),
    planningLeadTimeCount: rows.filter((r) => r.leadTimeIsPlanning).length,
    empty: rows.length === 0,
  };
}
