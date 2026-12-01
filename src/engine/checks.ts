import { MIN_FUNDING_DENOMINATOR } from './model.js';
import { CDU_APPROACH_C } from './thermal.js';
import { plausibilityChecks } from './plausibility.js';
// The same constant the rejection duty was sized with, so the invariant check below
// compares across the seam rather than against a second copy of it.
import { KW_PER_TON, designDayShortfallMw, loopsNotEnteredFor } from './architecture.js';
import { leaseExpiryAt, leaseExpiryDates } from './leaseExpiry.js';
import { stageRef as stageRefLabel } from '../state.js';
import { BOQ_RATE_STALE_MONTHS } from '../boq/taxonomy.js';
import {
  AIR_DESIGN,
  CAPEX_BENCHMARK_USD_PER_MW,
  ELECTRICAL_REDUNDANCY,
  MECHANICAL_REDUNDANCY,
  REGIONS,
  TIER_LABELS,
  overallTierLevel,
  pueBandFor,
} from './reference.js';
import type { CheckResult, CheckStatus, ModelInputs, ModelResults } from './types.js';
import { coolingProfileFor } from './coolingProfile.js';

const money = (v: number | null) => (v === null ? 'n/a' : `$${(v / 1_000_000).toFixed(1)}M`);
// A number that has gone wrong by orders of magnitude is unreadable in millions,
// and unreadable is what let it through in the first place.
const scaledMoney = (v: number) =>
  Math.abs(v) >= 1e12
    ? `$${(v / 1e12).toFixed(1)}tn`
    : Math.abs(v) >= 1e9
      ? `$${(v / 1e9).toFixed(1)}bn`
      : money(v);
/**
 * An IRR, or the fact that there isn't one.
 *
 * Every use of this is an internal rate of return, and a null one is not a
 * missing reading — it means no rate solves the cash flows, because the capital
 * never comes back. "n/a" reports that as a hole in the tool; "no IRR" reports
 * the result, which is what it is.
 */
const pct = (v: number | null) => (v === null ? 'no IRR' : `${v.toFixed(1)}%`);

/**
 * Engineering and credit checks run against the built model. Every check states
 * the tested value so a reviewer can trace the verdict back to an input.
 */
