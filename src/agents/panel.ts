import { runChecks } from '../engine/checks.js';
import { designDayC } from '../engine/climate.js';
import { runPrivateEquity, type PrivateEquityAnalysis } from '../engine/privateEquity.js';
import { withDerivedInputs } from '../engine/defaults.js';
import { runModel } from '../engine/model.js';
import {
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  TIER_LABELS,
  overallTierLevel,
} from '../engine/reference.js';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types.js';
import { analyseNvidiaRequirements, type NvidiaAnalysis } from '../engine/nvidia/analyse.js';
import { AI_PLATFORMS } from '../engine/platforms.js';
import { buildCapex } from '../engine/model.js';
import { readProgramme } from '../pmo/pmo.js';
import { runProcurement } from '../procurement/engine.js';
import { formatContestValue, runContests, type Contest } from './contest.js';
import {
  procurementFindings,
  procurementSummary,
  procurementVerdict,
  tarpsFindings,
} from '../procurement/agent.js';
import { buildTarps } from '../procurement/tarps.js';
import { buildBaseline } from '../pmo/baseline.js';
import type { AgentFinding, AgentReport, Discipline, Handoff, PanelReport, Verdict } from './types.js';

/**
 * Three specialists over one model.
 *
 * Every number here is computed by the engine that already builds the case —
 * nothing is re-derived, and nothing is written by a language model. What the
 * panel adds is ownership and sequence: which discipline is answerable for which
 * number, what each one needs from the others before it can work, and where the
 * case is weakest once all three have reported.
 *
 * The findings are the existing checks, partitioned by who would actually raise
 * them in a design review. A check nobody owns is a check nobody answers.
 */

/** Which discipline is answerable for each check. */
const OWNER: Record<string, Discipline> = {
  'redundancy-vs-tier': 'electrical',
  'tier-target': 'electrical',
  'redundancy-balance': 'electrical',
  /*
   * Electrical, not mechanical, and the distinction is the point of the check.
   *
   * The figure it tests comes out of the thermal model, so mechanical looks like the
   * natural owner. But what it judges is whether the GENERATORS and the incomer carry the
   * design-day draw, and the remedy is either more standby plant or a higher electrical
   * redundancy — both electrical decisions. Mechanical can lower the peak by warming the
   * loops, which is why it holds the other side of the contest; it cannot buy a generator.
   */
  'plant-carries-design-day': 'electrical',

  'density-vs-cooling': 'mechanical',
  'pue-vs-topology': 'mechanical',
  'pue-vs-climate': 'mechanical',
  'liquid-fraction-vs-topology': 'mechanical',
  'cdu-approach': 'mechanical',
  'tcs-delta': 'mechanical',
  'fws-air-delta': 'mechanical',
  'free-cooling': 'mechanical',
  'air-handler-redundancy': 'mechanical',
  // The capacity-overlap verdicts. Mechanical owns all three: the first two are how
  // much delivery plant each path carries, and the third is the invariant that keeps
  // the overlap out of the heat rejection duty.
  'cooling-capacity-covers-hall': 'mechanical',
  'cooling-capacity-vs-deployed': 'mechanical',
  'heat-rejection-at-total-it': 'mechanical',
  // The electrical rooms are a seam between the two engineering disciplines: the load is
  // electrical — conversion and distribution losses — and the plant that rejects it is
  // mechanical. Mechanical owns it because the verdict is about whether the cooling
  // covers the load, and the electrical agent contests the loss figures themselves.
  'electrical-room-cooling': 'mechanical',
  // The bill is procurement's: what a rate rests on, who quoted it and when are
  // commercial facts, and the procurement discipline is the one that argues about them.
  'boq-priced-for-cost-basis': 'procurement',
  'boq-basis-declared': 'procurement',
  'boq-rates-current': 'procurement',

  'indirects-plausible': 'financial',
  'capex-benchmark': 'financial',
  // Whether the funded cost has a finite solution at all. The programme drives
  // the drawdown period, but gearing and the rate are the analyst's terms.
  'capex-financing-closes': 'financial',
  'dscr-covenant': 'financial',
  gearing: 'financial',
  'price-vs-levelised-cost': 'financial',
  'ebitda-margin': 'financial',
  'tenor-vs-horizon': 'financial',
  // The programme sets the COD; the analyst sets the horizon. When they do not
  // overlap it is the horizon that is wrong, so it is the analyst's to answer.
  'build-inside-horizon': 'financial',
  'dsra-funded': 'financial',
  'irr-vs-hurdle': 'financial',
  'discount-vs-wacc': 'financial',
  'return-without-terminal-value': 'financial',
  'lease-term-vs-exit': 'financial',
  'debt-tenor-vs-lease-term': 'financial',
  'debt-repaid-in-horizon': 'financial',
  'reaches-stabilised': 'financial',
  // Assumption plausibility (engine/plausibility.ts). Each is a commercial or
  // financing term the analyst entered and has to be able to defend; the tariff
  // too, which is a contract price for power, not a property of the plant.
  'price-vs-market': 'financial',
  'tariff-vs-market': 'financial',
  'tax-vs-statute': 'financial',
  'capex-vs-market': 'financial',
  'exit-multiple-vs-market': 'financial',
  'occupancy-vs-market': 'financial',
  'dsra-vs-market': 'financial',
  'margin-drift': 'financial',
  'covenant-headroom': 'financial',
};

const mw = (v: number) => `${v.toFixed(2)} MW`;
/**
 * Money at whatever scale it actually is.
 *
 * The thousands branch is not cosmetic. What a point of PUE is worth lands around
 * $54k a year on a 9 MW hall, and a formatter that only knows millions renders
 * the single most actionable number on the panel as "$0.0M" — which reads as
 * "this lever is worth nothing" when it is worth pulling.
 */
