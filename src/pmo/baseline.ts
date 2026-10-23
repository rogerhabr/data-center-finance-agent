import { WorkCalendar, isWorkDay } from './calendar.js';
import { schedule, type RelationType, type ScheduleInput, type ScheduleResult } from './schedule.js';
import type { ProgrammePhase, ProgrammeSnapshot } from './programme.js';
import type { ModelInputs } from '../engine/types.js';

/**
 * The first programme, built so the user has something to change.
 *
 * A finance case carries three numbers about time — construction months, phase
 * count, phase spacing — and a planner cannot argue with three numbers. This
 * turns them into a scheduled network: a deliverable-oriented work breakdown, the
 * activities under it, real predecessors with lags, and a forward and backward
 * pass that computes the driving path and the float. It is the thing the
 * contractor's programme replaces, and until it arrives it is the only thing that
 * can be interrogated.
 *
 * ## What is standards-based and what is not
 *
 * **The structure** follows conventional practice: a deliverable-oriented work
 * breakdown in the manner of PMI's *Practice Standard for Work Breakdown
 * Structures*, at roughly the level of detail AACE International's Recommended
 * Practice 37R-06 calls a Level 2 management schedule — summary activities that
 * roll up to milestones, not the Level 3 control schedule a contractor works to.
 * The commissioning breakdown is the five-level model the data centre industry
 * uses throughout: L1 factory witness, L2 delivery and installation checks, L3
 * pre-functional and point-to-point, L4 functional performance, L5 integrated
 * systems test. That sequence is also the shape of the commissioning process in
 * ASHRAE Guideline 0 and Standard 202, and the integrated test is what an Uptime
 * Institute Tier Certification of Constructed Facility demonstrates against.
 *
 * **The durations are not published and are not claimed to be.** Nobody
 * publishes "how long does superstructure take on a 30 MW data centre", because
 * the answer is a function of the site, the market and the contractor. So every
 * duration below is `estimated`, and they are *shares of a window you set* rather
 * than predictions of one. The template is authored against an eighteen-month
 * construction window — 391 working days on a five-day week — and its driving
 * path is exactly that, so an eighteen-month case scales by one. Any other window
 * scales every duration and lag proportionally, and the scale factor is reported
 * so nobody mistakes a stretched template for a considered plan.
 *
 * See `PROGRAMME` in `src/engine/provenance.ts` for the entry per figure.
 *
 * ## What it is pinned to
 *
 * The finance model already commits to a date: `startDate` plus
 * `constructionMonths` is phase one's COD, and revenue starts there. The
 * programme is pinned to that date as a must-finish-by, **not** allowed to move
 * it. So when the sequence does not fit the window the programme reports negative
 * float on the driving path rather than quietly finishing later than the model
 * says it earns. Two numbers for one date would be a defect; this way there is
 * one date and a float figure that says whether it is achievable.
 */

/**
 * The window the template is authored against, in months.
 *
 * Eighteen months is the construction duration a new-build data centre shell and
 * core plus fit-out is commonly programmed to, and it is the figure this baseline
 * was laid out for. It is a *reference*, not a constraint: the generator reads
 * `constructionMonths` off the case and scales to it.
 */
export const TEMPLATE_WINDOW_MONTHS = 18;

/**
 * Working days of *work* on the driving path of the template as authored.
 *
 * Derived, and reproduced by a test rather than asserted: the durations and lags
 * below were chosen so the forward pass occupies working-day indices 0 to 389 and
 * lands the ready-for-service milestone on index 390.
 *
 * Why 390 and not 391. An eighteen-month span starting on a working day contains
 * 391 working days counted inclusively, but the last of them is ready-for-service
 * itself — the first day the facility earns, which is the day *after* the last day
 * worked. So the work is 390 days and the milestone is the 391st. Pinning the work
 * to the COD date instead put the milestone one day beyond the date the finance
 * model earns from, and the programme and the model disagreed by a day about the
 * only date they share.
 */
export const TEMPLATE_CRITICAL_PATH_DAYS = 390;

/** A branch of the work breakdown. Codes ascend in the order work happens. */
export interface WbsNode {
  code: string;
  name: string;
}

