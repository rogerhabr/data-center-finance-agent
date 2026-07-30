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
  pue: 'Inputs!$B$7',
  redundancy: 'Inputs!$B$8',
  rackDensityKw: 'Inputs!$B$9',
  coolingType: 'Inputs!$B$10',
  itUtilisationPct: 'Inputs!$B$11',
  phases: 'Inputs!$B$12',
  phaseSpacingMonths: 'Inputs!$B$13',
  constructionMonths: 'Inputs!$B$14',
  horizonYears: 'Inputs!$B$15',

  shellUsdPerMw: 'Inputs!$B$18',
  electricalUsdPerMw: 'Inputs!$B$19',
  mechanicalUsdPerMw: 'Inputs!$B$20',
  fitOutUsdPerMw: 'Inputs!$B$21',
  landUsd: 'Inputs!$B$22',
  softCostPct: 'Inputs!$B$23',
  contingencyPct: 'Inputs!$B$24',
  regionalCostIndex: 'Inputs!$B$25',

  priceUsdPerKwMonth: 'Inputs!$B$28',
  priceEscalationPct: 'Inputs!$B$29',
  targetOccupancyPct: 'Inputs!$B$30',
  leaseUpMonths: 'Inputs!$B$31',
  churnPct: 'Inputs!$B$32',
  powerPassThroughPct: 'Inputs!$B$33',

  tariffUsdPerKwh: 'Inputs!$B$36',
  tariffEscalationPct: 'Inputs!$B$37',
  gridIntensityKgPerKwh: 'Inputs!$B$38',
  carbonPriceUsdPerTon: 'Inputs!$B$39',
  waterUsdPerMwYear: 'Inputs!$B$40',

  fixedOpexUsdPerMwYear: 'Inputs!$B$43',
  maintenancePctOfCapex: 'Inputs!$B$44',
  insurancePctOfCapex: 'Inputs!$B$45',
  sgaPctOfRevenue: 'Inputs!$B$46',
  sustainingCapexPctOfRevenue: 'Inputs!$B$47',
  opexEscalationPct: 'Inputs!$B$48',

  gearingPct: 'Inputs!$B$51',
  interestRatePct: 'Inputs!$B$52',
  debtTenorYears: 'Inputs!$B$53',
  arrangementFeePct: 'Inputs!$B$54',
  dscrCovenant: 'Inputs!$B$55',
  taxRatePct: 'Inputs!$B$56',
  shellDepreciationYears: 'Inputs!$B$57',
  meDepreciationYears: 'Inputs!$B$58',
  discountRatePct: 'Inputs!$B$59',
  exitYear: 'Inputs!$B$60',
  exitEbitdaMultiple: 'Inputs!$B$61',
} as const;

export const FMT = {
  usd: '#,##0;[Red](#,##0)',
  usd2: '#,##0.00',
  mw: '#,##0.00',
  ratio: '0.00"x"',
  pct1: '0.0"%"',
  pct2: '0.00"%"',
  num: '#,##0',
  num2: '0.00',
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
