import { runFinancing } from '../engine/financing.js';
import { COOLING_FIELD_LABEL, ELECTRICAL_REDUNDANCY } from '../engine/reference.js';
import { stageRef } from '../state.js';
import { resolveCriterion, type Resolution, type ResolutionStep } from './resolve.js';
import type { ModelInputs, ModelResults } from '../engine/types.js';

/**
 * Guided resolution for the engineering checks and the panel's findings.
 *
 * The financing criteria had this and nothing else did, which meant the guidance was
 * available exactly where the reader least needed it — a covenant row already states its
 * value and its threshold, while "PUE achievable for cooling topology" fails with a
 * sentence of explanation and no route out.
 *
 * One registry serves all three surfaces, because a criterion, a check and a finding are
 * the same shape to a reader: an id, a label, a status and a detail. Where an id also
 * names a covenant criterion — `dscr-covenant`, `gearing` — the entry is skipped and the
 * criterion resolution used instead, so the solved figures reach the panel and the review
 * page without being written twice. Two sets of steps for one id would diverge.
 *
 * What this cannot do is invent a remedy. An id with no entry reports that it has none,
 * and `npm run audit:resolutions` counts them: coverage is a number to drive up, watched
 * rather than assumed, the same way the provenance estimates and the unread NVIDIA
 * requirements are counted.
 */

export interface Issue {
  id: string;
  label: string;
  detail?: string;
}

interface Ctx {
  inputs: ModelInputs;
  results: ModelResults;
  issue: Issue;
}

// Derived from STAGES, so inserting a stage moves every reference with it rather than
// leaving a resolution pointing at the stage before the one holding the field.
const ARCHITECTURE = stageRef('architecture');
const COST = stageRef('cost');
const BOQ = stageRef('boq');
const ASSUMPTIONS = stageRef('assumptions');
const PROGRAMME = stageRef('programme');
const REVIEW = stageRef('review');

/** Advice with no figure to apply. Most engineering remedies are of this kind. */
const step = (action: string, stage: string, why: string): ResolutionStep => ({
  action,
  stage,
  why,
  apply: null,
});

/**
 * The registry.
 *
 * Ordered roughly as a reader meets them: the architecture first, because a case whose
 * thermal design is inconsistent produces cost and returns that are not worth reading.
 */
