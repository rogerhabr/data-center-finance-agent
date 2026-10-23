import { buildCapex, runModel } from '../engine/model.js';
import { designDayShortfallMw } from '../engine/architecture.js';
import { ELECTRICAL_REDUNDANCY } from '../engine/reference.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';
import { readProgramme } from '../pmo/pmo.js';
import { runProcurement } from '../procurement/engine.js';
import type { Discipline } from './types.js';

/**
 * Where the disciplines disagree.
 *
 * The panel's weakness was never the arithmetic — it was that five specialists
 * each reported their own silo and none of them ever contradicted another. An
 * electrical engineer would sign off "clear" on switchgear sized at PUE 1.25
 * while, two cards along, the mechanical engineer said the loops imply 1.50.
 * Both statements were true. Nobody put them next to each other, which is the
 * only place the insight lives.
 *
 * A contest is one quantity two disciplines both have a defensible number for,
 * where the numbers differ. It records what the case is currently built on, what
 * the challenging discipline computes instead, and — this is the part that makes
 * it an argument rather than an observation — **what the difference costs if the
 * challenger is right**, in dollars, computed by re-running the model rather
 * than by a rule of thumb.
 *
 * Nothing here invents a disagreement. A contest is only emitted when both sides
 * genuinely exist: no imported programme means no programme contest, no bill of
 * quantities means no scope contest. Silence is the honest output when one side
 * of an argument has not been filled in.
 */

export type ContestUnit = 'pue' | 'mva' | 'usd' | 'months' | 'pct';

export interface Position {
  discipline: Discipline;
  value: number;
  /** How this discipline arrived at its number. */
  basis: string;
}

export type ContestSeverity = 'material' | 'watch' | 'aligned';

export interface Contest {
  id: string;
  /** The quantity in dispute. */
  quantity: string;
  unit: ContestUnit;
  /** What the case is currently built on. */
  held: Position;
  /** What the challenging discipline computes instead. */
  challenged: Position;
  /** Challenged less held, in the quantity's own unit. Signed. */
  gap: number;
  /** The gap as a share of the held value. Null when that means nothing. */
  gapPct: number | null;
  /**
   * What the gap costs if the challenger is right, in USD. Null when it cannot
   * be derived honestly — which is different from zero, and shown differently.
   */
  consequenceUsd: number | null;
  /** Whether the consequence is a one-off (capex, funded cost) or annual. */
  consequenceBasis: 'one-off' | 'per year' | null;
  severity: ContestSeverity;
  /** One line: what it means for the case if the challenger is right. */
  soWhat: string;
  /**
   * The contest this one is a consequence of, when it is one.
   *
   * Incoming capacity is not a second argument about the switchgear — it is the
   * PUE argument restated as the plant somebody has to buy. Ranking it on its
   * own dollar figure floats the effect above the cause, and a reader who starts
   * at the effect has to work backwards to find out why. A derived contest is
   * kept directly behind its parent instead.
   */
  derivedFrom?: string;
}

/** Formats a contested value with its unit, for a label or an axis. */
export function formatContestValue(value: number, unit: ContestUnit): string {
  switch (unit) {
    case 'pue':
      return value.toFixed(3).replace(/0$/, '');
    case 'mva':
      return `${value.toFixed(1)} MVA`;
    case 'months':
      return `${value.toFixed(1)} mo`;
    case 'pct':
      return `${value.toFixed(1)}%`;
    case 'usd':
      return money(value);
  }
}

