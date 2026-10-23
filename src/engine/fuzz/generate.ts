import { blankInputs, withDerivedInputs } from '../defaults.js';
import { REGIONS } from '../reference.js';
import { captureRateFor, heatSplit } from '../deployment.js';
import type {
  CoolingKey,
  ElectricalRedundancyKey,
  MechanicalRedundancyKey,
  ModelInputs,
  RegionKey,
} from '../types.js';

/**
 * Model cases drawn from the whole declared input space.
 *
 * Every case comes from a 64-bit seed through a deterministic PRNG, so a failure
 * is reported as a seed that reproduces it exactly. A fuzz finding nobody can
 * reproduce is an anecdote, and the first thing anyone asks of a property failure
 * is to see it again.
 *
 * The generator deliberately reaches the edges rather than a band of plausible
 * cases. A 0.1 MW hall and a 500 MW campus are both structurally valid, and a
 * defect is likelier at the ends than in the middle where every example anybody
 * has typed by hand already lives.
 *
 * It also generates absences on purpose — no tariff, no cost basis, no horizon.
 * The model is built to report those as unpriced rather than as zero, so they are
 * part of the space under test, not noise to be filtered out of it.
 */

/**
 * SplitMix64, as a deterministic source.
 *
 * Chosen because it is a few lines, passes the usual statistical batteries, and
 * seeds independently per case — a linear congruential generator would correlate
 * across the low bits of adjacent seeds, which matters when cases are numbered
 * 1..10^6 rather than drawn at random.
 */
export function rng(seed: bigint): () => number {
  let state = BigInt.asUintN(64, seed);
  const GOLDEN = 0x9e3779b97f4a7c15n;
  const M1 = 0xbf58476d1ce4e5b9n;
  const M2 = 0x94d049bb133111ebn;
  return () => {
    state = BigInt.asUintN(64, state + GOLDEN);
    let z = state;
    z = BigInt.asUintN(64, (z ^ (z >> 30n)) * M1);
    z = BigInt.asUintN(64, (z ^ (z >> 27n)) * M2);
    z = BigInt.asUintN(64, z ^ (z >> 31n));
    // Top 53 bits, which is exactly the mantissa a double can hold.
    return Number(z >> 11n) / 2 ** 53;
  };
}

const REGION_KEYS = Object.keys(REGIONS) as RegionKey[];
const COOLING_KEYS: CoolingKey[] = ['none', 'liquid-dlc', 'immersion', 'hybrid'];
const ELECTRICAL: ElectricalRedundancyKey[] = ['N', 'N+1', '2N'];
const MECHANICAL: MechanicalRedundancyKey[] = ['N', 'N+1', '2N'];

/**
 * Bump whenever anything below changes the draw sequence.
 *
 * A seed identifies a case only against a fixed generator. Adding a field,
 * changing a probability or reordering two draws shifts every subsequent value,
 * so seed 22 before a change and seed 22 after it are unrelated cases. That is
 * not a flaw in seeding — it is what makes a campaign reproducible at all — but
 * it means a finding must be quoted as `v<N>/seed <n>`, and a test that pins the
 * contents of a particular seed will break the next time the space is widened.
 */
/*
 * Bumped 5 -> 6 by the cooling delivery capacities.
 *
 * Every case now carries a liquid and an air delivery capacity, and both move the
 * mechanical capex and the equipment counts, so a block measured under 5 and a block
 * measured under 6 are two populations and a bound merged across them would mean
 * nothing. The draws were placed after every other field so that the rest of each seed's
 * case is unchanged — but unchanged inputs producing changed output is exactly what a
 * version bump is for.
 */
