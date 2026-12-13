import type { DeploymentResult } from './deployment.js';
import type { FlowBreakdown, ThermalResult } from './thermal.js';
import type { AirCoolingResult } from './airCooling.js';
// Type-only, so the cycle with coolingDelivery.ts (which needs TechnicalInputs from
// here) is erased at compile time rather than becoming a runtime import cycle.
import type { CoolingDelivery } from './coolingDelivery.js';
import type { ProcurementInputs } from '../procurement/types.js';
import type { BoqInputs, BoqResult } from '../boq/engine.js';
import type { ProgrammeSnapshot } from '../pmo/programme.js';

/** Input and output contracts for the data center project finance engine. */

export type RegionKey =
  // Arabian Gulf
  | 'abu-dhabi'
  | 'dubai'
  | 'riyadh'
  | 'jeddah'
  | 'dammam'
  | 'doha'
  | 'kuwait-city'
  | 'manama'
  | 'muscat'
  | 'salalah'
  // Africa
  | 'lagos'
  | 'abuja'
  | 'casablanca'
  | 'rabat'
  // Asia Pacific
  | 'kuala-lumpur'
  | 'johor-bahru'
  | 'singapore'
  | 'mumbai'
  // Europe and North America
  | 'dublin'
  | 'frankfurt'
  | 'northern-virginia';

/**
 * Electrical redundancy topology. Separate from the mechanical topology because
 * they are independent design decisions: a 2N electrical build with N+1 cooling
 * is an ordinary configuration, and forcing one choice on both misprices the
 * plant on either side.
 */
export type ElectricalRedundancyKey =
  | 'N'
  | 'N+1'
  | 'N+2'
  | 'block'
  | '6N/5'
  | '5N/4'
  | '4N/3'
  | '3N/2'
  | '2N'
  | '2N+1'
  | '2(N+1)';

/** Mechanical (heat rejection) redundancy topology. */
export type MechanicalRedundancyKey = 'N' | 'N+1' | 'N+2' | '3N/2' | '2N' | '2(N+1)';

/**
 * Liquid cooling technology. The air side carries no method: how air is
 * distributed — flooded room on peripheral handlers, containment, in-row — is a
 * design choice that does not change what this model computes, and the DLC and
 * air load split already says how much heat goes each way.
 */
export type CoolingKey = 'none' | 'liquid-dlc' | 'immersion' | 'hybrid';

/**
 * The technologies with a fixed profile in `reference.COOLING`. `hybrid` is not one:
 * its scalars are computed from the entered loads in `coolingProfile.ts`, and the
 * static table is keyed on this subset so that indexing it with a hybrid key does not
 * compile. The compiler finds every consumer, which is the point.
 */
export type StaticCoolingKey = Exclude<CoolingKey, 'hybrid'>;

/** Shape of the construction drawdown across the build months. */
export type CapexCurve = 'even' | 'sCurve';

/**
 * Where the discount rate comes from. `wacc` derives it from the capital
 * structure the case is already carrying; `entered` takes the number typed in,
 * which is what a committee-set hurdle is.
 */
export type DiscountBasis = 'wacc' | 'entered';

/**
 * What the cover ratios divide by.
 *
 * LLCR and PLCR are a present value of cash over debt outstanding, and lenders
 * do not all define "outstanding" the same way. The difference only shows in a
 * year the facility is still drawing, but in that year it is the difference
 * between a ratio and no ratio at all, so it is a term-sheet question rather
 * than an arithmetic one and belongs to the user.
 *
 * `atPeriodStart` is the market default: the balance brought forward, which is
 * last year's close. LLCR is an operating-period covenant, first tested at the
 * first repayment date, so during construction the balance brought forward is
 * zero, the ratio is undefined, and the model reports nothing rather than
 * inventing cover.
 *
 * `includingDrawdown` adds the year's own drawdown, which produces a ratio in
 * the drawdown year against the facility as drawn. Some term sheets test cover
 * from financial close on that basis.
 */
export type CoverDenominator = 'atPeriodStart' | 'includingDrawdown';

/** Whether recharged energy is shown as agency (net) or as principal (gross). */
export type EnergyRechargeBasis = 'net' | 'gross';

/**
 * Which hydraulic restriction band a component sits in. The three named bands
 * are scaled from the selected platform's rack power, since flow scales with the
 * heat carried; `custom` hands the field back to the user for a vendor figure,
 * which is always the better number when you have it.
 */
export type PressureBand = 'low' | 'typical' | 'high' | 'custom';