const money = (v: number) => {
  const abs = Math.abs(v);
  if (abs >= 1e9) return `$${(v / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `$${(v / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `$${Math.round(v / 1e3).toLocaleString('en-US')}k`;
  return `$${Math.round(v).toLocaleString('en-US')}`;
};
const num = (v: number) => Math.round(v).toLocaleString('en-US');
/*
 * The same, for a quantity the model may not have. `num(null as never)` rounds to 0 and
 * reads as a measured zero, so nullable figures go through here instead.
 */
const numOr = (v: number | null) => (v === null ? 'unknown' : num(v));

/** A case nobody has filled in has nothing for the panel to review. */
function isPending(results: ModelResults): boolean {
  return results.architecture.deployment.totalItKw <= 0;
}

function verdictOf(findings: readonly { status: string }[], pending: boolean): Verdict {
  if (pending) return 'pending';
  if (findings.some((f) => f.status === 'fail')) return 'blocked';
  if (findings.some((f) => f.status === 'warn')) return 'conditional';
  return 'clear';
}

/** The weakest of the three. A case is only as strong as its worst leg. */
function weakest(verdicts: Verdict[]): Verdict {
  const order: Verdict[] = ['pending', 'blocked', 'conditional', 'clear'];
  return verdicts.reduce(
    (worst, v) => (order.indexOf(v) < order.indexOf(worst) ? v : worst),
    'clear' as Verdict,
  );
}

export function runPanel(inputs: ModelInputs, results: ModelResults): PanelReport {
  const checks = runChecks(inputs, results);
  const pending = isPending(results);
  const a = results.architecture;
  // The derived inputs, not the raw ones.
  //
  // runModel normalises at its own entry -- phases and month counts are rounded
  // to whole things, because half a phase and 18.5 months are not buildable --
  // so every number in `results` came from the rounded values. Reading
  // `inputs.technical` here meant the agent printed what was typed while the
  // model used something else: a case entered as 18.5 months reported
  // "2 x 18.5 months" over an engine that had built it in 18.
  const t = withDerivedInputs(inputs).technical;
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  const capex = results.capex;
  const pe = runPrivateEquity(inputs, results);
  // Where the disciplines disagree. Computed once and handed to both sides of
  // each argument, so a discipline whose number is being challenged cannot go on
  // reporting "clear" as though nothing had been said.
  const contests = pending ? [] : runContests(inputs, results);
  const contested = (d: Discipline): AgentFinding[] => contestFindings(contests, d);

  const owned = (d: Discipline): CheckResult[] =>
    checks.filter((c) => OWNER[c.id] === d);

  // ---------------------------------------------------------------- hand-offs
  //
  // Each of these is a real dependency in the engine, and the value is the one
  // the current case actually carries.
  const itLoad: Handoff = {
    id: 'brief-to-electrical',
    from: 'brief',
    to: 'electrical',
    label: 'Critical IT load',
    value: mw(a.deployment.totalItKw / 1000),
    why: 'Everything downstream is sized from it: UPS, generation, incoming capacity.',
  };

  // The cooling design's own draw is what turns IT load into facility load, and
  // the electrical system has to carry all of it.
  //
  // Both terms come off the architecture result. `t.itLoadMw` is the *stored*
  // field, and subtracting it from a derived facility load mixed two numbers
  // that need not agree: a case whose split had moved without the field being
  // re-derived reported the draw as facility load less whatever was last
  // written there. On a 100 kW hall carrying a stale 50 MW that came out as
  // minus 49.87 MW of cooling, printed in the agent's summary as fact.
  const itLoadMw = a.deployment.totalItKw / 1000;
  const coolingDraw = a.facilityLoadMw - itLoadMw;
  // A PUE below one is facility load beneath the IT load it carries, which no
  // building does. The agent used to print the arithmetic anyway — "-50.00 MW
  // at PUE 0.00" — stating an impossibility as a measured fact. It reports the
  // impossibility instead and leaves the number out.
  const pueImpossible = itLoadMw > 0 && a.facilityLoadMw < itLoadMw;
  const pueFeedback: Handoff = {
    id: 'mechanical-to-electrical',
    from: 'mechanical',
    to: 'electrical',
    label: 'Cooling and losses to carry',
    value: pueImpossible
      ? `PUE ${(a.facilityLoadMw / Math.max(1e-9, itLoadMw)).toFixed(2)} — below 1, so there is no draw to carry`
      : `${mw(coolingDraw)} at PUE ${(a.facilityLoadMw / Math.max(1e-9, itLoadMw)).toFixed(2)}`,
    why: 'The plant the mechanical design specifies is load the electrical design must supply. Size the switchgear on IT load alone and it is short by this.',
    feedback: true,
  };

  const heat: Handoff = {
    id: 'electrical-to-mechanical',
    from: 'electrical',
    to: 'mechanical',
    label: 'Heat to reject',
    value: a.coolingLoadTons === null ? 'unknown' : `${num(a.coolingLoadTons)} tons`,
    why: 'Every watt delivered to a rack leaves as heat. This is the duty the cooling plant is sized against.',
  };

  const elecCapex: Handoff = {
    id: 'electrical-to-financial',
    from: 'electrical',
    to: 'financial',
    label: 'Electrical plant capex',
    value: `${money(capex.electrical)} at ${electrical.costFactor.toFixed(2)}× for ${electrical.label.split(' — ')[0]}`,
    why: 'The redundancy topology is a capex multiplier before it is anything else.',
  };

  const mechCapex: Handoff = {
    id: 'mechanical-to-financial',
    from: 'mechanical',
    to: 'financial',
    label: 'Mechanical capex and the energy line',
    value: `${money(capex.mechanical)} · ${num(a.annualEnergyMwh)} MWh/yr`,
    why: 'Cooling is bought twice — once as plant and once every year as the power it draws.',
  };

  // What a point of PUE is worth, priced by re-running the model. This is the
  // number that turns a loop temperature into a commercial argument.
  const pueCost = pending ? null : annualCostOfPuePoint(inputs);
  const pueValue: Handoff = {
    id: 'financial-to-mechanical',
    from: 'financial',
    to: 'mechanical',
    label: 'What a point of PUE is worth',
    value: pending
      ? 'not yet'
      : pueCost === null
        ? 'needs a delivered tariff to price'
        : `${money(pueCost)}/yr per 0.01 PUE`,
    why: 'Raising the facility water loop costs nothing and buys this every year. It is the cheapest lever on the sheet.',
    feedback: true,
  };

  const redundancyCost = pending ? 0 : capexOfRedundancyStep(inputs);
  const redundancyValue: Handoff = {
    id: 'financial-to-electrical',
    from: 'financial',
    to: 'electrical',
    label: 'What this redundancy costs',
    value: pending ? 'not yet' : `${money(redundancyCost)} over N`,
    why: 'The tier the offtaker asked for, priced. Reaching it on less plant is worth exactly this.',
    feedback: true,
  };

  const outcome: Handoff = {
    id: 'financial-to-result',
    from: 'financial',
    to: 'result',
    label: 'The case',
    value: pending
      ? 'not yet'
      : `${money(capex.total)} funded · ${results.equityIrrWithTvPct === null ? 'no' : `${results.equityIrrWithTvPct.toFixed(1)}%`} levered IRR · ${
          results.minDscr === null ? 'no debt' : `${results.minDscr.toFixed(2)}× min DSCR`
        }`,
    why: 'What the disciplines together produce.',
  };

  const handoffs: Handoff[] = [
    itLoad,
    heat,
    pueFeedback,
    elecCapex,
    mechCapex,
    pueValue,
    redundancyValue,
    outcome,
  ];

  // ---------------------------------------------------------------- the agents
  const supportedTier = overallTierLevel(t.electricalRedundancy, t.mechanicalRedundancy);

  // ------------------------------------------------- delivery and procurement
  //
  // The two disciplines that turn a design into a building. They read the same
  // case and hand back the two things the other three cannot see for
  // themselves: when the capacity is actually going to exist, and what the
  // scope is actually going to cost once somebody has quoted it.
  const pmoReading = readProgramme(inputs, results);
  const position = runProcurement(inputs, buildCapex(inputs), inputs.programme);
  /**
   * The tracking schedule, so the buyer's card carries dates as well as money.
   *
   * Built off the generated baseline rather than the imported snapshot, because the
   * snapshot is a summary with no activity dates in it — it cannot say when the
   * electrical installation starts, and that is what a package has to be on site
   * for. An imported programme still moves these dates, through the phase COD the
   * baseline is calibrated to.
   */
  const tarps = buildTarps(position.packages, buildBaseline(inputs));

  const programmeToProcurement: Handoff = {
    id: 'pmo-to-procurement',
    from: 'pmo',
    to: 'procurement',
    label: 'When each phase goes live',
    value: pmoReading.programmeFinish
      ? `last phase ${pmoReading.programmeFinish}`
      : `last phase ${pmoReading.modelFinish ?? 'not dated'} (assumed)`,
    why: 'Every order-by date is that date less the install allowance less the lead time. Move the programme and every package moves with it.',
  };

  const programmeToFinancial: Handoff = {
    id: 'pmo-to-financial',
    from: 'pmo',
    to: 'financial',
    label: 'Schedule against the modelled phasing',
    value:
      pmoReading.againstModelDays === null
        ? `${t.constructionMonths + Math.max(0, Math.round(t.phases) - 1) * t.phaseSpacingMonths} months to last COD (assumed)`
        : `${pmoReading.againstModelDays} days${pmoReading.delayCostUsd ? ` · ${money(pmoReading.delayCostUsd)} of funded cost` : ''}`,
    why: 'A programme the model does not allow for is capitalised interest the case has not budgeted and revenue it has already counted.',
  };

  const procurementToFinancial: Handoff = {
    id: 'procurement-to-financial',
    from: 'procurement',
    to: 'financial',
    label: 'What the scope is actually costing',
    value: position.empty
      ? `${money(capex.directTotal)} of allowances, none quoted`
      : `${money(position.committed)} committed · ${money(position.forecast)} forecast`,
    why: 'The cost basis is a rate per MW until somebody quotes it. This is the priced position against that rate.',
  };

  const contingencyToProcurement: Handoff = {
    id: 'financial-to-procurement',
    from: 'financial',
    to: 'procurement',
    label: 'Contingency available',
    value: position.contingency > 0 ? `${money(position.contingency)} in funded cost` : 'none carried',
    why: 'How much a package is allowed to come in over before the case, rather than the package, is the thing that has to change.',
    feedback: true,
  };

  // One quantity in both states.
  //
  // This edge used to report money when no BOQ was loaded and a bare count of
  // late packages once one was, under the same label — two different
  // measurements the PMO agent had no way to tell apart. Worse, the count is
  // zero for any programme whose first COD is more than a lead time away, so on
  // a real case it read "0 past order-by" no matter what the lead times were,
  // including when every package in the book was on a 120-week lead.
  //
  // It now always answers the same question: how much money is sitting behind
  // how long a lead, and how much of it is already late.
  const unordered = position.packages.filter((x) => !x.ordered);
  const atRiskUsd = unordered.reduce((sum, x) => sum + x.budget, 0);
  const longestLeadWeeks = unordered.reduce((w, x) => Math.max(w, x.leadTimeWeeks), 0);
  const lateCount = unordered.filter((x) => (x.daysToOrderBy ?? 1) < 0).length;
  const leadTimeToProgramme: Handoff = {
    id: 'procurement-to-pmo',
    from: 'procurement',
    to: 'pmo',
    label: 'Packages the programme cannot wait for',
    value: position.empty
      ? `${money(capex.electrical + capex.mechanical)} behind 40-60 week leads (indicative)`
      : unordered.length === 0
        ? 'every package ordered'
        : `${money(atRiskUsd)} behind ${longestLeadWeeks}-week leads · ${lateCount} past order-by`,
    why: 'A long-lead item ordered late does not delay procurement; it delays the building. This is the one that comes back at the programme.',
    feedback: true,
  };

  const briefToProgramme: Handoff = {
    id: 'brief-to-pmo',
    from: 'brief',
    to: 'pmo',
    label: 'The phasing the case assumes',
    value: `${t.phases} × ${t.constructionMonths} months, ${t.phaseSpacingMonths} apart`,
    why: 'What the programme is measured against, until a real one is imported.',
  };

  handoffs.push(
    briefToProgramme,
    programmeToProcurement,
    programmeToFinancial,
    procurementToFinancial,
    contingencyToProcurement,
    leadTimeToProgramme,
  );

  // Every edge, and the two lookups the cards read. Derived rather than listed:
  // an agent cannot now describe a hand-off the graph does not carry, and the
  // graph cannot carry one the receiving agent has never heard of.
  const inboundTo = (d: Discipline) => handoffs.filter((h) => h.to === d);
  const outboundFrom = (d: Discipline) => handoffs.filter((h) => h.from === d);

  const nvidiaElectrical = nvidiaFindings(inputs, ['electrical']);
  // Mechanical owns the coolant itself: filtration, chemistry and the wetted materials
  // are a mechanical scope question here, not a separate trade.
  const nvidiaMechanical = nvidiaFindings(inputs, ['mechanical', 'plumbing']);
  // Weight, clearances and the integrated systems test land on delivery, because they
  // are programme and site constraints before they are engineering ones.
  const nvidiaDelivery = nvidiaFindings(inputs, ['structural', 'commissioning']);

  /*
   * One list per discipline, built once.
   *
   * Each of these was written out twice — once for `findings` and once inside
   * `verdictOf(...)` — so the card and the verdict were computed from two copies of the
   * same expression. That is the shape of a defect rather than a defect on its own, and
   * it produced one: a finding added to the mechanical card was left out of the
   * mechanical verdict, so a breached vendor requirement would have printed as a failing
   * row above a verdict that ignored it. No test caught it, and none could easily, because
   * the disciplines are already conditional for other reasons on any case worth testing.
   *
   * Binding the list to a name makes the two agree by construction, and stops
   * `electricalFindings` and the rest being computed twice on every pass of a panel that
   * runs on a debounce behind the keyboard.
   */
  const electricalList = [
    ...contested('electrical'),
    ...owned('electrical'),
    ...electricalFindings(a, electrical, itLoadMw, coolingDraw, pueImpossible),
    ...nvidiaElectrical,
  ];
  const mechanicalList = [
    ...contested('mechanical'),
    ...owned('mechanical'),
    ...mechanicalFindings(a, t),
    ...nvidiaMechanical,
  ];
  const pmoList = [...contested('pmo'), ...pmoReading.findings, ...nvidiaDelivery];

  const electricalAgent: AgentReport = {
    discipline: 'electrical',
    name: 'Electrical engineering',
    role: 'Data centre power infrastructure — CEng, HV distribution and critical power',
    brief:
      'Sizes UPS, standby generation and incoming capacity against the load the ' +
      'cooling design actually imposes, and owns whether the topology delivers the tier.',
    headline: [
      { label: 'UPS capacity', value: mw(a.upsCapacityMw), note: `${electrical.factor.toFixed(2)}× critical` },
      { label: 'Standby generation', value: mw(a.gensetCapacityMw), note: 'on facility load' },
      { label: 'Incoming capacity', value: `${a.transformerCapacityMva.toFixed(1)} MVA`, note: '0.95 pf' },
      { label: 'Tier supported', value: TIER_LABELS[supportedTier], note: `${electrical.label.split(' — ')[0]} electrical` },
    ],
    findings: electricalList,
    consumes: inboundTo('electrical'),
    produces: outboundFrom('electrical'),
    verdict: verdictOf(electricalList, pending),
    summary: pending
      ? 'Waiting on an IT load and a design PUE.'
      : `${electrical.label.split(' — ')[0]} installs ${electrical.factor.toFixed(2)}× critical plant and supports ` +
        `${TIER_LABELS[electrical.tierLevel]}. Incoming capacity ${a.transformerCapacityMva.toFixed(1)} MVA carries ` +
        `${mw(a.facilityLoadMw)} of facility load` +
        (pueImpossible
          ? ', which is less than the IT load it carries — the design PUE is below 1 and cannot be built.'
          : `, of which ${mw(coolingDraw)} is the cooling design's own draw.`),
  };

  const mechanicalAgent: AgentReport = {
    discipline: 'mechanical',
    name: 'Mechanical engineering',
    role: 'Data centre cooling infrastructure — CEng, liquid cooling and heat rejection',
    brief:
      'Owns the loops, the heat rejection plant and the free-cooling hours, and ' +
      'therefore owns PUE — which is the number the other two both depend on.',
    headline: [
      { label: 'Installed cooling', value: a.installedCoolingTons === null ? 'unknown' : `${num(a.installedCoolingTons)} tons`, note: `${mechanical.factor.toFixed(2)}× duty` },
      { label: 'PUE', value: a.thermal.indicativePue.toFixed(2), note: `annual · ${a.thermal.designDayPue.toFixed(2)} at the design day` },
      {
        label: 'Free cooling',
        value: `${num(a.thermal.liquidFreeCooling.effectiveHours)} h/yr`,
        note: `${((a.thermal.liquidFreeCooling.effectiveHours / 8760) * 100).toFixed(0)}% of the year`,
      },
      {
        label: 'Compressor energy saved',
        value: `${(a.thermal.compressorEnergySaved * 100).toFixed(0)}%`,
        note: `${(a.thermal.overheadSaved * 100).toFixed(0)}% of facility overhead`,
      },
    ],
    findings: mechanicalList,
    consumes: inboundTo('mechanical'),
    produces: outboundFrom('mechanical'),
    verdict: verdictOf(mechanicalList, pending),
    summary: pending
      ? 'Waiting on a load split and the loop temperatures.'
      : `${numOr(a.coolingLoadTons)} tons rejected on ${mechanical.label.split(' — ')[0]} plant. The loops give PUE ` +
        `${a.thermal.indicativePue.toFixed(2)} annual and ${a.thermal.designDayPue.toFixed(2)} at the design day, with ` +
        `${num(a.thermal.liquidFreeCooling.effectiveHours)} free-cooling hours at ${region.label}'s design conditions.`,
  };

  /**
   * Struck once, read twice.
   *
   * The card and the verdict both need this list, and each used to call for its own
   * copy — the whole of the private-equity finding set computed twice per panel, and
   * two lists that had to agree by construction rather than by being the same list.
   */
  const financialFindings: AgentFinding[] = [
    ...contested('financial'),
    ...owned('financial'),
    ...peFindings(pe, inputs, results),
  ];

  const financialAgent: AgentReport = {
    discipline: 'financial',
    name: 'Private equity',
    role: 'Infrastructure private equity — sponsor-side underwriting, value creation and exit',
    brief:
      'Underwrites the case as capital rather than as a project: what the equity makes, ' +
      'where the return comes from, what the promote leaves the fund, and how far the ' +
      'rate can fall before any of it stops being true.',
    headline: [
      {
        label: 'Gross IRR / MOIC',
        value:
          pe.grossIrrPct === null
            ? 'needs an exit'
            : `${pe.grossIrrPct.toFixed(1)}% · ${pe.grossMoic?.toFixed(2) ?? '—'}×`,
        note:
          pe.grossIrrPct === null
            ? 'set an exit year and basis on Assumptions'
            : `${pe.holdYears}-year hold`,
      },
      {
        /**
         * "After the promote", not "net to LP".
         *
         * It was labelled the second, and that is a claim this model cannot make. A
         * limited partner's net return is after the fund's management fee and its
         * expenses as well as the carry, and none of those are here — they are
         * properties of a fund, not of an asset, and computing them for one asset
         * needs the fee base across all of the others. Somebody reading "net to LP"
         * would take it as net of everything and be wrong by the fee load.
         */
        label: 'After the promote',
        value:
          pe.netIrrPct === null
            ? 'needs an exit'
            : `${pe.netIrrPct.toFixed(1)}% · ${pe.netMoic?.toFixed(2) ?? '—'}×`,
        note:
          pe.netIrrPct === null
            ? 'gross of promote until there is a return to split'
            : pe.carriedInterestPct > 0
              ? `after ${pe.preferredReturnPct}% pref and ${pe.carriedInterestPct}% carry — before any fund fee`
              : 'no promote set — this is the gross figure',
      },
      {
        label: 'Peak capital at risk',
        value: money(pe.peakEquityAtRisk),
        note: pe.capitalReturnedYear === null ? 'never fully returned' : `back by year ${pe.capitalReturnedYear}`,
      },
      {
        label: 'Development spread',
        value:
          pe.developmentSpreadBps === null
            ? 'needs an exit cap rate'
            : `${Math.round(pe.developmentSpreadBps)} bps`,
        note:
          pe.exitCapRatePct === null
            ? `${results.yieldOnCostPct.toFixed(1)}% on cost, with nothing to compare it to`
            : `${results.yieldOnCostPct.toFixed(1)}% on cost vs ${pe.exitCapRatePct.toFixed(1)}% exit`,
      },
      {
        label: 'Rate fall to covenant',
        value:
          pe.priceFallToCovenantPct === null
            ? 'no debt to breach'
            : pe.priceFallToCovenantPct <= 0
              ? 'already breached'
              : `-${pe.priceFallToCovenantPct.toFixed(0)}%`,
        note:
          pe.priceFallToZeroEquityPct === null || !(pe.priceFallToZeroEquityPct > 0)
            ? 'the rate this case can lose has not been solved'
            : `equity gone at -${pe.priceFallToZeroEquityPct.toFixed(0)}%`,
      },
      {
        label: 'Cash-on-cash',
        value: pe.cashOnCashPct === null ? 'no distribution' : `${pe.cashOnCashPct.toFixed(1)}%`,
        note:
          pe.firstDistributionYear === null
            ? 'nothing reaches the equity inside the hold'
            : `first in year ${pe.firstDistributionYear}`,
      },
    ],
    findings: financialFindings,
    consumes: inboundTo('financial'),
    produces: outboundFrom('financial'),
    verdict: verdictOf(financialFindings, pending),
    summary: pending
      ? 'Waiting on a cost basis and a load to price.'
      : `${money(pe.equityInvested)} of equity at risk returns ${pe.grossMoic?.toFixed(2) ?? 'n/a'}× gross, ` +
        `${pe.netMoic?.toFixed(2) ?? 'n/a'}× net of promote, over a ${pe.holdYears}-year hold. ` +
        `${bridgeLead(pe)} ` +
        (pe.priceFallToZeroEquityPct === null
          ? ''
          : `The rate can fall ${pe.priceFallToZeroEquityPct.toFixed(0)}% before the equity is worth nothing.`),
  };


  const pmoAgent: AgentReport = {
    discipline: 'pmo',
    name: 'Delivery and PMO',
    role: 'Programme controls — PMP, Primavera P6 planning and forensic delay',
    brief:
      'Reads the delivery programme, holds it against the phasing the case assumes, ' +
      'and prices the gap.',
    // Two different sets of tiles, because there are two different situations.
    // With no import the programme-specific ones read n/a, n/a, n/a — three
    // tiles telling a reader nothing, on a case whose phasing is fully
    // specified and being priced. The model's own plan is what there is to
    // report until a real one arrives.
    headline: pmoReading.programme
      ? [
          {
            label: 'Programme finish',
            value: pmoReading.programmeFinish ?? 'not imported',
            note: `data date ${pmoReading.programme.dataDate}`,
          },
          {
            label: 'Against the model',
            value: pmoReading.againstModelDays === null ? 'n/a' : `${pmoReading.againstModelDays} days`,
            note: pmoReading.modelFinish ? `model COD ${pmoReading.modelFinish}` : undefined,
          },
          {
            label: 'Complete',
            value: `${pmoReading.programme.percentComplete.toFixed(0)}%`,
            note: `${pmoReading.programme.activityCount.toLocaleString('en-US')} activities`,
          },
          {
            label: 'On negative float',
            value:
              pmoReading.negativeFloatPct === null
                ? 'n/a'
                : `${pmoReading.negativeFloatPct.toFixed(0)}%`,
            note: `of ${pmoReading.programme.floatedCount.toLocaleString('en-US')} still to do`,
          },
        ]
      : [
          {
            label: 'Last phase online',
            value: pmoReading.modelFinish ?? 'no closing date',
            note: 'on the phasing the case assumes',
          },
          {
            label: 'Phasing',
            value: `${Math.max(1, Math.round(t.phases))} × ${t.constructionMonths} months`,
            note:
              Math.max(1, Math.round(t.phases)) > 1
                ? `${t.phaseSpacingMonths} months apart`
                : 'single phase',
          },
          {
            label: 'First capacity online',
            value: `month ${t.constructionMonths}`,
            note: 'after contract closing',
          },
          {
            label: 'Per phase',
            value: `${(a.deployment.totalItKw / 1000 / Math.max(1, Math.round(t.phases))).toFixed(2)} MW`,
            note: 'every long-lead order is sized to this',
          },
        ],
    findings: pmoList,
    consumes: inboundTo('pmo'),
    produces: outboundFrom('pmo'),
    verdict: weakest([verdictOf(pmoList, pending), pmoReading.verdict]),
    summary: pmoReading.summary,
  };

  const procurementAgent: AgentReport = {
    discipline: 'procurement',
    name: 'Procurement and cost control',
    role: 'Commercial management — MRICS, quantity surveying and package delivery',
    brief:
      'Runs the BOQ from design freeze to delivered on site, and holds every package ' +
      'against both its budget and the date it has to be ordered by.',
    headline: [
      {
        label: 'Forecast',
        value: position.empty ? 'no BOQ loaded' : money(position.forecast),
        note: position.empty
          ? 'seed one on Delivery and every package gets a rate'
          : `budget ${money(position.budget)}`,
      },
      {
        label: 'Committed',
        value: position.empty ? 'nothing to commit yet' : money(position.committed),
        // With no BOQ there are no packages, so "0% of packages" is a share of
        // nothing dressed up as a position.
        note: position.empty
          ? 'no packages to award'
          : `${position.committedPct.toFixed(0)}% of packages`,
      },
      {
        label: 'Contingency used',
        value: position.contingency > 0 ? `${position.contingencyUsedPct.toFixed(0)}%` : 'none carried',
        note: position.contingency > 0 ? money(position.contingency) : undefined,
      },
      {
        label: 'Live alerts',
        value: `${position.alerts.length}`,
        note: `${position.alerts.filter((a) => a.level === 'critical').length} critical`,
      },
    ],
    findings: [...contested('procurement'), ...procurementFindings(position), ...tarpsFindings(tarps)],
    consumes: inboundTo('procurement'),
    produces: outboundFrom('procurement'),
    verdict: weakest([verdictOf(contested('procurement'), pending), procurementVerdict(position, pending)]),
    summary: procurementSummary(position),
  };

  const agents = [electricalAgent, mechanicalAgent, financialAgent, pmoAgent, procurementAgent];
  const verdict = weakest(agents.map((x) => x.verdict));
  const blocked = agents.filter((x) => x.verdict === 'blocked').map((x) => x.name);
  const conditional = agents.filter((x) => x.verdict === 'conditional').map((x) => x.name);

  // A live disagreement is the most useful thing the panel can say, so it leads
  // the summary when there is one. "Three specialists would sign with
  // conditions" tells a board nothing; "the loops imply 1.41 against the 1.25
  // the switchgear was sized on, and that is $2.1M a year" tells them what to
  // ask about.
  const live = contests.filter((c) => c.severity !== 'aligned');
  const lead = live[0];

  return {
    agents,
    handoffs,
    contests,
    verdict,
    summary:
      verdict === 'pending'
        ? 'Enter a load, a PUE and a cost basis, and every specialist reports.'
        : lead
          ? `${DISCIPLINE_NAME[lead.challenged.discipline]} and ${DISCIPLINE_NAME[lead.held.discipline]} do not agree on ${lead.quantity}: ` +
            `${formatContestValue(lead.challenged.value, lead.unit)} against ${formatContestValue(lead.held.value, lead.unit)}` +
            (lead.consequenceUsd === null
              ? '.'
              : `, worth ${money(Math.abs(lead.consequenceUsd))}${lead.consequenceBasis === 'per year' ? ' a year' : ''}.`) +
            (live.length > 1 ? ` ${live.length - 1} further ${live.length === 2 ? 'disagreement' : 'disagreements'} below.` : '')
          : verdict === 'blocked'
            ? `${blocked.join(' and ')} cannot sign this off as configured.`
            : verdict === 'conditional'
              ? `${conditional.join(' and ')} would sign with conditions.`
              : 'Every discipline clears the case as configured, and no two of them disagree about a number.',
  };
}

/** How a discipline is named when another one is arguing with it. */
const DISCIPLINE_NAME: Record<Discipline, string> = {
  electrical: 'Electrical',
  mechanical: 'Mechanical',
  financial: 'Private equity',
  pmo: 'Delivery',
  procurement: 'Procurement',
};

/**
 * A contest, as a finding on each of the two cards it concerns.
 *
 * Both sides get it, and both sides get the same number — the point is that the
 * reader can start from either card and find the argument. The status is what
 * makes it bite: a material disagreement fails the discipline holding the
 * contested number, because a case built on a figure another discipline has
 * computed differently is not one anybody should sign.
 */
function contestFindings(contests: Contest[], discipline: Discipline): AgentFinding[] {
  const out: AgentFinding[] = [];
  for (const c of contests) {
    if (c.severity === 'aligned') continue;
    const isHolder = c.held.discipline === discipline;
    const isChallenger = c.challenged.discipline === discipline;
    if (!isHolder && !isChallenger) continue;

    const other = isHolder ? c.challenged : c.held;
    out.push({
      id: `${c.id}-${discipline}`,
      label: isHolder
        ? `${c.quantity} — challenged by ${DISCIPLINE_NAME[other.discipline]}`
        : `${c.quantity} — this discipline disputes ${DISCIPLINE_NAME[other.discipline]}`,
      // The holder is the one who has to answer for it, so the holder fails and
      // the challenger is told to press. Failing both would stop the case twice
      // for one argument.
      status: c.severity === 'material' ? (isHolder ? 'fail' : 'warn') : 'warn',
      value: `${formatContestValue(c.challenged.value, c.unit)} vs ${formatContestValue(c.held.value, c.unit)}`,
      detail:
        `${DISCIPLINE_NAME[c.held.discipline]} holds ${formatContestValue(c.held.value, c.unit)} on ${c.held.basis}; ` +
        `${DISCIPLINE_NAME[c.challenged.discipline]} computes ${formatContestValue(c.challenged.value, c.unit)} from ${c.challenged.basis}. ` +
        c.soWhat,
    });
  }
  return out;
}

/**
 * What 0.01 of PUE is worth a year, priced by running the model again.
 *
 * Not an estimate: the same engine, one input moved, the difference taken. It is
 * the number that lets the analyst answer a loop temperature with a figure
 * rather than an opinion.
 */
function annualCostOfPuePoint(inputs: ModelInputs): number | null {
  /*
   * Scaled, not re-run, because PUE is no longer an input that can be stepped.
   *
   * This used to run the model twice with the entered PUE a hundredth apart. There is no
   * entered PUE to step now, and reaching the same step through the loop temperatures
   * would change the free-cooling hours as well — which is a different experiment.
   *
   * Energy cost is exactly linear in PUE at a fixed IT load, tariff and occupancy, so a
   * hundredth of PUE is the energy line times 0.01 over the PUE it was struck at. That is
   * an identity rather than an approximation, and it needs one run instead of two.
   */
  const base = runModel(inputs);
  const at = base.effectivePue;
  if (!(at > 0)) return null;
  const year = Math.max(1, base.stabilisedYear) - 1;
  const a = base.periods[year];
  if (!a) return null;
  // No tariff means no bill, and a difference of nothing between two bills of
  // nothing is not "a point of PUE is free". It is a number this case cannot
  // produce yet, and it says so rather than printing $0/yr.
  if (a.energyCost === 0) return null;
  return Math.abs((a.energyCost * 0.01) / at);
}

/**
 * What the chosen electrical topology costs over a bare N build.
 *
 * Switching `electricalRedundancy` alone proves nothing: the cost basis is
 * seeded once and then owned by the user, so the electrical rate does not follow
 * the topology and the two runs come back identical. The rate has to be scaled
 * by the ratio of the two topologies' cost factors — which keeps whatever basis
 * the user actually entered and isolates the redundancy decision inside it.
 *
 * Re-running rather than taking the capex line directly is what picks up the
 * knock-on: a larger build draws more debt, which carries more interest during
 * construction and a larger arrangement fee.
 */
function capexOfRedundancyStep(inputs: ModelInputs): number {
  const chosen = ELECTRICAL_REDUNDANCY[inputs.technical.electricalRedundancy].costFactor;
  const bareFactor = ELECTRICAL_REDUNDANCY.N.costFactor;
  if (!(chosen > 0)) return 0;
  const base = runModel(inputs);
  const bare = runModel({
    ...inputs,
    technical: { ...inputs.technical, electricalRedundancy: 'N' },
    cost: {
      ...inputs.cost,
      // Null stays null: there is no bare-redundancy variant of a rate nobody entered,
      // and scaling an absent rate would invent one.
      electricalUsdPerMw:
        inputs.cost.electricalUsdPerMw === null
          ? null
          : inputs.cost.electricalUsdPerMw * (bareFactor / chosen),
    },
  });
  return Math.max(0, base.capex.total - bare.capex.total);
}


/** One-line lead on where the return came from, for the agent's summary. */
function bridgeLead(pe: PrivateEquityAnalysis): string {
  if (pe.valueCreated <= 0 || pe.bridge.length === 0) return 'No value created over the hold.';
  const top = pe.bridge
    .filter((b) => b.usd > 0)
    .sort((a, b) => b.usd - a.usd)[0];
  if (!top) return 'No value created over the hold.';
  return `${top.sharePct.toFixed(0)}% of the value created comes from ${top.label.toLowerCase()}.`;
}

/**
 * What a sponsor tests that a project financier does not.
 *
 * Every one of these is a question asked in an investment committee and none of
 * them is answerable from an IRR: whether the return survives the promote,
 * whether it is earned by building or by leverage, how deep the J-curve goes,
 * and how much has to go wrong before the equity is gone.
 */
/**
 * The band a development spread is defensible in, basis points.
 *
 * Both `estimated`, and they are the two sides of one question: is the return
 * coming from building the asset, or from an assumption about what somebody will
 * pay for it.
 *
 * Below the floor the development risk is being taken for nothing — that side was
 * already checked. Above the ceiling the case is underwritten on multiple
 * expansion: building at a yield far above the exit cap rate doubles the equity on
 * the sale assumption alone, and an investment committee will ask why the buyer is
 * expected to accept a yield the seller would not. The reference case sits at 1071
 * bps and passed, because the check had a floor and no ceiling.
 *
 * Nobody publishes "the largest defensible development spread", so these are
 * judgement. The floor is the order of the reward normally quoted for taking
 * development rather than acquisition risk; the ceiling is where the value bridge
 * stops being mostly about earnings and becomes mostly about the multiple, which on
 * this model's own bridge happens around four hundred basis points.
 */
const DEVELOPMENT_SPREAD_FLOOR_BPS = 150;
const DEVELOPMENT_SPREAD_CEILING_BPS = 400;

/**
 * Share of the equity return that may come from the sale before it is flagged, %.
 *
 * `estimated`. A stabilised asset on long leases returns much of its capital as
 * cash during the hold; a merchant build returns almost all of it on the day it is
 * sold, and those are not the same risk however similar the multiple. Two thirds is
 * where the return stops being a yield with an exit attached and becomes an exit
 * with a yield attached.
 */
const EXIT_DEPENDENCE_CEILING_PCT = 67;

/**
 * Unexpired lease term at the exit that a buyer's multiple can rest on, years.
 *
 * Both `estimated`, and they are about what somebody else will pay. An exit multiple
 * capitalises contracted income, so the length of that contract at the moment of sale
 * is most of the argument for the multiple — a buyer pays a premium for long
 * contracted income and discounts heavily for income they have to go and re-let.
 *
 * Below the floor the income is effectively at re-letting risk and the multiple is a
 * claim about the letting market rather than about the asset. Below the warning level
 * it is a conversation. Nobody publishes "the shortest WALE that supports a given
 * multiple" because it is a function of the market on the day, so these are judgement
 * — but the direction is not in doubt, and the case that matters is a ten-year lease
 * sold in year ten, where the figure is close to nothing and nothing in the model
 * previously said so.
 */
/**
 * Cover this close to its covenant is sitting on it, in percent of CFADS.
 *
 * Not a tolerance on a comparison — a statement about what the structure is. Debt
 * sized to a cover ratio lands on that ratio, a tenth of a point of gearing above it
 * at most, so a cushion inside this band means the deal is sized to its covenant.
 *
 * That distinction is what stops this finding firing on every correct case. On a
 * covenant-sized deal the cushion to any fixed level is `1 - level / covenant` —
 * 7.7% for a 1.20x lock-up under a 1.30x covenant — which is arithmetic on the two
 * thresholds and says nothing whatever about the asset. Cushion only carries
 * information once gearing is deliberately below what the covenant supports, and
 * then this band is not met and the number is judged on its merits.
 *
 * Basis: `derived`. One per cent of CFADS is below the 0.1 point of gearing the
 * sizing search rounds by, so it cannot classify a deliberately de-levered case as
 * a sized one.
 */
const ON_ITS_COVENANT_PCT = 1;

const WALE_AT_EXIT_FLOOR_YEARS = 3;
const WALE_AT_EXIT_COMFORTABLE_YEARS = 5;

/**
 * What the NVIDIA register says about this design, as one finding per discipline.
 *
 * Silent unless the case has actually selected an NVIDIA platform: a register of NVIDIA
 * MEP requirements has nothing to say about an air-cooled hall running somebody else's
 * accelerators, and a panel that raises it anyway teaches the reader to skip it.
 *
 * One finding rather than seventeen. The panel is a room of specialists arguing about a
 * case, not a requirements tracker, so each discipline gets the count and the verdict and
 * `npm run audit:nvidia -- --list` carries the detail. What the finding must never do is
 * read as satisfied while requirements are unread — the analysis returns `null` for
 * compliance in that state precisely so that this cannot claim otherwise.
 */
function nvidiaFindings(
  inputs: ModelInputs,
  disciplines: readonly NvidiaAnalysis['findings'][number]['discipline'][],
): AgentFinding[] {
  if (!inputs.technical.platformId.startsWith('nvidia-')) return [];
  const analysis = analyseNvidiaRequirements(inputs);
  const mine = analysis.findings.filter((f) => disciplines.includes(f.discipline));
  if (mine.length === 0) return [];

  const breaches = mine.filter((f) => f.outcome === 'breaches');
  const unassessable = mine.filter((f) => f.outcome === 'unassessable');
  const meets = mine.filter((f) => f.outcome === 'meets').length;
  const platform = AI_PLATFORMS.find((x) => x.id === inputs.technical.platformId);

  return [
    {
      id: 'nvidia-requirements',
      label: `NVIDIA MEP requirements for ${platform?.label ?? 'the selected platform'}`,
      status: breaches.length > 0 ? 'fail' : unassessable.length > 0 ? 'warn' : 'pass',
      value:
        breaches.length > 0
          ? `${breaches.length} of ${mine.length} breached`
          : unassessable.length > 0
            ? `${unassessable.length} of ${mine.length} unchecked`
            : `${meets} of ${mine.length} met`,
      detail:
        breaches.length > 0
          ? `${breaches.map((f) => f.detail).join(' ')} A vendor requirement this design does not meet is a change to the design, not a note on it.`
          : unassessable.length > 0
            ? `Compliance is unknown, not assumed: ${unassessable.length} of these requirements have not been read from the NVIDIA documents. ` +
              `They are named in the register with the document and section that settles each one — run the NVIDIA audit to list them. ` +
              `Until they are read this design has not been checked against the vendor's requirements, whatever else on this page passes.`
            : `All ${mine.length} requirements for this discipline are read from the NVIDIA documents and met by this design.`,
    },
  ];
}

function peFindings(
  pe: PrivateEquityAnalysis,
  inputs: ModelInputs,
  results: ModelResults,
): AgentFinding[] {
  if (pe.pending) return [];
  const pc = (v: number | null) => (v === null ? 'n/a' : `${v.toFixed(1)}%`);
  const out: AgentFinding[] = [];

  out.push({
    id: 'pe-net-of-promote',
    label: 'Return survives its own promote',
    status: pe.netIrrPct === null ? 'warn' : pe.belowPreferred ? 'fail' : 'pass',
    value:
      pe.netIrrPct === null && pe.grossIrrPct === null
        ? 'no return to split'
        : `${pc(pe.netIrrPct)} net vs ${pc(pe.grossIrrPct)} gross`,
    detail: pe.belowPreferred
      ? `The case does not clear its ${pe.preferredReturnPct}% preferred return, so the ${pe.carriedInterestPct}% carry never vests and the capital is short of its hurdle by ${moneyOf(pe.preferredReturnDue - Math.max(0, pe.totalProceeds - pe.equityInvested))}.`
      : `The promote takes ${pe.promoteDragPts === null ? 'nothing it can measure' : `${pe.promoteDragPts.toFixed(1)} points`} off the top — ${moneyOf(pe.gpPromote)} of ${moneyOf(pe.totalProceeds)} distributed. Gross returns are not what the capital receives. Note this is after the promote only: a fund's management fee and expenses sit below it and are not modelled here, so a limited partner's own net return is lower again by the fee load.`,
  });

  const fromBuilding = pe.bridge.find((b) => b.label.startsWith('Building below'));
  const fromLeverage = pe.bridge.find((b) => b.label.startsWith('Debt repaid'));
  out.push({
    id: 'pe-value-bridge',
    label: 'Where the return is earned',
    status: 'note',
    value: `${(fromBuilding?.sharePct ?? 0).toFixed(0)}% building · ${(fromLeverage?.sharePct ?? 0).toFixed(0)}% deleveraging`,
    detail:
      `${moneyOf(pe.valueCreated)} of value created over the hold. ` +
      pe.bridge
        .filter((b) => Math.abs(b.sharePct) >= 1)
        .map((b) => `${b.label} ${moneyOf(b.usd)}`)
        .join('; ') +
      '. A return earned by building is repeatable; one earned by leverage is a function of the debt market on the day.',
  });

  const spread = pe.developmentSpreadBps;
  out.push({
    id: 'pe-development-spread',
    label: 'Development spread over the exit',
    /**
     * Checked at both ends. It used to be checked at one, and the reference case
     * sat at 1071 bps and passed — a spread that wide is not a well-rewarded build,
     * it is a sale assumption doing the work of one.
     */
    status:
      spread === null
        ? 'note'
        : spread < 0
          ? 'fail'
          : spread < DEVELOPMENT_SPREAD_FLOOR_BPS || spread > DEVELOPMENT_SPREAD_CEILING_BPS
            ? 'warn'
            : 'pass',
    value: spread === null ? 'no exit set' : `${Math.round(spread)} bps`,
    detail:
      spread === null
        ? 'No exit is set, so there is no cap rate to build a spread against.'
        : spread < 0
          ? `Building at ${results.yieldOnCostPct.toFixed(1)}% on cost to sell at ${pe.exitCapRatePct?.toFixed(1)}% destroys value on the day it stabilises. The development risk is being taken for nothing.`
          : spread > DEVELOPMENT_SPREAD_CEILING_BPS
            ? `Building at ${results.yieldOnCostPct.toFixed(1)}% on cost against a ${pe.exitCapRatePct?.toFixed(1)}% exit cap rate is ${Math.round(spread)} bps of spread, well past the ${DEVELOPMENT_SPREAD_CEILING_BPS} bps this model treats as defensible. The equity is then underwritten on multiple expansion rather than on the building: expect to be asked why a buyer accepts a yield the seller would not. The value bridge above shows how much of the return this single assumption carries.`
            : `${results.yieldOnCostPct.toFixed(1)}% on cost against a ${pe.exitCapRatePct?.toFixed(1)}% exit cap rate. This spread is the entire reason to build rather than buy, and it is the first thing to disappear if either the cost or the exit moves.`,
  });

  /**
   * Where the return actually comes from, as the reporting templates ask it.
   *
   * A multiple on its own does not distinguish a deal that has returned its capital
   * in cash from one that needs a buyer to return anything, and those carry entirely
   * different risk. This is that split.
   */
  if (pe.tvpi !== null && pe.dpi !== null && pe.rvpi !== null) {
    out.push({
      id: 'pe-dpi-rvpi',
      label: 'Cash returned against value still to be realised',
      status:
        pe.exitDependencePct === null
          ? 'note'
          : pe.exitDependencePct > EXIT_DEPENDENCE_CEILING_PCT
            ? 'warn'
            : 'pass',
      value: `${pe.tvpi.toFixed(2)}x = ${pe.dpi.toFixed(2)}x cash + ${pe.rvpi.toFixed(2)}x exit`,
      detail:
        pe.exitDependencePct === null
          ? 'Nothing is returned on this case, so there is no split to report.'
          : pe.exitDependencePct > EXIT_DEPENDENCE_CEILING_PCT
            ? `${pe.exitDependencePct.toFixed(0)}% of everything the equity receives arrives on the day the asset is sold. Operations return ${pe.dpi.toFixed(2)}x of the ${pe.tvpi.toFixed(2)}x; the rest is a mark until a buyer pays it. That is a merchant build dressed as a yield investment, and the exit assumption deserves the same scrutiny as the whole of the rest of the case.`
            : `Operations return ${pe.dpi.toFixed(2)}x of the ${pe.tvpi.toFixed(2)}x without selling anything, leaving ${pe.rvpi.toFixed(2)}x on the exit — ${pe.exitDependencePct.toFixed(0)}% of the total.`,
    });
  }

  /**
   * What the buyer is actually buying.
   *
   * The exit multiple is the single largest line in the value bridge on most cases,
   * and it capitalises contracted income. How long that income is contracted for at
   * the moment of sale is therefore not a detail about the lease schedule — it is the
   * main support for the multiple, and it was not reported anywhere.
   */
  if (pe.waleYearsAtExit === null) {
    out.push({
      id: 'pe-wale-at-exit',
      label: 'Lease term left at the exit',
      status: 'note',
      value: 'rolling book',
      detail:
        'No lease term is set, so capacity re-lets indefinitely and there is no expiry to ' +
        'average. That removes expiry risk and it also removes the contracted term a buyer pays ' +
        'a premium for: the exit multiple then rests on the letting market rather than on a ' +
        'signed income stream. Set a term to see what a buyer would actually be acquiring.',
    });
  } else {
    /*
     * Judged on the figure that is displayed, not on the underlying float.
     *
     * The reference case runs 2.96 years, which prints as "3.0 years". Testing the
     * float against a 3-year floor put a fail next to a number that reads as clearing
     * it, and a reader who cannot reconcile the status with the value stops trusting
     * both. Since the thresholds are themselves estimated judgement, the difference
     * between 2.96 and 3.00 is noise and the contradiction is not: decide on what the
     * reader can see, so the figure on screen always justifies the verdict beside it.
     */
    const wale = Math.round(pe.waleYearsAtExit * 10) / 10;
    const contracted = pe.contractedAtExitPct ?? 0;
    out.push({
      id: 'pe-wale-at-exit',
      label: 'Lease term left at the exit',
      status:
        wale < WALE_AT_EXIT_FLOOR_YEARS
          ? 'fail'
          : wale < WALE_AT_EXIT_COMFORTABLE_YEARS
            ? 'warn'
            : 'pass',
      value: `${wale.toFixed(1)} years · ${contracted.toFixed(0)}% let`,
      detail:
        contracted <= 0
          ? `Every lease has expired by the exit in year ${inputs.finance.exitYear}. The asset is being sold empty and valued at ${inputs.finance.exitEbitdaMultiple.toFixed(0)}x earnings it no longer contractually earns. Either the hold is longer than the leases or the exit is in the wrong year.`
          : wale < WALE_AT_EXIT_FLOOR_YEARS
            ? `Only ${wale.toFixed(1)} years of contracted term is left across the ${contracted.toFixed(0)}% still let. A buyer paying ${inputs.finance.exitEbitdaMultiple.toFixed(0)}x is paying for income they have to re-let almost immediately, and will price that. This is the assumption to test before the multiple.`
            : wale < WALE_AT_EXIT_COMFORTABLE_YEARS
              ? `${wale.toFixed(1)} years of contracted term left on ${contracted.toFixed(0)}% of the capacity. Enough to sell, short enough that the buyer prices the re-letting risk into the multiple rather than accepting ${inputs.finance.exitEbitdaMultiple.toFixed(0)}x on trust.`
              : `${wale.toFixed(1)} years of contracted term left on ${contracted.toFixed(0)}% of the capacity — long enough that the exit multiple rests on signed income rather than on the letting market.`,
    });
  }

  /**
   * The covenant cushion in the terms it is acted on.
   *
   * "1.45x against a 1.30x covenant" is not a cushion anybody can use. Eleven per
   * cent of cash flow is, because it can be compared against how wrong the revenue
   * assumption might be.
   */
  /*
   * Measured to the lock-up, not to the sizing covenant.
   *
   * Debt sized to its covenant sits on that covenant by construction, so the cushion
   * to it is zero on every correctly sized case. Warning on that was warning on the
   * definition: once the shipped case was sized the finding read "0%" and warned, and
   * it would have done so on every sized case forever. A check that fires on correct
   * behaviour is worse than no check, because it trains the reader to skip it.
   *
   * The lock-up is the level with a consequence a sponsor feels — cash stops reaching
   * equity — and it sits below the sizing covenant, so on a sized deal it is a real
   * number. A breach of the sizing covenant is still a failure, and still reported
   * here, because at that point the debt does not work at all.
   */
  if (pe.cfadsHeadroomPct !== null) {
    const breached = pe.cfadsHeadroomPct < 0;
    const lockup = pe.lockupHeadroomPct;
    // Sized to its covenant, so the cushion is the gap between the two levels rather
    // than anything the asset earned. Reported, not warned about.
    const onItsCovenant = !breached && pe.cfadsHeadroomPct < ON_ITS_COVENANT_PCT;
    out.push({
      id: 'pe-covenant-cushion',
      label: 'Cash flow cushion before distributions stop',
      status: breached
        ? 'fail'
        : lockup === null
          ? 'note'
          : lockup < 0
            ? 'fail'
            : onItsCovenant
              ? 'note'
              : lockup < 10
                ? 'warn'
                : 'pass',
      // `(-0.3).toFixed(0)` is "-0": a signed zero that reads as a measurement of
      // nothing. Rounded first, and `|| 0` turns the -0 that Math.round returns for a
      // small negative into the 0 the display is actually claiming at this precision.
      value: lockup === null ? 'no lock-up set' : `${(Math.round(lockup) || 0).toFixed(0)}% to lock-up`,
      detail: breached
        ? `Cash available for debt service is ${Math.abs(pe.cfadsHeadroomPct).toFixed(0)}% short of the ${inputs.finance.dscrCovenant.toFixed(2)}x covenant in year ${pe.bindingCovenantYear}, a gap of ${moneyOf(Math.abs(pe.cfadsHeadroomUsd ?? 0))}. The structure does not clear its own covenant and the debt has to be resized.`
        : lockup === null
          ? `No lock-up level is set, so there is nothing to measure the cushion to. Cover clears the ${inputs.finance.dscrCovenant.toFixed(2)}x covenant by ${pe.cfadsHeadroomPct.toFixed(0)}% in year ${pe.bindingCovenantYear}, but the level that actually traps cash has not been stated.`
          : lockup < 0
            ? `Distributions are already trapped. Cover in year ${pe.bindingCovenantYear} is ${Math.abs(lockup).toFixed(0)}% — ${moneyOf(Math.abs(pe.lockupHeadroomUsd ?? 0))} — below the ${pe.lockupDscr.toFixed(2)}x lock-up, so no cash reaches equity in that year even though the ${inputs.finance.dscrCovenant.toFixed(2)}x covenant itself is met. A lock-up set above the covenant it sits under does that, and it is worth checking which of the two levels is wrong.`
            : `Cash available for debt service can fall ${lockup.toFixed(0)}% — ${moneyOf(pe.lockupHeadroomUsd ?? 0)} — in year ${pe.bindingCovenantYear} before the ${pe.lockupDscr.toFixed(2)}x lock-up traps distributions. ` +
            (onItsCovenant
              ? `The debt is sized to the ${inputs.finance.dscrCovenant.toFixed(2)}x covenant, so cover sits on it and that ${lockup.toFixed(0)}% is the gap between the two levels rather than anything this asset earned — it would read the same on any case sized the same way. Headroom is bought by gearing below what the covenant supports, and costs return to buy.`
              : `Cushion to the ${inputs.finance.dscrCovenant.toFixed(2)}x covenant is ${pe.cfadsHeadroomPct.toFixed(0)}%, so this case is geared below what its cover supports and the cushion is real rather than structural. Compare it against how wrong the contracted revenue could be, not against the ratio itself.`),
    });
  }

  out.push({
    id: 'pe-j-curve',
    label: 'Depth and length of the J-curve',
    status: pe.capitalReturnedYear === null ? 'warn' : 'note',
    value:
      pe.capitalReturnedYear === null
        ? `${moneyOf(pe.peakEquityAtRisk)} never returned`
        : `${moneyOf(pe.peakEquityAtRisk)} out, back by year ${pe.capitalReturnedYear}`,
    detail:
      `Deepest underwater in year ${pe.jCurveTroughYear ?? 'n/a'}. ` +
      (pe.firstDistributionYear === null
        ? 'Nothing is distributed during the hold, so the whole return depends on the sale.'
        : `First distribution in year ${pe.firstDistributionYear}, averaging ${pc(pe.cashOnCashPct)} a year on capital.`) +
      ' Peak capital at risk is what the fund actually commits, and it is never the equity cheque alone.',
  });

  out.push({
    id: 'pe-downside',
    label: 'How far the rate can fall',
    status:
      pe.priceFallToZeroEquityPct === null
        ? 'note'
        : pe.priceFallToZeroEquityPct < 15
          ? 'fail'
          : pe.priceFallToZeroEquityPct < 30
            ? 'warn'
            : 'pass',
    value:
      pe.priceFallToZeroEquityPct === null
        ? 'no solvable break-even'
        : pe.priceFallToZeroEquityPct <= 0
          ? 'the equity is already worth nothing at the entered rate'
          : `-${pe.priceFallToZeroEquityPct.toFixed(0)}% wipes the equity`,
    detail:
      (pe.priceFallToCovenantPct === null
        ? 'No debt, so no covenant to breach. '
        : pe.priceFallToCovenantPct <= 0
          ? 'The covenant is already breached at the entered rate. '
          : `The covenant breaks first, at a ${pe.priceFallToCovenantPct.toFixed(0)}% fall. `) +
      (pe.priceFallToPreferredPct === null
        ? ''
        : `A ${pe.priceFallToPreferredPct.toFixed(0)}% fall takes the return below the ${pe.preferredReturnPct}% preferred. `) +
      'Solved by re-running the case at successively lower rates, not by a rule of thumb.',
  });

  return out;
}

/** Money, at whatever scale it is. */
function moneyOf(v: number): string {
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (abs >= 1e9) return `${sign}$${(abs / 1e9).toFixed(2)}bn`;
  if (abs >= 1e6) return `${sign}$${(abs / 1e6).toFixed(1)}M`;
  if (abs >= 1e3) return `${sign}$${Math.round(abs / 1e3)}k`;
  return `${sign}$${Math.round(abs)}`;
}


/**
 * What the electrical engineer actually reads off the design.
 *
 * The three engine checks this discipline owns are all about redundancy, so the
 * agent reported the same three findings for a 100 kW hall and a 2 GW campus —
 * one distinct pattern across ten scenarios. It was restating a topology, not
 * examining a design. These are the questions that move with the case.
 */
function electricalFindings(
  a: ModelResults['architecture'],
  electrical: { label: string; factor: number },
  itLoadMw: number,
  coolingDraw: number,
  pueImpossible: boolean,
): AgentFinding[] {
  if (itLoadMw <= 0 || a.facilityLoadMw <= 0) return [];
  const out: AgentFinding[] = [];
  const pct1 = (v: number) => `${v.toFixed(1)}%`;

  // How much of the electrical system exists to serve the cooling rather than
  // the racks. It moves with PUE, which is the mechanical engineer's decision,
  // and it is the clearest statement of what that decision costs in switchgear.
  const coolingShare = pueImpossible ? 0 : (coolingDraw / a.facilityLoadMw) * 100;
  out.push({
    id: 'elec-cooling-share',
    label: 'Share of the electrical system serving cooling',
    status: pueImpossible ? 'fail' : coolingShare > 40 ? 'warn' : 'note',
    value: pueImpossible ? 'PUE below 1' : pct1(coolingShare),
    detail: pueImpossible
      ? 'The design PUE puts facility load below IT load, which cannot be built, so the split is meaningless.'
      : `${mw(coolingDraw)} of the ${mw(a.facilityLoadMw)} facility load is the cooling plant's own draw. ` +
        'Every point of PUE the mechanical design gives back is switchgear, generation and intake this ' +
        'discipline does not have to buy — which is why the two sizings cannot be done separately.',
  });

  // A genset spends its life at a fraction of its plate rating, and a diesel
  // run lightly loaded wet-stacks: unburnt fuel in the exhaust, glazed bores,
  // and a set that will not take its rated load when it is finally asked to.
  const gensetLoading = a.gensetCapacityMw > 0 ? (a.facilityLoadMw / a.gensetCapacityMw) * 100 : 0;
  out.push({
    id: 'elec-genset-loading',
    label: 'Standby generation loading at full facility load',
    status: gensetLoading > 0 && gensetLoading < 30 ? 'warn' : 'pass',
    value: pct1(gensetLoading),
    detail:
      `${mw(a.facilityLoadMw)} against ${mw(a.gensetCapacityMw)} installed on ${electrical.label.split(' — ')[0]}. ` +
      (gensetLoading < 30
        ? 'Below about 30% a diesel wet-stacks: unburnt fuel in the exhaust, glazed bores, and a set that will not take its rated load when it is finally asked to. Load banks or a smaller frame size.'
        : 'Inside the band a diesel runs cleanly at. The plant is sized for the fault case, not for this one.'),
  });

  // The margin that exists after the fault the topology was bought to survive.
  const singleFaultMargin = electrical.factor > 1 ? (1 - 1 / electrical.factor) * 100 : 0;
  out.push({
    id: 'elec-single-fault',
    label: 'Capacity remaining after the design fault',
    status: electrical.factor <= 1 ? 'fail' : singleFaultMargin < 15 ? 'warn' : 'pass',
    value: electrical.factor <= 1 ? 'none' : pct1(singleFaultMargin),
    detail:
      electrical.factor <= 1
        ? 'No redundant capacity at all: any single failure takes load. Nothing can be maintained without a shutdown.'
        : `${electrical.factor.toFixed(2)}× critical plant installed, so losing the redundant path leaves ` +
          `${pct1(100 - singleFaultMargin)} of it carrying the whole load. That is the condition the ` +
          'system runs in during maintenance, which on a live hall is several weeks a year.',
  });

  // Intake is bought from a utility years ahead and is the hardest thing on the
  // site to change later.
  const intakeUtilisation =
    a.transformerCapacityMva > 0 ? (a.facilityLoadMw / 0.95 / a.transformerCapacityMva) * 100 : 0;
  out.push({
    id: 'elec-intake',
    label: 'Incoming capacity against facility load',
    status: 'note',
    value: `${a.transformerCapacityMva.toFixed(1)} MVA · ${pct1(intakeUtilisation)} used`,
    detail:
      `${mw(a.facilityLoadMw)} at 0.95 power factor needs ${(a.facilityLoadMw / 0.95).toFixed(1)} MVA of the ` +
      `${a.transformerCapacityMva.toFixed(1)} MVA installed. Intake is contracted with a utility years ahead ` +
      'and is the hardest thing on the site to increase later, so the redundancy factor is buying headroom as well as resilience.',
  });

  out.push({
    id: 'elec-ups-sizing',
    label: 'UPS installed against critical load',
    status: a.upsCapacityMw >= itLoadMw ? 'pass' : 'fail',
    value: `${mw(a.upsCapacityMw)} for ${mw(itLoadMw)} critical`,
    detail:
      a.upsCapacityMw >= itLoadMw
        ? `${electrical.factor.toFixed(2)}× the critical load. The UPS carries the racks, not the cooling — ` +
          'a mechanical plant on raw utility rides through a transfer only if the loop has enough thermal mass to.'
        : 'Installed UPS is below the critical load it is meant to carry. Some racks are on raw utility.',
  });

  // Density decides how the floor is distributed, not just how big it is.
  const perRack = a.rackCount > 0 ? (itLoadMw * 1000) / a.rackCount : 0;
  out.push({
    id: 'elec-distribution-density',
    label: 'Average rack density the distribution must carry',
    status: perRack > 100 ? 'warn' : 'note',
    value: `${perRack.toFixed(1)} kW/rack · ${a.rackCount.toLocaleString('en-US')} racks`,
    detail:
      `${a.powerDensityKwPerSqm.toFixed(1)} kW/m² across the white space. ` +
      (perRack > 100
        ? 'Above about 100 kW a rack the final distribution stops being a PDU and a whip: it is busway, ' +
          'bolted connections and a fault level the switchgear has to be rated for.'
        : 'Conventional PDU and whip distribution handles this without special measures.'),
  });

  return out;
}


/**
 * What the mechanical engineer reads off the loops.
 *
 * This discipline owned ten engine checks and produced no analysis of its own,
 * which made it the last agent on the panel that only surfaced other people's
 * tests. Everything below comes out of the thermal solve the model already
 * runs — free-cooling hours, chiller COP, approach, flow, installed duty — and
 * every one of them moves with the climate and the loop temperatures, which is
 * exactly what a mechanical design is.
 */
function mechanicalFindings(
  a: ModelResults['architecture'],
  t: ModelInputs['technical'],
): AgentFinding[] {
  /*
   * An unknown duty is reported, not skipped. Returning nothing here would leave the
   * mechanical agent silent on a case it cannot assess, which reads as approval.
   */
  if (a.coolingLoadTons === null || a.installedCoolingTons === null) {
    return [
      {
        id: 'mech-duty-unknown',
        label: 'Heat rejection duty',
        status: 'fail',
        value: 'unknown',
        detail:
          'The electrical rooms sit on the central plant and their heat cannot be worked out, because the UPS efficiency or the switchgear loss is unset. Nothing about the cooling plant can be assessed until that is entered: not the duty, not the installed capacity, not the redundancy margin.',
      },
    ];
  }
  if (a.coolingLoadTons <= 0) return [];
  const duty = a.coolingLoadTons;
  const installedTons = a.installedCoolingTons;
  const th = a.thermal;
  const flows = a.flows;
  const out: AgentFinding[] = [];
  const hrs = (v: number) => `${Math.round(v).toLocaleString('en-US')} h/yr`;

  // The hours the compressors are off are the hours the site runs on fan and
  // pump power alone, and they are bought entirely with loop temperature.
  // `fullHours` is the compressors off entirely; `effectiveHours` load-weights
  // the partial economiser band and is the figure the energy line is struck on.
  // Quoting the second as though it were the first overstates how much of the
  // year the plant is actually idle.
  /**
   * The design day against the region it is supposed to describe.
   *
   * These are two separate inputs and the design dry-bulb does not follow the
   * region: choosing a site on Architecture changes the tariff, the cost index
   * and the tax rate, but leaves the design day at whatever the last site set.
   * The whole ASHRAE curve is then translated so its 0.4% point lands on that
   * stale figure, which is exactly what the engine documents -- and it silently
   * reverses the answer. A Dublin case left on Dubai's 46 degC day models a
   * 9.8 degC mean site as a 30.7 degC one and reports *less* free cooling than
   * Dubai, not more: PUE 1.27 where the site's own day gives 1.16.
   *
   * Mechanical owns PUE and free cooling, so mechanical is answerable for the
   * number the hours were counted against.
   */
  const reference = REGIONS[t.region];
  const stationDayC = designDayC(reference.climate);
  const dayGap = t.designDryBulbC - stationDayC;
  if (t.designDryBulbC > 0 && Math.abs(dayGap) >= 3) {
    // Beyond about five degrees a rigid translation stops describing a climate.
    // Shifting Dublin's curve up 24.5 degC to meet a 48 degC day also moves its
    // 99.6% winter point from -3 degC to 21.5 degC: a year with no winter, which
    // is not a conservative assumption nor an aggressive one -- it is a place
    // that does not exist. Inside a few degrees the shift is doing the job it
    // was built for, correcting a station to a plot that runs hotter or cooler.
    const implausible = Math.abs(dayGap) >= 5;
    const shiftedWinterC = reference.climate.heating996C + dayGap;
    out.push({
      id: 'mech-design-day',
      label: 'Design day matches the site',
      status: implausible ? 'fail' : 'warn',
      value: `${t.designDryBulbC.toFixed(0)}\u00b0C against ${reference.label}'s ${stationDayC.toFixed(1)}\u00b0C`,
      detail:
        `Every free-cooling hour below is counted against a ${t.designDryBulbC.toFixed(0)}\u00b0C design day, ` +
        `which is ${Math.abs(dayGap).toFixed(1)}\u00b0C ${dayGap > 0 ? 'hotter' : 'colder'} than the ASHRAE 0.4% ` +
        `cooling dry bulb for ${reference.label}. The whole annual curve is translated to meet it, so the ` +
        'economiser is being counted against a climate this site does not have. ' +
        (implausible
          ? `A shift this large is not a plot correction: it also moves the 99.6% winter design point to ` +
            `${shiftedWinterC.toFixed(1)}\u00b0C, which describes no real location. Re-seed the design day from ` +
            'the station, or replace the climate profile with data for the actual site.'
          : 'A few degrees is what this control is for \u2014 a coastal plot and one twenty kilometres inland ' +
            'share a station but not a design day. Nothing is wrong here if the difference is deliberate.'),
    });
  }

  const liquidFree = th.liquidFreeCooling;
  const airFree = th.airFreeCooling;
  const freeHours = liquidFree.fullHours + airFree.fullHours;
  const freeShare = liquidFree.fraction * 100;
  out.push({
    id: 'mech-free-cooling',
    label: 'Hours the compressors can be off',
    status: freeHours <= 0 ? 'warn' : 'note',
    value: freeHours <= 0 ? 'none' : hrs(liquidFree.fullHours),
    detail:
      freeHours <= 0
        ? `At ${t.designDryBulbC}°C design dry bulb and a ${t.tcsSupplyTempC}°C supply, the loop never gets above ambient, so the chillers run every hour of the year. Raising the supply temperature is the only lever that changes this, and it costs nothing to buy.`
        : `${hrs(liquidFree.fullHours)} with the chillers off entirely on the liquid loop and ${hrs(airFree.fullHours)} on the air side, ` +
          `against a ${t.designDryBulbC}°C design condition. Load-weighting the partial economiser band takes the liquid loop to ` +
          `${hrs(liquidFree.effectiveHours)} effective — ${freeShare.toFixed(0)}% of the year — and it is bought with the ` +
          `${t.tcsSupplyTempC}°C supply temperature rather than with plant.`,
  });

  // COP is what the electricity bill is actually a function of.
  out.push({
    id: 'mech-cop',
    label: 'Effective chiller COP across the year',
    status: th.liquidEffectiveCop < 3 ? 'warn' : 'pass',
    value: `${th.liquidEffectiveCop.toFixed(2)} liquid · ${th.airEffectiveCop.toFixed(2)} air`,
    detail:
      `Mechanical COP ${th.liquidChillerCop.toFixed(2)} at design, lifted to ${th.liquidEffectiveCop.toFixed(2)} once the ` +
      'free-cooling hours are counted. This number and the IT load are the whole of the energy line, ' +
      'so a tenth of a point here is worth more than most of the capex decisions on the sheet.',
  });

  // The approach decides the size of every heat exchanger on the site.
  out.push({
    id: 'mech-approach',
    label: 'CDU approach temperature',
    status: th.cduApproachC < 2 ? 'warn' : 'note',
    value: `${th.cduApproachC.toFixed(1)}°C`,
    detail:
      `The gap between the technology loop and the facility loop across the CDU. ` +
      (th.cduApproachC < 2
        ? 'Below about 2°C the heat exchanger area goes up steeply for very little gain, and the selection stops being something vendors will quote off a catalogue.'
        : 'A conventional selection: wide enough that the exchanger is a standard plate pack rather than a special.'),
  });

  // Flow is what sizes every pipe, pump and valve on the job.
  out.push({
    id: 'mech-flow',
    label: 'Technology loop flow',
    status: 'note',
    value: `${flows.totalLitresPerSecond.toFixed(0)} l/s · ${flows.perRackLitresPerMinute.toFixed(0)} l/min per rack`,
    detail:
      `${flows.litresPerMinutePerKw.toFixed(2)} litres a minute per kW of liquid load, across ` +
      `${flows.cduDutyCount} duty CDUs of ${flows.cduInstalledCount} installed. ` +
      'Flow sizes every pipe, pump and valve on the site, and it falls as the loop delta-T widens — ' +
      'which is the cheapest pump energy saving available to this design.',
  });

  // Installed against duty is the redundancy actually bought.
  const spare = duty > 0 ? (installedTons / duty - 1) * 100 : 0;
  out.push({
    id: 'mech-installed-duty',
    label: 'Heat rejection installed against duty',
    status: installedTons < duty ? 'fail' : 'pass',
    value: `${num(installedTons)} of ${num(duty)} tons`,
    detail:
      installedTons < duty
        ? 'Less plant installed than the design duty. The hall cannot reject its own heat at full load.'
        : `${spare.toFixed(0)}% over duty. That margin is the redundancy, and it is also the only headroom the site has ` +
          'if the racks ever come in denser than this design assumed.',
  });

  // Water is the constraint that closes sites, and it is invisible in a PUE.
  out.push({
    id: 'mech-water',
    label: 'Water drawn to reject the heat',
    status: a.wueLitresPerKwh > 1.8 ? 'warn' : 'note',
    value: `${a.wueLitresPerKwh.toFixed(2)} l/kWh · ${Math.round(a.waterM3PerYear).toLocaleString('en-US')} m³/yr`,
    detail:
      a.wueLitresPerKwh > 1.8
        ? 'A heavily evaporative selection. It buys the PUE but it is the number that stops a project in a water-stressed jurisdiction, and it does not appear in a PUE at all.'
        : 'Modest draw for the rejection method chosen. Water consent is a separate approval from power, on a separate timetable, and it is the one most often found late.',
  });

  return out;
}