/*
 * Bumped 7 -> 8 by the air side: fan wall and electrical room CRAH duties, UPS
 * efficiency, switchgear loss and the electrical rooms' plant assignment. Every case
 * now carries an electrical room cooling load where none carried one before, and on
 * three cases in four it joins the central rejection duty.
 *
 * Previously bumped 6 -> 7 by the mechanical delivery share.
 *
 * Every case now carries one, where every case previously had zero, and it moves the
 * mechanical capex of any case with a cooling capacity overlap. A block measured under 6
 * and one measured under 7 are two populations. The draw sits after every other field so
 * each seed keeps the rest of its case, which is what kept the debt-sizing regression
 * witness alive across the last bump.
 *
 * Bumped 8 -> 9 because the capacity percentages are now seeded from the deployed HEAT
 * split rather than the load split. Unlike the last bump, this one DOES move each seed's
 * case: the air share a case is drawn around is larger by the liquid racks' residual, so
 * every hall with liquid in it gets a different air capacity from the same seed. Seed
 * 1089098's debt-sizing witness did not survive it and was re-found at a seed that
 * exhibits the same trap under this version.
 */
/*
 * Bumped 10 -> 11 because the exit, the terminal value and the lease term are now drawn.
 * Three million cases had run with every one of them at zero: no case ever sold, no
 * lease ever expired, and the whole exit path — the terminal value, the cash flows
 * truncated at the sale, the headline cover struck over the held years — was outside
 * the campaign and outside the workbook parity run, which draws from the same seeds.
 * The headline minimum DSCR disagreed with the financing criteria on any case sold
 * before its leases ran out, and nothing here could have found it. Drawn last, after the
 * criteria, so v10/seed n and v11/seed n are the same case in every other respect.
 */
/*
 * Bumped 11 -> 12 because `pue` is no longer drawn: it is derived from the loop
 * temperatures and the climate, so the input no longer exists to randomise.
 *
 * This genuinely changes the population rather than just the seed labelling, which is
 * why it is a bump rather than a silent edit. Every case now has a PUE consistent with
 * its own loops instead of an independent draw between 1.0 and 2.2, so the correlation
 * between a case's cooling design and its energy cost — absent by construction before —
 * is now present in every generated case. Any campaign measured under v11 is a different
 * population and must not be aggregated with v12.
 */
export const GENERATOR_VERSION = 12;

export interface GeneratedCase {
  seed: string;
  inputs: ModelInputs;
}

/**
 * One case from one seed.
 *
 * Built on `blankInputs` rather than `defaultInputs` so that nothing arrives
 * pre-filled with a sensible figure the generator did not choose. Every value
 * below is either drawn or deliberately left at its blank state.
 */