export interface TechnicalInputs {
  projectName: string;
  region: RegionKey;
  /**
   * Critical IT load at full build-out, MW. Derived from the DLC and air totals
   * below rather than entered: you specify the kit, the load follows.
   */
  itLoadMw: number;
  /**
   * Heat rejected to the liquid loop, kW.
   *
   * This doc used to read "IT load on direct-to-chip liquid racks", which is a different
   * quantity, and the difference is a live defect rather than a wording problem. What the
   * field actually holds depends on how it was filled:
   *
   *   - `sizeFromPlatform` writes `rackLoadKw * heatToLiquidPct / 100` — the liquid HEAT,
   *     with the rack's air residual moved into `airLoadKw` beside the support racks.
   *   - A figure entered by hand, or by the agent's interview, is whatever the person meant,
   *     and most people mean the load ON those racks.
   *
   * KNOWN DISCREPANCY, measured, not yet resolved. `resolveDeployment` counts racks as
   * `ceil(dlcLoadKw / dlcRackKw)`, and `dlcRackKw` is the rack's FULL power. Divide a
   * liquid heat by a full rack power and the rack count comes out short by exactly the
   * capture rate: a GB200 hall sized to 20 MW has 167 compute racks and the deployment
   * counts 142, a 15% shortfall that carries into `whiteSpaceSqm` and therefore into
   * floor area and cost. `averageRackKw` is overstated by the same error.
   *
   * The thermal path is NOT affected: `liquidHeatSharePct` wants a heat share and gets
   * one, so the PUE split is right. It is the rack count and the white space that are
   * wrong, and only on cases sized from a platform.
   *
   * Fixing it means choosing which quantity this field holds and deriving the other,
   * which moves the rack count, the white space and the capex of every platform-sized
   * case — so it is a decision for whoever owns the numbers, not a tidy-up.
   */
  dlcLoadKw: number;
  /** Density of those liquid racks, kW per rack — the rack's FULL power, not its liquid share. */
  dlcRackKw: number;
  /**
   * Heat rejected to air, kW.
   *
   * Network, storage and management racks, plus — when `sizeFromPlatform` filled it — the
   * air residual of the liquid racks themselves. The two are summed here and cannot be
   * told apart afterwards, which is why the agent now says out loud which convention a split
   * he wrote was using.
   */
  airLoadKw: number;
  /** Density of those air racks, kW per rack. */
  airRackKw: number;
  /**
   * Liquid cooling *delivery* capacity installed, as a % of the total IT cooling
   * requirement.
   *
   * This is not the load split. The loads above say what the hall is cooling today;
   * this says what the liquid delivery path is built to carry. A hyperscaler taking
   * a hall it will fill with liquid-cooled racks over several years wants both paths
   * built beyond their current duty, so it can ramp liquid up and air down without
   * returning to site — which means this and `airCapacityPct` may sum to more than
   * 100%. The overlap is real plant, really paid for, and stranded by design.
   *
   * Entered, not derived. Only the client's deployment roadmap sets it, and the model
   * has no way to infer it. A check tests that the two together cover the hall.
   *
   * Owner rule (2026-10-18). The IT load is the 100% every cooling system caters for.
   * Heat rejection — chillers with free cooling on a hybrid or liquid-cooled facility,
   * without it on a strictly air-cooled one — carries the full IT load plus the
   * electrical rooms through the CRAHs, whatever these two say. The overlap between
   * them is delivery plant inside the halls that lets the operator ramp liquid up and air
   * down by hand: liquid runs between (100 − air share) and its own share, air likewise,
   * and at all times liquid delivered + air delivered = the IT load. Stored here as a
   * share of HEAT; shown and spoken as the share of LOAD a person states, through
   * `loadSharesFromHeatCapacity`.
   */
  liquidCapacityPct: number;
  /**
   * Air cooling delivery capacity installed, as a % of the total IT cooling
   * requirement. The companion to `liquidCapacityPct`; see that field.
   */
  airCapacityPct: number;
  /**
   * Sensible capacity of one data hall fan wall unit, kW.
   *
   * Fan wall arrays rather than perimeter handlers, because that is what a hall of this
   * scale is built with: a wall of units against the containment, sized as a bank with a
   * redundant unit each side. The figure a reviewer checks is the unit duty, since it
   * sets how many of them the hall carries.
   */
  fanWallUnitKw: number;
  /**
   * Sensible capacity of one electrical room CRAH, kW.
   *
   * Separate plant from the hall's, against a separate load. These serve the UPS and
   * switchgear rooms, where the heat is conversion and distribution loss rather than IT
   * load, and they are much smaller units than a fan wall.
   */
  electricalRoomCrahKw: number;
  /**
   * UPS conversion efficiency at the design load, %.
   *
   * Drives the UPS room heat, which is `IT x (1/efficiency - 1)` — the loss as a share of
   * throughput, not of input. It is entered because it is a procurement outcome: the
   * difference between a 94% and a 97% unit is a third of the UPS room's cooling.
   */
  upsEfficiencyPct: number;
  /**
   * Transformer, switchgear and distribution losses, % of facility load.
   *
   * Taken on the facility load rather than the IT load, because the switchgear carries
   * everything the site draws including the mechanical plant.
   */
  switchgearLossPct: number;
  /**
   * True when the electrical room CRAHs are served by the central chilled water plant.
   *
   * It decides whether the electrical room heat joins the central rejection duty or is
   * rejected by dedicated DX. Both are built; which one a scheme uses changes the chiller
   * duty by the whole of the electrical losses, so the model asks rather than assumes.
   */
  electricalRoomsOnCentralPlant: boolean;
  /** Platform the split was sized from, if any. */
  platformId: string;
  /*
   * There is no `pue` input, and no `energyBasis` switch. Both were deleted.
   *
   * PUE is now derived, once, from the cooling configuration and the site's climate:
   * `architecture.thermal.indicativePue`, surfaced as `ModelResults.effectivePue`.
   *
   * What was here was an entered annual PUE plus a switch choosing whether the model used
   * it or the derived figure, defaulting to `entered`. So an assumption sized the
   * switchgear and priced the power, while the number computed from the loop temperatures
   * and the design day sat beside it on screen labelled "not an assumption" and drove
   * nothing at all. The two could differ by any amount and routinely did — a case showing
   * 1.28 entered against 1.418 derived was pricing 11% less power than its own loops
   * implied. Two numbers for one quantity, and the inert one was the one that sounded
   * authoritative.
   *
   * A target PUE belongs in a lease or a commitment, not in the inputs: it cannot be
   * both a thing the model is told and a thing the model works out.
   */
  /**
   * Uptime tier the facility is being designed to, 1 to 4. Zero means no target
   * is set. This is a requirement the client states, not something the model
   * derives: the redundancy choices below are how it is met, and a check tests
   * whether they actually meet it.
   */
  targetTierLevel: 0 | 1 | 2 | 3 | 4;
  /** Redundancy on UPS, generation and electrical distribution. */
  electricalRedundancy: ElectricalRedundancyKey;
  /** Redundancy on chillers, pumps and heat rejection. */
  mechanicalRedundancy: MechanicalRedundancyKey;

  coolingType: CoolingKey;