const ENTRIES: Record<string, (ctx: Ctx) => ResolutionStep[]> = {
  // ------------------------------------------------------------------ thermal design
  'density-vs-cooling': ({ inputs }) => [
    step(
      'Reduce DLC rack density',
      ARCHITECTURE,
      `The liquid racks are at ${inputs.technical.dlcRackKw} kW, above what this cooling topology captures. Density is the input, not a result — the same load in more racks is the same hall at a density the plant can actually cool.`,
    ),
    step(
      `Or change the ${COOLING_FIELD_LABEL} to one rated for it`,
      ARCHITECTURE,
      'Each topology carries its own density ceiling and its own capture share. Single-phase immersion takes densities cold-plate liquid cooling cannot, and it changes the whole mechanical scope with it.',
    ),
  ],
  'liquid-fraction-vs-topology': () => [
    step(
      'Move load between the DLC and air-cooled entries',
      ARCHITECTURE,
      'The split you entered implies a liquid capture share the topology does not achieve. Cold-plate liquid cooling leaves a real air load behind — network, storage and management — and the residue has to be carried on the air side rather than assumed away.',
    ),
    step(
      'Or select the platform and let it set the split',
      ARCHITECTURE,
      'A published rack specification carries its own liquid share, so the split stops being a judgement. It is the one place in the architecture where a vendor figure replaces an assumption outright.',
    ),
  ],
  'pue-vs-topology': ({ results }) => [
    step(
      `Check the loop temperatures against the cooling technology`,
      ARCHITECTURE,
      `These loops give ${results.architecture.thermal.indicativePue.toFixed(3)}, which is below the physical floor for this cooling design. PUE is derived now, so this is not an optimistic entry — it is the thermal model and the cooling envelope disagreeing, which means one of the two is wrong for this configuration.`,
    ),
    step(
      'Or improve the loops until the design earns it',
      ARCHITECTURE,
      'Raising the facility water supply temperature buys free-cooling hours, and widening the CDU approach lowers the lift the chillers work against. Both move the achievable PUE, and both are real design changes with real consequences for the plant.',
    ),
  ],
  'pue-vs-climate': () => [
    step(
      'Warm the loop design, or accept the climate band',
      ARCHITECTURE,
      'The derived PUE is better than this site\'s climate makes achievable. There is no PUE to raise — it is a consequence — so the ways out are a warmer water design that keeps the chillers off for more of the year, or accepting that this climate costs compressor hours and that the band is right.',
    ),
  ],
  /*
   * Replaces `pue-vs-loops`, which argued an entered PUE against the loops and could not
   * survive PUE becoming derived: both sides of it are now the same number.
   *
   * The disagreement underneath it is the one that matters and it is an electrical
   * question, not a mechanical one. The facility load is struck on the annual PUE; the
   * standby plant has to carry the design day, when the economiser contributes nothing.
   * Both steps change plant, because nothing about this is resolvable by editing a figure.
   */
  'plant-carries-design-day': ({ inputs, results }) => [
    step(
      `Size the standby plant off the design day, not the annual PUE`,
      ARCHITECTURE,
      `At the ${inputs.technical.designDryBulbC}°C design day the facility draws ${(inputs.technical.itLoadMw * results.architecture.thermal.designDayPue).toFixed(1)} MW against ${results.architecture.gensetCapacityMw.toFixed(1)} MW installed. The generators and the incomer exist for exactly that hour, so they are the things to move — the annual figure is the right basis for the energy cost and the wrong one for the nameplate.`,
    ),
    step(
      'Or raise the electrical redundancy, which buys the margin as a by-product',
      ARCHITECTURE,
      `A topology above N installs more than the facility load — N+1 carries 1.25 times it — and that margin absorbs the design-day gap without sizing anything specially. This case is on ${inputs.technical.electricalRedundancy}${
        inputs.technical.electricalRedundancy === 'N'
          ? ', where the installed capacity is the annual load, so the design day exceeds it outright'
          : `, whose ${ELECTRICAL_REDUNDANCY[inputs.technical.electricalRedundancy].factor.toFixed(2)}× margin is not enough for this design day`
      }.`,
    ),
    step(
      'Or warm the loops, which lowers the design-day figure itself',
      ARCHITECTURE,
      'A warmer facility water design raises the chillers\' COP at the design ambient as well as across the year, so it closes the gap from the other side. It is the only one of the three that reduces the peak rather than buying plant to meet it.',
    ),
  ],
  'cdu-approach': ({ inputs }) => [
    step(
      'Lower FWS supply to the CDU, or raise TCS supply to the cold plates',
      ARCHITECTURE,
      `Facility water at ${inputs.technical.fwsLiquidSupplyTempC}°C cannot cool a technology loop supplied at ${inputs.technical.tcsSupplyTempC}°C: heat does not flow that way. The CDU needs a real approach across it, and the check states the minimum this model will accept.`,
    ),
  ],
  'tcs-delta': () => [
    step(
      'Raise TCS return above TCS supply',
      ARCHITECTURE,
      'A return colder than its supply is a loop running backwards. The delta across the cold plates is what carries the heat away, and it sets the flow the whole secondary side is sized for.',
    ),
  ],
  'fws-air-delta': () => [
    step(
      'Raise the FWS return above the FWS supply on the air side',
      ARCHITECTURE,
      'Same fault on the CRAH loop: the return has to be warmer than the supply. Until it is, the air-side duty is meaningless.',
    ),
  ],
  'free-cooling': ({ inputs }) => [
    step(
      'Raise FWS supply to the CDU',
      ARCHITECTURE,
      `A warmer facility loop is free cooling for more of the year, because it needs the ambient to be lower for fewer hours. At ${inputs.technical.fwsLiquidSupplyTempC}°C on a ${inputs.technical.designDryBulbC}°C design day the chillers carry most of the load, and that is an energy cost for the life of the asset.`,
    ),
    step(
      'Check the design ambient against the site',
      ARCHITECTURE,
      'Free-cooling hours are computed against the climate, so a design day that is too conservative buys hours the site will not deliver — and one that is too optimistic hides compressor energy you will pay for.',
    ),
  ],
  'mech-design-day': () => [
    step(
      'Reseed the design ambient from the regional basis',
      ARCHITECTURE,
      'The entered design day does not match the station data for this region. The button on Architecture reseeds it; the figure behind it is an ASHRAE design condition rather than a judgement, so there is rarely a reason to keep a different one.',
    ),
  ],

  // ------------------------------------------------------------------- electrical
  'redundancy-vs-tier': ({ inputs }) => [
    step(
      'Raise the weaker of the two redundancies',
      ARCHITECTURE,
      `Electrical is ${inputs.technical.electricalRedundancy} and mechanical is ${inputs.technical.mechanicalRedundancy}. A tier is the weaker of the two, not the average, so the cheaper discipline is what caps the case — and raising the stronger one buys nothing at all.`,
    ),
    step(
      'Or lower the Target Uptime tier to what the design supports',
      ARCHITECTURE,
      'Claiming a tier the topology does not deliver is the expensive mistake here, because it is discovered by somebody else. Lowering the target is honest and free; building to it is neither.',
    ),
  ],
  'redundancy-balance': () => [
    step(
      'Bring the two redundancies within a step of each other',
      ARCHITECTURE,
      'Paying for 2N on one discipline while the other runs at N buys tier on neither. The spend on the stronger side is stranded until the weaker one catches up.',
    ),
  ],
  'elec-single-fault': ({ inputs }) => [
    step(
      'Raise Electrical redundancy',
      ARCHITECTURE,
      `At ${inputs.technical.electricalRedundancy} the hall loses capacity on the design fault. What remains after one failure is the number a tier is actually awarded on, and no amount of installed plant compensates for a topology that cannot lose a module.`,
    ),
  ],
  'air-handler-redundancy': ({ inputs }) => [
    step(
      'Raise Air cooling capacity',
      ARCHITECTURE,
      `Air delivery capacity is set to ${inputs.technical.airCapacityPct.toFixed(0)}% of the hall's cooling requirement, which is below the air heat the deployed racks already make. The plant loses its spare unit first and its duty second, so this reads as a redundancy failure but it is a capacity one.`,
    ),
    step(
      'Then check Mechanical redundancy',
      ARCHITECTURE,
      'With the capacity right, the remaining question is the spare. On a liquid-cooled design the residual air load is small but it is not optional — it carries the network and storage that the compute needs.',
    ),
  ],
  'electrical-room-cooling': ({ inputs }) => [
    step(
      'Enter the electrical room CRAH duty',
      ARCHITECTURE,
      `The UPS and switchgear rooms reject ${inputs.technical.upsEfficiencyPct > 0 ? 'conversion and distribution losses' : 'losses the model cannot yet size, because UPS efficiency is not set'} — heat that is not IT load and that no amount of liquid cooling removes. A hall with every rack on liquid cooling still has UPS rooms to cool. Without a CRAH duty the model reports nothing installed against that load rather than inventing a unit size.`,
    ),
    step(
      'Then check the UPS efficiency and the switchgear loss',
      ARCHITECTURE,
      `The load itself comes from those two. UPS loss is IT × (1/efficiency − 1), so at ${inputs.technical.upsEfficiencyPct || 96}% it is about ${(100 / (inputs.technical.upsEfficiencyPct || 96) - 1).toFixed(1)}% of the IT load; switchgear loss is struck on the facility load because the switchgear carries the mechanical plant too. Both come from procurement — the vendor efficiency curve at your design load factor, and the transformer schedule — not from an allowance.`,
    ),
  ],
  'boq-basis-declared': ({ results }) => [
    step(
      'Declare what each priced rate rests on',
      BOQ,
      `${results.boq.undeclaredCount > 0 ? `${results.boq.undeclaredCount} priced line${results.boq.undeclaredCount === 1 ? '' : 's'} carry a rate with no basis. ` : ''}${results.boq.unevidencedCount > 0 ? `${results.boq.unevidencedCount} claim a basis that needs a source and name none. ` : ''}Allowance, benchmark, measured, quoted or awarded — and the three strongest need the vendor, project or QS reference named beside them. A quotation nobody can produce is an allowance, and a bill of allowances prints the same total as a bill of contracts.`,
    ),
    step(
      'Then read the bill at its weakest line',
      BOQ,
      'The rubric reports the weakest basis among the priced lines and the share of priced value a counterparty has actually committed to. That share is struck on value rather than line count, because thirty-nine awarded lines and one allowance carrying half the money is a weak bill that counts well.',
    ),
  ],
  'boq-rates-current': ({ results }) => [
    step(
      'Date every rate, and re-quote the old ones',
      BOQ,
      `${results.boq.undatedCount > 0 ? `${results.boq.undatedCount} priced line${results.boq.undatedCount === 1 ? '' : 's'} carry no date, so their age is unknown rather than current — treating an undated rate as fresh is the flattering reading. ` : ''}${results.boq.staleCount > 0 ? `${results.boq.staleCount} rate${results.boq.staleCount === 1 ? ' is' : 's are'} older than the staleness window. ` : ''}Electrical long-lead packages move fastest: switchgear, transformers and generators have been the volatile ones, and a rate from the last cycle is not the price.`,
    ),
  ],
  'boq-priced-for-cost-basis': ({ results }) => [
    step(
      'Price the remaining lines, or put the case back on rates',
      BOQ,
      `${results.boq.lineCount - results.boq.pricedCount} of ${results.boq.lineCount} lines carry no rate. The bill cannot drive the cost until every line does, because a part-priced bill divided by the load understates the cost per MW by exactly what is missing — so the case is on its four rates per MW meanwhile, and the number you are reading is theirs.`,
    ),
    step(
      'Or keep the rates deliberately',
      COST,
      'A rate per MW is the honest instrument before there are drawings to measure, and it stays available. Set the cost basis back to rates and the bill becomes a working document rather than a half-finished input.',
    ),
  ],
  'cooling-capacity-covers-hall': ({ inputs }) => [
    step(
      'Raise the two cooling capacities until they total at least 100%',
      ARCHITECTURE,
      `Liquid is set to ${inputs.technical.liquidCapacityPct.toFixed(0)}% and air to ${inputs.technical.airCapacityPct.toFixed(0)}%, so ${(100 - inputs.technical.liquidCapacityPct - inputs.technical.airCapacityPct).toFixed(0)}% of the hall's cooling requirement has nothing to cool it. They are each a percentage of the total IT cooling requirement, not of each other, and together they may exceed 100% — that overlap is what lets liquid ramp up and air ramp down without returning to site.`,
    ),
    step(
      'Decide the overlap from the deployment roadmap, not from the opening day',
      ARCHITECTURE,
      'A hall that will be filled with liquid racks over several years is built for the end state on the liquid side and for the start on the air side. Set each path to the most it will ever have to carry. Heat rejection stays at 100% of the IT load either way, so the overlap buys delivery plant and not chillers.',
    ),
  ],
  'cooling-capacity-vs-deployed': ({ inputs }) => [
    step(
      'Match each path to the load already on it',
      ARCHITECTURE,
      `The racks entered make ${Math.round(inputs.technical.dlcLoadKw).toLocaleString()} kW of liquid heat and ${Math.round(inputs.technical.airLoadKw).toLocaleString()} kW of air heat. Capacity on the wrong path does not help: liquid capacity cannot cool a network rack and air capacity cannot cool a cold plate. The total can cover the hall and still be split the wrong way, which is what this check catches and the coverage check does not.`,
    ),
  ],
  'heat-rejection-at-total-it': () => [
    step(
      'This one is a model invariant, not an input',
      ARCHITECTURE,
      'Heat rejection is struck on the total IT load and never on the delivery capacity, because the heat leaving the building does not care which loop brought it to the plant room. A failure here means the delivery overlap has reached the rejection duty in the engine — chillers being bought for heat that does not exist. No input of yours causes it; report it.',
    ),
  ],

  // ------------------------------------------------------------------------ cost
  'indirects-plausible': ({ inputs }) => [
    step(
      'Check that soft cost and contingency are percentages',
      COST,
      `Soft cost reads ${inputs.cost.softCostPct}% and contingency ${inputs.cost.contingencyPct}%. Both are percentages of cost, not amounts — a figure typed as dollars here becomes millions of per cent and the total stops meaning anything.`,
    ),
  ],
  'capex-benchmark': () => [
    step(
      'Check the four direct rates per MW',
      COST,
      'Funded cost per MW is outside the band this model checks against. The build-up names the multiplier it used, so a total ten times the rate is an IT load in the wrong unit rather than a costing error.',
    ),
    step(
      'Then check the load on Architecture',
      ARCHITECTURE,
      'Loads are in kW here. A 10 MW hall entered as 8 + 2 rather than 8000 + 2000 produces a capex per MW three orders out, and every rate below it looks wrong instead.',
    ),
  ],
  'capex-financing-closes': ({ inputs }) => [
    step(
      'Reduce Debt / equity, the interest rate, or the fees',
      ASSUMPTIONS,
      `Funded cost is solved as a fixed point: the debt funds the cost and the cost includes the interest on the debt. At ${inputs.finance.gearingPct}% gearing, ${inputs.finance.interestRatePct}% interest and ${inputs.finance.arrangementFeePct}% arrangement fee the loop gain approaches one and the series stops converging — the case is not expensive, it is unfundable on these terms.`,
    ),
    step(
      'Or capitalise the financing costs outside the loop',
      COST,
      'The cost stage carries a switch for whether financing costs sit inside funded cost. Outside it the fixed point disappears, which is a different commercial statement rather than a workaround — somebody else is paying the interest during construction.',
    ),
  ],

  // ------------------------------------------------------------- commercial and returns
  'price-vs-levelised-cost': () => [
    step(
      'Raise the Contract price, or cut the operating cost',
      ASSUMPTIONS,
      'Levelised revenue is below levelised cost, so the asset loses money on every megawatt it sells for the whole of the hold. No financing structure and no exit fixes that — it is the deal rather than the structure.',
    ),
    step(
      'Compare the two levelised figures, not the headline price',
      REVIEW,
      'Both are struck on the same NPV basis; the year-one contract price is not. A case that looks profitable against the headline and fails here is a case whose escalation does not keep up with its cost.',
    ),
  ],
  'ebitda-margin': () => [
    step(
      'Cut the operating cost build-up',
      ASSUMPTIONS,
      'Fixed opex per MW and the management fee are the two largest lines on most cases, and the margin is thin enough that the check is flagging it. A margin this low leaves nothing for the cover ratios to work with.',
    ),
  ],
  'irr-vs-hurdle': () => [
    step(
      'Test the exit before anything else',
      ASSUMPTIONS,
      'Exit year and multiple usually carry more of the return than operations do. The review page quotes the return with and without terminal value for exactly this reason — the gap between them is how much of the case depends on selling well.',
    ),
    step(
      'Then the price and the cost basis',
      `${ASSUMPTIONS} / ${COST}`,
      'Development yield carries no financing or exit assumption at all. If the yield is thin the return cannot be rescued by structuring, and one of the two sides of it has to move.',
    ),
  ],
  'discount-vs-wacc': () => [
    step(
      'Set the discount rate basis to WACC, or reconcile the two',
      ASSUMPTIONS,
      'The discount rate you entered and the WACC the structure implies disagree. Discounting at less than your own cost of capital makes every NPV in the model flattering, which is the least useful direction for it to be wrong in.',
    ),
  ],
  'return-without-terminal-value': () => [
    step(
      'Read the return without terminal value as the real one',
      REVIEW,
      'The case clears its hurdle only once the sale is counted. That is not a defect, but it is a different risk: operations alone do not earn the hurdle, so the whole return rests on a buyer paying the multiple you assumed.',
    ),
    step(
      'Then lengthen the hold or raise the price',
      ASSUMPTIONS,
      'More operating years, or more revenue in each, is what moves a return that currently depends on the exit. The alternative is to accept that this is a trading case rather than a holding one.',
    ),
  ],

  // --------------------------------------------------------------- timing and structure
  'build-inside-horizon': ({ inputs }) => [
    step(
      'Extend the Model horizon, or compress the phasing',
      ARCHITECTURE,
      `The last phase opens after the model stops. With ${Math.round(inputs.technical.phases)} phases ${Math.round(inputs.technical.phaseSpacingMonths)} months apart and ${Math.round(inputs.technical.constructionMonths)} months of construction, capacity is still coming on stream when the cash flows end — so the model is valuing a building it never finishes.`,
    ),
  ],
  'reaches-stabilised': () => [
    step(
      'Shorten the lease-up, or lengthen the lease term',
      ASSUMPTIONS,
      'The case never reaches stabilised occupancy before the leases expire, so it is valued on a ramp that never completes. Either it fills faster than entered or the contracts run longer than the fill.',
    ),
  ],
  'tenor-vs-horizon': () => [
    step(
      'Shorten the Tenor, or extend the Model horizon',
      ASSUMPTIONS,
      'The facility outlives the model, so the cash flows stop before the debt is repaid and every cover ratio is struck on a partial picture. A lender reads the tail as well as the term.',
    ),
  ],
  'debt-repaid-in-horizon': () => [
    step(
      'Shorten the Tenor to fit inside the horizon',
      ASSUMPTIONS,
      'Debt outstanding at the end of the model is debt the model never shows being repaid. The reserve tail a lender asks for is measured from that repayment, so without it there is nothing to measure.',
    ),
  ],
  'debt-tenor-vs-lease-term': () => [
    step(
      'Bring the Tenor inside the lease term',
      ASSUMPTIONS,
      'Debt that outlives the contracted income is refinancing risk dressed as amortisation. A lender sizes to the contracted term, not to the asset’s useful life.',
    ),
  ],
  'lease-term-vs-exit': () => [
    step(
      'Move the exit inside the lease term',
      ASSUMPTIONS,
      'Selling after the leases expire is selling a vacant building at a multiple of income it no longer earns. The panel reports the unexpired term at the exit for this reason — check it before trusting the multiple.',
    ),
  ],
  'dsra-funded': ({ inputs }) => [
    step(
      'Reduce the reserve requirement, or find the cash for it',
      ASSUMPTIONS,
      `The debt service reserve is sized at ${inputs.finance.dsraMonthsOfDebtService} months of service and the case cannot fund it. The reserve is the first thing a lender funds and the last thing they release, so an unfunded one is not a rounding issue — it is a condition precedent the structure fails.`,
    ),
    step(
      'Then look at cover, which is the same problem',
      ASSUMPTIONS,
      'A case that cannot fill its reserve usually cannot service its debt either. Resizing the debt fixes both, and the covenant rows on Financing carry the figure it would take.',
    ),
  ],
  'pmo-baseline-float': () => [
    step(
      'Compress the programme, or move the committed date',
      PROGRAMME,
      'The baseline finishes after the date the cash flow commits to, so the programme and the model disagree about when revenue starts. The driving path is listed in order — the first activity on it is where the time has to come from.',
    ),
    step(
      'Or import the contractor’s programme',
      PROGRAMME,
      'The baseline here is a starting point built to international practice, not a contractor’s plan. Once a real programme exists the model reads that instead, and this check measures against the real dates.',
    ),
  ],
  /*
   * The two findings an imported programme raises, which had no route out.
   *
   * Reachable from the first import — `pmo-programme-slip` fails past 60 days of variance,
   * `pmo-vs-model` past 30 days beyond the modelled COD — and neither was covered, because
   * no case in the resolution corpus carried a programme until one was added to reach a
   * material contest. A finding nothing exercises is a finding nobody notices is bare.
   */
  'pmo-programme-slip': () => [
    step(
      'Take the recovery to the contractor, not to the model',
      PROGRAMME,
      'This is the programme disagreeing with its own baseline, which is a delivery problem and not a modelling one. Nothing on these pages fixes it: the driving path is listed in order, and the first activity on it is where the time has to come from.',
    ),
    step(
      'Or re-baseline, and say that is what happened',
      PROGRAMME,
      'A baseline nobody can hit stops being a measure of anything. Re-baselining is legitimate and it is also the moment the slip stops being visible, so the old finish is worth recording alongside the new one — a lender who saw the first programme will ask.',
    ),
  ],
  'pmo-vs-model': ({ results }) => [
    step(
      'Move the model’s dates onto the programme’s',
      PROGRAMME,
      `The programme finishes beyond the last COD the case assumes, so the returns are struck on revenue starting earlier than anybody can deliver it. Lengthening the construction period or the phase spacing until the modelled finish matches the programme is the honest direction — it costs ${results.capex.interestDuringConstruction ? 'more capitalised interest' : 'capitalised interest'} and defers revenue, which is what the gap actually means.`,
    ),
    step(
      'Or compress the programme to the date the case needs',
      PROGRAMME,
      'The other direction, and the one to take only if the compression is real. Acceleration has a cost and the model has nowhere to put it unless it is entered, so a programme compressed on paper improves the case by exactly the amount it is wrong.',
    ),
  ],
  /*
   * The third, which only the calendar revealed.
   *
   * `pmo-stale-export` warns past 30 days and fails past 90, so a programme imported once
   * and never replaced crosses into a failure on its own, with nobody touching the case.
   * The corpus could not see that coming: its fixture carries a fixed export date, so the
   * finding sat at `warn` — outside the corpus, which collects failures — until the
   * ninety-first day, and then main went red on a test nobody had changed. A registry
   * measured against a corpus of what fails *today* is blind to anything that only fails
   * later, and this is what that looks like.
   */
  'pmo-stale-export': () => [
    step(
      'Import a current export, and read the data date rather than the file date',
      PROGRAMME,
      'Everything in the delivery section — the finish date, the float, the slip against baseline, the cost of delay — is being controlled against a schedule this old. Nothing here is wrong so much as out of date, which is the harder failure to notice, because every figure still looks like a figure. The data date is the one that matters: a file exported this morning from a schedule last updated in the spring is as stale as its data date says, whatever the export stamp reads.',
    ),
    step(
      'Or say out loud that the programme is frozen, and why',
      PROGRAMME,
      'A schedule that genuinely has not moved is a legitimate answer — a project on hold, a contract not yet awarded. It is worth recording as a position rather than leaving as an omission: a lender reading a delivery section controlled against a year-old programme will ask which of the two it is, and the gap between "frozen" and "nobody re-exported it" is the whole question.',
    ),
  ],

  // ------------------------------------------------------------------ private equity
  /*
   * The two private-equity measures the generator reached only once it drew exits:
   * three million cases had sold nothing, so neither ever failed on a case the
   * resolution test could see.
   */
  'pe-development-spread': ({ inputs }) => [
    step(
      'Lower Exit EBITDA multiple to what the market pays',
      ASSUMPTIONS,
      `The spread between the yield on cost and the exit yield is what the build is rewarded with, and at ${inputs.finance.exitEbitdaMultiple.toFixed(1)}× the sale is doing the work the build should. A multiple nobody has paid in this market is a sale assumption, not a development return.`,
    ),
    step(
      'Or raise the development yield, which is EBITDA over funded cost',
      COST,
      'A spread that is too thin says the hall costs more to build than its income supports at the exit yield. The cost basis and the rates per megawatt are where that is settled, not the multiple.',
    ),
  ],
  'pe-wale-at-exit': ({ inputs }) => [
    step(
      'Set a lease term that outlives the exit',
      ASSUMPTIONS,
      `A buyer pays for contracted income. With the exit in year ${Math.round(inputs.finance.exitYear)}${inputs.commercial.leaseTermYears > 0 ? ` and a ${inputs.commercial.leaseTermYears}-year lease` : ' and a rolling book'}, what is being sold is a letting market rather than a signed income stream; a term that runs past the sale is what the multiple rests on.`,
    ),
    step(
      'Or bring Exit year forward to sit inside the lease',
      ASSUMPTIONS,
      'The same leases are worth more sold with years left on them than sold as they expire. Moving the sale earlier changes nothing about the building and everything about what a buyer is acquiring.',
    ),
  ],
  'pe-net-of-promote': () => [
    step(
      'Reduce the carried interest, or raise the return before it',
      ASSUMPTIONS,
      'The promote takes more than the return can carry, so what reaches the limited partner does not clear the hurdle even though the gross return does. Either the split is wrong for this deal or the deal is too thin to split.',
    ),
  ],
  'pe-downside': () => [
    step(
      'Resize the debt, which is what buys downside room',
      ASSUMPTIONS,
      'The rate can fall very little before a covenant binds, which means the case has no room for the market to move against it. Less debt is the only lever that widens that gap without assuming better revenue.',
    ),
  ],
  'pe-covenant-cushion': () => [
    step(
      'Gear below what the cover test supports',
      ASSUMPTIONS,
      'On a case sized to its covenant the cushion is nil by construction — that is what sizing to a covenant means. Headroom is bought by taking less debt than the test allows, and it costs return to buy, which is the trade this finding exists to put in front of you.',
    ),
  ],
};