export function generateCase(seed: bigint): GeneratedCase {
  const r = rng(seed);
  const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length) % xs.length];
  const between = (lo: number, hi: number) => lo + r() * (hi - lo);
  const intBetween = (lo: number, hi: number) => Math.floor(between(lo, hi + 1));
  /** True with probability p. Used to generate absences as often as values. */
  const chance = (p: number) => r() < p;

  const region = pick(REGION_KEYS);
  const climate = REGIONS[region].climate;

  // Load. Log-uniform across four orders of magnitude so the small halls are as
  // well represented as the campuses; uniform sampling would put almost every
  // case above 100 MW and never test a 200 kW room.
  const totalKw = 10 ** between(2, 5.7); // 0.1 MW to ~500 MW
  const liquidShare = chance(0.1) ? 0 : chance(0.1) ? 1 : between(0, 1);
  const dlcLoadKw = Math.round(totalKw * liquidShare);
  const airLoadKw = Math.round(totalKw * (1 - liquidShare));


  // Loop temperatures, including orderings that give a negative approach. The
  // engine has to cope with those rather than divide by them.
  const fwsLiquidSupplyTempC = between(5, 45);
  const fwsLiquidReturnTempC = fwsLiquidSupplyTempC + (chance(0.05) ? between(-8, 0) : between(1, 20));
  const tcsSupplyTempC = fwsLiquidSupplyTempC + (chance(0.05) ? between(-6, 0) : between(0.5, 8));
  const tcsReturnTempC = tcsSupplyTempC + between(1, 20);
  const fwsAirSupplyTempC = between(4, 25);
  const fwsAirReturnTempC = fwsAirSupplyTempC + between(1, 15);

  const blank = blankInputs(region);

  const inputs: ModelInputs = {
    ...blank,
    technical: {
      ...blank.technical,
      projectName: `fuzz-${seed}`,
      region,
      dlcLoadKw,
      airLoadKw,
      // Filled below, after every other draw, so the capacities do not shift the
      // random stream the rest of the case is generated from.
      liquidCapacityPct: 0,
      airCapacityPct: 0,
      // Up to 400 kW so a rack can breach the cooling envelope it sits in --
      // 250 kW for direct-to-chip, 300 for immersion. Capped at 250 the
      // density check could never fire, and passed 198 of 198 cases.
      dlcRackKw: dlcLoadKw > 0 ? Math.round(between(5, 400)) : 0,
      airRackKw: airLoadKw > 0 ? Math.round(between(2, 60)) : 0,
      /*
       * No `pue` any more: it is derived from the loop temperatures and the climate.
       *
       * This drew a PUE between 1.0 and 2.2 with a 0.2% chance of zero, to exercise the
       * zero-PUE path. That path no longer exists — a derived PUE cannot be zero, because
       * it is one plus a sum of positive loss terms. PUE still varies across generated
       * cases, through the supply and return temperatures and the climate that are already
       * randomised below, which is variation the physics produces rather than variation
       * imposed on it.
       */
      targetTierLevel: intBetween(0, 4) as 0 | 1 | 2 | 3 | 4,
      electricalRedundancy: pick(ELECTRICAL),
      mechanicalRedundancy: pick(MECHANICAL),
      // A topology that can actually reject the load it is given. "none"
      // captures no heat to water, so a case with DLC racks and no liquid loop
      // is one the product refuses outright rather than an edge worth measuring.
      coolingType: dlcLoadKw > 0 ? pick(['liquid-dlc', 'immersion', 'hybrid'] as const) : pick(COOLING_KEYS),
      // Around the station, including well away from it, which is the case the
      // design-day guard exists to complain about.
      designDryBulbC: chance(0.05) ? 0 : climate.cooling04C + between(-12, 12),
      tcsSupplyTempC,
      tcsReturnTempC,
      fwsLiquidSupplyTempC,
      fwsLiquidReturnTempC,
      fwsAirSupplyTempC,
      fwsAirReturnTempC,
      itUtilisationPct: chance(0.002) ? 0 : between(10, 100),
      phases: intBetween(1, 8),
      phaseSpacingMonths: intBetween(0, 24),
      constructionMonths: intBetween(1, 48),
      capexCurve: pick(['even', 'sCurve'] as const),
      horizonYears: intBetween(1, 40),
    },
    cost: {
      ...blank.cost,
      shellUsdPerMw: chance(0.002) ? 0 : between(2e5, 6e6),
      electricalUsdPerMw: chance(0.002) ? 0 : between(3e5, 9e6),
      mechanicalUsdPerMw: chance(0.002) ? 0 : between(3e5, 9e6),
      fitOutUsdPerMw: chance(0.002) ? 0 : between(1e5, 4e6),
      landUsd: chance(0.15) ? 0 : between(0, 2e8),
      // Reaching past 40% and occasionally past 100%, which are the bands the
      // indirects check actually tests. Capped at 30 it passed every case.
      softCostPct: chance(0.05) ? between(40, 130) : between(0, 35),
      contingencyPct: chance(0.05) ? between(40, 130) : between(0, 35),
      // An open-book build-up that already carries financing cost. Left out of
      // the draw until v4, which meant the workbook charged interest during
      // construction on cases where the engine suppressed it and no parity run
      // ever compared the two. A UI switch nothing generates is a switch
      // nothing tests.
      capexIncludesFinancingCosts: chance(0.12),
    },
    energy: {
      ...blank.energy,
      tariffUsdPerKwh: chance(0.002) ? 0 : between(0.01, 0.6),
      gridIntensityKgPerKwh: chance(0.1) ? 0 : between(0, 1.2),
      carbonPriceUsdPerTon: chance(0.4) ? 0 : between(0, 300),
    },
    commercial: {
      ...blank.commercial,
      priceUsdPerKwMonth: chance(0.002) ? 0 : between(20, 500),
      priceEscalationPct: between(-2, 8),
      workingCapitalPctOfRevenue: between(0, 25),
      nonRecurringRevenueUsd: chance(0.6) ? 0 : between(0, 5e7),
      reservationRevenueUsdPerYear: chance(0.7) ? 0 : between(0, 2e7),
      targetOccupancyPct: chance(0.002) ? 0 : between(10, 100),
    },
    finance: {
      ...blank.finance,
      costOfEquityPct: between(6, 30),
      gearingPct: chance(0.02) ? 0 : between(0, 95),
      interestRatePct: between(0, 18),
      debtTenorYears: intBetween(1, 30),
      discountRatePct: between(0, 25),
      taxRatePct: between(0, 50),
      shellDepreciationYears: intBetween(1, 50),
      meDepreciationYears: intBetween(1, 40),
      arrangementFeePct: between(0, 3),
      commitmentFeePct: between(0, 2),
      dscrCovenant: between(1, 2),
      dsraMonthsOfDebtService: intBetween(0, 12),
    },
    /*
     * The covenant package, which was fixed on every case until now.
     *
     * `blankInputs` fills criteria from `defaultCriteria()`, so 3.2M cases ran against
     * one lock-up, one gearing ceiling and one leverage cap. Every threshold in the
     * set was tested at exactly one value, and nothing in the corpus could ever have
     * found a covenant read from the wrong field or judged in the wrong direction,
     * because the values that would expose it were never drawn.
     *
     * Drawn last so the sequence above is untouched: v4/seed n and v5/seed n are the
     * same case in every other respect, which makes any change in the campaign's
     * counts attributable to this block alone.
     *
     * Zero is drawn deliberately, at about one case in fifty per threshold. A
     * threshold of zero is how the model says "no covenant here", and `judge` returns
     * n/a for it — a branch nothing exercised before.
     */
    criteria: {
      ...blank.criteria,
      lockupDscr: chance(0.02) ? 0 : between(1, 2),
      minIcr: chance(0.02) ? 0 : between(1, 4),
      minLlcr: chance(0.02) ? 0 : between(1, 3),
      minPlcr: chance(0.02) ? 0 : between(1, 3),
      maxGearingPct: chance(0.02) ? 0 : between(20, 95),
      maxDebtToEbitda: chance(0.02) ? 0 : between(2, 15),
      minReserveTailYears: chance(0.02) ? 0 : intBetween(1, 10),
      maxWeightedAverageLifeYears: chance(0.02) ? 0 : between(3, 20),
      minEquityIrrPct: chance(0.02) ? 0 : between(5, 30),
      minDevelopmentYieldPct: chance(0.02) ? 0 : between(4, 20),
    },
  };

  /*
   * Cooling delivery capacity, drawn LAST and deliberately so.
   *
   * Drawn in place beside the loads it is derived from, these two `between` calls
   * shifted the pseudo-random stream and therefore every field generated after them —
   * so every seed produced a different case, a seed-pinned regression test for the
   * debt-sizing rounding defect lost the case it was pinned to, and a search-based test
   * stopped finding any case with a clear electrical verdict. Neither was a real
   * failure; both were the generator's population moving under them. Taking the draws
   * after everything else means existing seeds keep every field they had and only gain
   * these two.
   *
   * Drawn around each path's deployed share rather than from a fixed band, so cases
   * land on both sides of 100% total and on both sides of each path's own load:
   * undercoverage, exact coverage and heavy overlap are all reachable. Without that the
   * generator would only ever build halls to their load, the overlap factor would always
   * be 1, and neither the fuzz campaign nor the Excel parity harness — which draws its
   * cases from here — would exercise the feature at all. A generator that cannot reach a
   * regime is indistinguishable from an engine that handles it.
   */
  /*
   * The deployed HEAT shares, not the load shares.
   *
   * These seed the capacity percentages below, and capacity is a share of the hall's
   * cooling requirement — the heat each plant rejects. Seeding from the rack draws
   * generated halls whose air path was short of the liquid racks' own residual on every
   * single case, which would have put the whole population in the undercovered regime the
   * comment below is at pains to stay out of.
   */
  const deployedHeat = heatSplit(dlcLoadKw, airLoadKw, captureRateFor(inputs.technical));
  const deployedLiquidPct = totalKw > 0 ? (deployedHeat.liquidHeatKw / totalKw) * 100 : 0;
  const deployedAirPct = totalKw > 0 ? (deployedHeat.airHeatKw / totalKw) * 100 : 0;
  /*
   * Mostly at or above each path's deployed duty, with a deliberate minority below it.
   *
   * Drawn uniformly from half to nearly twice the deployed share, 16.6% of all generated
   * cases came out unable to cool their own hall — which the product refuses as
   * stop-level advice, so they were generated and discarded without ever being scored.
   * That took the refusal rate from 5.3% to 21.9% and would have cost every future
   * campaign about a sixth of its throughput for no measurement. The undercovered
   * regime is worth reaching, but it is the checks' and the advice's business, which
   * unit tests and the dead-branch audit's own explicit pushes cover directly.
   *
   * So the common case is a hall that covers itself, overlapped to varying degrees, and
   * a one-in-twenty tail goes short on each path.
   */
  const liquidMultiple = chance(0.05) ? between(0.5, 0.95) : between(1, 1.8);
  const airMultiple = chance(0.05) ? between(0.5, 0.95) : between(1, 4);
  inputs.technical.liquidCapacityPct = Math.round(deployedLiquidPct * liquidMultiple * 10) / 10;
  inputs.technical.airCapacityPct = Math.round(deployedAirPct * airMultiple * 10) / 10;

  /*
   * The delivery share of mechanical plant, drawn last for the same reason as the
   * capacities and for a sharper one besides.
   *
   * Every generated case had it at zero, inherited from the blank cost basis. Zero makes
   * the overlap uplift zero, so the fuzz campaign never priced an overlap and — worse —
   * the Excel parity harness, which takes its cases from here, never evaluated the uplift
   * term in the mechanical formula at all. That term could have been written wrongly and
   * parity would have passed on every case. A formula no case exercises is a formula
   * nobody has checked.
   *
   * Drawn across the whole plausible span including the ends: zero is a real answer
   * (nothing in the package is delivery) and so is a hundred (all of it is).
   */
  inputs.cost.mechanicalDeliverySharePct = Math.round(between(0, 100) * 10) / 10;

  /*
   * The air side, drawn last for the same reason as everything else down here.
   *
   * Without these every generated case would carry the blank values — a zero fan wall
   * duty, a zero UPS efficiency — and the air solver, the electrical room load and the
   * rejection duty that includes it would never be exercised by the campaign or by the
   * Excel parity harness that draws its cases from here. Drawn across plausible bands
   * rather than uniformly over everything, because a 1 kW fan wall is not a case anybody
   * needs the engine to survive, and the stop-level advice would refuse it anyway.
   */
  inputs.technical.fanWallUnitKw = Math.round(between(80, 400));
  inputs.technical.electricalRoomCrahKw = Math.round(between(20, 150));
  // Below 90% is a unit nobody would buy; 99.5 is the top of what eco-mode claims.
  inputs.technical.upsEfficiencyPct = Math.round(between(90, 99.5) * 10) / 10;
  inputs.technical.switchgearLossPct = Math.round(between(0.2, 3) * 100) / 100;
  inputs.technical.electricalRoomsOnCentralPlant = chance(0.75);

  /*
   * The exit, the terminal value and the lease term. Half the cases hold to the horizon
   * and half sell, in any year of it; a sold case prices on a multiple or on an entered
   * value; a lease is a rolling book or a term that may run out before the horizon,
   * which is the shape that turns the years after a sale into an empty building.
   */
  const horizon = inputs.technical.horizonYears;
  const exitYear = chance(0.5) ? 0 : intBetween(1, horizon);
  const entered = chance(0.25);
  inputs.finance = {
    ...inputs.finance,
    exitYear,
    terminalValueBasis: entered ? 'entered' : 'multiple',
    exitEbitdaMultiple: entered ? 0 : chance(0.05) ? 0 : between(4, 30),
    terminalValueUsd: entered ? between(0, 5e9) : 0,
    exitTaxRatePct: between(0, 50),
  };
  inputs.commercial = {
    ...inputs.commercial,
    leaseTermYears: chance(0.4) ? 0 : intBetween(1, horizon),
  };
  return { seed: `v${GENERATOR_VERSION}/${seed}`, inputs: withDerivedInputs(inputs) };
}
