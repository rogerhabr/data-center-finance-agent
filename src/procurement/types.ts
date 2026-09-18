/**
 * Procurement, from design freeze to delivered on site.
 *
 * The shape follows what a cost controller actually tracks, which is three
 * numbers per package that must never be confused with one another:
 *
 *   **Budget**    what the BOQ said at design freeze. Fixed. It is the thing
 *                 variance is measured against, and a budget that moves is a
 *                 budget that can never be missed.
 *   **Committed** what has actually been signed. Only an awarded package has
 *                 one, and it is the awarded quote, not the cheapest.
 *   **Forecast**  the best current estimate: committed once awarded, otherwise
 *                 the quote you expect to take, otherwise still the budget.
 *
 * Every alert on the section is one of those three disagreeing with another, or
 * with the clock.
 */

/** Which capex line a package lands on, so the spend reconciles to the model. */
export type Discipline = 'shell' | 'electrical' | 'mechanical' | 'fitOut';

export const DISCIPLINES: Discipline[] = ['shell', 'electrical', 'mechanical', 'fitOut'];

export const DISCIPLINE_LABEL: Record<Discipline, string> = {
  shell: 'Shell and civil',
  electrical: 'Electrical plant',
  mechanical: 'Mechanical plant',
  fitOut: 'Fit-out and commissioning',
};

/**
 * Where a package is in the cycle.
 *
 * Deliberately linear and deliberately short. A status model with twelve states
 * is one nobody keeps current, and a package whose status is stale is worse than
 * one with no status at all.
 */
export type PackageStatus =
  | 'notStarted'
  | 'rfqIssued'
  | 'bidsReceived'
  | 'evaluated'
  | 'awarded'
  | 'delivered';

export const PACKAGE_STATUS_ORDER: PackageStatus[] = [
  'notStarted',
  'rfqIssued',
  'bidsReceived',
  'evaluated',
  'awarded',
  'delivered',
];

export const PACKAGE_STATUS_LABEL: Record<PackageStatus, string> = {
  notStarted: 'Not started',
  rfqIssued: 'RFQ issued',
  bidsReceived: 'Bids received',
  evaluated: 'Evaluated',
  awarded: 'Awarded',
  delivered: 'Delivered',
};

export interface VendorQuote {
  id: string;
  vendor: string;
  /** Quoted price for the whole package, in the model's currency. */
  price: number;
  /** Working weeks from order to delivery on site. */
  leadTimeWeeks: number;
  /** ISO day the quote lapses. Empty when the vendor did not state one. */
  validUntil: string;
  note: string;
}

export interface ProcurementPackage {
  id: string;
  /** What is being bought. */
  name: string;
  discipline: Discipline;
  /**
   * Which delivery phase this package serves, 1-based.
   *
   * It is what ties a package to a date: the phase's COD sets when the package
   * has to be on site, so a change to the delivery programme moves every
   * package's order-by date with it.
   */
  phase: number;
  quantity: number;
  unit: string;
  /** Budget rate per unit at design freeze. */
  budgetRate: number;
  /**
   * Planning lead time in weeks, before any vendor has stated one.
   *
   * Time walks down from certainty exactly as money does: the awarded vendor's
   * figure, else the longest still quoted, else this. Without it a package with
   * no quotes has a lead time of zero, which schedules as though switchgear
   * could be ordered the week it is needed — so a freshly loaded BOQ, the
   * moment it is most worth warning about, raises no lead-time alert at all.
   */
  budgetLeadTimeWeeks: number;
  status: PackageStatus;
  quotes: VendorQuote[];
  /** The quote actually awarded. Empty until someone awards one. */
  awardedQuoteId: string;
  /**
   * Weeks between delivery and the capacity it serves going live: unloading,
   * installation, termination, testing. Ordering to land on the COD date itself
   * is ordering late.
   */
  installWeeks: number;
  note: string;
}

export interface ProcurementInputs {
  packages: ProcurementPackage[];
  /**
   * Working weeks of cover required between the order-by date and today before
   * a package is called at risk. A buyer who needs eight weeks to run a tender
   * cannot be told on the day.
   */
  bufferWeeks: number;
  /**
   * Share of the capex contingency procurement is allowed to absorb before the
   * position is escalated, %.
   */
  contingencyTolerancePct: number;
}

export type AlertLevel = 'critical' | 'warning' | 'note';

export type AlertKind = 'commercial' | 'leadTime' | 'coverage';

export interface ProcurementAlert {
  id: string;
  level: AlertLevel;
  kind: AlertKind;
  /** The package it belongs to, or empty for a portfolio-level alert. */
  packageId: string;
  headline: string;
  detail: string;
}
