/**
 * Live benchmark sources.
 *
 * The reference tables carried in the repository are a floor, not the answer:
 * they have a vintage, and a grid decarbonises between releases. These modules
 * fetch the same quantities from the bodies that publish them, so a case can be
 * held against what the market looks like now rather than what it looked like
 * when someone last re-sourced a constant.
 *
 * Three rules hold for every source here, and they are what make this safe to
 * put in front of a number somebody will underwrite against.
 *
 * **A source may fail, the app may not.** Every fetch is bounded, every failure
 * is caught, and a metric with no live value falls back to the bundled table and
 * is labelled as having done so. There is no state in which a source being down
 * stops a model from running.
 *
 * **A value carries its own provenance.** Publisher, URL, the period the data
 * describes and the moment it was fetched. A figure nobody can date is a figure
 * nobody can argue with, and these figures move investment decisions.
 *
 * **A value carries the geography it was actually measured at.** Ember publishes
 * carbon intensity per country; this model runs per city. Where a region's
 * bundled figure encodes something the country figure does not — Abu Dhabi's
 * grid is cleaner than the UAE's because Barakah sits on it — the local value
 * stays and the country figure is shown beside it. Overwriting knowledge with
 * a coarser number is not an update.
 */

/** Which bundled reference field a live value replaces. */
export type Metric =
  | 'gridIntensityKgPerKwh'
  | 'tariffUsdPerKwh'
  | 'taxRatePct'
  | 'priceUsdPerKwMonth';

/** The geography an upstream body actually measured. */
export type Scope = 'country' | 'region';

export interface LiveValue {
  metric: Metric;
  scope: Scope;
  /** ISO 3166-1 alpha-3 for a country, or a RegionKey for a region. */
  scopeId: string;
  value: number;
  /** The unit the value is stored in — always the model's own unit. */
  unit: string;
  /** The period the data describes, e.g. '2025'. Not when it was fetched. */
  asOf: string;
  /** Publisher, named so it can be challenged. */
  source: string;
  sourceUrl: string;
}

export interface SourceResult {
  ok: boolean;
  values: LiveValue[];
  /** Why nothing came back, when nothing did. */
  error?: string;
}

export interface BenchmarkSource {
  id: string;
  /** Who publishes it. */
  publisher: string;
  /** What it provides. */
  metrics: Metric[];
  /** Environment variables this source needs, if any. */
  requires: string[];
  /** One line for the status endpoint. */
  describe: string;
  fetch(): Promise<SourceResult>;
}

/** How long any one source may take before it is abandoned. */
export const SOURCE_TIMEOUT_MS = 25_000;

/**
 * A bounded fetch that never throws.
 *
 * Every caller here is a refresh job that must complete whatever one endpoint
 * does, so a failure is a returned value rather than an exception to unwind.
 */
export async function getText(url: string, headers: Record<string, string> = {}): Promise<
  { ok: true; text: string } | { ok: false; error: string }
> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SOURCE_TIMEOUT_MS);
  try {
    const response = await fetch(url, { headers, signal: controller.signal });
    if (!response.ok) return { ok: false, error: `${response.status} from ${new URL(url).host}` };
    return { ok: true, text: await response.text() };
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : 'request failed',
    };
  } finally {
    clearTimeout(timer);
  }
}
