/**
 * Fixed cell addresses on the Inputs sheet.
 *
 * Every downstream sheet references these, and `INPUT_ROWS` below is the single
 * definition that writes them, so the addresses cannot drift apart silently —
 * `buildInputsSheet` asserts each row lands where this map says it does.
 */
export const IN = {
  projectName: 'Inputs!$B$4',
  region: 'Inputs!$B$5',
  itLoadMw: 'Inputs!$B$6',
  /*
   * The two PUEs, named for which one they are. Both DERIVED: neither is an entered
   * figure, and there is no third cell holding one.
   *
   * Row 7 is the annual figure the energy line runs on; row 84 is the figure at the
   * design day, which the electrical plant is sized against. Both are also declarations:
   * this map is the list of Inputs rows that may be written, and `buildInputsSheet`
   * refuses a row that is not in it — deleting row 7 when PUE stopped being an input made
   * the workbook throw rather than write an undeclared row, which was the guard working.
   *
   * They were `pue` and `effectivePue`, and the pair cost a parity break worth stating.
   * `effectivePue` meant "the PUE the energy line runs on" while PUE was an input and
   * there was a second, possibly different, entered figure to distinguish it from. When
   * the design-day figure was added it took row 84 and the name `effectivePue` with it —
   * so the Energy sheet's facility formula, which reads `effectivePue` and must run on the
   * ANNUAL figure, began costing a full year at the DESIGN-DAY one. Every energy, opex,
   * cover and return row in the downloaded workbook came out 7.1% above what the app
   * displayed, on every case, and `npm run parity` is what caught it.
   *
   * A name that describes a role rather than a quantity is what let the wrong cell answer
   * to it. These name the quantity, so a formula asking for one cannot be handed the other.
   */
  annualPue: 'Inputs!$B$7',
  designDayPue: 'Inputs!$B$84',
  /**
   * The contracted rate the engine actually charged. Equal to the entered price
   * unless the case is priced off a target yield on cost, in which case it is the
   * rate that yield implies against the final capex base.
   */
  effectivePrice: 'Inputs!$B$85',
  electricalRedundancy: 'Inputs!$B$8',
  mechanicalRedundancy: 'Inputs!$B$9',
  dlcLoadKw: 'Inputs!$B$10',
  coolingType: 'Inputs!$B$11',
  itUtilisationPct: 'Inputs!$B$12',
  phases: 'Inputs!$B$13',
  phaseSpacingMonths: 'Inputs!$B$14',
  constructionMonths: 'Inputs!$B$15',
  horizonYears: 'Inputs!$B$16',

  shellUsdPerMw: 'Inputs!$B$19',
  electricalUsdPerMw: 'Inputs!$B$20',
  mechanicalUsdPerMw: 'Inputs!$B$21',
  fitOutUsdPerMw: 'Inputs!$B$22',
  landUsd: 'Inputs!$B$23',
  softCostPct: 'Inputs!$B$24',
  contingencyPct: 'Inputs!$B$25',

  priceEscalationPct: 'Inputs!$B$30',
  targetOccupancyPct: 'Inputs!$B$31',
  leaseUpMonths: 'Inputs!$B$32',
  churnPct: 'Inputs!$B$34',
  powerPassThroughPct: 'Inputs!$B$35',

  tariffUsdPerKwh: 'Inputs!$B$38',
  tariffEscalationPct: 'Inputs!$B$39',
  gridIntensityKgPerKwh: 'Inputs!$B$40',
  carbonPriceUsdPerTon: 'Inputs!$B$41',
  waterUsdPerMwYear: 'Inputs!$B$42',

  fixedOpexUsdPerMwYear: 'Inputs!$B$45',
  maintenancePctOfCapex: 'Inputs!$B$46',
  insurancePctOfCapex: 'Inputs!$B$47',
  sgaPctOfRevenue: 'Inputs!$B$48',
  sustainingCapexPctOfCapex: 'Inputs!$B$49',
  opexEscalationPct: 'Inputs!$B$50',

  debtTenorYears: 'Inputs!$B$55',
  arrangementFeePct: 'Inputs!$B$56',
  dscrCovenant: 'Inputs!$B$57',
  taxRatePct: 'Inputs!$B$58',
  shellDepreciationYears: 'Inputs!$B$59',
  meDepreciationYears: 'Inputs!$B$60',
  discountRatePct: 'Inputs!$B$61',
  // Appended at the end, like the loop block, so adding the cost of capital
  // renumbered nothing above it.
  costOfEquityPct: 'Inputs!$B$86',
  waccPct: 'Inputs!$B$87',
  discountRateBasis: 'Inputs!$B$88',
  discountRateUsedPct: 'Inputs!$B$89',
  dsraMonthsOfDebtService: 'Inputs!$B$90',
  energyRecharge: 'Inputs!$B$91',
  exitYear: 'Inputs!$B$62',
  exitTaxRatePct: 'Inputs!$B$64',

  // Cooling loops sit in their own block at the end so adding them renumbered
  // nothing above.
  dlcRackKw: 'Inputs!$B$67',
  tcsSupplyTempC: 'Inputs!$B$68',
  tcsReturnTempC: 'Inputs!$B$69',
  fwsLiquidSupplyTempC: 'Inputs!$B$70',
  fwsLiquidReturnTempC: 'Inputs!$B$71',
  fwsAirSupplyTempC: 'Inputs!$B$72',
  fwsAirReturnTempC: 'Inputs!$B$73',
  airLoadKw: 'Inputs!$B$74',
  airRackKw: 'Inputs!$B$75',
  targetTierLevel: 'Inputs!$B$76',
  designDryBulbC: 'Inputs!$B$77',
  nonRecurringRevenueUsd: 'Inputs!$B$78',
  reservationRevenueUsdPerYear: 'Inputs!$B$79',
  workingCapitalPctOfRevenue: 'Inputs!$B$80',
  commitmentFeePct: 'Inputs!$B$81',
  refinancingTenorYears: 'Inputs!$B$82',
  refinancingFeePct: 'Inputs!$B$83',

  // The operating cost stack gained five lines. They are appended here rather
  // than inserted next to the opex block at rows 45-50, because inserting would
  // renumber every address below it and every formula that reads one.
  facilitiesManagementUsdPerMwYear: 'Inputs!$B$92',
  securityUsdPerMwYear: 'Inputs!$B$93',
  additionalSiteStaffUsdPerYear: 'Inputs!$B$94',
  landLeaseUsdPerYear: 'Inputs!$B$95',
  managementFeePctOfRevenue: 'Inputs!$B$96',

  // The three switches the schedules could not previously see. Without them the
  // lease-up basis and the pricing basis were baked into cached values, so a
  // workbook recalculated on whichever branch the formulas happened to carry.
  leaseUpMode: 'Inputs!$B$97',
  pricingMode: 'Inputs!$B$98',
  capexCurve: 'Inputs!$B$100',

  /**
   * The seven inputs a sensitivity grid can vary, in two forms.
   *
   * `...Entered` is the cell the user types into on the Inputs sheet. The bare
   * name is a *resolved* cell that returns the entered value unless the matching
   * override on the Sensitivity sheet is filled, and every schedule reads the
   * resolved one.
   *
   * The indirection exists because Excel will only substitute into an input cell
   * on the same sheet as the data table driving it. The overrides therefore have
   * to live on Sensitivity, and this is what carries them back into the model.
   * They are blank in a downloaded file and only ever hold a value for the
   * instant Excel is computing a grid cell.
   */
  priceUsdPerKwMonthEntered: 'Inputs!$B$29',
  targetYieldOnCostPctEntered: 'Inputs!$B$99',
  leaseTermYearsEntered: 'Inputs!$B$33',
  regionalCostIndexEntered: 'Inputs!$B$26',
  interestRatePctEntered: 'Inputs!$B$54',
  exitEbitdaMultipleEntered: 'Inputs!$B$63',
  // The financing criteria. Thresholds the structure is tested against, so the
  // covenant sheet reads them from here rather than carrying them itself.
  lockupDscr: 'Inputs!$B$108',
  // Whether the lock-up traps cash or is only reported. Appended at 119.
  distributionLockup: 'Inputs!$B$119',
  minIcr: 'Inputs!$B$109',
  minLlcr: 'Inputs!$B$110',
  minPlcr: 'Inputs!$B$111',
  maxGearingPct: 'Inputs!$B$112',
  maxDebtToEbitda: 'Inputs!$B$113',
  minReserveTailYears: 'Inputs!$B$114',
  maxWeightedAverageLifeYears: 'Inputs!$B$115',
  minEquityIrrPct: 'Inputs!$B$116',
  minDevelopmentYieldPct: 'Inputs!$B$117',
  terminalValueBasis: 'Inputs!$B$65',
  terminalValueUsd: 'Inputs!$B$66',
  gearingPctEntered: 'Inputs!$B$53',

  priceUsdPerKwMonth: 'Inputs!$B$101',
  targetYieldOnCostPct: 'Inputs!$B$102',
  leaseTermYears: 'Inputs!$B$103',
  regionalCostIndex: 'Inputs!$B$104',
  interestRatePct: 'Inputs!$B$105',
  exitEbitdaMultiple: 'Inputs!$B$106',
  gearingPct: 'Inputs!$B$107',
  // Whether the cost build-up already carries financing cost. The engine zeroes
  // the IDC rate when it does; the sheet has to read the same switch or a ticked
  // box silently charges interest twice in the workbook and once in the app.
  capexIncludesFinancingCosts: 'Inputs!$B$118',
  // Cooling delivery capacity, and the share of mechanical plant the overlap is charged
  // on. The share is an input cell rather than a literal in the formula so a reviewer
  // can see what the uplift turns on and replace it from their own bill of quantities —
  // it is a labelled estimate, and burying it in a formula would hide that.
  liquidCapacityPct: 'Inputs!$B$120',
  airCapacityPct: 'Inputs!$B$121',
  mechanicalDeliveryShare: 'Inputs!$B$122',
  // The air side. On the Inputs sheet so the workbook documents what the fan wall and
  // electrical room counts were struck against, and so a reviewer can see the two loss
  // figures that create the electrical room cooling load.
  fanWallUnitKw: 'Inputs!$B$123',
  electricalRoomCrahKw: 'Inputs!$B$124',
  upsEfficiencyPct: 'Inputs!$B$125',
  switchgearLossPct: 'Inputs!$B$126',
  // What a hybrid hall's per-path delivery ratio is struck on (coolingProfile.ts,
  // `installedDeliveryRatio`): the two deployed heats, and the delivery cost factor of
  // each pure path. The factors are formulas on the Inputs sheet over the reference
  // constants they come from, not typed results, so a reviewer can see and replace the
  // decomposition rather than inherit two unexplained numbers.
  deployedLiquidHeatKw: 'Inputs!$B$127',
  deployedAirHeatKw: 'Inputs!$B$128',
  rejectionCostFactor: 'Inputs!$B$129',
  airHallMechanicalCostFactor: 'Inputs!$B$130',
  liquidDonorMechanicalCostFactor: 'Inputs!$B$131',
  liquidDonorCapturePct: 'Inputs!$B$132',
  calibrationDeliverySharePct: 'Inputs!$B$133',
  airDeliveryCostFactor: 'Inputs!$B$134',
  liquidDeliveryCostFactor: 'Inputs!$B$135',
  /** The capture rate the case runs on: the platform's where one is selected, else the topology's. */
  liquidCaptureInUsePct: 'Inputs!$B$136',
  /** The capacities as a person states them, shares of the IT load. Formulas from the heat shares above. */
  liquidShareOfLoadPct: 'Inputs!$B$137',
  airShareOfLoadPct: 'Inputs!$B$138',
} as const;

