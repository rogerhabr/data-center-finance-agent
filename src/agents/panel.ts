import { runChecks } from '../engine/checks';
import { runModel } from '../engine/model';
import {
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  TIER_LABELS,
  overallTierLevel,
} from '../engine/reference';
import type { CheckResult, ModelInputs, ModelResults } from '../engine/types';
import { buildCapex } from '../engine/model';
import { readProgramme } from '../pmo/pmo';
import { runProcurement } from '../procurement/engine';
import { procurementFindings, procurementSummary, procurementVerdict } from '../procurement/agent';
import type { AgentReport, Discipline, Handoff, PanelReport, Verdict } from './types';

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

  'density-vs-cooling': 'mechanical',
  'pue-vs-topology': 'mechanical',
  'pue-vs-climate': 'mechanical',
  'liquid-fraction-vs-topology': 'mechanical',
  'cdu-approach': 'mechanical',
  'tcs-delta': 'mechanical',
  'fws-air-delta': 'mechanical',
  'free-cooling': 'mechanical',
  'pue-vs-loops': 'mechanical',
  'air-handler-redundancy': 'mechanical',

  'indirects-plausible': 'financial',
  'capex-benchmark': 'financial',
  'dscr-covenant': 'financial',
  gearing: 'financial',
  'price-vs-levelised-cost': 'financial',
  'ebitda-margin': 'financial',
  'tenor-vs-horizon': 'financial',
  'dsra-funded': 'financial',
  'irr-vs-hurdle': 'financial',
  'discount-vs-wacc': 'financial',
  'return-without-terminal-value': 'financial',
  'lease-term-vs-exit': 'financial',
  'debt-tenor-vs-lease-term': 'financial',
  'debt-repaid-in-horizon': 'financial',
  'reaches-stabilised': 'financial',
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