function money(v: number): string {
  if (!Number.isFinite(v)) return 'n/a';
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${Math.round(abs / 1e3).toLocaleString('en-US')}k`;
  return `${sign}$${Math.round(abs)}`;
}

/**
 * Severity from the size of the gap relative to the thing it is a gap in.
 *
 * Thresholds are deliberately blunt and the same for every contest, because a
 * per-quantity threshold is a judgement smuggled in as a constant. Five per cent
 * is roughly where a number stops being a rounding difference and starts being a
 * different answer; fifteen is where it changes a decision.
 */
function severityOf(gapPct: number | null, gap: number): ContestSeverity {
  if (gapPct === null) return Math.abs(gap) > 0 ? 'watch' : 'aligned';
  const m = Math.abs(gapPct);
  if (m < 1) return 'aligned';
  if (m < 15) return 'watch';
  return 'material';
}

const pct = (gap: number, held: number): number | null =>
  Math.abs(held) > 1e-9 ? (gap / held) * 100 : null;

/**
 * The annual energy bill at a given PUE.
 *
 * Scales the case's own energy line rather than re-running the model at an overridden PUE,
 * because there is no PUE input left to override — it is derived from the loops. At a fixed
 * IT load and tariff the energy cost is exactly linear in PUE, so the ratio is the whole of
 * it, and the figure it scales is the real one: this case's tariff, its escalation, its
 * utilisation ramp, in its stabilised year.
 *
 * The docblock used to claim the opposite — that it re-ran the model instead of taking a
 * proportion — which is what the body did before the PUE became derived, and exactly what
 * it no longer does. Takes the run from its caller for the same reason: both call sites
 * passed the same inputs, so each was running the whole model a second time to read one
 * period off it.
 */
function energyCostAtPue(run: ModelResults, pue: number): number | null {
  if (!(pue > 0)) return null;
  // The stabilised year, because a year still leasing up understates the bill
  // and the construction years have no bill at all.
  const index = Math.max(1, run.stabilisedYear) - 1;
  const period = run.periods[index] ?? run.periods[run.periods.length - 1];
  if (!period) return null;
  const at = run.effectivePue;
  return at > 0 ? (period.energyCost * pue) / at : null;
}

/**
 * Every disagreement this case actually contains, worst first.
 *
 * Re-runs the model a handful of times to price the gaps. That is the expense of
 * answering "so what" with a number instead of an adjective, and it is the whole
 * reason this module exists.
 */
export function runContests(inputs: ModelInputs, results: ModelResults): Contest[] {
  const out: Contest[] = [];
  const t = inputs.technical;
  const a = results.architecture;
  const itLoadMw = a.deployment.totalItKw / 1000;

  /* ------------------------------------------------------------------- PUE
   *
   * The flagship disagreement, restated now that there is only one PUE.
   *
   * It used to be the entered design PUE against the PUE the loops imply. That argument
   * is settled — nothing is entered any more, and the loops win by construction. The
   * disagreement that remains is real and was always underneath the old one: the plant is
   * sized on the ANNUAL PUE, which blends the hours free cooling runs, and it has to
   * carry the DESIGN DAY, when the economiser is doing nothing and the chillers are at
   * their worst COP of the year.
   *
   * Same two disciplines, same consequence. Mechanical holds the annual figure because
   * that is what the model costs energy at; electrical challenges with the design day,
   * because that is the hour the switchgear and the standby plant are bought for.
   */
  const annualPue = a.thermal.indicativePue;
  const designDayPue = a.thermal.designDayPue;
  /*
   * Raised only when the gap has a consequence, which is the correction that matters here.
   *
   * The first version of this restatement raised it whenever the two figures differed. They
   * always differ: the design day has no free cooling and the worst COP of the year, so it
   * is higher than the annual average by 5 to 11% on every case in the shipped set and by
   * construction, not by anybody's mistake. Measured across 364 generated cases it warned
   * on 364 of them — 100% — and `electrical` could therefore never report a clear verdict
   * on any case at all, which is how it was found.
   *
   * A finding that is always present is not a disagreement; it is a constant, and a panel
   * of constants teaches a reader to stop reading the panel. The two figures being
   * different is expected. What is contestable is whether the plant that was bought on the
   * annual figure can carry the design day — exactly the shortfall the
   * `plant-carries-design-day` check measures, through the same expression, so the two
   * cannot disagree.
   */
  const shortfallMw = designDayShortfallMw(a);
  if (annualPue > 0 && designDayPue > 0 && itLoadMw > 0 && shortfallMw > 0) {
    const held: Position = {
      discipline: 'mechanical',
      value: annualPue,
      basis: 'the annual PUE the energy line is costed at, free-cooling hours included',
    };
    const challenged: Position = {
      discipline: 'electrical',
      value: designDayPue,
      basis: 'the PUE at the design day, when the economiser contributes nothing',
    };

    const gap = challenged.value - held.value;
    const gapPct = pct(gap, held.value);

    const pricedOn = runModel(inputs);
    const heldCost = energyCostAtPue(pricedOn, held.value);
    const challengedCost = energyCostAtPue(pricedOn, challenged.value);
    // A gap that cannot be priced is not a gap that costs nothing. With no
    // tariff entered both runs come back at zero energy cost, and reporting
    // their difference as $0 tells the reader this argument is free — which is
    // the opposite of true, and is exactly the mistake of treating a missing
    // measurement as a measurement of zero.
    const priceable =
      heldCost !== null &&
      challengedCost !== null &&
      (Math.abs(heldCost) > 0 || Math.abs(challengedCost) > 0);
    const consequenceUsd = priceable ? challengedCost! - heldCost! : null;
    const costText = consequenceUsd === null ? null : money(Math.abs(consequenceUsd));

    out.push({
      id: 'contest-pue',
      quantity: 'PUE, annual against design day',
      unit: 'pue',
      held,
      challenged,
      gap,
      gapPct,
      consequenceUsd,
      consequenceBasis: consequenceUsd === null ? null : 'per year',
      /*
       * Keyed to the shortfall, not only to the size of the PUE gap.
       *
       * The two are not the same question and reading one off the other produced a flat
       * contradiction: on `N` the installed capacity IS the annual facility load, so ANY
       * positive gap leaves the plant short, and a gap small enough to score 'aligned'
       * still fails `plant-carries-design-day`. Muscat, air-only, FWS air 48/56°C on `N`
       * reached exactly that — the design check said "the standby plant cannot carry the
       * hour it exists for" while the contest beside it said the figures agreed. A contest
       * whose job is to surface disagreement must not be the thing disagreeing with the
       * engine, so a shortfall lifts it off 'aligned' and the prose says which it is.
       */
      /*
       * Never 'aligned', because this contest only exists where the plant is short.
       *
       * The guard above emits it only when `shortfallMw > 0`, so the two figures disagreeing
       * by too little to score on their own size does not make them agree — on `N` the
       * installed capacity IS the annual facility load, and any positive gap leaves the
       * plant short. Muscat, air-only, FWS air 48/56°C on `N` reached exactly that, and said
       * so: severity 'aligned' and "the annual figure and the peak agree", beside a design
       * check reading "the standby plant cannot carry the hour it exists for". A contest
       * whose job is to surface disagreement must not be the thing disagreeing with the
       * engine.
       *
       * The branch that said they agreed was unreachable from the moment this guard moved to
       * the shortfall, so it is gone rather than corrected. A finding of no disagreement is
       * expressed by emitting no contest, which is what the guard does.
       */
      severity: severityOf(gapPct, gap) === 'aligned' ? 'watch' : severityOf(gapPct, gap),
      soWhat:
        `The standby plant is ${shortfallMw.toFixed(1)} MW short of the design day. At it ` +
        `the plant draws ${Math.abs(gap).toFixed(2)} more PUE than the ` +
        'annual average the facility load is struck on. ' +
        (costText === null
          ? 'What the extra draw costs cannot be priced until a delivered tariff is entered on Assumptions.'
          : `Holding it for a whole year would cost ${costText}, which is not the bill — the ` +
            'design day is one hour, not a year — but it is the scale of the capacity the ' +
            'electrical plant has to be bought for and the energy line never sees.'),
    });

    // ------------------------------------------------------- incoming capacity
    //
    // The same disagreement expressed as the thing somebody has to buy.
    // Transformer capacity is exactly linear in facility load, which is exactly
    // linear in PUE, so this is a scaling and not a second model run.
    if (Math.abs(gap) >= 0.005) {
      const factor = ELECTRICAL_REDUNDANCY[t.electricalRedundancy].costFactor;
      const heldMva = a.transformerCapacityMva;
      const challengedMva = heldMva * (challenged.value / held.value);
      const mvaGap = challengedMva - heldMva;
      // Electrical capex moves with installed capacity on the same ratio, so
      // the cost of the shortfall is the capex line scaled by it.
      // Same rule: with no electrical cost basis entered there is no capex line
      // to scale, so the shortfall is unpriced rather than free.
      const capexGap =
        heldMva > 0 && results.capex.electrical > 0
          ? results.capex.electrical * (mvaGap / heldMva)
          : null;
      const capexText = capexGap === null ? null : money(Math.abs(capexGap));

      out.push({
        id: 'contest-incoming-capacity',
        derivedFrom: 'contest-pue',
        quantity: 'Incoming capacity',
        unit: 'mva',
        held: {
          discipline: 'electrical',
          value: heldMva,
          basis: `sized at PUE ${held.value.toFixed(2)}, ${factor.toFixed(2)}× for ${t.electricalRedundancy}`,
        },
        challenged: {
          discipline: 'mechanical',
          value: challengedMva,
          basis: `what PUE ${challenged.value.toFixed(2)} actually draws`,
        },
        gap: mvaGap,
        gapPct: pct(mvaGap, heldMva),
        consequenceUsd: capexGap,
        consequenceBasis: capexGap === null ? null : 'one-off',
        severity: severityOf(pct(mvaGap, heldMva), mvaGap),
        soWhat:
          mvaGap > 0
            ? `The incoming supply is ${Math.abs(mvaGap).toFixed(1)} MVA short of what the cooling design actually draws` +
              (capexText === null
                ? ', and the utility application has to be re-made. What the extra plant costs needs a cost basis on Cost basis.'
                : `. That is ${capexText} of transformer and switchgear missing from the capex, and a utility application that has to be re-made.`)
            : `The incoming supply is ${Math.abs(mvaGap).toFixed(1)} MVA larger than the cooling design needs` +
              (capexText === null
                ? ', so the case is buying plant against a PUE the loops do not support.'
                : ` — ${capexText} of plant bought against a PUE the loops do not support.`),
      });
    }
  }

  // ------------------------------------------------------------- the programme
  //
  // Only when a programme has been imported. The model's own phasing is an
  // assumption; a P6 or Procore schedule is somebody's commitment, and the gap
  // between them is priced in funded cost by the PMO module already.
  const pmo = readProgramme(inputs, results);
  if (pmo.programme && pmo.againstModelDays !== null && pmo.modelFinish && pmo.programmeFinish) {
    const heldMonths = 0;
    const gapMonths = pmo.againstModelDays / 30.44;
    out.push({
      id: 'contest-programme',
      quantity: 'Final COD',
      unit: 'months',
      held: {
        discipline: 'financial',
        value: heldMonths,
        basis: `the case assumes ${pmo.modelFinish}`,
      },
      challenged: {
        discipline: 'pmo',
        value: gapMonths,
        basis: `the programme forecasts ${pmo.programmeFinish}`,
      },
      gap: gapMonths,
      // A slip against a date is not a percentage of anything meaningful; the
      // months are the number, and forcing a ratio would invent a denominator.
      gapPct: null,
      consequenceUsd: pmo.delayCostUsd,
      consequenceBasis: pmo.delayCostUsd === null ? null : 'one-off',
      severity: Math.abs(gapMonths) < 0.5 ? 'aligned' : Math.abs(gapMonths) < 3 ? 'watch' : 'material',
      soWhat:
        gapMonths > 0
          ? `The imported programme lands ${gapMonths.toFixed(1)} months later than the case assumes. ${pmo.delayCostUsd === null ? 'The cost of that has not been priced.' : `${money(pmo.delayCostUsd)} of it is interest capitalised against capacity earning nothing.`}`
          : `The programme lands ${Math.abs(gapMonths).toFixed(1)} months earlier than the case assumes, so the revenue date in the model is conservative.`,
    });
  }

  // ------------------------------------------------------------- the scope cost
  //
  // Only when a bill of quantities exists. The cost basis is an allowance per
  // megawatt; the BOQ is what the packages actually add up to, and procurement
  // is the discipline that owns the difference.
  const position = runProcurement(inputs, buildCapex(inputs), inputs.programme);
  if (!position.empty && position.budget > 0) {
    const gap = position.forecast - position.budget;
    out.push({
      id: 'contest-scope-cost',
      quantity: 'Delivered scope cost',
      unit: 'usd',
      held: {
        discipline: 'financial',
        value: position.budget,
        basis: 'the capex allowances the case is funded on',
      },
      challenged: {
        discipline: 'procurement',
        value: position.forecast,
        basis: 'the bill of quantities, at quoted and awarded rates',
      },
      gap,
      gapPct: pct(gap, position.budget),
      consequenceUsd: gap,
      consequenceBasis: 'one-off',
      severity: severityOf(pct(gap, position.budget), gap),
      soWhat:
        gap > 0
          ? `The packages price ${money(gap)} above the allowances the case is funded on. ${position.contingency > 0 ? `Contingency carries ${money(position.contingency)}, so ${gap > position.contingency ? 'it does not cover this' : 'it covers this and no more'}.` : 'No contingency is carried against it.'}`
          : `The packages price ${money(Math.abs(gap))} below the allowances, so the funded cost has room the case is not claiming.`,
    });
  }

  return orderContests(out);
}

/**
 * Worst first, by what it costs — an argument about $20M outranks a tidier one
 * about $200k however large its percentage looks — with each derived contest
 * pulled in directly behind the one it follows from.
 */
export function orderContests(contests: Contest[]): Contest[] {
  const rank = { material: 0, watch: 1, aligned: 2 } as const;
  const weight = (c: Contest) => Math.abs(c.consequenceUsd ?? 0);

  // A parent is ranked on the strongest case in its own family, so a cause with
  // a small direct cost is not buried beneath an unrelated argument when its own
  // consequence is the expensive one.
  const familyOf = (c: Contest) => c.derivedFrom ?? c.id;
  const best = new Map<string, { severity: number; weight: number }>();
  for (const c of contests) {
    const key = familyOf(c);
    const current = best.get(key);
    const candidate = { severity: rank[c.severity], weight: weight(c) };
    if (!current || candidate.severity < current.severity || (candidate.severity === current.severity && candidate.weight > current.weight)) {
      best.set(key, candidate);
    }
  }

  const roots = contests
    .filter((c) => !c.derivedFrom)
    .sort((x, y) => {
      const bx = best.get(x.id)!;
      const by = best.get(y.id)!;
      if (bx.severity !== by.severity) return bx.severity - by.severity;
      return by.weight - bx.weight;
    });

  const out: Contest[] = [];
  for (const root of roots) {
    out.push(root);
    for (const child of contests.filter((c) => c.derivedFrom === root.id)) out.push(child);
  }
  // Anything whose parent is not present still has to appear.
  for (const c of contests) if (!out.includes(c)) out.push(c);
  return out;
}

/** Contests that actually move a decision — what the panel leads with. */
export const liveContests = (contests: Contest[]): Contest[] =>
  contests.filter((c) => c.severity !== 'aligned');