  /**
   * Design ambient dry-bulb, degC. Drives free-cooling hours, so it is entered
   * for the actual site rather than taken from a regional figure.
   */
  designDryBulbC: number;
  /** TCS supply to the cold plates, degC. */
  tcsSupplyTempC: number;
  /** TCS return from the cold plates, degC. */
  tcsReturnTempC: number;
  /** FWS supply into the CDU heat exchanger, degC. */
  fwsLiquidSupplyTempC: number;
  /** FWS return from the CDU heat exchanger, degC. */
  fwsLiquidReturnTempC: number;
  /** FWS supply into the CRAHs on the air side, degC. */
  fwsAirSupplyTempC: number;
  /** FWS return from the CRAHs, degC. */
  fwsAirReturnTempC: number;
  /**
   * Hydraulic restriction around the technology cooling loop, in kPa. Together
   * these are the head the TCS pumps have to develop, and pump power is flow
   * times head — so they are what turns a temperature specification into an
   * energy number. Before they existed the pump term was a flat 1.5% allowance
   * that no input could move.
   *
   * Each carries a band and a figure. The band scales a typical value from the
   * selected platform's rack power; `custom` uses the figure entered, which is
   * what a vendor's pressure-drop curve should always override to.
   */
  rackPressureBand: PressureBand;
  /** Across the cold plates and the rack manifold, secondary side, kPa. */
  rackPressureDropKpa: number;
  cduPressureBand: PressureBand;
  /** Across the CDU heat exchanger on the secondary side, kPa. */
  cduPressureDropKpa: number;
  tcsLoopPressureBand: PressureBand;
  /** Distribution piping, valves, strainers and fittings in the TCS loop, kPa. */
  tcsLoopPressureDropKpa: number;
  /** Wire-to-water efficiency of the TCS pump set — pump, motor and drive, %. */
  pumpEfficiencyPct: number;
  /**
   * Nominal duty of one CDU, kW. Sets how many units the liquid load needs and
   * therefore the flow each has to pass — which is the figure a CDU is actually
   * selected against, more than its kW rating.
   */
  cduCapacityKw: number;
  /** Average IT draw as a share of contracted capacity, %. */
  itUtilisationPct: number;
  /** Number of delivery phases the IT load is split across. */
  phases: number;
  /** Months between the start of consecutive phases. */
  phaseSpacingMonths: number;
  /** Months from notice-to-proceed to COD for a single phase. */
  constructionMonths: number;
  /**
   * How the construction spend is distributed across those months.
   *
   * `even` divides the works equally. `sCurve` follows the shape a contractor's
   * valuation profile actually takes — slow while the site is being enabled,
   * peaking through structure and MEP install, tailing off into commissioning.
   * The totals are identical; what differs is when the money leaves, which moves
   * interest during construction and the equity drawdown timing, and therefore
   * the return.
   */
  capexCurve: CapexCurve;
  /** Modelling horizon in years from contract closing. */
  horizonYears: number;
  /**
   * Contract closing, ISO `YYYY-MM-DD`. Month zero of the model. Carried so the
   * cash flows can be dated for XIRR, which weights each flow by its actual day
   * count rather than assuming twelve equal months.
   */
  startDate: string;
}

export interface CostInputs {
  /** USD per MW of critical IT load. */
  shellUsdPerMw: number | null;
  electricalUsdPerMw: number | null;
  mechanicalUsdPerMw: number | null;
  fitOutUsdPerMw: number | null;
  /** Land acquisition, USD total, spent at contract closing. */
  landUsd: number;
  /** Design, PM, legal and owner's cost, % of direct cost. */
  softCostPct: number;
  /** Contingency, % of direct + soft cost. */
  contingencyPct: number;
  /** Regional cost multiplier applied to all direct cost. */
  regionalCostIndex: number;
  /**
   * Where the direct cost comes from.
   *
   * `rates` is the four figures per MW below, and stays the default and always available:
   * before there are drawings to measure, a benchmark rate is a more honest instrument
   * than a bill of quantities with forty guessed rates in it. `boq` takes the direct cost
   * from the priced bill on the BOQ stage instead.
   *
   * The model will not switch to `boq` behind a partially priced bill. A bill divided by
   * the load gives a figure that reads exactly like a cost per MW and understates it by
   * however much is unpriced — so an incomplete bill leaves the case on its rates and the
   * rubric says why.
   */
  costBasis: 'rates' | 'boq';
  /**
   * Share of the mechanical rate that is cooling delivery rather than heat rejection, %.
   *
   * Delivery is what a cooling capacity overlap buys more of — CDUs, CRAHs, secondary
   * pumps, in-hall pipework. Heat rejection and the primary side are not: they are struck
   * on the IT load however the delivery capacity is split, so they do not scale with the
   * overlap. This is the proportion the overlap uplift is charged against, and at 160%
   * delivery capacity it is the difference between a 27% mechanical uplift and a 13% one.
   *
   * It is an input rather than a constant because the real split is a property of the
   * project, not of the industry: an air-heavy hall on packaged DX has almost no primary
   * side to speak of, and a liquid-heavy hall on towers and a central plant has a great
   * deal. One global figure would be wrong in a different direction on each. The place
   * the answer exists is the project's own mechanical bill of quantities, where the
   * delivery and rejection packages are priced separately — so this field is where that
   * figure goes, and the default is a labelled estimate until it is replaced.
   */
  mechanicalDeliverySharePct: number;
  /**
   * True when the entered cost rates already carry financing costs, as an
   * open-book capex build-up usually does. The model then stops adding interest
   * during construction on top, which would otherwise count it twice.
   */
  capexIncludesFinancingCosts: boolean;
}

/**
 * How the contracted rate is arrived at. `price` takes the rate directly;
 * `yield` takes a target yield on cost and solves the rate that delivers it,
 * which is how a development is usually underwritten — the return is the
 * requirement and the rent is the answer.
 */
export type PricingMode = 'price' | 'yield';

export interface CommercialInputs {
  pricingMode: PricingMode;
  /** Target stabilised EBITDA over total funded cost, %. Used when mode is `yield`. */
  targetYieldOnCostPct: number;
  /** Contracted colocation price, USD per kW of IT capacity per month. */
  priceUsdPerKwMonth: number | null;
  /**
   * One-off revenue recognised at the final COD — fit-out delivery, connection
   * or mobilisation charges. Entered, never derived.
   */
  nonRecurringRevenueUsd: number;
  /**
   * Capacity reservation fee earned each year between contract closing and the
   * final COD, while the tenant holds the capacity but cannot occupy it.
   */
  reservationRevenueUsdPerYear: number;
  /**
   * Working capital carried as a share of revenue. The model charges the
   * year-on-year *increase* as a cash outflow below EBITDA — a growing book ties
   * up cash even when earnings look flat.
   */
  workingCapitalPctOfRevenue: number;
  /** Annual contractual escalation, %. */
  priceEscalationPct: number;
  /** Stabilised occupancy of delivered capacity, %. */
  targetOccupancyPct: number;
  /**
   * What the lease-up months represent.
   *
   * `rentFree` — the tenant commits to the whole capacity at handover and the
   * first months are conceded rent-free. Capacity is delivered in full from COD;
   * only the billing is deferred. This is the shape of a single-tenant deal where
   * free months are given instead of discounting the headline rate.
   *
   * `absorption` — the hall fills progressively as tenants are signed, which is
   * what a multi-tenant colocation book actually does.
   *
   * The difference is large: under absorption the model delivers almost nothing
   * in month one, under rentFree it delivers everything and bills none of it.
   */
  leaseUpMode: 'rentFree' | 'absorption';
  /** Months from phase COD to stabilised occupancy, or of conceded free rent. */
  leaseUpMonths: number;
  /**
   * Contracted lease term in years, running from each phase's COD. Capacity rolls
   * off at expiry and contracted revenue stops. Zero means a rolling
   * multi-tenant book with no fixed expiry, which runs to the horizon.
   */
  leaseTermYears: number;
  /** Annual churn assumed permanently unlet, %. */
  churnPct: number;
  /** Share of energy cost recharged to tenants, %. */
  powerPassThroughPct: number;
  /**
   * How the recharged energy is presented.
   *
   * `net` treats the recharge as agency: the landlord collects the utility's
   * charge and hands it on, so the recovered part appears in neither revenue nor
   * operating cost and only the unrecovered share is borne. `gross` books the
   * full recharge as revenue and the full energy bill as cost, which is the
   * principal treatment.
   *
   * EBITDA is identical either way — it is a presentation choice, not an
   * economic one. What moves is the revenue base, and therefore the margin: a
   * recharge rebilled at cost is a quarter of a typical top line earning
   * nothing, and grossing it up drags the reported margin down by around twenty
   * points against a peer who nets it.
   */
  energyRecharge: EnergyRechargeBasis;
}

