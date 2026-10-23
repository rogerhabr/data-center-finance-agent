import type { Metric } from './engine/benchmark.js';

/**
 * Live benchmark values, merged over the bundled reference tables.
 *
 * The reference tables compiled into the build are the floor. This module
 * fetches whatever the deployment has cached from the bodies that publish these
 * quantities and lays it on top, so a case is held against what the market looks
 * like now rather than what it looked like when someone last re-sourced a
 * constant.
 *
 * **Nothing here is allowed to fail a model.** No sign-in, no database, no
 * network, a route that 500s, a body that is not JSON — every one of them ends
 * in the same place: an empty set, and the bundled figures stand. The gap chips
 * then say `bundled` instead of naming a publisher and a date, which is the only
 * visible difference. A model that cannot reach a benchmark server is a model
 * running on its own reference data, which is what it always did.
 */

export interface LiveBenchmark {
  metric: Metric;
  scope: 'country' | 'region';
  scopeId: string;
  value: number;
  unit: string;
  /** The period the data describes, e.g. '2025'. */
  asOf: string;
  source: string;
  sourceUrl: string;
  fetchedAt: string;
}

export interface SourceStatus {
  id: string;
  publisher: string;
  describe: string;
  metrics: string[];
  configured: boolean;
  missing: string[];
  lastOk: string | null;
  lastRun: string | null;
  lastError: string | null;
  values: number;
}

export interface LiveBenchmarkSet {
  /** True only when the server answered and had something cached. */
  live: boolean;
  values: LiveBenchmark[];
  sources: SourceStatus[];
  /** Why there is nothing live, when there is nothing. */
  note: string | null;
}

export const EMPTY_LIVE: LiveBenchmarkSet = {
  live: false,
  values: [],
  sources: [],
  note: null,
};

/** Country for each region, mirrored from the server so a lookup needs no call. */
export const COUNTRY_OF_REGION: Record<string, string> = {
  'abu-dhabi': 'ARE',
  dubai: 'ARE',
  riyadh: 'SAU',
  jeddah: 'SAU',
  dammam: 'SAU',
  doha: 'QAT',
  'kuwait-city': 'KWT',
  manama: 'BHR',
  muscat: 'OMN',
  salalah: 'OMN',
  lagos: 'NGA',
  abuja: 'NGA',
  casablanca: 'MAR',
  rabat: 'MAR',
  'kuala-lumpur': 'MYS',
  'johor-bahru': 'MYS',
  singapore: 'SGP',
  mumbai: 'IND',
  dublin: 'IRL',
  frankfurt: 'DEU',
  'northern-virginia': 'USA',
};

/**
 * The live value for one metric in one region, if there is one.
 *
 * A value measured for the region itself always beats a country figure: Eurostat
 * prices Ireland, which is Dublin, but Ember's carbon intensity for the UAE is
 * not Abu Dhabi's — the emirate's grid carries Barakah and the country's average
 * does not. Preferring the narrower measurement is what stops a coarser number
 * being mistaken for a newer one.
 */
export function liveValueFor(
  set: LiveBenchmarkSet,
  metric: Metric,
  regionKey: string,
): LiveBenchmark | undefined {
  const byRegion = set.values.find(
    (v) => v.metric === metric && v.scope === 'region' && v.scopeId === regionKey,
  );
  if (byRegion) return byRegion;
  const iso = COUNTRY_OF_REGION[regionKey];
  if (!iso) return undefined;
  return set.values.find((v) => v.metric === metric && v.scope === 'country' && v.scopeId === iso);
}

/**
 * Fetches whatever the deployment has.
 *
 * Unauthenticated on purpose. These are published market figures, not anybody's
 * model, and requiring a token would mean a signed-out visitor silently drops to
 * bundled data for no reason a reader could see. The route returns nothing but
 * public reference values and the health of the jobs that fetch them.
 */
export async function loadLiveBenchmarks(signal?: AbortSignal): Promise<LiveBenchmarkSet> {
  try {
    const response = await fetch('/api/benchmarks', { signal });
    if (!response.ok) {
      return { ...EMPTY_LIVE, note: `Benchmark service answered ${response.status}.` };
    }
    const body = (await response.json()) as Partial<LiveBenchmarkSet> & { note?: string };
    const values = Array.isArray(body.values) ? body.values : [];
    return {
      // `live` is a claim about having real values, not about the request
      // having succeeded. An empty cache is not live data.
      live: Boolean(body.live) && values.length > 0,
      values,
      sources: Array.isArray(body.sources) ? body.sources : [],
      note: body.note ?? null,
    };
  } catch (error) {
    if (signal?.aborted) return EMPTY_LIVE;
    return {
      ...EMPTY_LIVE,
      note: error instanceof Error ? error.message : 'Benchmark service unreachable.',
    };
  }
}
