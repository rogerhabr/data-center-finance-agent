/**
 * Sheet order in the delivered workbook.
 *
 * Kept in its own module with no ExcelJS import so the UI can describe the
 * workbook without pulling the ~900 KB writer into the initial bundle.
 */
export const SHEET_NAMES = [
  'Cover',
  'Inputs',
  'CAPEX',
  'Revenue',
  'Energy',
  'OPEX',
  'Debt',
  'Cashflow',
  'Monthly',
  'Returns',
  'Covenants',
  'Sensitivity',
  'Scenarios',
] as const;

export type SheetName = (typeof SHEET_NAMES)[number];

export const SHEET_DESCRIPTIONS: Record<SheetName, string> = {
  Cover: 'Headline metrics, checks and how the model recalculates',
  Inputs: 'Every assumption — the only hard-coded sheet',
  CAPEX: 'Cost basis, funded cost, IDC and drawdown',
  Revenue: 'Phase delivery, lease-up and contracted income',
  Energy: 'PUE, consumption, tariff, emissions and water',
  OPEX: 'Energy, staff, maintenance, insurance and overhead',
  Debt: 'Facility sizing and annuity amortisation',
  Cashflow: 'EBITDA to equity cash flow with tax and DSCR',
  Monthly: 'Dated monthly cash flow, the basis for XIRR',
  Returns: 'Exit, IRR, NPV, cover and levelised cost',
  Covenants: 'Cover ratios, leverage and every financing criterion, tested',
  Sensitivity: 'Two-way grids over the axes you chose',
  Scenarios: 'Named cases and solved break-evens, as a snapshot',
};