export interface EnergyInputs {
  /**
   * All-in delivered power tariff, USD per kWh. `null` when nobody has entered one.
   *
   * Nullable because it was not, and zero was doing double duty as the sentinel for
   * "unset" — so an unpriced case reported an energy cost of $0, which is not a
   * measurement of anything. It reached the screen, the agent, and worst of all the
   * exported workbook, where a numeric 0.000 in a tariff cell is indistinguishable from a
   * measured zero the moment the file leaves this process.
   *
   * `null` and `0` are now different claims, and both are legitimate. Null is an absence.
   * Zero is somebody saying power is free, which a captive generation case could genuinely
   * be, and which `adviseInputs` still stops on because it overstates EBITDA by the
   * largest operating line in the model.
   *
   * This is the same defect as the design day being carried twice and as the UPS clamp
   * that produced 990,000 kW: a value standing in for an unanswered question.
   */
  tariffUsdPerKwh: number | null;
  tariffEscalationPct: number;
  /** Grid carbon intensity, kg CO2e per kWh. */
  gridIntensityKgPerKwh: number;
  /** Carbon price applied to scope 2 emissions, USD per tonne. */
  carbonPriceUsdPerTon: number;
  /** Water cost, USD per MW of IT load per year. */
  waterUsdPerMwYear: number;
}

export interface OpexInputs {
  /**
   * Site operations staff — the shift team that runs the hall, USD per MW of IT
   * load per year. Security and hard-services FM are their own lines below, so
   * this one is the operations headcount alone.
   */
  fixedOpexUsdPerMwYear: number;
  /**
   * Hard-services facilities management: the maintenance contract that holds
   * the M&E plant, USD per MW of IT load per year. Distinct from planned
   * maintenance, which buys the parts; this buys the people and the contract.
   */
  facilitiesManagementUsdPerMwYear: number;
  /** Manned guarding, access control and monitoring, USD per MW of IT load per year. */
  securityUsdPerMwYear: number;
  /**
   * Site staff over and above the per-MW operations team — a client-facing
   * engineer, a resident QA, whatever the contract obliges. USD per year, flat,
   * charged from the first delivered capacity.
   */
  additionalSiteStaffUsdPerYear: number;
  /**
   * Ground rent on a leased site, USD per year. Charged from year one rather
   * than from COD: a ground lease runs from possession, and the years before
   * revenue are exactly when it hurts. Zero on a freehold site, where the
   * acquisition sits in capex as `landUsd` instead.
   */
  landLeaseUsdPerYear: number;
  /**
   * Asset or platform management fee, % of earned revenue. Charged on the same
   * base as corporate overhead — never on recovered energy, which nobody earns
   * a fee for collecting.
   */
  managementFeePctOfRevenue: number;
  /** Planned maintenance, % of deployed capex per year. */
  maintenancePctOfCapex: number;
  /** Insurance, % of deployed capex per year. */
  insurancePctOfCapex: number;
  /** Corporate overhead recharge, % of revenue. */
  sgaPctOfRevenue: number;
  /**
   * Sustaining capex, % of deployed capex per year.
   *
   * Struck on the asset, not on revenue. Replacing a chiller compressor costs
   * what it costs whether the hall is half let or full, and a revenue base made
   * the reinvestment line collapse in exactly the lease-up years when the plant
   * is new and the spend is genuinely low — right answer, wrong reason. It also
   * made the charge move with a presentation choice on the energy recharge.
   */
  sustainingCapexPctOfCapex: number;
  opexEscalationPct: number;
}