/**
 * Two disciplines computing the same quantity differently.
 *
 * Matched on the prefix because the ids are generated per contested quantity and per
 * discipline — `contest-pue-mechanical` and the rest — so enumerating them would mean
 * keeping a list in step with a computation that already knows the answer.
 */
function contestSteps(ctx: Ctx): ResolutionStep[] {
  return [
    step(
      'Read both figures before changing either',
      stageRef('panel'),
      `${ctx.issue.label} is computed differently by two disciplines from the same case, and the panel states what the gap costs. The disagreement is the finding: resolving it by overwriting one side loses the information that they differ.`,
    ),
    step(
      'Then change the input the weaker figure rests on',
      ARCHITECTURE,
      'A contested PUE is usually an entered PUE against a computed one, and the computed side is the physical statement. Changing the entry to match does not improve the design; changing the loops does.',
    ),
  ];
}

/** Every id the registry can advise on, for the coverage audit. */
export const RESOLVED_IDS: readonly string[] = Object.keys(ENTRIES);

/** Ids handled by prefix rather than exactly. */
export const RESOLVED_PREFIXES: readonly string[] = ['contest-'];

/**
 * Guided resolution for a check or a panel finding.
 *
 * Delegates to the covenant resolution where the id also names a criterion, so the solved
 * figures — the price that clears the covenant, the gearing the cover test supports —
 * appear on the panel and the review page too rather than only on Financing.
 */
export function resolveIssue(issue: Issue, inputs: ModelInputs, results: ModelResults): Resolution {
  const criterion = runFinancing(inputs, results).criteria.find((c) => c.id === issue.id);
  if (criterion) return resolveCriterion(criterion, inputs, results);

  const ctx: Ctx = { inputs, results, issue };
  const exact = ENTRIES[issue.id];
  const steps = exact
    ? exact(ctx)
    : RESOLVED_PREFIXES.some((p) => issue.id.startsWith(p))
      ? contestSteps(ctx)
      : [];

  return {
    id: issue.id,
    gap: issue.detail ?? issue.label,
    steps,
    blocked:
      steps.length > 0
        ? null
        : `No guided resolution for ${issue.label} yet. The detail above states what failed and against what; ` +
          'the inputs behind it are on the stage the value is entered on. This gap is counted by the resolution ' +
          'audit rather than left to be discovered.',
  };
}