export const WBS: Record<string, WbsNode> = {
  design: { code: '1000', name: 'DESIGN AND APPROVALS' },
  procurement: { code: '2000', name: 'LONG-LEAD PROCUREMENT' },
  enabling: { code: '3100', name: 'ENABLING WORKS AND EARTHWORKS' },
  substructure: { code: '3200', name: 'SUBSTRUCTURE' },
  superstructure: { code: '3300', name: 'SUPERSTRUCTURE AND ENVELOPE' },
  electrical: { code: '4100', name: 'ELECTRICAL INSTALLATION' },
  mechanical: { code: '4200', name: 'MECHANICAL INSTALLATION' },
  fitOut: { code: '4300', name: 'FIT-OUT AND WHITE SPACE' },
  commissioning: { code: '5000', name: 'COMMISSIONING' },
  handover: { code: '6000', name: 'HANDOVER AND READY FOR SERVICE' },
};

export type WbsKey = keyof typeof WBS;

/** The capex line an activity installs, so a package can be tied to a date. */
export type InstallDiscipline = 'shell' | 'electrical' | 'mechanical' | 'fitOut';

interface TemplateRelation {
  key: string;
  type: RelationType;
  /** Working days against the eighteen-month reference window. */
  lagDays: number;
}

interface TemplateActivity {
  key: string;
  name: string;
  wbs: WbsKey;
  /** Working days against the eighteen-month reference window. Zero is a milestone. */
  days: number;
  predecessors: TemplateRelation[];
  /** Which capex line this installs. Absent for design, procurement and testing. */
  discipline?: InstallDiscipline;
  /** Commissioning level, where the activity is one. */
  cxLevel?: 1 | 2 | 3 | 4 | 5;
  /** Why this duration and this relation. Shown in the UI beside the activity. */
  rationale: string;
}

/**
 * One delivery phase, as a network.
 *
 * Every phase carries the whole block, including its own design coordination.
 * That is deliberate: a later phase has its own shop drawings, its own IFC
 * release and its own long-lead order, and giving phase two a shorter block than
 * phase one would break the identity the finance model depends on — each phase's
 * COD is its own start plus the same construction window.
 *
 * Long-lead procurement gates the electrical and mechanical installation, which
 * is why it drives this programme rather than the structure does. That is not an
 * artefact of the template: transformer, switchgear and generator lead times have
 * been the binding constraint on data centre delivery throughout, and a baseline
 * that showed the superstructure driving would be teaching the reader the wrong
 * thing on day one.
 */