export interface FinanceInputs {
  /** Debt share of total funded cost, %. */
  gearingPct: number;
  interestRatePct: number;
  debtTenorYears: number;
  /** Arrangement fee on committed debt, %. Capitalised into funded cost. */
  arrangementFeePct: number;
  /** Commitment fee on the undrawn facility during construction, %/yr. */
  commitmentFeePct: number;
  /**
   * Years between refinancings. A mini-perm is drawn on a short tenor and
   * refinanced until the amortisation profile runs out; 0 means the facility is
   * never refinanced and runs to its tenor.
   */
  refinancingTenorYears: number;
  /** Fee on the balance outstanding at each refinancing, %. */
  refinancingFeePct: number;
  /** Minimum DSCR the lender requires. */
  dscrCovenant: number;
  /**
   * Debt service reserve account, expressed as months of forward-looking debt
   * service. 6 and 12 are the usual asks; 0 means the facility carries no
   * reserve, which is a real structure rather than a missing input.
   *
   * The account is filled out of operating cash before equity sees anything, so
   * the first revenue a project earns goes to the lender's reserve. It is drawn
   * when cash cannot cover debt service and released as the target falls away
   * with the amortising balance.
   */
  dsraMonthsOfDebtService: number;
  /**
   * Whether a DSCR below the lock-up level (criteria.lockupDscr) traps that
   * year's distribution. Lenders write a lock-up into every project financing:
   * it is not a default, it stops cash reaching equity until cover recovers.
   * Off, the lock-up is only reported, and equity is paid as if it were not
   * there — which overstates the equity return of any case that dips below it.
   */
  distributionLockup: boolean;
  taxRatePct: number;
  /** Straight-line life for shell and land improvements, years. */
  shellDepreciationYears: number;
  /** Straight-line life for M&E and fit-out, years. */
  meDepreciationYears: number;
  /**
   * Which rate discounts the project cash flow. The NPV and both levelised
   * measures run on unlevered cash, and unlevered cash is properly discounted at
   * a WACC — so this defaults to deriving it rather than asking for it.
   */
  discountRateBasis: DiscountBasis;
  /**
   * What LLCR and PLCR divide by. See `CoverDenominator`.
   *
   * Exists because the engine used to hold two answers at once: `openingDebt`
   * documented itself as last year's close and then special-cased the first year
   * to add that year's drawdown back, so one quantity had two definitions and the
   * workbook formula agreed with neither consistently. Making it an input settles
   * that by asking rather than by choosing.
   */
  coverDenominator: CoverDenominator;
  /**
   * Cost of equity, %. The only term of the WACC the model cannot already see:
   * gearing, the cost of debt and the tax rate are all inputs in their own right.
   */
  costOfEquityPct: number;
  /** Discount rate used when the basis is `entered`, %. */
  discountRatePct: number;
  /**
   * Exit year, counted in years from the first phase going live: the start of the first
   * lease, never contract closing (owner, 2026-10-16). The terminal value is taken at the
   * end of that lease year, placed in model years by `exitModelYear` (exit.ts). 0 is a
   * hold: no exit and no terminal value within the horizon.
   */
  exitYear: number;
  /**
   * Where the terminal value comes from.
   *
   * `multiple` applies the exit multiple below to the exit year's EBITDA, which
   * is how a sale is usually underwritten before there is a bid. `entered` takes
   * the figure as given — a valuation, a signed offer, a price a board has
   * already agreed — and the multiple that implies is reported back rather than
   * assumed.
   */
  terminalValueBasis: TerminalValueBasis;
  /** Exit value as a multiple of that year's EBITDA. Used when the basis is `multiple`. */
  exitEbitdaMultiple: number;
  /** Exit enterprise value in USD, before exit tax. Used when the basis is `entered`. */
  terminalValueUsd: number;
  /** Tax applied to exit proceeds, %. */
  exitTaxRatePct: number;
  /**
   * Preferred return the capital earns before any promote is paid, %/yr.
   *
   * The hurdle in the partnership agreement. Gross returns are not what the
   * capital receives, and a case underwritten on the gross number is a case
   * whose sponsor has not read their own terms.
   */
  preferredReturnPct: number;
  /** Carried interest above the preferred return, % of the profit. */
  carriedInterestPct: number;
}

/** How the terminal value is arrived at. */
export type TerminalValueBasis = 'multiple' | 'entered';

/**
 * The thresholds a financing is judged against.
 *
 * Policy, not assumption. Nothing here changes a single cash flow — each one
 * only decides whether a ratio the model already computed is acceptable. They
 * live apart from the facility terms for that reason: the interest rate makes
 * the numbers, these decide what the numbers have to be.
 *
 * The DSCR covenant is the one exception and it stays with the debt package,
 * because it is a term of the facility rather than a view about it.
 */
export interface CriteriaInputs {
  /** Cover below which distributions are trapped rather than paid out. */
  lockupDscr: number;
  /** Floor on cash available for debt service over interest alone. */
  minIcr: number;
  /** Floor on the present value of cash to loan maturity over debt outstanding. */
  minLlcr: number;
  /** Floor on the present value of cash to project end over debt outstanding. */
  minPlcr: number;
  /** Ceiling on debt drawn as a share of total funded cost, %. */
  maxGearingPct: number;
  /** Ceiling on peak gross debt over stabilised contracted EBITDA. */
  maxDebtToEbitda: number;
  /** Floor on the years the project runs on after the debt is repaid. */
  minReserveTailYears: number;
  /** Ceiling on the principal-weighted average life of the facility, years. */
  maxWeightedAverageLifeYears: number;
  /** Floor on the levered return, %. */
  minEquityIrrPct: number;
  /** Floor on stabilised EBITDA over funded cost, %. */
  minDevelopmentYieldPct: number;
}

export interface ModelInputs {
  technical: TechnicalInputs;
  cost: CostInputs;
  commercial: CommercialInputs;
  energy: EnergyInputs;
  opex: OpexInputs;
  finance: FinanceInputs;
  /** Thresholds the financing is tested against. Policy, not assumption. */
  criteria: CriteriaInputs;
  /**
   * The BOQ and its vendors. Part of the case rather than a separate document,
   * so it saves, shares and travels with the model that has to pay for it.
   */
  procurement: ProcurementInputs;
  /**
   * The bill of quantities, priced per project.
   *
   * Separate from `cost` because it is a separate instrument on a separate rubric, and
   * separate from `procurement` because that module buys packages against a programme
   * while this one measures and prices the works. They share a discipline vocabulary and
   * nothing else.
   */
  boq: BoqInputs;
  /**
   * A delivery programme imported from P6, or null when none has been loaded.
   *
   * Not an assumption — nobody types it — but it belongs to the case: it moves
   * every phase date and therefore every order-by date in procurement, and a
   * model shared without it would be controlled against a different programme
   * than the one its author was reading.
   */
  programme: ProgrammeSnapshot | null;
  /**
   * Which of the documents a greenfield case rests on have been provided.
   *
   * The registry of documents — which settles which field — is `src/agent/documents.ts`;
   * this is only what has happened to each on this case. A provided document is a
   * document somebody has, not a figure anybody has read: extraction, when it exists,
   * moves the status on and writes the field with a citation. Until then the fields it
   * settles keep their labelled estimates.
   */
  documents: DocumentsSection;
  /**
   * Where each input on this case came from, field by field — the per-case record the
   * reference register cannot keep. Every write path records into it; a field with no
   * entry is unrecorded, which the grid shows as its own state.
   */
  ledger: LedgerSection;
}

export interface ProvidedDocument {
  /** The file or reference as the person named it. */
  name: string;
  /** ISO timestamp of when it was marked provided. */
  at: string;
  /** Where extraction has got to. Absent means merely provided. */
  status?: 'provided' | 'extracted' | 'confirmed';
  note?: string;
}