/**
 * Where each axis override lives on the Sensitivity sheet.
 *
 * Fixed addresses, written whether or not a grid uses that axis, so the resolved
 * cells on Inputs can reference them unconditionally. An override left blank is
 * the normal state and means "use the Inputs sheet".
 */
export const OVERRIDE_ROW = {
  'lease-price': 5,
  'yield-on-cost': 6,
  'lease-term': 7,
  'capex-index': 8,
  'interest-rate': 9,
  'exit-multiple': 10,
  gearing: 11,
} as const;

export type OverrideAxis = keyof typeof OVERRIDE_ROW;

/** Absolute, same-sheet reference to an axis override, as a data table needs it. */
export function overrideCell(axis: OverrideAxis): string {
  return `$B$${OVERRIDE_ROW[axis]}`;
}

export const FMT = {
  usd: '#,##0;[Red](#,##0)',
  usd2: '#,##0.00',
  mw: '#,##0.00',
  ratio: '0.00"x"',
  pct1: '0.0"%"',
  pct2: '0.00"%"',
  num: '#,##0',
  num2: '0.00',
  num4: '0.0000',
  text: '@',
} as const;

/** First data column on every schedule sheet. */
export const FIRST_YEAR_COL = 3;

export function colLetter(index: number): string {
  let n = index;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

/** Column letter for a 1-indexed model year. */
export function yearCol(year: number): string {
  return colLetter(FIRST_YEAR_COL + year - 1);
}

/**
 * The exit as a model year, as a live formula: the spreadsheet twin of `exitModelYear`
 * in src/engine/exit.ts. The exit year on Inputs counts from the first phase going live;
 * the sheets index years from contract closing, so it is placed at
 * ROUNDUP((construction months + 12 x exit year) / 12), capped at the horizon, zero on a
 * hold. One string, so the three sheets that read it cannot disagree.
 */
export const EXIT_MODEL_YEAR = `IF(ROUND(${IN.exitYear},0)>=1,MIN(${IN.horizonYears},ROUNDUP((MAX(0,${IN.constructionMonths})+12*ROUND(${IN.exitYear},0))/12,0)),0)`;