const TEMPLATE: TemplateActivity[] = [
  {
    key: 'NTP',
    name: 'Notice to proceed',
    wbs: 'design',
    days: 0,
    predecessors: [],
    rationale: 'The phase start. Everything hangs off it, so it is a milestone rather than an activity.',
  },
  {
    key: 'DES',
    name: 'Detailed design to IFC',
    wbs: 'design',
    days: 85,
    predecessors: [{ key: 'NTP', type: 'FS', lagDays: 0 }],
    rationale:
      'Four months to take a fixed concept to issued-for-construction. It does not drive, but the long-lead award hangs off it and that does.',
  },
  {
    key: 'PRM_AWD',
    name: 'Long-lead package award',
    wbs: 'procurement',
    days: 40,
    predecessors: [{ key: 'DES', type: 'SS', lagDays: 35 }],
    rationale:
      'Tender and award of switchgear, transformers, UPS, generators and chillers. Starts once design is far enough to specify them, which is the SS+35, not once it is finished.',
  },
  {
    key: 'PRM_MFG',
    name: 'Long-lead manufacture, factory test and delivery',
    wbs: 'procurement',
    days: 126,
    predecessors: [{ key: 'PRM_AWD', type: 'FS', lagDays: 0 }],
    rationale:
      'Six months from order to on site. This is the activity that drives the programme, and the Procurement section checks it against the lead times your packages actually quote.',
  },
  {
    key: 'MOB',
    name: 'Mobilisation and site establishment',
    wbs: 'enabling',
    days: 20,
    predecessors: [{ key: 'NTP', type: 'FS', lagDays: 0 }],
    discipline: 'shell',
    rationale: 'Hoarding, access, welfare, temporary power. A month, in parallel with design.',
  },
  {
    key: 'ENB',
    name: 'Earthworks, piling and enabling works',
    wbs: 'enabling',
    days: 50,
    predecessors: [{ key: 'MOB', type: 'FS', lagDays: 0 }],
    discipline: 'shell',
    rationale: 'Bulk excavation and piling. Follows mobilisation because it needs the access it builds.',
  },
  {
    key: 'SUB',
    name: 'Substructure, foundations and ground slab',
    wbs: 'substructure',
    days: 60,
    predecessors: [{ key: 'ENB', type: 'FS', lagDays: -10 }],
    discipline: 'shell',
    rationale:
      'Overlaps the tail of piling by two weeks, which is how foundations are actually sequenced — pile caps start behind the rig, not after it leaves.',
  },
  {
    key: 'SUP',
    name: 'Superstructure, envelope and roof',
    wbs: 'superstructure',
    days: 95,
    predecessors: [{ key: 'SUB', type: 'FS', lagDays: -15 }],
    discipline: 'shell',
    rationale:
      'Steel, decks, cladding and roof to weathertight. Overlaps the slab by three weeks; frame erection follows the slab pour bay by bay.',
  },
  {
    key: 'ELE',
    name: 'Electrical installation and terminations',
    wbs: 'electrical',
    days: 120,
    predecessors: [
      { key: 'SUP', type: 'FS', lagDays: -45 },
      { key: 'PRM_MFG', type: 'FS', lagDays: 0 },
    ],
    discipline: 'electrical',
    rationale:
      'Containment, cable, switchgear, UPS and generators. Two predecessors, and which one binds is the whole point: it can start nine weeks before the envelope is finished, but it cannot start before the plant is on site.',
  },
  {
    key: 'MEC',
    name: 'Mechanical installation and pipework',
    wbs: 'mechanical',
    days: 120,
    predecessors: [
      { key: 'ELE', type: 'SS', lagDays: 0 },
      { key: 'PRM_MFG', type: 'FS', lagDays: 0 },
    ],
    discipline: 'mechanical',
    rationale:
      'Chillers, CDUs, pipework and air handling, run alongside the electrical installation rather than after it. Same plant-delivery gate.',
  },
  {
    key: 'FIT',
    name: 'Fit-out, containment and white space',
    wbs: 'fitOut',
    days: 70,
    predecessors: [
      { key: 'SUP', type: 'FS', lagDays: 0 },
      { key: 'ELE', type: 'SS', lagDays: 35 },
    ],
    discipline: 'fitOut',
    rationale:
      'Raised floor, containment, racks and busway. Needs the envelope closed and the electrical installation seven weeks underway.',
  },
  {
    key: 'CX1',
    name: 'L1 factory witness testing',
    wbs: 'commissioning',
    days: 30,
    predecessors: [{ key: 'PRM_MFG', type: 'SS', lagDays: 40 }],
    cxLevel: 1,
    rationale:
      'Witnessed testing at the works, during manufacture rather than after it. Off the driving path, and moving it onto the path is how a programme loses two months without noticing.',
  },
  {
    key: 'CX2',
    name: 'L2 delivery and installation checks',
    wbs: 'commissioning',
    days: 40,
    predecessors: [{ key: 'ELE', type: 'SS', lagDays: 55 }],
    cxLevel: 2,
    rationale: 'Receipt inspection and installation verification, tracking the installation as it proceeds.',
  },
  {
    key: 'CX3',
    name: 'L3 pre-functional and point-to-point',
    wbs: 'commissioning',
    days: 30,
    predecessors: [
      { key: 'ELE', type: 'FS', lagDays: 0 },
      { key: 'MEC', type: 'FS', lagDays: 0 },
    ],
    cxLevel: 3,
    rationale:
      'Static checks, point-to-point and energisation. Needs both installations complete, which is what makes the commissioning tail sit on the critical path.',
  },
  {
    key: 'CX4',
    name: 'L4 functional performance testing',
    wbs: 'commissioning',
    days: 25,
    predecessors: [{ key: 'CX3', type: 'FS', lagDays: 0 }],
    cxLevel: 4,
    rationale: 'Each system proved against its design intent, on load banks.',
  },
  {
    key: 'CX5',
    name: 'L5 integrated systems test',
    wbs: 'commissioning',
    days: 14,
    predecessors: [
      { key: 'CX4', type: 'FS', lagDays: 0 },
      { key: 'FIT', type: 'FS', lagDays: 0 },
    ],
    cxLevel: 5,
    rationale:
      'The whole facility at full load, including utility failure and black start. This is the test a Tier certification of the constructed facility is demonstrated against, and it is the last thing before service.',
  },
  {
    key: 'COD',
    name: 'Ready for service',
    wbs: 'handover',
    days: 0,
    predecessors: [{ key: 'CX5', type: 'FS', lagDays: 0 }],
    rationale:
      'The date the finance model starts earning. The programme is pinned to it rather than allowed to move it.',
  },
];

