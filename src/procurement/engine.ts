import type { CapexBreakdown, ModelInputs } from '../engine/types.js';
import type { ProgrammeSnapshot } from '../pmo/programme.js';
import {
  DISCIPLINES,
  DISCIPLINE_LABEL,
  PACKAGE_STATUS_LABEL,
  type Discipline,
  type ProcurementAlert,
  type ProcurementInputs,
  type ProcurementPackage,
  type VendorQuote,
} from './types.js';

/**
 * The procurement position, recomputed from the packages every time anything
 * moves.
 *
 * Two things drive it and both come from outside this module. The **cost
 * assumptions** say what each discipline was allowed to cost, so a committed
 * position can be reconciled against the case rather than only against its own
 * BOQ. The **programme** says when each phase goes live, so every package has a
 * date it must be on site by and therefore a date it must be ordered by. Change
 * the phasing on Architecture, or import a P6 baseline, and every order-by date
 * in here moves.
 *
 * That is the whole point of the section: a lead time is only a number until it
 * is measured against a date somebody else owns.
 */

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DAYS_PER_WEEK = 7;

export interface PackagePosition {
  pkg: ProcurementPackage;
  budget: number;
  /** Signed. Zero until the package is awarded. */
  committed: number;
  /** Best current estimate of the out-turn. */
  forecast: number;
  /** Forecast less budget. Positive is over. */
  variance: number;
  variancePct: number;
  quoteCount: number;
  /** Cheapest live quote, for comparison against whatever was awarded. */
  bestQuote: VendorQuote | null;
  awardedQuote: VendorQuote | null;
  /** Lead time in use: the awarded vendor's, else the longest quoted, else the planning figure. */
  leadTimeWeeks: number;
  /** True when that lead time is a planning allowance, not a figure a vendor stated. */
  leadTimeIsPlanning: boolean;
  /** When the capacity this serves goes live. */
  phaseLiveOn: string | null;
  /** Latest it can arrive on site and still be installed in time. */
  requiredOnSite: string | null;
  /** Latest it can be ordered: on site, less the lead time. */
  orderBy: string | null;
  /** Days from today to the order-by date. Negative is already late. */
  daysToOrderBy: number | null;
  /** True once the package is committed, after which the order-by date is moot. */
  ordered: boolean;
}

export interface ProcurementPosition {
  packages: PackagePosition[];
  byDiscipline: Array<{
    discipline: Discipline;
    label: string;
    budget: number;
    committed: number;
    forecast: number;
    /** The capex line this reconciles against, from the cost assumptions. */
    assumption: number;
    /** Forecast less the assumption. Positive means the case is under-costed. */
    againstAssumption: number;
    packages: number;
  }>;
  budget: number;
  committed: number;
  forecast: number;
  variance: number;
  /** Share of packages by count that are awarded or beyond. */
  committedPct: number;
  /** Contingency in the funded cost, and what procurement has eaten of it. */
  contingency: number;
  contingencyUsedPct: number;
  alerts: ProcurementAlert[];
  /** True when there is nothing loaded yet — a blank BOQ is not a clean position. */
  empty: boolean;
}

export function packageBudget(p: ProcurementPackage): number {
  return Math.max(0, p.quantity) * Math.max(0, p.budgetRate);
}

/** The quote actually awarded, if any. */
function awarded(p: ProcurementPackage): VendorQuote | null {
  return p.quotes.find((q) => q.id === p.awardedQuoteId) ?? null;
}

/** Cheapest quote on the table. */
function cheapest(p: ProcurementPackage): VendorQuote | null {
  return p.quotes.reduce<VendorQuote | null>(
    (best, q) => (best === null || q.price < best.price ? q : best),
    null,
  );
}

const iso = (d: Date): string => d.toISOString().slice(0, 10);

function addDays(day: string, days: number): string {
  return iso(new Date(Date.parse(`${day}T00:00:00Z`) + days * MS_PER_DAY));
}