export function runChecks(inputs: ModelInputs, results: ModelResults): CheckResult[] {
  const { technical: t, cost: c, commercial: k, finance: f } = inputs;
  const cooling = coolingProfileFor(t, results.architecture.deployment);
  const electrical = ELECTRICAL_REDUNDANCY[t.electricalRedundancy];
  const mechanical = MECHANICAL_REDUNDANCY[t.mechanicalRedundancy];
  const region = REGIONS[t.region];
  const checks: CheckResult[] = [];

  /*
   * Nothing deployed means there is no case to render a verdict on.
   *
   * A check is an opinion about a building. On a case where nothing has been entered
   * there is no building to hold one about, and three checks were holding one anyway: the
   * electrical rooms failed because their duty "cannot be worked out", the levelised
   * spread failed because nothing minus nothing is not positive, and the project IRR
   * failed because a project with no cash flows has no IRR. All three stated an absence
   * as a verdict, which is the same mistake as reading an unentered tariff as free power.
   *
   * The house answer is to say nothing rather than to say something false: the
   * `lease-term-vs-exit` check is already absent on a rolling book for the same reason,
   * and the Architecture panel says what each discipline is waiting for rather than
   * printing figures derived from zeros. A blank case now carries no failures at all,
   * which is the truthful reading — nothing has been entered, so nothing is wrong yet.
   *
   * Only these three are gated. The rest either pass vacuously on an empty case, which is
   * harmless, or are about inputs rather than outcomes and are worth saying from the
   * start.
   */
  const nothingDeployed = results.architecture.deployment.totalItKw <= 0;

  // Each side is held to its own ceiling. A 230 kW liquid compute rack and a
  // 15 kW leaf-switch rack in the same row are different tests.
  const d = results.architecture.deployment;
  const liquidBreach = d.dlcLoadKw > 0 && d.dlcRackKw > cooling.maxRackDensityKw;
  checks.push({
    id: 'density-vs-cooling',
    label: 'Liquid rack density within cooling envelope',
    status: d.dlcLoadKw <= 0 ? 'pass' : liquidBreach ? 'fail' : 'pass',
    value: `${d.dlcRackKw} / ${cooling.maxRackDensityKw} kW`,
    detail:
      d.dlcLoadKw <= 0
        ? 'No liquid-cooled load.'
        : liquidBreach
          ? `${cooling.label} tops out at ${cooling.maxRackDensityKw} kW/rack.`
          : `${d.dlcRacks.toLocaleString()} liquid racks at ${d.dlcRackKw} kW.`,
  });

  /*
   * Both of these now judge the DERIVED PUE, because there is no entered one left.
   *
   * The question changed with it, for the better: it used to ask whether somebody's
   * assumption was plausible, and now it asks whether the configuration they have chosen
   * is. A failing floor check can no longer be fixed by typing a different number.
   */
  const derivedPue = results.architecture.thermal.indicativePue;
  checks.push({
    id: 'pue-vs-topology',
    label: 'PUE achievable for cooling topology',
    status: derivedPue < cooling.pueFloor ? 'fail' : 'pass',
    value: `${derivedPue.toFixed(2)} vs floor ${cooling.pueFloor.toFixed(2)}`,
    detail:
      derivedPue < cooling.pueFloor
        ? `These loops imply a PUE below the physical floor for ${cooling.label}. A derived ` +
          'figure under its own technology floor means the thermal model and the cooling ' +
          'envelope disagree, which is a modelling fault rather than an optimistic input.'
        : 'The PUE these loops imply sits at or above the topology floor.',
  });

  /*
   * Judged against the band for this climate AND this cooling topology.
   *
   * Against the raw climate band — an air-cooled anchor written to judge an entered PUE —
   * this warned on 18 of the 21 shipped regions on their own default case, and on none for
   * being too high. A check that fires on almost every default is not a check.
   */
  const [climateLo, climateHi] = pueBandFor(region, results.architecture.deployment.liquidHeatSharePct);
  /*
   * Absent on a case whose loops are not entered, for the same reason the Architecture
   * panel says "Nothing to review yet" on those inputs: the PUE being judged is derived
   * from 0°C water and a 0°C design day. A blank Dublin project warned "1.36 vs 1.14–1.30,
   * site design dry-bulb 0°C", which reads as a modelling fault and is nothing of the
   * kind — it is the arithmetic of an absence. The predicate is the panel's own, so the
   * two cannot disagree about whether there is anything to judge.
   */
  const loopsNotEntered =
    nothingDeployed || loopsNotEnteredFor(t, results.architecture, cooling.maxRackDensityKw);
  const climateStatus: CheckStatus =
    derivedPue < climateLo || derivedPue > climateHi ? 'warn' : 'pass';
  if (!loopsNotEntered) {
    checks.push({
      id: 'pue-vs-climate',
      label: 'PUE consistent with climate band',
      status: climateStatus,
      value: `${derivedPue.toFixed(2)} vs ${climateLo.toFixed(2)}–${climateHi.toFixed(2)}`,
      detail: `Site design dry-bulb ${t.designDryBulbC}°C. ${
        climateStatus === 'pass'
          ? 'Inside the observed band for the market.'
          : 'Outside the observed band — the loop temperatures are producing a figure unlike ' +
            'anything built in this climate, so check them against a vendor selection.'
      }`,
    });
  }

  // A facility is only as resilient as its weaker discipline, so this check
  // names which side sets the ceiling rather than reporting a single topology.
  const bothMaintainable =
    electrical.concurrentlyMaintainable && mechanical.concurrentlyMaintainable;
  const limiting = electrical.tierLevel <= mechanical.tierLevel ? 'electrical' : 'mechanical';
  checks.push({
    id: 'redundancy-vs-tier',
    label: 'Concurrently maintainable on both disciplines',
    status: bothMaintainable ? 'pass' : 'fail',
    value: `${t.electricalRedundancy} / ${t.mechanicalRedundancy}`,
    detail: bothMaintainable
      ? `Both sides can be serviced without dropping critical load. The ${limiting} topology sets the ceiling.`
      : `${electrical.concurrentlyMaintainable ? 'Cooling' : 'Electrical'} plant cannot be maintained without load loss. Not fundable for hyperscale offtake.`,
  });

  // Tier is a requirement the client states. The topologies either meet it or
  // they do not, and this is the check that says which.
  const supported = overallTierLevel(t.electricalRedundancy, t.mechanicalRedundancy);
  if (t.targetTierLevel > 0) {
    const meetsTarget = supported >= t.targetTierLevel;
    const overBuilt = supported > t.targetTierLevel;
    // Informational, never blocking. Overriding the conventional redundancy for a
    // tier is the whole point of having both disciplines editable, and a build
    // that reaches the target on less plant is a better build, not an error.
    checks.push({
      id: 'tier-target',
      label: 'Redundancy against the target tier',
      status: meetsTarget ? 'pass' : 'warn',
      value: `target ${TIER_LABELS[t.targetTierLevel]} · supports ${TIER_LABELS[supported]}`,
      detail: !meetsTarget
        ? `The ${limiting} topology supports ${TIER_LABELS[supported]}. Deliberate if the target is aspirational; lift ${limiting} redundancy if it is contractual.`
        : overBuilt
          ? `Reaches ${TIER_LABELS[supported]} on ${t.electricalRedundancy} electrical and ${t.mechanicalRedundancy} mechanical, above the target. Headroom, or capex to take out.`
          : `${t.electricalRedundancy} electrical and ${t.mechanicalRedundancy} mechanical meet the target.`,
    });
  } else {
    checks.push({
      id: 'tier-target',
      label: 'Redundancy against the target tier',
      status: 'pass',
      value: `no target · supports ${TIER_LABELS[supported]}`,
      detail: `${t.electricalRedundancy} electrical and ${t.mechanicalRedundancy} mechanical support ${TIER_LABELS[supported]}.`,
    });
  }

  // Wildly mismatched disciplines are a costly mistake in one direction and a
  // resilience hole in the other, and neither is obvious from the returns.
  const gap = Math.abs(electrical.tierLevel - mechanical.tierLevel);
  checks.push({
    id: 'redundancy-balance',
    label: 'Electrical and mechanical redundancy balanced',
    status: gap >= 2 ? 'warn' : 'pass',
    value: `${TIER_LABELS[electrical.tierLevel].replace(' equivalent', '')} vs ${TIER_LABELS[mechanical.tierLevel].replace(' equivalent', '')}`,
    detail:
      gap >= 2
        ? `The ${limiting} side caps the facility ${gap} tiers below the other. Spend on the stronger discipline is buying resilience the weaker one gives away.`
        : 'Neither discipline is carrying materially more redundancy than the other can use.',
  });


  // ---------------------------------------------------------- cooling loops
  const thermal = results.architecture.thermal;
  const hasLiquid = d.dlcLoadKw > 0;

  checks.push({
    id: 'liquid-fraction-vs-topology',
    label: 'Liquid heat capture matches the topology',
    status:
      (hasLiquid && cooling.defaultHeatToLiquidPct === 0) ||
      (!hasLiquid && cooling.defaultHeatToLiquidPct > 0 && d.totalItKw > 0)
        ? 'fail'
        : 'pass',
    // The heats, which is what the share is a share of. Reporting the rack draws beside a
    // heat share invited the reader to divide one by the other and get a different number.
    value: `${d.liquidHeatSharePct.toFixed(0)}% liquid · ${(d.liquidHeatKw / 1000).toFixed(1)} MW to water, ${(d.airHeatKw / 1000).toFixed(1)} MW to air`,
    detail:
      hasLiquid && cooling.defaultHeatToLiquidPct === 0
        ? `${cooling.label} has no liquid loop, so heat cannot be captured to water.`
        : !hasLiquid && cooling.defaultHeatToLiquidPct > 0
          ? `${cooling.label} is selected but no load sits on liquid racks.`
          : 'Split follows the DLC and air load totals.',
  });

  if (hasLiquid) {
    // The CDU can only move heat from TCS to FWS if the facility loop is colder.
    const approachOk = thermal.cduApproachC >= CDU_APPROACH_C;
    checks.push({
      id: 'cdu-approach',
      label: 'FWS runs colder than TCS across the CDU',
      status: approachOk ? 'pass' : 'fail',
      value: `${thermal.cduApproachC.toFixed(1)}°C approach`,
      detail: approachOk
        ? `TCS supply ${t.tcsSupplyTempC}°C against FWS supply ${t.fwsLiquidSupplyTempC}°C. The heat exchanger has a workable approach.`
        : `TCS supply ${t.tcsSupplyTempC}°C is not at least ${CDU_APPROACH_C}°C above FWS supply ${t.fwsLiquidSupplyTempC}°C. Heat will not cross the CDU in that direction.`,
    });

    const tcsDeltaOk = thermal.tcs.deltaTempC >= 3 && thermal.tcs.deltaTempC <= 20;
    checks.push({
      id: 'tcs-delta',
      label: 'TCS delta-T workable',
      status: thermal.tcs.deltaTempC <= 0 ? 'fail' : tcsDeltaOk ? 'pass' : 'warn',
      value: `${thermal.tcs.deltaTempC.toFixed(1)}°C · ${Math.round(thermal.tcs.flowM3PerHour).toLocaleString()} m³/h`,
      detail:
        thermal.tcs.deltaTempC <= 0
          ? 'TCS return is not above supply. The loop is specified backwards and carries no heat.'
          : tcsDeltaOk
            ? `Cold plates take ${Math.round(thermal.liquidHeatKw).toLocaleString()} kW at this delta.`
            : thermal.tcs.deltaTempC < 3
              ? 'A narrow delta means high flow, large pipework and heavy pumping energy.'
              : 'A wide delta risks the far end of the cold plate running hot. Confirm with the server vendor.',
    });
  }

  const airDeltaOk = thermal.fwsAir.deltaTempC >= 4 && thermal.fwsAir.deltaTempC <= 14;
  checks.push({
    id: 'fws-air-delta',
    label: 'Air-side FWS delta-T workable',
    status:
      thermal.airHeatKw > 0 && thermal.fwsAir.deltaTempC <= 0
        ? 'fail'
        : thermal.airHeatKw > 0 && !airDeltaOk
          ? 'warn'
          : 'pass',
    value: `${thermal.fwsAir.deltaTempC.toFixed(1)}°C · ${Math.round(thermal.fwsAir.flowM3PerHour).toLocaleString()} m³/h`,
    detail:
      thermal.airHeatKw <= 0
        ? 'No air-side load to reject.'
        : thermal.fwsAir.deltaTempC <= 0
          ? 'CRAH return is not above supply. The loop is specified backwards.'
          : `CRAHs take ${Math.round(thermal.airHeatKw).toLocaleString()} kW. Chiller COP ${thermal.airChillerCop.toFixed(2)} at ${t.fwsAirSupplyTempC}°C supply.`,
  });

  // The commercial point of a warm loop: free cooling hours and chiller COP.
  const liquidFc = thermal.liquidFreeCooling;
  const airFc = thermal.airFreeCooling;
  checks.push({
    id: 'free-cooling',
    label: 'Free-cooling hours on the DLC chiller bank',
    status: hasLiquid
      ? liquidFc.fraction >= 0.3
        ? 'pass'
        : liquidFc.fraction >= 0.1
          ? 'warn'
          : 'fail'
      : 'pass',
    value: hasLiquid
      ? `${Math.round(liquidFc.effectiveHours).toLocaleString()} h/yr`
      : 'no liquid loop',
    detail: hasLiquid
      ? `${Math.round(liquidFc.fullHours).toLocaleString()} h chillers off below ${liquidFc.fullThresholdC.toFixed(0)}°C, ` +
        `${Math.round(liquidFc.partialHours).toLocaleString()} h integrated to ${liquidFc.partialThresholdC.toFixed(0)}°C, ` +
        `${Math.round(liquidFc.mechanicalHours).toLocaleString()} h mechanical. Air bank ${Math.round(airFc.effectiveHours).toLocaleString()} h/yr. ` +
        `Counted against ASHRAE annual design conditions shifted to a ${t.designDryBulbC}°C site design day.`
      : 'All heat is on the air side.',
  });

  /*
   * Does the plant carry the worst hour, not the average one?
   *
   * This replaces a check that compared the entered PUE against the loops. There is no
   * entered PUE any more, so that comparison has nothing left to make — but deleting it
   * outright would have hidden the cost of the decision that removed it.
   *
   * The model sizes the facility load on the ANNUAL PUE, which blends the hours free
   * cooling runs. Plant has to carry the design day, when the economiser is doing nothing
   * and the chillers are at their worst COP of the year. The gap is 5 to 11% across the
   * shipped regions, and it is a real understatement of the peak.
   *
   * What saves most cases is the redundancy margin: N+1 installs 1.25x the facility load,
   * which absorbs a 9% design-day gap comfortably. What does not save them is N, where the
   * installed capacity IS the annual load and the design day exceeds it outright. So this
   * is a check that genuinely passes and fails rather than warning on every case — which
   * is what the comment on the check it replaced complained about.
   */
  const installedStandbyMw = results.architecture.gensetCapacityMw;
  // One expression for the shortfall, shared with the PUE contest that reports the same
  // disagreement to a different reader. See designDayShortfallMw.
  const shortfallMw = designDayShortfallMw(results.architecture);
  const designDayFacilityMw = installedStandbyMw + shortfallMw;
  const carriesDesignDay = shortfallMw <= 0;
  /*
   * Null, not nought, when there is no design-day load to have a margin against. On an
   * empty case this check used to pass and say "the redundancy margin absorbs it with 0%
   * to spare" — an absent measurement printed as a measured margin, and the most
   * alarming-sounding number it could have chosen. The check itself is now absent on an
   * empty case, alongside the three others that were gated for the same reason, and the
   * fallback is gone rather than made plausible.
   */
  const headroomPct =
    designDayFacilityMw > 0
      ? ((installedStandbyMw - designDayFacilityMw) / designDayFacilityMw) * 100
      : null;
  if (!nothingDeployed) {
    checks.push({
      id: 'plant-carries-design-day',
      label: 'Installed plant carries the design-day load',
      status: carriesDesignDay ? 'pass' : 'fail',
      value: `${installedStandbyMw.toFixed(1)} MW installed vs ${designDayFacilityMw.toFixed(1)} MW at the design day`,
      detail: carriesDesignDay
        ? `The facility load is struck on the annual PUE of ${thermal.indicativePue.toFixed(2)}; at ` +
          `the ${t.designDryBulbC}°C design day the same plant carries ` +
          `${thermal.designDayPue.toFixed(2)}. The redundancy margin absorbs it` +
          `${headroomPct === null ? '.' : ` with ${headroomPct.toFixed(0)}% to spare.`}`
        : `The facility load is struck on the annual PUE of ${thermal.indicativePue.toFixed(2)}, but ` +
          `at the ${t.designDryBulbC}°C design day it rises to ${thermal.designDayPue.toFixed(2)} — ` +
          `${designDayFacilityMw.toFixed(1)} MW against ${installedStandbyMw.toFixed(1)} MW installed. ` +
          'The standby plant cannot carry the hour it exists for. Add redundancy, or size the ' +
          'generators and the incomer off the design-day figure rather than the annual one.',
    });
  }

  /*
   * Does the air plant still carry the deployed air load with a unit out?
   *
   * This check could not fail for as long as the handler count was derived from the
   * load it served. Installed was `ceil(loadPerSide / unit) + 1`, so the capacity
   * with one unit down was `ceil(loadPerSide / unit) * unit`, which is at least
   * `loadPerSide` for every positive load — a pass that no input could turn into a
   * fail. It restated the sizing rule that put the spare there and read, to anyone
   * looking at the review page, like an independent test. `npm run audit:dead-branches`
   * is what proved it rather than assumed it.
   *
   * It means something now because the air plant is sized to the capacity the user
   * entered rather than to the load. A hall whose air capacity is set below the air
   * heat its racks already make loses its redundancy first and its duty second, and
   * this is the check that says so.
   */
  const air = results.architecture.airCooling;
  const fw = air.fanWalls;
  if (fw.loadPerSideKw > 0) {
    checks.push({
      id: 'air-handler-redundancy',
      label: 'Fan walls hold the deployed hall load with one unit down',
      status: fw.holdsOneDown ? 'pass' : 'fail',
      value: `${fw.totalUnits} units · ${fw.unitsPerSideInstalled} per side`,
      detail: fw.holdsOneDown
        ? `${AIR_DESIGN.containment}. ${fw.unitsPerSideRequired} required per side plus one spare at ${fw.unitSensibleKw} kW each, against ${Math.round(fw.loadPerSideKw).toLocaleString()} kW of deployed air load per side.`
        : `One unit down leaves ${Math.round(fw.capacityPerSideOneDownKw).toLocaleString()} kW against ${Math.round(fw.loadPerSideKw).toLocaleString()} kW per side. Air delivery capacity is built below the air load the racks already make — raise Air cooling capacity on 03 Architecture.`,
    });
  }

  /*
   * The electrical rooms, which are cooled against a load that is not IT load.
   *
   * UPS conversion and switchgear losses have to be rejected whatever the racks are
   * cooled by: a hall with every rack on direct-to-chip still has UPS rooms to cool. The
   * model carried no electrical room cooling load at all until the air side was split in
   * two, so this heat was being produced by the electrical topology and rejected by
   * nothing.
   */
  const erc = air.electricalRoomCrahs;
  if (air.electricalRoomHeatKw === null && nothingDeployed) {
    // No racks, so no UPS and no switchgear, so no electrical room heat to reject. The
    // duty is not unknown here, it is absent, and the two must not read alike.
  } else if (air.electricalRoomHeatKw === null) {
    /*
     * The duty is unknown, so nothing can be said about the plant carrying it. This is a
     * fail rather than a silent omission: a case whose electrical room load cannot be
     * stated is not a case anybody should price, and dropping the check would let it read
     * as covered.
     */
    const missing = [
      air.upsLossKw === null ? 'UPS efficiency' : null,
      air.switchgearLossKw === null ? 'switchgear and distribution loss' : null,
    ].filter((m): m is string => m !== null);
    checks.push({
      id: 'electrical-room-cooling',
      label: 'Electrical room CRAHs cover the UPS and switchgear losses',
      status: 'fail',
      value: 'unknown — the electrical room load cannot be worked out',
      detail: `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set, so the heat the electrical rooms reject is unknown rather than zero. Enter ${missing.length > 1 ? 'them' : 'it'} on 03 Architecture. This heat is produced whatever the racks are cooled by, and it used to be reported as 990,000 kW on a 10 MW hall because an unset efficiency was read as a 1%-efficient UPS.`,
    });
  } else if (air.electricalRoomHeatKw > 0 && erc !== null) {
    checks.push({
      id: 'electrical-room-cooling',
      label: 'Electrical room CRAHs cover the UPS and switchgear losses',
      status: erc.totalUnits > 0 && erc.holdsOneDown ? 'pass' : 'fail',
      value: `${erc.totalUnits} CRAH · ${Math.round(air.electricalRoomHeatKw).toLocaleString()} kW of loss`,
      detail:
        erc.totalUnits <= 0
          ? `${Math.round(air.electricalRoomHeatKw).toLocaleString()} kW of UPS and switchgear loss has no cooling against it, because the electrical room CRAH duty is not set. Enter it on 03 Architecture — this heat is produced whatever the racks are cooled by.`
          : erc.holdsOneDown
            ? `UPS loss ${Math.round(air.upsLossKw ?? 0).toLocaleString()} kW at ${t.upsEfficiencyPct}% efficiency plus ${Math.round(air.switchgearLossKw ?? 0).toLocaleString()} kW of switchgear and distribution loss, carried by ${erc.unitsPerSideRequired} CRAH plus one spare at ${erc.unitSensibleKw} kW. Rejected ${air.electricalRoomsOnCentralPlant ? 'by the central plant, so it is in the chiller duty' : 'by dedicated DX, so it is outside the chiller duty'}.`
            : `One CRAH down leaves ${Math.round(erc.capacityPerSideOneDownKw).toLocaleString()} kW against ${Math.round(erc.loadPerSideKw).toLocaleString()} kW of electrical room load.`,
    });
  }

  /*
   * Is the case priced on the instrument it says it is?
   *
   * `costBasis` is a choice and the bill decides whether it can be honoured. A bill with
   * unpriced lines divided by the load reads exactly like a cost per MW and understates
   * it by whatever is missing, so the engine falls back to the rates and this is the
   * check that says the fallback happened. Without it the case would quietly price on
   * rates while the rubric said BOQ.
   */
  const bill = results.boq;
  if (c.costBasis === 'boq') {
    checks.push({
      id: 'boq-priced-for-cost-basis',
      label: 'Bill of quantities is priced where it drives the cost',
      status: bill.complete ? 'pass' : 'fail',
      value: `${bill.pricedCount} of ${bill.lineCount} lines priced`,
      detail: bill.complete
        ? `The bill prices the direct cost at ${bill.impliedUsdPerMw === null ? 'n/a' : `$${Math.round(bill.impliedUsdPerMw).toLocaleString()}/MW`}, and the four rates on ${stageRefLabel('cost')} are not used. Soft cost and contingency are not added on top, because the bill carries its own.`
        : `The cost basis is set to the bill but ${bill.lineCount - bill.pricedCount} of ${bill.lineCount} lines carry no rate, so the case is priced on the four rates per MW instead. An unpriced line is unpriced, not free — pricing the bill as it stands would understate the direct cost by whatever is missing.`,
    });
  }

  /*
   * Does every priced line say what its rate rests on?
   *
   * The same discipline the provenance audit applies to reference values, applied where
   * it costs the most. A bill of forty allowances and a bill of forty awarded contracts
   * print the same total and are not the same answer, and the only thing that
   * distinguishes them is whether each line declared itself. This fires whenever anything
   * is priced, not only when the bill drives the cost, because an undeclared rate is a
   * defect in the bill whichever instrument the case is using.
   */
  if (bill.pricedCount > 0) {
    const unbacked = bill.undeclaredCount + bill.unevidencedCount;
    checks.push({
      id: 'boq-basis-declared',
      label: 'Every priced line says what its rate rests on',
      status: unbacked === 0 ? 'pass' : 'fail',
      value:
        bill.weakestBasis === null
          ? `${bill.undeclaredCount} of ${bill.pricedCount} priced lines undeclared`
          : `weakest basis: ${bill.weakestBasis}`,
      detail:
        unbacked === 0
          ? `All ${bill.pricedCount} priced lines carry a basis, and the weakest is ${bill.weakestBasis}. ${bill.committedValueShare === null ? '' : `${bill.committedValueShare.toFixed(0)}% of the priced value is quoted or awarded — money a counterparty has committed to rather than ours.`}`
          : `${bill.undeclaredCount > 0 ? `${bill.undeclaredCount} priced line${bill.undeclaredCount === 1 ? '' : 's'} carr${bill.undeclaredCount === 1 ? 'ies' : 'y'} a rate with no basis declared. ` : ''}${bill.unevidencedCount > 0 ? `${bill.unevidencedCount} claim${bill.unevidencedCount === 1 ? 's' : ''} a basis that needs a source and name${bill.unevidencedCount === 1 ? 's' : ''} none — a quotation nobody can produce is an allowance.` : ''}`,
    });

    /*
     * And is it current? A rate is a price at a date. Reported as a warning rather than a
     * failure because an old rate is a known risk, not a broken model — but an undated one
     * is of unknown age, and treating that as fresh is the flattering reading.
     */
    const aged = bill.staleCount + bill.undatedCount;
    checks.push({
      id: 'boq-rates-current',
      label: 'Priced rates are recent enough to rely on',
      status: aged === 0 ? 'pass' : 'warn',
      value:
        bill.oldestRateMonths === null
          ? `${bill.undatedCount} of ${bill.pricedCount} undated`
          : `oldest ${bill.oldestRateMonths} months`,
      detail:
        aged === 0
          ? `Every priced rate is dated and inside ${BOQ_RATE_STALE_MONTHS} months.`
          : `${bill.staleCount > 0 ? `${bill.staleCount} rate${bill.staleCount === 1 ? ' is' : 's are'} older than ${BOQ_RATE_STALE_MONTHS} months. ` : ''}${bill.undatedCount > 0 ? `${bill.undatedCount} carr${bill.undatedCount === 1 ? 'ies' : 'y'} no date, so their age is unknown rather than current. ` : ''}Electrical long-lead packages move fastest; re-quote before the position is committed.`,
    });
  }

  /*
   * The capacity-overlap invariants.
   *
   * Three facts have to hold together and each fails differently, so each is its own
   * verdict rather than one check that reports whichever broke first.
   */
  const cd = results.architecture.coolingDelivery;
  /** Shares of the load, then the heats they become, with the capture rate and its basis. */
  /**
   * What the overlap means in operation (owner, 2026-10-18): the two paths together
   * always deliver exactly the IT load; the overlap is delivery plant that lets the
   * operator move the mix by hand between liquid at most its set share and at least
   * what the air share leaves, and the same for air.
   */
  const rangeLine = (d: typeof cd) => {
    if (!d.coversHall || d.totalItCoolingKw <= 0) return '';
    const liquidMax = Math.min(100, d.liquidShareOfLoadPct);
    const liquidMin = Math.max(0, 100 - Math.min(100, d.airShareOfLoadPct));
    const airMax = Math.min(100, d.airShareOfLoadPct);
    const airMin = Math.max(0, 100 - liquidMax);
    return ` In operation the two paths deliver exactly the IT load between them: liquid anywhere from ${liquidMin.toFixed(0)}% to ${liquidMax.toFixed(0)}% of it and air from ${airMin.toFixed(0)}% to ${airMax.toFixed(0)}%, moved by hand; the overlap is the extra delivery plant in the halls that allows that range, never extra load or extra rejection.`;
  };
  const groundingLine = (d: typeof cd) =>
    d.capturePct > 0
      ? `Shares of the IT load, as entered. At the ${d.capturePct.toFixed(0)}% capture rate of the liquid cooling (${d.captureBasis}) that is ${Math.round(d.liquidCapacityKw).toLocaleString()} kW to the liquid loop and ${Math.round(d.airCapacityKw).toLocaleString()} kW of air delivery, which is what the plant is sized on.`
      : `Shares of the IT load, as entered; with no liquid loop every watt is on air.`;
  if (cd.totalItCoolingKw > 0) {
    checks.push({
      id: 'cooling-capacity-covers-hall',
      label: 'Cooling delivery capacity covers the hall',
      status: cd.coversHall ? 'pass' : 'fail',
      // The shares a person stated, of the IT load; never the heat shares, which rest on
      // a capture rate the line below names with its basis (owner, 2026-10-18).
      value: `IT load ${Math.round(cd.totalItCoolingKw).toLocaleString()} kW · liquid up to ${cd.liquidShareOfLoadPct.toFixed(0)}% · air up to ${cd.airShareOfLoadPct.toFixed(0)}%`,
      detail: `${groundingLine(cd)}${rangeLine(cd)} ${cd.coversHall
        ? cd.overlapPct > 0
          ? `The hall runs at its IT load of ${Math.round(cd.totalItCoolingKw).toLocaleString()} kW in any mix, never above it. The ${cd.overlapPct.toFixed(0)} points that liquid and air capacity overlap — ${Math.round(cd.overlapKw).toLocaleString()} kW — are spare delivery plant for the ramp, not load: liquid can ramp up and air down without returning to site.`
          : 'Built exactly to the requirement, with no overlap and so no ramp headroom on either path.'
        : `The two paths together deliver ${cd.deliveryCapacityPct.toFixed(0)}% of the hall's cooling requirement. ${(100 - cd.deliveryCapacityPct).toFixed(0)} points of the load has nothing to cool it.`}`,
    });

    checks.push({
      id: 'cooling-capacity-vs-deployed',
      label: 'Each path carries the load already deployed on it',
      status: cd.liquidShortOfDeployed || cd.airShortOfDeployed ? 'fail' : 'pass',
      value: `liquid ${Math.round(cd.liquidCapacityKw).toLocaleString()} / ${Math.round(cd.deployedLiquidKw).toLocaleString()} kW · air ${Math.round(cd.airCapacityKw).toLocaleString()} / ${Math.round(cd.deployedAirKw).toLocaleString()} kW`,
      detail:
        cd.liquidShortOfDeployed && cd.airShortOfDeployed
          ? 'Both paths are built below the heat their racks already make. Total capacity can cover the hall and still be split the wrong way.'
          : cd.liquidShortOfDeployed
            ? `The liquid path delivers ${Math.round(cd.liquidCapacityKw).toLocaleString()} kW against ${Math.round(cd.deployedLiquidKw).toLocaleString()} kW of deployed liquid heat. Air capacity cannot cool a cold plate.`
            : cd.airShortOfDeployed
              ? `The air path delivers ${Math.round(cd.airCapacityKw).toLocaleString()} kW against ${Math.round(cd.deployedAirKw).toLocaleString()} kW of deployed air heat. Liquid capacity cannot cool a network rack.`
              : 'Each path carries at least the heat deployed on it, so the overlap is genuine headroom rather than a shortfall on one side.',
    });

    /*
     * Heat rejection is an identity, not a judgement: it is the IT load, and the
     * overlap must never reach it. It is a check rather than a comment because an
     * invariant nothing tests is an invariant that eventually breaks — and this one
     * is the whole basis on which the overlap is costed.
     */
    /*
     * Across the seam, not against itself.
     *
     * The rejection duty the architecture sized and the IT cooling requirement the
     * delivery solver derived are computed independently, so they can disagree — and
     * the one way they would is the mistake this exists to prevent: scaling rejection
     * with the delivery overlap. A first version of this check compared a
     * `heatRejectionKw` field against the IT load that the same function had just
     * assigned it from, which could not fail under any input. `audit:dead-branches`
     * caught that within the hour.
     */
    const rejectionTons = results.architecture.coolingLoadTons;
    const rejectionKw = rejectionTons === null ? null : rejectionTons * KW_PER_TON;
    /*
     * What rejection must equal, now that the electrical rooms are modelled.
     *
     * It was the IT cooling requirement alone. That was right while nothing in the model
     * produced heat outside the racks, and wrong the moment UPS and switchgear losses
     * were counted: that heat exists, it has to leave the building, and on a scheme whose
     * electrical rooms sit on the central plant it leaves through the chillers. So the
     * expected duty is the IT requirement plus the electrical room heat where those rooms
     * are on the central plant, and the IT requirement alone where they are on DX.
     *
     * What has not changed is the part that matters: the delivery overlap never reaches
     * it. The term added here is a load, not a capacity.
     */
    const expectedRejectionKw = air.centralRejectionKw;
    /*
     * An unknown duty cannot be compared with anything. Reporting a pass here would be
     * the worst available outcome: the check exists to prove rejection tracks the heat
     * the building makes, and a null on both sides would satisfy any equality test
     * written carelessly while proving nothing at all.
     */
    if (rejectionKw === null || expectedRejectionKw === null) {
      checks.push({
        id: 'heat-rejection-at-total-it',
        label: 'Heat rejection struck on the total IT load',
        status: 'fail',
        value: 'unknown — the rejection duty cannot be worked out',
        detail:
          'The electrical rooms sit on the central plant but their heat is unknown, because the UPS efficiency or the switchgear loss is not set. The rejection duty is therefore unknown rather than zero, and the chiller plant cannot be sized or priced until it is entered on 03 Architecture.',
      });
    } else {
      // A tenth of a percent, to absorb the ton conversion rather than any real gap.
      const rejectionMatchesIt =
        Math.abs(rejectionKw - expectedRejectionKw) <= expectedRejectionKw * 0.001;
      checks.push({
        id: 'heat-rejection-at-total-it',
        label: 'Heat rejection struck on the total IT load',
        status: rejectionMatchesIt ? 'pass' : 'fail',
        value: `${Math.round(rejectionKw).toLocaleString()} kW rejected · ${Math.round(cd.totalItCoolingKw).toLocaleString()} kW IT + ${Math.round(air.electricalRoomsOnCentralPlant ? (air.electricalRoomHeatKw ?? 0) : 0).toLocaleString()} kW electrical`,
        detail: rejectionMatchesIt
          ? `Rejection follows the heat the building makes, not the ${cd.deliveryCapacityPct.toFixed(0)}% of delivery capacity installed. The hall never runs above 100% of its own requirement, so the duty is the IT load plus the electrical room losses${air.electricalRoomsOnCentralPlant ? '' : ', the latter on dedicated DX and so excluded here'}, however the delivery is split.`
          : `Rejection is sized at ${Math.round(rejectionKw).toLocaleString()} kW against ${Math.round(expectedRejectionKw).toLocaleString()} kW of heat the building makes. Either the delivery overlap has leaked into the rejection duty — buying plant for heat that does not exist — or the electrical room load has been dropped from it.`,
      });
    }
  }

  // A percentage entered as if it were a dollar figure produces an arithmetically
  // correct answer that is wrong by five orders of magnitude. The benchmark band
  // catches the symptom; this names the cause.
  const indirectPct = Math.max(c.softCostPct, c.contingencyPct);
  checks.push({
    id: 'indirects-plausible',
    label: 'Indirect cost percentages plausible',
    status: indirectPct > 100 ? 'fail' : indirectPct > 40 ? 'warn' : 'pass',
    value: `${c.softCostPct.toFixed(1)}% soft · ${c.contingencyPct.toFixed(1)}% contingency`,
    detail:
      indirectPct > 100
        ? `These are percentages of direct cost, not amounts. ${indirectPct.toLocaleString()}% turns ${money(results.capex.directTotal)} of direct cost into ${scaledMoney(results.capex.softCost + results.capex.contingency)} of indirects.`
        : indirectPct > 40
          ? 'Soft cost and contingency above 40% of direct are high for a turnkey build. Confirm the basis.'
          : `${money(results.capex.softCost + results.capex.contingency)} of indirects on ${money(results.capex.directTotal)} direct.`,
  });

  const perMw = results.capex.usdPerMwIt;
  const [lo, hi] = CAPEX_BENCHMARK_USD_PER_MW;
  checks.push({
    id: 'capex-benchmark',
    label: 'Capex per MW within benchmark band',
    status: perMw < lo || perMw > hi ? 'warn' : 'pass',
    value: `${money(perMw)}/MW`,
    detail: `Benchmark ${money(lo)}–${money(hi)}/MW turnkey. Regional index ${c.regionalCostIndex.toFixed(2)} applied to ${money(results.capex.directTotal)} direct cost.`,
  });

  /**
   * Does the financing close at all?
   *
   * Funded cost is the fixed point of `total = base + idc(total) + fee(total)`,
   * and the loop gain is what one dollar of funded cost adds back to itself
   * through that circle. Below one the series converges and the funded cost is
   * `base / (1 - gain)`. At one there is no finite answer: every dollar borrowed
   * generates a dollar of interest and fees before the first revenue, so the
   * structure cannot be funded on these terms at all. The engine floors the
   * denominator to keep the arithmetic finite, which produces an enormous
   * number rather than an error — so something has to say what happened, or a
   * reader sees a capex per MW in the billions and assumes a unit slip.
   *
   * Warned above 0.5 as well, because a gain of 0.9 means capitalised financing
   * is nine times the cash cost of the building. That is arithmetically fine and
   * commercially meaningless.
   */
  const loopGain = results.capex.financingLoopGain;
  const gainStatus: CheckStatus =
    loopGain >= 1 - MIN_FUNDING_DENOMINATOR ? 'fail' : loopGain > 0.5 ? 'warn' : 'pass';
  checks.push({
    id: 'capex-financing-closes',
    label: 'Construction financing converges',
    status: gainStatus,
    value: `gain ${loopGain.toFixed(3)}`,
    detail:
      gainStatus === 'fail'
        ? `Interest and fees on ${f.gearingPct.toFixed(0)}% gearing at ${f.interestRatePct.toFixed(2)}% over ${results.capex.avgOutstandingYears.toFixed(1)} years of drawdown add back at least a dollar per dollar funded. There is no finite funded cost on these terms — shorten the programme, cut gearing, or fund the interest with equity. The figures shown are floored, not solved.`
        : gainStatus === 'warn'
          ? `Capitalised financing is ${(loopGain / Math.max(1 - loopGain, 1e-9)).toFixed(1)}x the cash cost of the works, over ${results.capex.avgOutstandingYears.toFixed(1)} years of drawdown. Arithmetically sound, commercially extreme.`
          : `Financing adds ${(loopGain * 100).toFixed(1)}% per dollar funded over ${results.capex.avgOutstandingYears.toFixed(1)} years of drawdown; the solve converges.`,
  });

  // A covenant is written against the stabilised asset, not against the ramp.
  // Testing the headline minimum meant year three — full debt service falling due
  // against a half-let building — reported a breach on nearly every sound case.
  // Both figures come from the engine; neither is re-derived here.
  const rampDscr = results.minDscr;
  const stableDscr = results.minDscrStabilised;
  const covenantMet = stableDscr !== null && stableDscr >= f.dscrCovenant;
  const rampDips = rampDscr !== null && rampDscr < f.dscrCovenant;
  checks.push({
    id: 'dscr-covenant',
    label: 'Minimum DSCR above covenant',
    // The ramp dip is stated but does not change the verdict. This model
    // amortises from COD regardless of lease-up, with no grace period, so the
    // dip is as much an artifact of that simplification as of the structure —
    // and warning about it on every geared case turns the panel into wallpaper.
    status: !results.hasDebtService ? 'pass' : covenantMet ? 'pass' : 'fail',
    value: !results.hasDebtService
      ? 'no debt'
      : `${(stableDscr ?? 0).toFixed(2)}× vs ${f.dscrCovenant.toFixed(2)}×`,
    detail: !results.hasDebtService
      ? 'The case is funded entirely by equity, so there is no cover to test.'
      : covenantMet
        ? rampDips
          ? `Clears the covenant once stabilised, with ${(((stableDscr ?? 0) / f.dscrCovenant - 1) * 100).toFixed(0)}% headroom, but cover dips to ${(rampDscr ?? 0).toFixed(2)}× during lease-up while full service falls due against a part-let building. Lenders normally grant a grace period or size against stabilised cover.`
          : `Lowest cover year clears the covenant with ${(((stableDscr ?? 0) / f.dscrCovenant - 1) * 100).toFixed(0)}% headroom.`
        : `Cover reaches only ${(stableDscr ?? 0).toFixed(2)}× once stabilised. Debt quantum or tenor needs restructuring — this is not a ramp effect.`,
  });

  checks.push({
    id: 'gearing',
    label: 'Gearing within lender appetite',
    status: f.gearingPct > 75 ? 'warn' : 'pass',
    value: `${f.gearingPct.toFixed(0)}% debt`,
    detail: `${money(results.debtFunded)} debt against ${money(results.equityFunded)} equity. Above 75% is rare for a merchant DC build.`,
  });

  // Both sides are struck on the same NPV-of-contracted-kW-months basis, so the
  // comparison is like-for-like on timing and escalation, both struck over the
  // period the case is held. Cost is net of the post-tax sale, because a data
  // centre is sold rather than consumed and charging the whole capex against the
  // rent contradicted the very IRRs sitting beside it. The hold-to-horizon
  // figure is quoted alongside as the reading with no sale assumed.
  const levCost = results.levelisedCostUsdPerKwMonth;
  const levRevenue = results.levelisedRevenueUsdPerKwMonth;
  const spread = levRevenue - levCost;
  const spreadPct = levRevenue > 0 ? spread / levRevenue : 0;
  // Nothing on either side of the comparison: no rate entered and no cost basis, so the
  // spread is nought minus nought. That is not a case that fails to clear its cost.
  if (!nothingDeployed) {
    checks.push({
      id: 'price-vs-levelised-cost',
      label: 'Operating economics clear levelised cost',
      status: spread <= 0 ? 'fail' : spreadPct < 0.05 ? 'warn' : 'pass',
      value: `$${levRevenue.toFixed(0)} vs $${levCost.toFixed(0)}/kW/mo`,
      detail:
        spread <= 0
          ? `${
              results.effectivePriceUsdPerKwMonth !== null
                ? `At $${results.effectivePriceUsdPerKwMonth.toFixed(0)}/kW/mo`
                : // Under a yield basis there is no rate to enter: it is solved from the
                  // target and the funded cost. Saying "no contract rate entered" there
                  // blamed the reader for leaving blank a field the engine ignores, and
                  // sent them to fix the one input that would change nothing. What has
                  // actually failed is the solve, and it fails for want of a cost basis.
                  k.pricingMode === 'yield'
                  ? 'With no rate solved from the target yield — the funded cost it divides into is still nil'
                  : 'With no contract rate entered'
            } the rent does not cover capex plus retained opex over the life, so the return depends on the exit rather than on operations. The exit is in the four IRRs above; it is deliberately not in this number.`
          : `${(spreadPct * 100).toFixed(1)}% levelised spread over the full horizon, before any exit. Below 5% the return is carried by the terminal value rather than by the lease.`,
    });
  }

  // The plausible band depends entirely on what is in the revenue base, so the
  // basis has to be read before the number is judged. Grossing a cost-recovery
  // recharge into revenue moves the same case down by roughly twenty points, and
  // banding both presentations against one range would fail whichever it was not
  // written for.
  const margin = results.stabilisedEbitdaMarginPct;
  const netBasis = k.energyRecharge === 'net';
  const band = netBasis ? { low: 60, high: 92 } : { low: 35, high: 75 };
  checks.push({
    id: 'ebitda-margin',
    label: 'Stabilised EBITDA margin plausible',
    status: margin < band.low || margin > band.high ? 'warn' : 'pass',
    value: `${margin.toFixed(1)}%`,
    detail: netBasis
      ? `Rent-based revenue with ${k.powerPassThroughPct}% of energy recharged and shown net, so the margin is struck on rent. Wholesale colocation runs 70–85% on this basis; outside ${band.low}–${band.high}% implies a pricing or opex error.`
      : `Revenue includes ${k.powerPassThroughPct}% of energy recharged at cost, which earns nothing and dilutes the margin. Wholesale colocation stabilises at 45–65% on this basis; outside ${band.low}–${band.high}% implies a pricing or opex error.`,
  });

  const codYear = Math.ceil(results.architecture.finalCodMonth / 12);

  /**
   * The horizon has to outlast the building.
   *
   * A model whose last year ends before the final phase opens reports a funded
   * cost for the whole build and funds only the part that fell inside the
   * window — the two are internally consistent and both are printed, so the
   * Cover sheet shows a $578M build with $103M of funding and nothing explains
   * the difference. There is no return to speak of either: the case is a
   * construction site that never earns.
   *
   * Everything downstream of this is arithmetic on a building that does not
   * exist yet, so it fails rather than warns.
   */
  const buildFitsHorizon = t.horizonYears * 12 >= results.architecture.finalCodMonth;
  checks.push({
    id: 'build-inside-horizon',
    label: 'Last phase opens inside the horizon',
    status: results.architecture.finalCodMonth <= 0 || buildFitsHorizon ? 'pass' : 'fail',
    value: `COD month ${Math.round(results.architecture.finalCodMonth)} vs ${t.horizonYears * 12}-month horizon`,
    detail: buildFitsHorizon
      ? `The last phase reaches COD in month ${Math.round(results.architecture.finalCodMonth)}, inside the ${t.horizonYears}-year horizon.`
      : `The horizon ends in month ${t.horizonYears * 12}, before the last phase reaches COD in month ${Math.round(results.architecture.finalCodMonth)}. ` +
        'Only the capex that falls inside the window is funded, so the funded cost and the sources of funds describe different buildings, and the case never earns a full year of revenue. Extend the horizon or shorten the programme.',
  });

  const tenorFits = f.debtTenorYears + codYear <= t.horizonYears;
  checks.push({
    id: 'tenor-vs-horizon',
    label: 'Debt tenor inside model horizon',
    status: tenorFits ? 'pass' : 'warn',
    value: `${f.debtTenorYears}y from year ${codYear + 1} vs ${t.horizonYears}y horizon`,
    detail: tenorFits
      ? 'Full amortisation profile is visible in the modelled period.'
      : 'Amortisation runs past the horizon; the terminal balance is not fully tested.',
  });

  // The reserve is a condition precedent, not a nicety: a facility whose reserve
  // never fills is a facility in breach, and the model has to say so rather than
  // quietly showing the equity return that assumes it filled.
  if (f.dsraMonthsOfDebtService > 0 && results.hasDebtService) {
    const drew = results.dsraDrawYears;
    checks.push({
      id: 'dsra-funded',
      label: 'Debt service reserve funded to target',
      status: !results.dsraAlwaysFunded ? 'fail' : drew.length ? 'warn' : 'pass',
      value: `${f.dsraMonthsOfDebtService} months · peak ${money(results.peakDsraBalance)}`,
      detail: !results.dsraAlwaysFunded
        ? 'Operating cash never fills the reserve to its required balance, so the condition precedent is not met on the modelled case.'
        : drew.length
          ? `The reserve covers a debt service shortfall in year${drew.length > 1 ? 's' : ''} ${drew.join(', ')}. It refills afterwards, but a lender reads a draw as the covenant working rather than the case working.`
          : 'Filled out of operating cash before any distribution, and never drawn.',
    });
  }

  // Read the rate the engine actually discounted at, not the entered field: on a
  // WACC basis the entered field is ignored and testing against it would compare
  // the return to a number nothing in the model used.
  const irrHurdle = results.discountRatePctUsed;
  const onWacc = f.discountRateBasis === 'wacc';
  const basis = onWacc ? 'WACC' : 'entered discount rate';
  // A project with no cash flows has no IRR because there is no project, not because it
  // never returns its capital.
  if (!nothingDeployed) {
    checks.push({
      id: 'irr-vs-hurdle',
      label: `Project IRR above the ${basis}`,
      status:
        results.projectIrrWithTvPct === null
          ? 'fail'
          : results.projectIrrWithTvPct >= irrHurdle
            ? 'pass'
            : 'fail',
      // "n/a vs 0.0%" states the failure as a missing value and leaves the reader
      // to work out which side is missing and why. No IRR exists is the result,
      // and it is what the check says.
      value:
        results.projectIrrWithTvPct === null
          ? `no IRR exists · hurdle ${irrHurdle.toFixed(1)}%`
          : `${pct(results.projectIrrWithTvPct)} vs ${irrHurdle.toFixed(1)}%`,
      detail:
        results.projectIrrWithTvPct === null
          ? 'No IRR exists in a real range — the project never returns its capital.'
          : `NPV at ${irrHurdle.toFixed(1)}%: ${money(results.projectNpv)}. Without the terminal value the same case returns ${pct(results.projectIrrNoTvPct)}.`,
    });
  }

  // An entered rate far from the cost of the capital structure is not wrong — a
  // committee hurdle sits above the WACC on purpose — but a wide gap is usually
  // a rate nobody revisited after the gearing changed, and it moves the NPV and
  // both levelised measures without touching a single cash flow.
  if (!onWacc && f.gearingPct > 0 && f.costOfEquityPct > 0) {
    const gap = f.discountRatePct - results.waccPct;
    checks.push({
      id: 'discount-vs-wacc',
      label: 'Entered discount rate against the WACC',
      status: Math.abs(gap) <= 3 ? 'pass' : 'warn',
      value: `${f.discountRatePct.toFixed(1)}% vs ${results.waccPct.toFixed(1)}% WACC`,
      detail:
        Math.abs(gap) <= 3
          ? 'The entered rate sits within three points of what this capital structure costs.'
          : `The entered rate is ${Math.abs(gap).toFixed(1)} points ${gap > 0 ? 'above' : 'below'} the ${results.waccPct.toFixed(1)}% this structure costs, so the NPV and both levelised measures are ${gap > 0 ? 'understated' : 'overstated'}. Switch the basis to WACC, or keep it deliberately as a hurdle.`,
    });
  }

  // A terminal value carrying the whole return is the single most important
  // structural fact about a case, so it gets its own check rather than a footnote.
  if (f.exitYear >= 1) {
    const withTv = results.projectIrrWithTvPct;
    const noTv = results.projectIrrNoTvPct;
    const carriedByExit = withTv !== null && (noTv === null || noTv < irrHurdle);
    checks.push({
      id: 'return-without-terminal-value',
      label: 'Return stands up without the terminal value',
      status: carriedByExit ? 'warn' : 'pass',
      // With no IRR on either basis, "n/a vs n/a with TV" is the comparison
      // with both sides deleted. The absence is the result.
      value:
        noTv === null && withTv === null
          ? 'no IRR on either basis'
          : `${pct(noTv)} vs ${pct(withTv)} with TV`,
      detail: carriedByExit
        ? `Operating cash alone returns ${pct(noTv)}, below the ${irrHurdle.toFixed(1)}% hurdle. The case depends on the terminal value at exit year ${f.exitYear} from first go-live (model year ${results.exitModelYear})` +
          // Quote the multiple the sale actually represents, which is the one
          // entered on a multiple basis and the one implied on an entered value.
          // Reading a stale multiple field back at someone who priced the exit
          // directly would name a figure the model never used.
          (results.impliedExitMultiple === null
            ? '.'
            : ` at ${results.impliedExitMultiple.toFixed(1)}x.`)
        : `Operating cash alone clears the hurdle before any sale proceeds are counted.`,
    });
  }

  if (k.leaseTermYears > 0) {
    /*
     * Judged on how much of the book is still let at the exit, not on the term.
     *
     * This compared `leaseTermYears` with `exitYear` — a duration against a model year —
     * so it failed a 15-year lease exiting in year 18 even though each phase's lease runs
     * from its own handover and the last of them expires in year 19.1. It also called a
     * partially expired book "a vacant building", which overstates a case where three of
     * four phases are still contracted.
     *
     * `leaseExpiryAt` is the instrument, and it is the one `exitValuation` already prices
     * the exit with, so the check and the valuation now agree about what the buyer is
     * getting. Wholly expired fails; partly expired warns and says how much is left,
     * because those are different conversations with a buyer.
     */
    const atExit = f.exitYear >= 1 ? leaseExpiryAt(inputs, f.exitYear) : null;
    const contractedPct = atExit?.contractedPct ?? null;
    const leaseStatus: CheckStatus =
      contractedPct === null || contractedPct >= 100 - 1e-9
        ? 'pass'
        : contractedPct <= 1e-9
          ? 'fail'
          : 'warn';
    checks.push({
      id: 'lease-term-vs-exit',
      label: 'Lease runs to the exit',
      status: leaseStatus,
      value:
        atExit === null
          ? `${k.leaseTermYears}y term, no exit modelled`
          : `${contractedPct!.toFixed(0)}% let at exit year ${f.exitYear}, WALE ${atExit.waleYears!.toFixed(1)}y`,
      detail:
        leaseStatus === 'fail'
          ? `Every lease has expired by the exit in year ${f.exitYear} — the last ran out in model year ${results.leaseExpiryYear ?? '—'} — so the asset is valued on the EBITDA of a vacant building. Re-let it, shorten the exit, or price the vacancy.`
          : leaseStatus === 'warn'
            ? `${(100 - contractedPct!).toFixed(0)}% of capacity has rolled off by the exit in year ${f.exitYear}, leaving ${atExit!.waleYears!.toFixed(1)} years of weighted average term. The exit prices the reversion on that share at the entered multiple, so check the multiple is the one you would accept for space to re-let.`
            : 'The contracted term covers the holding period, so the exit is struck on fully let capacity.',
    });

    /*
     * Both sides as dates, which turns this from reassuring to useful.
     *
     * It compared `debtTenorYears` with `leaseTermYears`: two durations, counted from
     * different starts. Amortisation begins after the LAST phase's COD — `year > codYear`
     * in model.ts — while each lease runs from its OWN phase's COD, so the debt's reach is
     * pushed out further than the lease's and the bare comparison flatters the debt.
     *
     * It gave FALSE REASSURANCE, not false alarms, and that was the wrong way round from
     * how it looked: across 1,801 generated cases carrying both a lease and debt, it said
     * `pass` on 198 — 11.0% — where the facility actually matures after the contracted
     * income has begun to go, and it never once warned about a case that was fine.
     *
     * Three states, because the middle one is a real position rather than a rounding of
     * the other two: a facility repaid entirely out of fully-let income is a different
     * credit from one whose last two years ride on space that has to be re-let.
     *
     * The worst case stays `warn` rather than becoming `fail`. The fix already moves 198
     * cases from pass to warn, and `fail` feeds the panel's blocked verdict — escalating
     * severity is a separate decision from correcting the comparison, and this is the
     * correction.
     */
    /*
     * Non-null inside this block, and narrowed rather than asserted: `leaseExpiryDates`
     * returns null exactly when `leaseTermYears` is zero, which the enclosing `if` has
     * already excluded. A rolling book has no term for a facility to outlive, so the
     * check is correctly absent there rather than passing vacuously.
     */
    const dates = leaseExpiryDates(inputs) ?? { firstYear: Infinity, lastYear: Infinity };
    const maturityYear = codYear + f.debtTenorYears;
    const tenorState: 'inside' | 'tail' | 'outlives' =
      maturityYear <= dates.firstYear
        ? 'inside'
        : maturityYear > dates.lastYear
          ? 'outlives'
          : 'tail';
    checks.push({
      id: 'debt-tenor-vs-lease-term',
      label: 'Debt amortises inside the lease term',
      status: tenorState === 'inside' ? 'pass' : 'warn',
      value: `debt matures year ${maturityYear}, leases run off from year ${dates.firstYear.toFixed(1)} to ${dates.lastYear.toFixed(1)}`,
      detail:
        tenorState === 'inside'
          ? `The facility is repaid in year ${maturityYear}, before the first lease expires in year ${dates.firstYear.toFixed(1)}, so every pound of debt service comes out of fully contracted income.`
          : tenorState === 'outlives'
            ? `The facility matures in year ${maturityYear}, after the last lease has expired in year ${dates.lastYear.toFixed(1)}. Debt outlives the contracted income entirely: the tail is refinancing or re-letting risk, and no lender will size on it. Shorten the tenor, lengthen the term, or fund the tail with equity.`
            : `The facility matures in year ${maturityYear}, by which point capacity has been rolling off since year ${dates.firstYear.toFixed(1)} and the last lease runs to ${dates.lastYear.toFixed(1)}. The final years of debt service depend on space being re-let at a rent nobody has signed yet. A lender will size on the contracted period, not this one.`,
    });
  }

  // --------------------------------------------------- horizon consistency
  // Debt that outlives the horizon is only a problem when nothing settles it.
  // With an exit the balance is deducted from the sale proceeds — exit equity is
  // enterprise value less debt outstanding — so the money is accounted for and
  // the return is not flattered. Failing that case told the user to set an exit
  // year they had already set.
  const closing = results.periods[results.periods.length - 1]?.debtBalance ?? 0;
  const settledBySale = f.exitYear >= 1 && results.exitEnterpriseValuePostTax > 0;
  const unsettled = closing > 1 && !settledBySale;
  checks.push({
    id: 'debt-repaid-in-horizon',
    label: 'Debt settled inside the modelled horizon',
    status: unsettled ? 'fail' : 'pass',
    value: unsettled
      ? `${money(closing)} outstanding at year ${t.horizonYears}`
      : closing > 1
        ? `${money(closing)} repaid out of the sale`
        : 'fully amortised',
    detail: unsettled
      ? `A ${f.debtTenorYears}-year tenor does not amortise inside a ${t.horizonYears}-year horizon and there is no exit to repay it from. The balance is neither repaid nor deducted from equity, so the levered return is flattered. Shorten the tenor, extend the horizon, or set an exit year.`
      : closing > 1
        ? `The tenor runs past the horizon, but the exit in year ${f.exitYear} clears the balance: exit equity is the post-tax sale less ${money(closing)} of debt.`
        : `The facility amortises to zero by year ${t.horizonYears}.`,
  });

  // Capacity that never reaches stabilised occupancy makes every "stabilised"
  // figure — development yield, build multiple, recurring EBITDA — a snapshot of
  // a half-let building rather than of the case being underwritten.
  // Taken from the engine, not re-derived: the target is occupancy net of churn,
  // and computing it here from the raw occupancy silently disagreed with the
  // model for every case carrying churn.
  const targetMw = results.stabilisedTargetMw;
  const peakContracted = Math.max(0, ...results.periods.map((p) => p.contractedMw));
  const reachesStabilised = targetMw <= 0 || peakContracted >= targetMw * 0.985;
  checks.push({
    id: 'reaches-stabilised',
    label: 'Reaches stabilised occupancy before expiry',
    status: reachesStabilised ? 'pass' : 'fail',
    value: `${peakContracted.toFixed(1)} of ${targetMw.toFixed(1)} MW at peak`,
    detail: reachesStabilised
      ? `Contracted capacity reaches the stabilised target in year ${results.stabilisedYear}.`
      : `A ${k.leaseUpMonths}-month lease-up against a ${k.leaseTermYears}-year term never fills the building before the contract expires, so every stabilised figure describes a half-let case. Shorten the lease-up or lengthen the term.`,
  });

  // Whether each assumption is believable, not only whether the case is
  // consistent with itself (plausibility.ts).
  checks.push(...plausibilityChecks(inputs, results));

  /*
   * What a check needs before it is entitled to an opinion.
   *
   * The comment at the top of this function used to say the rest "pass vacuously on an
   * empty case, which is harmless". Measured on `blankInputs()` on 2026-10-23, it is not:
   * sixteen of eighteen checks reported pass on a case with no load, no priced BOQ and no
   * debt. A reader sees a page of green and reads it as a design that has been checked.
   * Two of those passes contradicted each other — `fws-air-delta` said "No air-side load to
   * reject" while `free-cooling` said "All heat is on the air side", both green — and
   * `dscr-covenant` said pass while its own detail said "there is no cover to test". A
   * covenant test that passes because there is no debt is a covenant test that did not
   * happen, and it is the one sentence on this panel a lender would act on.
   *
   * So each entry here names the quantity the check is an opinion about, and the reason
   * reaches the reader instead of a verdict. The check above still computes; what changes
   * is whether its answer is published as one.
   *
   * Three checks are deliberately absent from this table. `redundancy-vs-tier`,
   * `tier-target` and `redundancy-balance` ask whether the chosen topology supports the
   * chosen tier, which a blank case can answer — it still carries a topology, and no load,
   * cost or debt is needed to judge it. Marking those untestable would be a different lie.
   */
  const nothingPriced = results.capex.directTotal <= 0;
  const noDebt = !results.hasDebtService;
  const nothingScheduled = results.architecture.finalCodMonth <= 0;

  const UNTESTED: Record<string, string | false> = {
    'density-vs-cooling': nothingDeployed && 'no IT load has been entered, so there is no rack density to place inside a cooling envelope',
    'pue-vs-topology': nothingDeployed && 'no IT load has been entered, so these loops imply no PUE to compare against the floor',
    'liquid-fraction-vs-topology': nothingDeployed && 'no IT load has been entered, so there is no split between liquid and air to check',
    'fws-air-delta': nothingDeployed && 'no IT load has been entered, so there is no air-side duty to strike a delta against',
    'free-cooling': nothingDeployed && 'no IT load has been entered, so there is no heat to reject and no hours to count',
    'reaches-stabilised': nothingDeployed && 'no capacity has been entered, so there is nothing to let and no stabilised target to reach',
    'ebitda-margin': nothingDeployed && 'no capacity has been entered, so there is no revenue to strike a margin on',
    'indirects-plausible': nothingPriced && 'no direct cost has been priced, so there is nothing for soft cost and contingency to be a share of',
    'capex-benchmark': nothingPriced && 'no direct cost has been priced, so there is no cost per MW to compare with the band',
    'capex-financing-closes': nothingPriced && 'nothing is being funded, so the financing solve has nothing to converge on',
    'gearing': nothingPriced && 'no capital has been raised, so there is no ratio of debt to equity',
    'dscr-covenant': noDebt && 'the case carries no debt service, so there is no cover to test against the covenant',
    'tenor-vs-horizon': noDebt && 'the case carries no debt, so there is no tenor to fit inside the horizon',
    'debt-repaid-in-horizon': noDebt && 'the case carries no debt, so there is nothing to amortise',
    'build-inside-horizon': nothingScheduled && 'nothing is scheduled, so there is no completion date to fit inside the horizon',
  };

  return checks.map((check) => {
    const missing = UNTESTED[check.id];
    return missing
      ? { ...check, status: 'untestable' as const, value: 'not tested', detail: `Not tested: ${missing}.` }
      : check;
  });
}

export function checkSummary(checks: readonly CheckResult[]): {
  pass: number;
  warn: number;
  fail: number;
  untestable: number;
  verdict: CheckStatus;
} {
  const pass = checks.filter((c) => c.status === 'pass').length;
  const warn = checks.filter((c) => c.status === 'warn').length;
  const fail = checks.filter((c) => c.status === 'fail').length;
  /*
   * Counted, not dropped. Three counts that no longer add up to the number of checks is
   * how a panel comes to show "0 failing" over a case where nothing was assessed.
   */
  const untestable = checks.filter((c) => c.status === 'untestable').length;
  /*
   * A verdict of pass needs something to have passed. Without this, a case where every
   * check was untestable falls through to pass — which is the defect this whole table
   * exists to remove, rebuilt one level up.
   */
  const verdict: CheckStatus =
    fail > 0 ? 'fail' : warn > 0 ? 'warn' : pass > 0 ? 'pass' : 'untestable';
  return { pass, warn, fail, untestable, verdict };
}