export interface DocumentsSection {
  /** Keyed by document kind id from the registry. */
  provided: Record<string, ProvidedDocument>;
}

/** Who wrote a field on a case. */
export type LedgerAgent = 'populate' | 'extract' | 'dictated' | 'hand' | 'reference' | 'knowledge';

/**
 * Where one input on a case came from. See `ledger.ts` for why a case needs this beside
 * the reference register. Carries no figure: the value is on the input.
 */
export interface LedgerEntry {
  basis: 'published' | 'derived' | 'estimated';
  /** What it rests on, precisely enough to check: a publication, a derivation, a document and quote, or "entered by hand". */
  source: string;
  agent: LedgerAgent;
  /** ISO time of the write. */
  at: string;
  /** The document kind id, when a document was read for it. */
  document?: string;
  page?: number;
  quote?: string;
}

export interface LedgerSection {
  /** Keyed by dotted path, e.g. `energy.tariffUsdPerKwh`. A path with no entry is unrecorded. */
  entries: Record<string, LedgerEntry>;
}

export interface Architecture {
  facilityLoadMw: number;
  /** Installed electrical plant as a multiple of the load it serves. */
  electricalRedundancyFactor: number;
  /** Installed cooling plant as a multiple of the heat it rejects. */
  mechanicalRedundancyFactor: number;
  upsCapacityMw: number;
  gensetCapacityMw: number;
  transformerCapacityMva: number;
  /**
   * Heat to reject at full IT load.
   *
   * Struck on the IT load and never on the delivery capacity, however much overlap
   * the delivery paths carry: the heat leaving the building does not care which loop
   * brought it to the plant room.
   *
   * Null when the electrical rooms sit on the central plant and their heat is unknown,
   * because an unanswered UPS efficiency or switchgear loss makes the duty unknowable
   * rather than zero. Nothing downstream may treat that null as a quantity: the chiller
   * line is then unpriced, not free.
   */
  coolingLoadTons: number | null;
  /** Cooling plant actually installed, after mechanical redundancy. Null if the duty is. */
  installedCoolingTons: number | null;
  /**
   * Delivery capacity on each cooling path against the duty the hall needs.
   *
   * Separate from the loads because the two are different quantities on any hall
   * built for a liquid ramp: the loads say what is being cooled now, this says what
   * the plant is built to carry.
   */
  coolingDelivery: CoolingDelivery;
  /** Loop thermodynamics: flows, chiller COPs, free cooling and implied PUE. */
  thermal: ThermalResult;
  /** TCS flow split per kW, per rack and per CDU. */
  flows: FlowBreakdown;
  /** Rack split by cooling method. */
  deployment: DeploymentResult;
  /**
   * The air side: fan walls for the data hall and CRAHs for the electrical rooms.
   *
   * Replaces a single `airHandling` bank sized to the air IT load. That modelled one
   * system where there are two, against one load where there are two: the electrical
   * rooms reject conversion and distribution losses, which are not IT load and which no
   * amount of liquid cooling removes.
   */
  airCooling: AirCoolingResult;
  rackCount: number;
  whiteSpaceSqm: number;
  grossBuildingSqm: number;
  powerDensityKwPerSqm: number;
  wueLitresPerKwh: number;
  waterM3PerYear: number;
  annualEnergyMwh: number;
  annualCo2Tonnes: number;
  tierEquivalent: string;
  finalCodMonth: number;
}

export interface CapexBreakdown {
  land: number;
  shell: number;
  electrical: number;
  mechanical: number;
  fitOut: number;
  directTotal: number;
  softCost: number;
  contingency: number;
  interestDuringConstruction: number;
  arrangementFee: number;
  /**
   * Average years a construction dollar is outstanding before the final COD,
   * weighted on the monthly drawdown profile. Exposed rather than left inside
   * `buildCapex` because the workbook prints it as the row the IDC formula
   * reads, and it used to re-derive it with a second implementation that
   * assumed a flat curve and did not clamp land to the base cost.
   */
  avgOutstandingYears: number;
  /**
   * Financing cost added per dollar of funded cost through the IDC circle. At
   * one the structure does not close and the funding denominator is floored;
   * `capex-financing-closes` reports that.
   */
  financingLoopGain: number;
  /**
   * Whether the bill of quantities, rather than the per-MW rates, produced this cost.
   *
   * Carried here because it is decided here and needed elsewhere. It is stricter than the
   * chosen basis: a case set to `boq` whose bill is incomplete or unpriced falls back to
   * the rates, so this is the only honest answer to "which instrument is the cost actually
   * standing on". `unpricedLines` reads it to decide whether an absent rate matters, and
   * recomputing the test there would have been a second copy of a decision that has only
   * one right answer.
   */
  costFromBill: boolean;
  /**
   * The part of the funded cost that is actually plant: direct cost, soft cost
   * and contingency. Land, interest during construction and the arrangement fee
   * are excluded — you do not maintain capitalised interest, and land is not
   * serviced like equipment. This is the base for maintenance and insurance.
   */
  maintainableBase: number;
  total: number;
  usdPerMwIt: number;
  usdPerKwIt: number;
}