export interface BaselineActivity {
  /** P6-style activity id, unique across phases: `P1-ELE`. */
  id: string;
  name: string;
  /** 1-based delivery phase. */
  phase: number;
  wbs: WbsNode;
  wbsKey: WbsKey;
  durationDays: number;
  milestone: boolean;
  discipline?: InstallDiscipline;
  cxLevel?: 1 | 2 | 3 | 4 | 5;
  rationale: string;
  predecessors: Array<{ id: string; type: RelationType; lagDays: number }>;
  earlyStart: string;
  earlyFinish: string;
  lateStart: string;
  lateFinish: string;
  totalFloatDays: number;
  freeFloatDays: number;
  critical: boolean;
}

export interface BaselineProgramme {
  /** Where every figure came from, in one line, for the section header. */
  basis: string;
  projectName: string;
  start: string;
  finish: string;
  /** The date the finance model commits to for the last phase. */
  requiredFinish: string;
  /**
   * Working days between where the network lands and the date required. Negative
   * means the standard sequence does not fit the window the case allows.
   */
  slackToRequiredDays: number;
  worstFloatDays: number;
  /** Template days per real day. One when the case is an eighteen-month build. */
  scale: number;
  constructionMonths: number;
  phases: number;
  activities: BaselineActivity[];
  /**
   * Per phase, the COD the programme computes and the one the model asserts.
   *
   * `modelIsWorkDay` matters: a model COD on a Saturday is reported by the
   * programme as the following Monday, which is a variance of two calendar days
   * and no overrun at all. Without the flag that reads identically to a sequence
   * that genuinely does not fit, and the two want opposite responses.
   */
  phaseCod: Array<{
    phase: number;
    programme: string;
    model: string;
    varianceDays: number;
    modelIsWorkDay: boolean;
  }>;
  drivingPath: BaselineActivity[];
}

const MS_PER_DAY = 86_400_000;

/** Calendar months added to an ISO day, clamped to the month's last day. */
function addMonths(day: string, months: number): string {
  const d = new Date(`${day}T00:00:00Z`);
  const target = new Date(d);
  target.setUTCMonth(target.getUTCMonth() + Math.round(months));
  // A 31st landing in a 30-day month rolls forward in JavaScript; pull it back so
  // "eighteen months after the 31st" is the last day of that month, not the 1st.
  if (target.getUTCDate() !== d.getUTCDate()) target.setUTCDate(0);
  return target.toISOString().slice(0, 10);
}

const daysBetween = (a: string, b: string): number =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / MS_PER_DAY);

/**
 * The COD the finance model commits to for a phase, 1-based.
 *
 * Read from the same three inputs `runModel` reads, so there is one definition of
 * the date and the programme is checked against it rather than carrying a second.
 */
export function modelCodDate(inputs: ModelInputs, phase: number): string {
  const t = inputs.technical;
  const months = Math.max(0, Math.round(t.constructionMonths)) + (phase - 1) * Math.max(0, Math.round(t.phaseSpacingMonths));
  return addMonths(inputs.technical.startDate, months);
}