/** A case nobody has filled in has nothing for the panel to review. */
function isPending(inputs: ModelInputs, results: ModelResults): boolean {
  return results.architecture.deployment.totalItKw <= 0 || inputs.technical.pue <= 0;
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
  const pending = isPending(inputs, results);
  const a = results.architecture;
  const t = inputs.technical;
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  const capex = results.capex;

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
    value: `${num(a.coolingLoadTons)} tons`,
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
  const pueCost = pending ? 0 : annualCostOfPuePoint(inputs);
  const pueValue: Handoff = {
    id: 'financial-to-mechanical',
    from: 'financial',
    to: 'mechanical',
    label: 'What a point of PUE is worth',
    value: pending ? 'not yet' : `${money(pueCost)}/yr per 0.01 PUE`,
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
      : `${money(capex.total)} funded · ${results.equityIrrWithTvPct === null ? 'n/a' : `${results.equityIrrWithTvPct.toFixed(1)}%`} levered IRR · ${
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
        ? 'no baseline loaded'
        : `${pmoReading.againstModelDays} days${pmoReading.delayCostUsd ? ` · ${money(pmoReading.delayCostUsd)} of funded cost` : ''}`,
    why: 'A programme the model does not allow for is capitalised interest the case has not budgeted and revenue it has already counted.',
  };

  const procurementToFinancial: Handoff = {
    id: 'procurement-to-financial',
    from: 'procurement',
    to: 'financial',
    label: 'What the scope is actually costing',
    value: position.empty
      ? 'no BOQ loaded'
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

  const leadTimeToProgramme: Handoff = {
    id: 'procurement-to-pmo',
    from: 'procurement',
    to: 'pmo',
    label: 'Packages the programme cannot wait for',
    value: position.empty
      ? 'no BOQ loaded'
      : `${position.packages.filter((x) => !x.ordered && (x.daysToOrderBy ?? 1) < 0).length} past order-by`,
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
    findings: owned('electrical'),
    consumes: inboundTo('electrical'),
    produces: outboundFrom('electrical'),
    verdict: verdictOf(owned('electrical'), pending),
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
      { label: 'Installed cooling', value: `${num(a.installedCoolingTons)} tons`, note: `${mechanical.factor.toFixed(2)}× duty` },
      { label: 'Implied PUE', value: a.thermal.indicativePue.toFixed(2), note: `entered ${t.pue.toFixed(2)}` },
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
    findings: owned('mechanical'),
    consumes: inboundTo('mechanical'),
    produces: outboundFrom('mechanical'),
    verdict: verdictOf(owned('mechanical'), pending),
    summary: pending
      ? 'Waiting on a load split and the loop temperatures.'
      : `${num(a.coolingLoadTons)} tons rejected on ${mechanical.label.split(' — ')[0]} plant. The loops imply PUE ` +
        `${a.thermal.indicativePue.toFixed(2)} against ${t.pue.toFixed(2)} entered, with ` +
        `${num(a.thermal.liquidFreeCooling.effectiveHours)} free-cooling hours at ${region.label}'s design conditions.`,
  };

  const financialAgent: AgentReport = {
    discipline: 'financial',
    name: 'Financial analysis',
    role: 'Project finance — HEC Paris, MSc International Finance; infrastructure debt and returns',
    brief:
      'Turns both engineering positions into a funded cost, a debt package and a ' +
      'return, and prices the design choices back to the engineers who made them.',
    headline: [
      { label: 'Funded cost', value: money(capex.total), note: `${money(capex.usdPerMwIt)}/MW` },
      {
        label: 'Levered IRR',
        value: results.equityIrrWithTvPct === null ? 'n/a' : `${results.equityIrrWithTvPct.toFixed(1)}%`,
        note: 'with terminal value',
      },
      {
        label: 'Minimum DSCR',
        value: results.minDscr === null ? 'no debt' : `${results.minDscr.toFixed(2)}×`,
        note: `covenant ${inputs.finance.dscrCovenant.toFixed(2)}×`,
      },
      { label: 'Yield on cost', value: `${results.yieldOnCostPct.toFixed(2)}%`, note: `WACC ${results.waccPct.toFixed(2)}%` },
    ],
    findings: owned('financial'),
    consumes: inboundTo('financial'),
    produces: outboundFrom('financial'),
    verdict: verdictOf(owned('financial'), pending),
    summary: pending
      ? 'Waiting on a cost basis and a load to price.'
      : `${money(capex.total)} funded at ${money(capex.usdPerMwIt)}/MW, ${inputs.finance.gearingPct}% geared. ` +
        `Minimum DSCR ${results.minDscr === null ? 'n/a' : `${results.minDscr.toFixed(2)}×`} against a ` +
        `${inputs.finance.dscrCovenant.toFixed(2)}× covenant, yield on cost ${results.yieldOnCostPct.toFixed(2)}% ` +
        `against a ${results.waccPct.toFixed(2)}% cost of capital.`,
  };


  const pmoAgent: AgentReport = {
    discipline: 'pmo',
    name: 'Delivery and PMO',
    role: 'Programme controls — PMP, Primavera P6 planning and forensic delay',
    brief:
      'Reads the delivery programme, holds it against the phasing the case assumes, ' +
      'and prices the gap.',
    headline: [
      {
        label: 'Programme finish',
        value: pmoReading.programmeFinish ?? 'not imported',
        note: pmoReading.programme ? `data date ${pmoReading.programme.dataDate}` : 'model phasing in use',
      },
      {
        label: 'Against the model',
        value: pmoReading.againstModelDays === null ? 'n/a' : `${pmoReading.againstModelDays} days`,
        note: pmoReading.modelFinish ? `model COD ${pmoReading.modelFinish}` : undefined,
      },
      {
        label: 'Complete',
        value: pmoReading.programme ? `${pmoReading.programme.percentComplete.toFixed(0)}%` : 'n/a',
        note: pmoReading.programme
          ? `${pmoReading.programme.activityCount.toLocaleString('en-US')} activities`
          : undefined,
      },
      {
        label: 'On negative float',
        value: pmoReading.negativeFloatPct === null ? 'n/a' : `${pmoReading.negativeFloatPct.toFixed(0)}%`,
        note: 'of the work still to do',
      },
    ],
    findings: pmoReading.findings,
    consumes: inboundTo('pmo'),
    produces: outboundFrom('pmo'),
    verdict: pmoReading.verdict,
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
      { label: 'Forecast', value: position.empty ? 'no BOQ' : money(position.forecast), note: position.empty ? undefined : `budget ${money(position.budget)}` },
      { label: 'Committed', value: position.empty ? 'n/a' : money(position.committed), note: `${position.committedPct.toFixed(0)}% of packages` },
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
    findings: procurementFindings(position),
    consumes: inboundTo('procurement'),
    produces: outboundFrom('procurement'),
    verdict: procurementVerdict(position, pending),
    summary: procurementSummary(position),
  };

  const agents = [electricalAgent, mechanicalAgent, financialAgent, pmoAgent, procurementAgent];
  const verdict = weakest(agents.map((x) => x.verdict));
  const blocked = agents.filter((x) => x.verdict === 'blocked').map((x) => x.name);
  const conditional = agents.filter((x) => x.verdict === 'conditional').map((x) => x.name);

  return {
    agents,
    handoffs,
    verdict,
    summary:
      verdict === 'pending'
        ? 'Enter a load, a PUE and a cost basis, and every specialist reports.'
        : verdict === 'blocked'
          ? `${blocked.join(' and ')} cannot sign this off as configured.`
          : verdict === 'conditional'
            ? `${conditional.join(' and ')} would sign with conditions.`
            : 'Every discipline clears the case as configured.',
  };
}

/**
 * What 0.01 of PUE is worth a year, priced by running the model again.
 *
 * Not an estimate: the same engine, one input moved, the difference taken. It is
 * the number that lets the analyst answer a loop temperature with a figure
 * rather than an opinion.
 */
function annualCostOfPuePoint(inputs: ModelInputs): number {
  const base = runModel(inputs);
  const worse = runModel({
    ...inputs,
    technical: { ...inputs.technical, pue: inputs.technical.pue + 0.01, energyBasis: 'entered' },
  });
  const year = Math.max(1, base.stabilisedYear) - 1;
  const a = base.periods[year];
  const b = worse.periods[year];
  if (!a || !b) return 0;
  return Math.abs(b.energyCost - a.energyCost);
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
      electricalUsdPerMw: inputs.cost.electricalUsdPerMw * (bareFactor / chosen),
    },
  });
  return Math.max(0, base.capex.total - bare.capex.total);
}