export interface PeriodResult {
  year: number;
  onlineMw: number;
  /** Capacity committed and delivered, whether or not it is being invoiced. */
  contractedMw: number;
  /** Capacity actually being invoiced — below contracted during free rent. */
  billedMw: number;
  occupancyPct: number;
  capex: number;
  cumulativeCapex: number;
  energyMwh: number;
  coloRevenue: number;
  nonRecurringRevenue: number;
  reservationRevenue: number;
  /** Energy billed on to tenants, whether or not it is shown in revenue. */
  passThroughRevenue: number;
  revenue: number;
  /**
   * Energy charged to the P&L, and the figure inside `opexTotal`. Under a net
   * basis this is only the unrecovered share; under gross it is the whole bill.
   */
  energyCost: number;
  /** The whole energy bill for the period, whatever the presentation. */
  energyCostGross: number;
  /**
   * The share of the energy bill the recharge does not recover, so the part the
   * project genuinely bears. Basis-independent, which is what makes it safe for
   * the levelised cost to read.
   */
  energyCostRetained: number;
  fixedOpex: number;
  /** Hard-services FM contract. */
  facilitiesManagement: number;
  security: number;
  /** Flat site staff plus ground rent — the two lines that do not scale per MW. */
  additionalSiteStaff: number;
  landLease: number;
  managementFee: number;
  maintenance: number;
  insurance: number;
  water: number;
  carbonCost: number;
  sga: number;
  opexTotal: number;
  ebitda: number;
  ebitdaMarginPct: number;
  /** Cash absorbed by the year-on-year rise in working capital. */
  workingCapitalOutflow: number;
  /** Commitment and refinancing fees paid in cash this year. */
  financingFees: number;
  depreciation: number;
  debtDrawn: number;
  debtBalance: number;
  interest: number;
  principal: number;
  debtService: number;
  ebt: number;
  tax: number;
  sustainingCapex: number;
  cfads: number;
  dscr: number | null;
  /** Debt service reserve required at the close of the period. */
  dsraTarget: number;
  /** Cash held in the reserve at the close of the period. */
  dsraBalance: number;
  /**
   * Cash trapped in the reserve this period, net. Positive is a deposit that
   * equity does not receive; negative is a release or a draw that equity does.
   */
  dsraMovement: number;
  /** Drawn from the reserve to cover a debt service the period could not. */
  dsraDrawn: number;
  /**
   * Distribution trapped by the lock-up this period, net: positive is cash held
   * back from equity, negative is trapped cash released to it.
   */
  lockupMovement: number;
  /** Cash held under the lock-up at the end of the period. */
  lockupBalance: number;
  equityInjection: number;
  equityCashFlow: number;
  projectCashFlow: number;
}

/**
 * One month of cash, dated. The annual periods remain the reporting grain — this
 * series exists so the return can be struck on the timing the cash actually has.
 * Every annual total is preserved exactly: a month is a placement of an annual
 * figure, never a different figure.
 */
export interface MonthlyFlow {
  /** Months since contract closing, 0-based. */
  month: number;
  /** ISO `YYYY-MM-DD` for the last day of that month. */
  date: string;
  capex: number;
  debtDrawn: number;
  revenue: number;
  opex: number;
  tax: number;
  sustainingCapex: number;
  workingCapitalOutflow: number;
  debtService: number;
  financingFees: number;
  /** Cash trapped in (positive) or returned from (negative) the debt reserve. */
  dsraMovement: number;
  /** Distribution held back (positive) or released (negative) by the lock-up. */
  lockupMovement: number;
  /** Equity's cash in that month, before any exit proceeds. */
  equityCashFlow: number;
  /** The project's cash in that month, unlevered, before any exit proceeds. */
  projectCashFlow: number;
  /**
   * This month's share of its year for each allocation driver — what `allocate`
   * placed it on. Published so the workbook can write each month as a formula
   * (annual cell x share) instead of a typed value that ignores every edit.
   */
  shares: { energy: number; online: number; colo: number };
}

/**
 * Returns struck four ways on the same cash. Annual is the end-of-year
 * convention the annual grid implies; monthly compounds twelve periods a year;
 * XIRR weights each flow by its actual day count. They diverge most through
 * construction and lease-up, which is exactly where the timing assumption bites.
 */
export interface ReturnTiming {
  annualPct: number | null;
  monthlyEffectivePct: number | null;
  xirrPct: number | null;
}

/**
 * An input whose absence makes part of the money undefensible.
 *
 * Derived in the engine, in one place, and read by every surface that shows a figure — so
 * the question "is this case priced" has one answer rather than one per screen. It was
 * briefly two: the cockpit and the voice console each tested the tariff themselves, which
 * is the same two-copies-of-one-decision defect this repository keeps finding, and both
 * now read this instead.
 *
 * It is not a flag describing a value. The input is the single source of truth; this is a
 * derived statement about what that input's absence makes unknowable.
 */
export interface UnpricedLine {
  /** Dotted path to the input, e.g. `energy.tariffUsdPerKwh`. */
  input: string;
  /** How the field is named on screen. */
  label: string;
  /** Which stage it is entered on, so a reader can go and fix it. */
  stage: string;
  /** What its absence does to the numbers, stated plainly. */
  consequence: string;
}