export function buildBaseline(inputs: ModelInputs, projectName = 'Baseline programme'): BaselineProgramme {
  const t = inputs.technical;
  const phases = Math.max(1, Math.round(t.phases));
  const spacing = Math.max(0, Math.round(t.phaseSpacingMonths));
  const constructionMonths = Math.max(1, Math.round(t.constructionMonths));

  /**
   * Calibrate the template to the case, exactly as a performance curve is
   * calibrated to a rating point: the shape is the template's, the scale is the
   * case's.
   *
   * The anchor is the working-day index of phase one's COD **as the calendar
   * actually falls**, not an average month length. Scaling to 21.74 working days
   * a month left the programme one to two days either side of the model's date
   * depending on where the weekends landed, and a programme that disagrees with
   * the model about the date it is pinned to is the two-numbers-for-one-quantity
   * defect in its most visible form. Anchoring on the real index makes phase
   * one's COD land on the model's COD exactly, for every start date.
   */
  const calendar = new WorkCalendar(t.startDate);
  const firstCodIndex = calendar.indexOf(modelCodDate(inputs, 1));
  const scale = firstCodIndex / TEMPLATE_CRITICAL_PATH_DAYS;
  // A summary activity never rounds away to nothing. Zero-day entries are
  // milestones and stay milestones.
  const scaled = (days: number): number => (days === 0 ? 0 : Math.max(1, Math.round(days * scale)));
  const scaledLag = (days: number): number => Math.round(days * scale);

  const meta = new Map<string, { template: TemplateActivity; phase: number }>();

  /**
   * Build the network, optionally holding each phase's COD open by a few days.
   *
   * Called twice. Rounding every scaled duration to a whole day leaves a residue
   * of a day or two against the date being calibrated to, so the first pass
   * measures that residue and the second absorbs it into the lag before
   * ready-for-service. The result is that the programme's COD is the model's COD
   * exactly, for every window, rather than to within a day or two.
   */
  const buildNetwork = (codLag: Map<number, number>): ScheduleInput[] => {
    const out: ScheduleInput[] = [];
    for (let p = 1; p <= phases; p += 1) {
      const phaseStart = addMonths(t.startDate, (p - 1) * spacing);
      for (const activity of TEMPLATE) {
        const id = `P${p}-${activity.key}`;
        meta.set(id, { template: activity, phase: p });
        out.push({
          id,
          durationDays: scaled(activity.days),
          predecessors: activity.predecessors.map((r) => ({
            id: `P${p}-${r.key}`,
            type: r.type,
            lagDays: scaledLag(r.lagDays) + (activity.key === 'COD' ? (codLag.get(p) ?? 0) : 0),
          })),
          // Each phase is held to its own funded start. Without this every phase
          // would collapse onto the first, because nothing in the network connects
          // them — which is correct: they are concurrent builds, not a sequence.
          startNoEarlierThan: activity.key === 'NTP' ? phaseStart : undefined,
        });
      }
    }
    return out;
  };

  const requiredFinish = modelCodDate(inputs, phases);
  /**
   * The deadline is on the *work*, one working day before ready-for-service.
   *
   * A milestone occupies no time and sits at the exclusive finish index, so it
   * reads as the first day of service — the day after the last day worked, which
   * is exactly what ready-for-service means. Pinning the work to the COD date
   * itself therefore landed the milestone a day beyond the date the finance model
   * earns from, and the programme and the model disagreed by one day about the
   * only date they share. Pinning the day before puts them on the same day.
   */
  const codIndex = calendar.indexOf(requiredFinish);
  const workMustFinishBy = calendar.dayOf(Math.max(0, codIndex - 1));

  const firstPass = schedule(buildNetwork(new Map()), t.startDate, {
    mustFinishBy: workMustFinishBy,
  });
  /**
   * The residue, per phase, and only ever taken up as slack.
   *
   * A positive residue means the rounded network is shorter than the date
   * requires, so the milestone is held open to sit on the model's date and the
   * spare days read as float upstream, which is what they are. A negative residue
   * means the sequence overran, and that is the finding: the milestone is left
   * where it lands, the variance is reported, and the driving path carries
   * negative float. Pulling ready-for-service *earlier* to hit the date would be
   * writing the answer in.
   */
  const codLag = new Map<number, number>();
  for (let p = 1; p <= phases; p += 1) {
    const target = calendar.indexOf(modelCodDate(inputs, p));
    const actual = firstPass.byId.get(`P${p}-COD`)!.earlyStartIndex;
    codLag.set(p, Math.max(0, target - actual));
  }

  const result: ScheduleResult = schedule(buildNetwork(codLag), t.startDate, {
    mustFinishBy: workMustFinishBy,
  });

  const activities: BaselineActivity[] = result.activities.map((s) => {
    const { template, phase } = meta.get(s.id)!;
    return {
      id: s.id,
      name: phases > 1 ? `${template.name} — phase ${phase}` : template.name,
      phase,
      wbs: WBS[template.wbs]!,
      wbsKey: template.wbs,
      durationDays: s.durationDays,
      milestone: template.days === 0,
      discipline: template.discipline,
      cxLevel: template.cxLevel,
      rationale: template.rationale,
      predecessors: template.predecessors.map((r) => ({
        id: `P${phase}-${r.key}`,
        type: r.type,
        lagDays: scaledLag(r.lagDays) + (template.key === 'COD' ? (codLag.get(phase) ?? 0) : 0),
      })),
      earlyStart: s.earlyStart,
      earlyFinish: s.earlyFinish,
      lateStart: s.lateStart,
      lateFinish: s.lateFinish,
      totalFloatDays: s.totalFloatDays,
      freeFloatDays: s.freeFloatDays,
      critical: s.critical,
    };
  });

  const byId = new Map(activities.map((a) => [a.id, a]));

  const phaseCod = Array.from({ length: phases }, (_, i) => {
    const phase = i + 1;
    const programme = byId.get(`P${phase}-COD`)!.earlyStart;
    const model = modelCodDate(inputs, phase);
    return {
      phase,
      programme,
      model,
      varianceDays: daysBetween(model, programme),
      modelIsWorkDay: isWorkDay(model),
    };
  });

  return {
    basis:
      `Structure per conventional deliverable-oriented WBS practice and the five-level commissioning model; ` +
      `durations are estimated shares of the ${constructionMonths}-month window this case sets, scaled ` +
      `${scale.toFixed(3)}x from an ${TEMPLATE_WINDOW_MONTHS}-month template. Five-day week, no site holidays.`,
    projectName,
    start: result.start,
    finish: result.finish,
    requiredFinish,
    slackToRequiredDays: result.slackToDeadlineDays ?? 0,
    worstFloatDays: result.worstFloatDays,
    scale,
    constructionMonths,
    phases,
    activities,
    phaseCod,
    drivingPath: result.drivingPath.map((id) => byId.get(id)!).filter(Boolean),
  };
}