function daysFrom(today: string, day: string): number {
  return Math.round((Date.parse(`${day}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / MS_PER_DAY);
}

/**
 * When each delivery phase goes live.
 *
 * The model's own phasing is the default: contract closing plus the
 * construction duration, plus the spacing for each phase after the first. A
 * loaded P6 programme overrides it, because a real schedule beats an assumed
 * one — and if the programme is late, every order-by date in the section should
 * move with it rather than staying comfortably wrong.
 */
export function phaseLiveDates(
  inputs: ModelInputs,
  programme: ProgrammeSnapshot | null,
): string[] {
  const t = inputs.technical;
  const phases = Math.max(1, Math.round(t.phases));
  const start = /^\d{4}-\d{2}-\d{2}$/.test(t.startDate) ? t.startDate : iso(new Date());

  const modelDates = Array.from({ length: phases }, (_, i) =>
    addDays(start, Math.round((t.constructionMonths + i * t.phaseSpacingMonths) * 30.44)),
  );
  if (!programme) return modelDates;

  // The programme gives one finish, not one per phase. Anchor the last phase on
  // it and keep the model's spacing behind it, so a slipped programme pushes
  // every phase back by the same amount rather than compressing the build.
  const finish = programme.scheduledFinish ?? programme.plannedFinish;
  if (!finish) return modelDates;
  const shift = daysFrom(modelDates[phases - 1], finish);
  return modelDates.map((d) => addDays(d, shift));
}

export function runProcurement(
  inputs: ModelInputs,
  capex: CapexBreakdown,
  programme: ProgrammeSnapshot | null,
  today: string = iso(new Date()),
): ProcurementPosition {
  // Never trust the caller to have hydrated. A model restored from the account
  // carries whatever JSON was written the day it was saved, and one saved before
  // this section existed has no `procurement` key at all — reading `.packages`
  // off it threw, React unmounted, and the user got a black screen with nothing
  // on it. An unentered BOQ is an empty one, not an exception.
  const proc: ProcurementInputs = inputs.procurement ?? {
    packages: [],
    bufferWeeks: 0,
    contingencyTolerancePct: 0,
  };
  const live = phaseLiveDates(inputs, programme);
  const alerts: ProcurementAlert[] = [];

  const positions: PackagePosition[] = (proc.packages ?? []).map((pkg) => {
    const budget = packageBudget(pkg);
    const award = awarded(pkg);
    const best = cheapest(pkg);
    const committed = award ? award.price : 0;
    // Forecast walks down from certainty: what is signed, else what is on the
    // table, else the budget. Never the average of the quotes — nobody buys the
    // average.
    const forecast = award ? award.price : (best?.price ?? budget);
    const variance = forecast - budget;

    // The longest quoted lead time, not the shortest: until a vendor is chosen
    // the exposure is the worst one still in play. With nothing quoted at all it
    // falls back to the package's planning figure, so a BOQ that has only just
    // been loaded still schedules against something.
    const quotedLead = pkg.quotes.reduce((m, q) => Math.max(m, q.leadTimeWeeks), 0);
    const leadTimeWeeks = award
      ? award.leadTimeWeeks
      : quotedLead > 0
        ? quotedLead
        : Math.max(0, pkg.budgetLeadTimeWeeks);
    /** True when no vendor has stated a lead time, so the date is an allowance. */
    const leadTimeIsPlanning = !award && quotedLead <= 0 && leadTimeWeeks > 0;

    const phaseIndex = Math.min(Math.max(1, Math.round(pkg.phase)), live.length) - 1;
    const phaseLiveOn = live[phaseIndex] ?? null;
    const requiredOnSite = phaseLiveOn
      ? addDays(phaseLiveOn, -Math.max(0, pkg.installWeeks) * DAYS_PER_WEEK)
      : null;
    const orderBy = requiredOnSite
      ? addDays(requiredOnSite, -Math.max(0, leadTimeWeeks) * DAYS_PER_WEEK)
      : null;
    const ordered = pkg.status === 'awarded' || pkg.status === 'delivered';

    return {
      pkg,
      budget,
      committed,
      forecast,
      variance,
      variancePct: budget > 0 ? (variance / budget) * 100 : 0,
      quoteCount: pkg.quotes.length,
      bestQuote: best,
      awardedQuote: award,
      leadTimeWeeks,
      leadTimeIsPlanning,
      phaseLiveOn,
      requiredOnSite,
      orderBy,
      daysToOrderBy: orderBy ? daysFrom(today, orderBy) : null,
      ordered,
    };
  });

  for (const p of positions) alerts.push(...packageAlerts(p, proc, today));

  const sum = (pick: (p: PackagePosition) => number) =>
    positions.reduce((acc, p) => acc + pick(p), 0);
  const budget = sum((p) => p.budget);
  const committed = sum((p) => p.committed);
  const forecast = sum((p) => p.forecast);

  const assumptionOf: Record<Discipline, number> = {
    shell: capex.shell,
    electrical: capex.electrical,
    mechanical: capex.mechanical,
    fitOut: capex.fitOut,
  };

  const byDiscipline = DISCIPLINES.map((discipline) => {
    const inDiscipline = positions.filter((p) => p.pkg.discipline === discipline);
    const f = inDiscipline.reduce((a, p) => a + p.forecast, 0);
    return {
      discipline,
      label: DISCIPLINE_LABEL[discipline],
      budget: inDiscipline.reduce((a, p) => a + p.budget, 0),
      committed: inDiscipline.reduce((a, p) => a + p.committed, 0),
      forecast: f,
      assumption: assumptionOf[discipline],
      againstAssumption: f - assumptionOf[discipline],
      packages: inDiscipline.length,
    };
  });

  const contingency = capex.contingency;
  const overrun = Math.max(0, forecast - budget);
  const contingencyUsedPct = contingency > 0 ? (overrun / contingency) * 100 : 0;

  alerts.push(
    ...portfolioAlerts(positions, byDiscipline, {
      forecast,
      budget,
      contingency,
      contingencyUsedPct,
      tolerance: proc.contingencyTolerancePct,
    }),
  );

  return {
    packages: positions,
    byDiscipline,
    budget,
    committed,
    forecast,
    variance: forecast - budget,
    committedPct:
      positions.length > 0
        ? (positions.filter((p) => p.ordered).length / positions.length) * 100
        : 0,
    contingency,
    contingencyUsedPct,
    alerts: alerts.sort(bySeverity),
    empty: positions.length === 0,
  };
}

const SEVERITY: Record<ProcurementAlert['level'], number> = { critical: 0, warning: 1, note: 2 };
const bySeverity = (a: ProcurementAlert, b: ProcurementAlert) =>
  SEVERITY[a.level] - SEVERITY[b.level];

function money(v: number): string {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(2)}M`;
  if (abs >= 1e3) return `$${Math.round(v / 1e3).toLocaleString('en-US')}k`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
}

function packageAlerts(
  p: PackagePosition,
  proc: ProcurementInputs,
  today: string,
): ProcurementAlert[] {
  const out: ProcurementAlert[] = [];
  const name = p.pkg.name || 'Unnamed package';

  // ------------------------------------------------------------- lead time
  if (!p.ordered && p.orderBy && p.daysToOrderBy !== null) {
    const bufferDays = Math.max(0, proc.bufferWeeks) * DAYS_PER_WEEK;
    if (p.daysToOrderBy < 0) {
      out.push({
        id: `${p.pkg.id}-late`,
        level: 'critical',
        kind: 'leadTime',
        packageId: p.pkg.id,
        headline: `${name} is ${Math.abs(p.daysToOrderBy)} days past its order-by date`,
        detail:
          `On site by ${p.requiredOnSite} for phase ${p.pkg.phase}, ${p.leadTimeWeeks} weeks lead ` +
          `time, so the order had to be placed by ${p.orderBy}. It is ${PACKAGE_STATUS_LABEL[
            p.pkg.status
          ].toLowerCase()}. Either the lead time comes down or the phase moves.`,
      });
    } else if (p.daysToOrderBy <= bufferDays) {
      out.push({
        id: `${p.pkg.id}-due`,
        level: 'warning',
        kind: 'leadTime',
        packageId: p.pkg.id,
        headline: `${name} must be ordered within ${p.daysToOrderBy} days`,
        detail:
          `Order by ${p.orderBy} to be on site for ${p.requiredOnSite}. That is inside the ` +
          `${proc.bufferWeeks}-week cover this section is set to require.`,
      });
    }
  }

  if (!p.ordered && p.leadTimeWeeks <= 0 && p.budget > 0) {
    out.push({
      id: `${p.pkg.id}-nolead`,
      level: 'warning',
      kind: 'leadTime',
      packageId: p.pkg.id,
      headline:
        p.quoteCount > 0
          ? `${name} has quotes with no lead time against them`
          : `${name} carries no lead time at all`,
      detail:
        p.quoteCount > 0
          ? 'A price without a delivery date cannot be scheduled against, only hoped over.'
          : 'With no lead time it schedules as though it could be ordered the week it is needed, ' +
            'so it will never raise an alert however late it gets. Put the planning allowance in.',
    });
  }

  // ------------------------------------------------------------ commercial
  if (p.awardedQuote && p.bestQuote && p.awardedQuote.price > p.bestQuote.price) {
    const delta = p.awardedQuote.price - p.bestQuote.price;
    out.push({
      id: `${p.pkg.id}-notcheapest`,
      level: 'note',
      kind: 'commercial',
      packageId: p.pkg.id,
      headline: `${name} was awarded ${money(delta)} above the lowest quote`,
      detail:
        `${p.awardedQuote.vendor} at ${money(p.awardedQuote.price)} over ${p.bestQuote.vendor} at ` +
        `${money(p.bestQuote.price)}. Often right — lead time, terms or track record — but it should be a decision, not a default.`,
    });
  }

  if (p.budget > 0 && p.variance > 0 && p.variancePct >= 10) {
    out.push({
      id: `${p.pkg.id}-over`,
      level: p.variancePct >= 25 ? 'critical' : 'warning',
      kind: 'commercial',
      packageId: p.pkg.id,
      headline: `${name} forecasts ${p.variancePct.toFixed(0)}% over budget`,
      detail:
        `Budget ${money(p.budget)} at design freeze, forecast ${money(p.forecast)} — ` +
        `${money(p.variance)} to find.`,
    });
  }

  for (const q of p.pkg.quotes) {
    if (!q.validUntil || p.ordered) continue;
    const days = daysFrom(today, q.validUntil);
    if (days < 0) {
      out.push({
        id: `${p.pkg.id}-${q.id}-lapsed`,
        level: 'warning',
        kind: 'commercial',
        packageId: p.pkg.id,
        headline: `${q.vendor}'s quote on ${name} lapsed ${Math.abs(days)} days ago`,
        detail: `Valid to ${q.validUntil} at ${money(q.price)}. The forecast is carrying a price nobody is holding.`,
      });
    } else if (days <= 14) {
      out.push({
        id: `${p.pkg.id}-${q.id}-expiring`,
        level: 'note',
        kind: 'commercial',
        packageId: p.pkg.id,
        headline: `${q.vendor}'s quote on ${name} expires in ${days} days`,
        detail: `Valid to ${q.validUntil} at ${money(q.price)}.`,
      });
    }
  }

  // -------------------------------------------------------------- coverage
  if (!p.ordered && p.pkg.status !== 'notStarted' && p.quoteCount === 1) {
    out.push({
      id: `${p.pkg.id}-single`,
      level: 'warning',
      kind: 'coverage',
      packageId: p.pkg.id,
      headline: `${name} has a single quote`,
      detail:
        `Only ${p.pkg.quotes[0].vendor} has priced it. One price is not a market, and it is not a ` +
        'negotiating position either.',
    });
  }

  // Only while there is still time. Past the order-by date the lead-time alert
  // above already says the package is late and says it better; raising this one
  // too reported every long-lead package twice, in a list whose whole value is
  // that everything on it is worth reading.
  if (
    p.pkg.status === 'notStarted' &&
    p.budget > 0 &&
    p.daysToOrderBy !== null &&
    p.daysToOrderBy >= 0 &&
    p.daysToOrderBy < 90
  ) {
    out.push({
      id: `${p.pkg.id}-untendered`,
      level: 'warning',
      kind: 'coverage',
      packageId: p.pkg.id,
      headline: `${name} has not been tendered and is due to order in ${p.daysToOrderBy} days`,
      detail: `${money(p.budget)} of budget with no RFQ issued against it.`,
    });
  }

  return out;
}

function portfolioAlerts(
  positions: PackagePosition[],
  byDiscipline: ProcurementPosition['byDiscipline'],
  totals: {
    forecast: number;
    budget: number;
    contingency: number;
    contingencyUsedPct: number;
    tolerance: number;
  },
): ProcurementAlert[] {
  const out: ProcurementAlert[] = [];
  if (positions.length === 0) return out;

  if (totals.contingency > 0 && totals.contingencyUsedPct > totals.tolerance) {
    out.push({
      id: 'portfolio-contingency',
      level: totals.contingencyUsedPct >= 100 ? 'critical' : 'warning',
      kind: 'commercial',
      packageId: '',
      headline: `Procurement has absorbed ${totals.contingencyUsedPct.toFixed(0)}% of the contingency`,
      detail:
        `${money(totals.forecast - totals.budget)} of overrun against ${money(totals.contingency)} ` +
        `of contingency in the funded cost, past the ${totals.tolerance}% this section escalates at.`,
    });
  }

  for (const d of byDiscipline) {
    if (d.packages === 0 || d.assumption <= 0) continue;
    const over = d.againstAssumption / d.assumption;
    if (over > 0.05) {
      out.push({
        id: `portfolio-${d.discipline}`,
        level: over > 0.15 ? 'critical' : 'warning',
        kind: 'commercial',
        packageId: '',
        headline: `${d.label} is tracking ${(over * 100).toFixed(0)}% above its cost assumption`,
        detail:
          `Packages forecast ${money(d.forecast)} against ${money(d.assumption)} in the case. ` +
          'Either the rate on 04 Cost basis is wrong or the scope is.',
      });
    }
  }

  // Coverage of the BOQ itself, which is the question nobody asks until late.
  const unpriced = positions.filter((p) => p.quoteCount === 0 && p.budget > 0);
  if (unpriced.length > 0) {
    const value = unpriced.reduce((a, p) => a + p.budget, 0);
    out.push({
      id: 'portfolio-unpriced',
      level: 'note',
      kind: 'coverage',
      packageId: '',
      headline: `${unpriced.length} packages worth ${money(value)} carry no quote at all`,
      detail: 'Their forecast is still the design-freeze budget, which is an assumption, not a price.',
    });
  }

  return out;
}