export interface ModelResults {
  /**
   * The model year, counted from contract closing, in which the terminal value is taken.
   * Derived from `finance.exitYear`, which is entered in years from the first phase going
   * live (exit.ts). Zero on a hold. Every reader that indexes the periods uses this.
   */
  exitModelYear: number;
  /**
   * The bill of quantities as it stands: quantities from the architecture, rates from
   * the user, and how much of it is priced.
   *
   * On the results rather than inside `cost` because it is a measurement of the case, not
   * an input to it, and because the checks and the rubric both need to say how complete
   * it is without re-solving it.
   */
  boq: BoqResult;
  architecture: Architecture;
  capex: CapexBreakdown;
  periods: PeriodResult[];
  /** Dated monthly cash, contract closing to the exit. */
  monthly: MonthlyFlow[];
  /**
   * The same series run to the horizon, before the exit truncates it and with no sale
   * proceeds in it. The workbook writes every month from this, so an exit year edited in
   * the spreadsheet moves its dated XIRR: written only to the exit the generation case
   * used, the Monthly sheet ended there and an exit moved later was never reached.
   */
  monthlyToHorizon: MonthlyFlow[];
  /**
   * Weighted average cost of capital implied by the case's own capital
   * structure. Always published, whichever basis is in use, so the entered rate
   * can be read against what the structure actually costs.
   */
  waccPct: number;
  /** The rate the NPV and the levelised measures were actually struck at, %. */
  discountRatePctUsed: number;
  /** Largest sum the debt service reserve ever holds. */
  peakDsraBalance: number;
  /**
   * Whether the reserve reached its required balance in every year it was
   * required. False means operating cash could not fill it, which is a condition
   * precedent a lender would not waive.
   */
  dsraAlwaysFunded: boolean;
  /** Years in which the reserve had to cover a debt service shortfall. */
  dsraDrawYears: number[];
  /** Years the lock-up held back the distribution. */
  lockupYears: number[];
  /** Equity return on all three timing conventions, with the terminal value. */
  equityReturnTiming: ReturnTiming;
  /** Project return on all three timing conventions, with the terminal value. */
  projectReturnTiming: ReturnTiming;
  equityFunded: number;
  debtFunded: number;
  stabilisedYear: number;
  /**
   * Contracted capacity the case is expected to settle at — occupancy net of
   * churn. Published rather than left implicit because anything re-deriving it
   * will eventually forget the churn term and disagree with the engine.
   */
  stabilisedTargetMw: number;
  stabilisedRevenue: number;
  stabilisedEbitda: number;
  stabilisedEbitdaMarginPct: number;
  /** The PUE the energy line was actually computed on. */
  effectivePue: number;
  /**
   * Annual energy the same facility would draw with no economiser at all, so the
   * free-cooling benefit can be stated as a number rather than implied.
   */
  annualEnergyNoFreeCoolingMwh: number;
  /** Contracted annual rent over total funded cost. The quoted yield on cost. */
  yieldOnCostPct: number;
  /**
   * The same rent over the same cost, less what churn permanently takes back —
   * the return on the rent that is actually billed. Equal to `yieldOnCostPct`
   * when churn is nil, and below it by exactly the churn rate otherwise.
   */
  yieldOnBilledRentPct: number;
  /** First-year contracted EBITDA over total funded cost, on the same basis as the yield on cost. */
  developmentYieldFirstYearPct: number;
  /** Stabilised EBITDA over total funded cost. The development yield. */
  developmentYieldPct: number;
  /** Total funded cost over stabilised EBITDA. The build multiple. */
  buildMultiple: number | null;
  /** Unlevered IRR including the terminal value. */
  projectIrrWithTvPct: number | null;
  /** Unlevered IRR on operating cash flow alone, no terminal value. */
  projectIrrNoTvPct: number | null;
  /** Levered IRR including the terminal value. */
  equityIrrWithTvPct: number | null;
  /** Levered IRR on operating cash flow alone, no terminal value. */
  equityIrrNoTvPct: number | null;
  /** Null when the case has no cash flows at all: unvalued, rather than worth nothing. */
  projectNpv: number | null;
  minDscr: number | null;
  /**
   * Worst cover from the stabilised year onward.
   *
   * The headline `minDscr` includes the lease-up, where full debt service falls
   * due against a half-let building — a real cash profile, but not what a
   * covenant is written against, and testing it flagged a breach on nearly every
   * sound case. Published so a check can read the right one rather than
   * re-deriving it and getting the window wrong.
   */
  minDscrStabilised: number | null;
  avgDscr: number | null;
  /** True when the case carries no debt at all, so cover is not a question. */
  hasDebtService: boolean;
  /** Worst CFADS over interest expense across the debt term. */
  minInterestCover: number | null;
  /** Peak gross debt over contracted EBITDA — the leverage a lender underwrites. */
  peakDebtToEbitda: number | null;
  /**
   * Contracted rate the model actually used. Equal to the entered price in
   * `price` mode; solved from the target yield on cost in `yield` mode.
   */
  /**
   * The contract rate the model actually used, or null when there is none.
   *
   * Null in price mode with no rate entered: a hall with no contract rate does not have an
   * effective price, and reporting $0 said it had one of nothing. In yield mode this is
   * the solved rate and is a number whenever the solve succeeds.
   */
  effectivePriceUsdPerKwMonth: number | null;
  equityPaybackYears: number | null;
  equityMoic: number | null;
  /** EBITDA in the exit year, the base for the terminal value. */
  terminalValueEbitda: number;
  /**
   * The multiple the terminal value actually represents.
   *
   * No longer the number the user typed, and that is the point. The entered multiple
   * now sets the *reversionary* yield — what the asset fetches once its contracted run
   * is over — and any unexpired lease at the exit is capitalised on top of it at a
   * tighter yield. So this reads above the entered figure by however much contracted
   * term the buyer is inheriting, and equals it exactly when the lease expires at the
   * exit or the book is rolling.
   *
   * It is the check that says whether the resulting price is a sensible one, which
   * matters more now than when the two were the same number: it is what a reviewer
   * compares against a transaction comparable. Null when there is no exit, or no EBITDA
   * to strike it against.
   */
  impliedExitMultiple: number | null;
  /**
   * The yield the contracted years of the exit were capitalised at, %.
   *
   * Tighter than the reversionary yield because signed rent is safer than rent that has
   * to be found. Equal to it when there is no unexpired term to price. Null when there
   * is no exit, or the terminal value was entered rather than derived.
   */
  exitContractedYieldPct: number | null;
  /**
   * The yield the reversion was capitalised at, %: the entered exit multiple inverted.
   *
   * Reported so the pair can be read together — the spread between them is the whole
   * reason lease length changes the exit at all.
   */
  exitReversionaryYieldPct: number | null;
  /**
   * Unexpired lease term the exit valuation priced, in years.
   *
   * Null on a rolling book, where there is no expiry to average, and on an entered
   * terminal value, where no term was priced. Zero is a real and alarming answer: the
   * whole book expires at the sale.
   */
  exitWaleYears: number | null;
  /** Terminal value before exit tax. */
  exitEnterpriseValue: number;
  /** Tax charged on the terminal value. */
  exitTaxPaid: number;
  /** Terminal value after exit tax. */
  exitEnterpriseValuePostTax: number;
  /** Post-tax terminal value less debt outstanding at exit. */
  exitEquityValue: number;
  /** First model year in which contracted capacity has fully rolled off. */
  leaseExpiryYear: number | null;
  /**
   * Every cost the project bears over every contracted kW-month it delivers,
   * both discounted across the full horizon. Deliberately carries no credit for
   * the exit: a levelised cost that moves with the sale price is describing the
   * buyer rather than the asset. Comparable to levelised revenue below.
   */
  levelisedCostUsdPerKwMonth: number;
  /** NPV of colocation revenue on the same basis. Excludes exit proceeds. */
  levelisedRevenueUsdPerKwMonth: number;
  /**
   * Delivered cost of a kWh at run rate, or null when it cannot be known.
   *
   * Null when no tariff has been entered, rather than zero. Seven consumers, all of which
   * now have to say "unknown" — which is the point: a model whose power price nobody has
   * entered does not have a blended energy cost, and printing 0.000 said it had one.
   */
  blendedEnergyCostUsdPerKwh: number | null;
  /**
   * Inputs that are absent and without which some of the money above is not defensible.
   *
   * Empty on a fully entered case. Non-empty means a figure on this result is standing in
   * for a question nobody answered, and every surface showing those figures has to say so
   * — including the workbook, which writes the words rather than a number.
   */
  unpriced: UnpricedLine[];
}

export type CheckStatus = 'pass' | 'warn' | 'fail' | 'untestable';

export interface CheckResult {
  id: string;
  label: string;
  status: CheckStatus;
  value: string;
  detail: string;
}