/**
 * The baseline, reduced to the same snapshot an imported `.xer` produces.
 *
 * So that every consumer downstream — the PMO reading, the procurement dates, the
 * agent findings — works on one type with two sources rather than branching on
 * where the programme came from. `source` is the only thing that differs, and it
 * differs because a generated baseline should never be mistaken for the
 * contractor's programme.
 */
export function baselineSnapshot(baseline: BaselineProgramme): ProgrammeSnapshot {
  const byWbs = new Map<string, BaselineActivity[]>();
  for (const a of baseline.activities) {
    const list = byWbs.get(a.wbs.name);
    if (list) list.push(a);
    else byWbs.set(a.wbs.name, [a]);
  }

  const phases: ProgrammePhase[] = [...byWbs.entries()].map(([name, list]) => ({
    name,
    activities: list.length,
    complete: 0,
    percentComplete: 0,
    earliestStart: list.reduce<string | null>((a, x) => (a === null || x.earlyStart < a ? x.earlyStart : a), null),
    latestFinish: list.reduce<string | null>((a, x) => (a === null || x.earlyFinish > a ? x.earlyFinish : a), null),
  }));

  const floated = baseline.activities;
  return {
    source: 'baseline',
    projectName: baseline.projectName,
    shortName: 'BASELINE',
    p6Version: '',
    exportedOn: '',
    // A baseline has no history: nothing has happened yet, so the data date is
    // its own start. Reporting today's date would make the first month look
    // complete the moment the case is opened.
    dataDate: baseline.start,
    plannedStart: baseline.start,
    plannedFinish: baseline.requiredFinish,
    scheduledFinish: baseline.finish,
    finishVarianceDays: daysBetween(baseline.requiredFinish, baseline.finish),
    activityCount: baseline.activities.length,
    completeCount: 0,
    activeCount: 0,
    notStartedCount: baseline.activities.length,
    percentComplete: 0,
    criticalCount: baseline.activities.filter((a) => a.critical).length,
    negativeFloatCount: baseline.activities.filter((a) => a.totalFloatDays < 0).length,
    floatedCount: floated.length,
    worstFloatDays: baseline.worstFloatDays,
    milestones: baseline.activities
      .filter((a) => a.milestone)
      .map((a) => ({
        code: a.id,
        name: a.name,
        planned: a.earlyStart,
        forecast: a.earlyStart,
        actual: null,
        status: 'notStarted' as const,
        slipDays: 0,
        floatDays: a.totalFloatDays,
      })),
    phases,
  };
}
